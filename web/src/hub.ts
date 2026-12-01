import type { ServerWebSocket } from "bun";
import { cfg } from "./config";
import { cameraOfReceiver } from "./cameras";
import { userById } from "./auth";
import { createOpenIncident } from "./incidents";
import { notifyIncident } from "./telegram";

export type SocketData = {
  kind: "camera" | "viewer";
  userId: string;
  receiverId: string;
  cameraId?: string;
};

export type CameraSocket = ServerWebSocket<SocketData>;
export type ViewerSocket = ServerWebSocket<SocketData>;

type Cam = {
  receiverId: string;
  cameraId: string;
  socket: CameraSocket;
  sharing: boolean;
  worker: WebSocket | null;
  workerOpen: boolean;
  inflight: boolean;
  pending: Uint8Array | null;
  latestFrame: Uint8Array | null;
  lastFrameAt: number;
  fallActive: boolean;
};

const cams = new Map<string, Cam>();
const viewers = new Map<string, Set<ViewerSocket>>();

const SERVER_WS_OPEN = 1;
const FRESH_MS = 5000;

export function statusOf(receiverId: string): {
  sharing: boolean;
  online: boolean;
  fallActive: boolean;
  visionReady: boolean;
} {
  const cam = cams.get(receiverId);
  if (!cam) return { sharing: false, online: false, fallActive: false, visionReady: false };
  const online = cam.sharing && Date.now() - cam.lastFrameAt < FRESH_MS && cam.lastFrameAt > 0;
  return {
    sharing: cam.sharing,
    online,
    fallActive: cam.fallActive,
    visionReady: cam.workerOpen,
  };
}

function broadcast(receiverId: string, payload: string): void {
  const set = viewers.get(receiverId);
  if (!set) return;
  for (const ws of set) {
    if (ws.readyState === SERVER_WS_OPEN) ws.send(payload);
  }
}

function broadcastFrame(receiverId: string, frame: Uint8Array): void {
  const set = viewers.get(receiverId);
  if (!set) return;
  for (const ws of set) {
    if (ws.readyState === SERVER_WS_OPEN && ws.getBufferedAmount() < 1_000_000) ws.send(frame);
  }
}

function broadcastStatus(receiverId: string): void {
  const payload = JSON.stringify({ type: "status", ...statusOf(receiverId) });
  const cam = cams.get(receiverId);
  if (cam && cam.socket.readyState === SERVER_WS_OPEN) cam.socket.send(payload);
  broadcast(receiverId, payload);
}

export function addViewer(ws: ViewerSocket): void {
  const { receiverId } = ws.data;
  let set = viewers.get(receiverId);
  if (!set) {
    set = new Set();
    viewers.set(receiverId, set);
  }
  set.add(ws);
  ws.send(JSON.stringify({ type: "status", ...statusOf(receiverId) }));

  const cam = cams.get(receiverId);
  if (cam?.latestFrame && Date.now() - cam.lastFrameAt < FRESH_MS) ws.send(cam.latestFrame);
}

export function removeViewer(ws: ViewerSocket): void {
  const set = viewers.get(ws.data.receiverId);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) viewers.delete(ws.data.receiverId);
}

export function startCamera(ws: CameraSocket): void {
  const receiverId = ws.data.receiverId;
  const cameraId = ws.data.cameraId ?? cameraOfReceiver(receiverId)?.id;
  if (!cameraId) return;

  const previous = cams.get(receiverId);
  if (previous) {
    previous.sharing = false;
    previous.worker?.close();
    previous.socket.close(4000, "replaced by new session");
  }

  const cam: Cam = {
    receiverId,
    cameraId,
    socket: ws,
    sharing: true,
    worker: null,
    workerOpen: false,
    inflight: false,
    pending: null,
    latestFrame: null,
    lastFrameAt: 0,
    fallActive: false,
  };
  cams.set(receiverId, cam);
  openWorker(cam);
  broadcastStatus(receiverId);
}

export function stopCamera(ws: CameraSocket): void {
  const cam = cams.get(ws.data.receiverId);
  if (!cam || cam.socket !== ws) return;
  cam.sharing = false;
  cam.worker?.close();
  cams.delete(cam.receiverId);
  broadcastStatus(cam.receiverId);
}

export function cameraFrame(ws: CameraSocket, frame: Uint8Array): void {
  const cam = cams.get(ws.data.receiverId);
  if (!cam || cam.socket !== ws) return;
  if (!cam.workerOpen) {
    cam.pending = frame;
    return;
  }
  if (cam.inflight) {
    cam.pending = frame;
    return;
  }
  cam.inflight = true;
  cam.worker!.send(frame);
}

function openWorker(cam: Cam): void {
  if (!cams.has(cam.receiverId) || !cam.sharing) return;

  const worker = new WebSocket(cfg.visionUrl);
  cam.worker = worker;

  worker.onopen = () => {
    cam.workerOpen = true;
    cam.inflight = false;
    worker.send(JSON.stringify({ type: "hello", cameraId: cam.cameraId }));
    if (cam.pending) {
      cam.inflight = true;
      worker.send(cam.pending);
      cam.pending = null;
    }
    broadcastStatus(cam.receiverId);
  };

  worker.onmessage = (event) => {
    if (cams.get(cam.receiverId) !== cam) return;
    if (typeof event.data === "string") {
      handleWorkerEvent(cam, event.data);
      return;
    }
    const frame =
      event.data instanceof ArrayBuffer
        ? new Uint8Array(event.data)
        : new Uint8Array(event.data as Uint8Array);
    cam.latestFrame = frame;
    cam.lastFrameAt = Date.now();
    cam.inflight = false;
    broadcastFrame(cam.receiverId, frame);
    if (cam.pending) {
      const next = cam.pending;
      cam.pending = null;
      cam.inflight = true;
      worker.send(next);
    }
  };

  worker.onclose = () => {
    cam.workerOpen = false;
    cam.inflight = false;
    if (cams.get(cam.receiverId) === cam && cam.sharing) {
      setTimeout(() => {
        if (cams.get(cam.receiverId) === cam && cam.sharing) openWorker(cam);
      }, 2000);
    }
    broadcastStatus(cam.receiverId);
  };

  worker.onerror = (err) => console.error("vision worker error", err);
}

function handleWorkerEvent(cam: Cam, raw: string): void {
  let event: { type?: string };
  try {
    event = JSON.parse(raw);
  } catch {
    return;
  }

  if (event.type === "fall") {
    const { incident, created } = createOpenIncident(cam.cameraId, cam.receiverId, cam.latestFrame);
    cam.fallActive = true;
    broadcast(cam.receiverId, JSON.stringify({ type: "fall", active: true, incidentId: incident.id }));
    if (created) {
      const receiver = userById(cam.receiverId);
      void notifyIncident(incident, receiver?.name ?? "Care Receiver").catch((err) =>
        console.error("telegram notify failed", err),
      );
    }
    broadcastStatus(cam.receiverId);
    return;
  }

  if (event.type === "recovered") {
    cam.fallActive = false;
    broadcast(cam.receiverId, JSON.stringify({ type: "fall", active: false }));
    broadcastStatus(cam.receiverId);
  }
}

export function startHealthMonitor(): void {
  setInterval(() => {
    for (const receiverId of cams.keys()) broadcastStatus(receiverId);
  }, 2000);
}
