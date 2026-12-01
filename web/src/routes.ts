import { join } from "node:path";
import {
  createSession,
  createUser,
  deleteSession,
  sessionUser,
  userById,
  verifyLogin,
  type Role,
  type User,
} from "./auth";
import { cameraOfReceiver, ensureCamera } from "./cameras";
import { statusOf } from "./hub";
import {
  acknowledge,
  incidentById,
  incidentsOf,
  type Incident,
} from "./incidents";
import {
  caregiversOf,
  createInvite,
  isLinked,
  listInvites,
  receiversOf,
  redeemInvite,
} from "./pairing";
import { getBotUsername, linkToken, telegramLinked, telegramEnabled } from "./telegram";
import {
  HttpError,
  clearSessionCookie,
  json,
  jsonBody,
  readCookie,
  SESSION_COOKIE,
  sessionCookie,
  errorResponse,
} from "./http";

const publicDir = join(import.meta.dir, "..", "public");
const SESSION_MAX_AGE = 7 * 24 * 60 * 60;

export async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;

  try {
    if (path === "/api/signup" && req.method === "POST") return await signup(req);
    if (path === "/api/login" && req.method === "POST") return await login(req);
    if (path === "/api/logout" && req.method === "POST") return logout(req);
    if (path === "/api/health") return json({ ok: true });
    if (path.startsWith("/api/")) return await api(req, url);
    return await serveStatic(path);
  } catch (err) {
    return errorResponse(err);
  }
}

function currentUser(req: Request): User | null {
  return sessionUser(readCookie(req, SESSION_COOKIE));
}

function requireUser(req: Request): User {
  const user = currentUser(req);
  if (!user) throw new HttpError(401, "Sign in required");
  return user;
}

function requireRole(req: Request, role: Role): User {
  const user = requireUser(req);
  if (user.role !== role) throw new HttpError(403, "Wrong role for this action");
  return user;
}

function publicUser(user: User) {
  return { id: user.id, role: user.role, name: user.name, email: user.email };
}

function sessionResponse(data: unknown, token: string, status = 200): Response {
  const res = json(data, status);
  res.headers.append("Set-Cookie", sessionCookie(token, SESSION_MAX_AGE));
  return res;
}

async function signup(req: Request): Promise<Response> {
  const body = await jsonBody<{
    role?: string;
    name?: string;
    email?: string;
    password?: string;
  }>(req);

  const role = body.role === "receiver" || body.role === "caregiver" ? body.role : null;
  if (!role) throw new HttpError(400, "Role must be receiver or caregiver");

  const name = (body.name ?? "").trim();
  if (name.length < 1 || name.length > 60) throw new HttpError(400, "Name is required");

  const email = (body.email ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "Valid email required");

  const password = body.password ?? "";
  if (password.length < 8) throw new HttpError(400, "Password must be at least 8 characters");

  let user: User;
  try {
    user = await createUser(role, name, email, password);
  } catch (err) {
    if (err instanceof Error && err.message.includes("already registered"))
      throw new HttpError(409, "Email already registered");
    throw err;
  }

  if (role === "receiver") ensureCamera(user.id);

  const token = createSession(user.id);
  return sessionResponse({ user: publicUser(user) }, token, 201);
}

async function login(req: Request): Promise<Response> {
  const body = await jsonBody<{ email?: string; password?: string }>(req);
  const user = await verifyLogin(body.email ?? "", body.password ?? "");
  if (!user) throw new HttpError(401, "Wrong email or password");
  const token = createSession(user.id);
  return sessionResponse({ user: publicUser(user) }, token);
}

function logout(req: Request): Response {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) deleteSession(token);
  const res = json({ ok: true });
  res.headers.append("Set-Cookie", clearSessionCookie());
  return res;
}

async function api(req: Request, url: URL): Promise<Response> {
  const path = url.pathname;
  const method = req.method;

  if (path === "/api/me" && method === "GET") return me(req);

  if (path === "/api/invites" && method === "POST") {
    const receiver = requireRole(req, "receiver");
    return json(createInvite(receiver.id), 201);
  }

  if (path === "/api/invites" && method === "GET") {
    const receiver = requireRole(req, "receiver");
    return json({ invites: listInvites(receiver.id), caregivers: caregiversOf(receiver.id) });
  }

  if (path === "/api/invites/accept" && method === "POST") {
    const caregiver = requireRole(req, "caregiver");
    const body = await jsonBody<{ code?: string }>(req);
    if (!body.code) throw new HttpError(400, "Invite code required");
    try {
      const receiver = redeemInvite(body.code, caregiver.id);
      return json({ receiver: publicUser(receiver) });
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : "Invite failed");
    }
  }

  if (path === "/api/incidents" && method === "GET") {
    return listIncidents(req, url);
  }

  const ackMatch = path.match(/^\/api\/incidents\/([\w-]+)\/ack$/);
  if (ackMatch && method === "POST") return ackIncident(req, ackMatch[1]);

  const snapshotMatch = path.match(/^\/api\/incidents\/([\w-]+)\/snapshot$/);
  if (snapshotMatch && method === "GET") return snapshot(req, snapshotMatch[1]);

  if (path === "/api/telegram/token" && method === "POST") return telegramToken(req);

  throw new HttpError(404, "Unknown endpoint");
}

