import { describe, expect, test } from "bun:test";
import { handle } from "../src/routes";
import { cameraOfReceiver } from "../src/cameras";
import { createOpenIncident } from "../src/incidents";

let counter = 0;
const uniqueEmail = () => `user${process.pid}${counter++}@example.test`;

function request(path: string, init: RequestInit = {}): Promise<Response> {
  return handle(new Request(`http://panjul.test${path}`, init));
}

async function signup(role: "receiver" | "caregiver", name: string) {
  const res = await request("/api/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role, name, email: uniqueEmail(), password: "correct horse" }),
  });
  expect(res.status).toBe(201);
  const cookie = res.headers.getSetCookie()[0].split(";")[0];
  const body = (await res.json()) as { user: { id: string } };
  return { cookie, user: body.user };
}

describe("panjul api", () => {
  test("receiver invites caregiver, caregiver acknowledges an incident", async () => {
    const receiver = await signup("receiver", "Ibu Sari");
    const caregiver = await signup("caregiver", "Budi");

    const inviteRes = await request("/api/invites", {
      method: "POST",
      headers: { cookie: receiver.cookie },
    });
    expect(inviteRes.status).toBe(201);
    const { code } = (await inviteRes.json()) as { code: string };
    expect(code).toHaveLength(8);

    const accept = await request("/api/invites/accept", {
      method: "POST",
      headers: { cookie: caregiver.cookie, "content-type": "application/json" },
      body: JSON.stringify({ code }),
    });
    expect(accept.status).toBe(200);

    const me = await request("/api/me", { headers: { cookie: caregiver.cookie } });
    const meBody = (await me.json()) as { receivers: { id: string }[] };
    expect(meBody.receivers.map((r) => r.id)).toContain(receiver.user.id);

    const camera = cameraOfReceiver(receiver.user.id)!;
    const { incident } = createOpenIncident(camera.id, receiver.user.id, null);

    const list = await request(`/api/incidents?receiverId=${receiver.user.id}`, {
      headers: { cookie: caregiver.cookie },
    });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { incidents: { id: string; status: string }[] };
    expect(listBody.incidents[0]).toMatchObject({ id: incident.id, status: "open" });

    const ack = await request(`/api/incidents/${incident.id}/ack`, {
      method: "POST",
      headers: { cookie: caregiver.cookie, "content-type": "application/json" },
      body: JSON.stringify({ note: "Called, she is fine" }),
    });
    expect(ack.status).toBe(200);
    const ackBody = (await ack.json()) as {
      incident: { status: string; acknowledgedByName: string; note: string };
    };
    expect(ackBody.incident.status).toBe("acknowledged");
    expect(ackBody.incident.acknowledgedByName).toBe("Budi");
    expect(ackBody.incident.note).toBe("Called, she is fine");
  });

  test("unlinked caregiver cannot read or acknowledge incidents", async () => {
    const receiver = await signup("receiver", "Pak Joko");
    const stranger = await signup("caregiver", "Stranger");
    const camera = cameraOfReceiver(receiver.user.id)!;
    const { incident } = createOpenIncident(camera.id, receiver.user.id, null);

    const list = await request(`/api/incidents?receiverId=${receiver.user.id}`, {
      headers: { cookie: stranger.cookie },
    });
    expect(list.status).toBe(403);

    const ack = await request(`/api/incidents/${incident.id}/ack`, {
      method: "POST",
      headers: { cookie: stranger.cookie, "content-type": "application/json" },
      body: JSON.stringify({ note: "" }),
    });
    expect(ack.status).toBe(403);
  });

  test("receiver cannot acknowledge an incident", async () => {
    const receiver = await signup("receiver", "Ibu Ani");
    const camera = cameraOfReceiver(receiver.user.id)!;
    const { incident } = createOpenIncident(camera.id, receiver.user.id, null);

    const ack = await request(`/api/incidents/${incident.id}/ack`, {
      method: "POST",
      headers: { cookie: receiver.cookie, "content-type": "application/json" },
      body: JSON.stringify({ note: "" }),
    });
    expect(ack.status).toBe(403);
  });

  test("login rejects a wrong password", async () => {
    const email = uniqueEmail();
    const res = await request("/api/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role: "receiver", name: "Test", email, password: "correct horse" }),
    });
    expect(res.status).toBe(201);

    const wrong = await request("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "wrong password" }),
    });
    expect(wrong.status).toBe(401);
  });
});
