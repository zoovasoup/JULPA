import { cfg } from "./config";
import { sessionUser } from "./auth";
import { cameraOfReceiver } from "./cameras";
import { isLinked } from "./pairing";
import { handle } from "./routes";
import {
  addViewer,
  cameraFrame,
  removeViewer,
  startCamera,
  startHealthMonitor,
  stopCamera,
  type SocketData,
} from "./hub";
import { startEscalation, startTelegramPolling } from "./telegram";
import { readCookie, SESSION_COOKIE } from "./http";

export function createServer(port = cfg.port) {
  startTelegramPolling();
  startEscalation();
  startHealthMonitor();

  return Bun.serve<SocketData>({
    port,
    async fetch(req, server) {
      const url = new URL(req.url);

      if (url.pathname === "/ws/camera") {
        const user = sessionUser(readCookie(req, SESSION_COOKIE));
        if (!user || user.role !== "receiver")
          return new Response("Unauthorized", { status: 401 });
        const camera = cameraOfReceiver(user.id);
        if (!camera) return new Response("No camera", { status: 400 });

        const ok = server.upgrade(req, {
          data: { kind: "camera", userId: user.id, receiverId: user.id, cameraId: camera.id },
        });
        return ok ? undefined : new Response("Upgrade failed", { status: 400 });
      }

      if (url.pathname === "/ws/watch") {
        const user = sessionUser(readCookie(req, SESSION_COOKIE));
        if (!user) return new Response("Unauthorized", { status: 401 });

        const receiverId = url.searchParams.get("receiver") ?? "";
        const allowed =
          user.id === receiverId ||
          (user.role === "caregiver" && isLinked(receiverId, user.id));
        if (!allowed) return new Response("Forbidden", { status: 403 });

        const ok = server.upgrade(req, {
          data: { kind: "viewer", userId: user.id, receiverId },
        });
        return ok ? undefined : new Response("Upgrade failed", { status: 400 });
      }

      return handle(req);
    },
    websocket: {
      maxPayloadLength: 1_500_000,
      open(ws) {
        if (ws.data.kind === "viewer") addViewer(ws);
        else startCamera(ws);
      },
      message(ws, message) {
        if (ws.data.kind !== "camera") return;
        if (typeof message === "string") return;
        cameraFrame(ws, new Uint8Array(message));
      },
      close(ws) {
        if (ws.data.kind === "viewer") removeViewer(ws);
        else stopCamera(ws);
      },
    },
  });
}

if (import.meta.main) {
  const server = createServer();
  console.log(`panjul web listening on http://localhost:${server.port}`);
  process.on("SIGTERM", () => {
    server.stop(true);
    process.exit(0);
  });
}