async function me(req: Request): Promise<Response> {
  const user = requireUser(req);

  if (user.role === "receiver") {
    const camera = ensureCamera(user.id);
    return json({
      user: publicUser(user),
      camera: { id: camera.id, name: camera.name },
      caregivers: caregiversOf(user.id).map(publicUser),
      invites: listInvites(user.id),
    });
  }

  const botUsername = telegramEnabled() ? await getBotUsername() : null;
  return json({
    user: publicUser(user),
    receivers: receiversOf(user.id).map((receiver) => {
      const camera = cameraOfReceiver(receiver.id);
      const status = statusOf(receiver.id);
      return {
        ...publicUser(receiver),
        online: status.online,
        sharing: status.sharing,
        fallActive: status.fallActive,
      };
    }),
    telegram: { linked: telegramLinked(user.id), botUsername },
  });
}

async function listIncidents(req: Request, url: URL): Promise<Response> {
  const user = requireUser(req);
  const receiverId =
    user.role === "receiver" ? user.id : (url.searchParams.get("receiverId") ?? "");
  if (!receiverId) throw new HttpError(400, "receiverId required");

  if (user.role === "caregiver" && !isLinked(receiverId, user.id))
    throw new HttpError(403, "Not linked to this Care Receiver");

  return json({ incidents: incidentsOf(receiverId).map(incidentDto) });
}

function incidentDto(incident: Incident) {
  const ack = incident.acknowledgedBy ? userById(incident.acknowledgedBy) : null;
  return {
    id: incident.id,
    startedAt: incident.startedAt,
    status: incident.status,
    acknowledgedAt: incident.acknowledgedAt,
    acknowledgedByName: ack?.name ?? null,
    note: incident.note,
    hasSnapshot: !!incident.snapshotPath,
  };
}

async function ackIncident(req: Request, incidentId: string): Promise<Response> {
  const caregiver = requireRole(req, "caregiver");
  const incident = incidentById(incidentId);
  if (!incident) throw new HttpError(404, "Incident not found");
  if (!isLinked(incident.receiverId, caregiver.id))
    throw new HttpError(403, "Not linked to this Care Receiver");

  const body = await jsonBody<{ note?: string }>(req).catch(() => ({ note: undefined }));
  const note = body.note?.trim().slice(0, 500) || null;
  return json({ incident: incidentDto(acknowledge(incidentId, caregiver.id, note)) });
}

async function snapshot(req: Request, incidentId: string): Promise<Response> {
  const user = requireUser(req);
  const incident = incidentById(incidentId);
  if (!incident) throw new HttpError(404, "Incident not found");
  if (user.role === "caregiver" && !isLinked(incident.receiverId, user.id))
    throw new HttpError(403, "Not linked to this Care Receiver");
  if (user.role === "receiver" && user.id !== incident.receiverId)
    throw new HttpError(403, "Not your Incident");
  if (!incident.snapshotPath) throw new HttpError(404, "No snapshot for this Incident");

  return new Response(Bun.file(incident.snapshotPath), {
    headers: { "cache-control": "private, max-age=3600" },
  });
}

async function telegramToken(req: Request): Promise<Response> {
  const user = requireRole(req, "caregiver");
  if (!telegramEnabled()) throw new HttpError(400, "Telegram is not configured on this server");

  const token = linkToken(user.id);
  const botUsername = await getBotUsername();
  return json({
    token,
    botUsername,
    deepLink: botUsername ? `https://t.me/${botUsername}?start=${token}` : null,
    linked: telegramLinked(user.id),
  });
}

async function serveStatic(path: string): Promise<Response> {
  const files: Record<string, string> = {
    "/": "index.html",
    "/index.html": "index.html",
    "/app.js": "app.js",
    "/style.css": "style.css",
    "/favicon.svg": "favicon.svg",
  };
  const name = files[path];
  if (!name) return new Response("Not found", { status: 404 });

  const file = Bun.file(join(publicDir, name));
  if (!(await file.exists())) return new Response("Not found", { status: 404 });
  return new Response(file, {
    headers: { "cache-control": "no-cache" },
  });
}
