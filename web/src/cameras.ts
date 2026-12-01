import { db, newId, now } from "./db";

export type Camera = {
  id: string;
  receiverId: string;
  name: string;
  source: string;
};

type CameraRow = {
  id: string;
  receiver_id: string;
  name: string;
  source: string;
};

const toCamera = (row: CameraRow): Camera => ({
  id: row.id,
  receiverId: row.receiver_id,
  name: row.name,
  source: row.source,
});

export function ensureCamera(receiverId: string): Camera {
  const existing = db.query("SELECT * FROM cameras WHERE receiver_id = ?").get(receiverId) as
    | CameraRow
    | null;
  if (existing) return toCamera(existing);

  const id = newId();
  db.query(
    "INSERT INTO cameras (id, receiver_id, name, source, created_at) VALUES (?, ?, ?, 'webcam', ?)",
  ).run(id, receiverId, "Laptop webcam", now());
  return { id, receiverId, name: "Laptop webcam", source: "webcam" };
}

export function cameraOfReceiver(receiverId: string): Camera | null {
  const row = db.query("SELECT * FROM cameras WHERE receiver_id = ?").get(receiverId) as
    | CameraRow
    | null;
  return row ? toCamera(row) : null;
}

export function cameraById(cameraId: string): Camera | null {
  const row = db.query("SELECT * FROM cameras WHERE id = ?").get(cameraId) as CameraRow | null;
  return row ? toCamera(row) : null;
}
