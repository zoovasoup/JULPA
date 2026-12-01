import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { db, newId, now, snapshotsDir } from "./db";

export type Incident = {
  id: string;
  cameraId: string;
  receiverId: string;
  startedAt: number;
  status: "open" | "acknowledged";
  acknowledgedBy: string | null;
  acknowledgedAt: number | null;
  note: string | null;
  snapshotPath: string | null;
  notifyCount: number;
  lastNotifiedAt: number | null;
};

type IncidentRow = {
  id: string;
  camera_id: string;
  receiver_id: string;
  started_at: number;
  status: "open" | "acknowledged";
  acknowledged_by: string | null;
  acknowledged_at: number | null;
  note: string | null;
  snapshot_path: string | null;
  notify_count: number;
  last_notified_at: number | null;
};

function toIncident(row: IncidentRow): Incident {
  return {
    id: row.id,
    cameraId: row.camera_id,
    receiverId: row.receiver_id,
    startedAt: row.started_at,
    status: row.status,
    acknowledgedBy: row.acknowledged_by,
    acknowledgedAt: row.acknowledged_at,
    note: row.note,
    snapshotPath: row.snapshot_path,
    notifyCount: row.notify_count,
    lastNotifiedAt: row.last_notified_at,
  };
}

export function openIncidentForCamera(cameraId: string): Incident | null {
  const row = db
    .query("SELECT * FROM incidents WHERE camera_id = ? AND status = 'open' ORDER BY started_at DESC LIMIT 1")
    .get(cameraId) as IncidentRow | null;
  return row ? toIncident(row) : null;
}

export function createOpenIncident(
  cameraId: string,
  receiverId: string,
  snapshot: Uint8Array | null,
): { incident: Incident; created: boolean } {
  const existing = openIncidentForCamera(cameraId);
  if (existing) return { incident: existing, created: false };

  const id = newId();
  const startedAt = now();
  let snapshotPath: string | null = null;
  if (snapshot && snapshot.length > 0) {
    snapshotPath = join(snapshotsDir, `${id}.jpg`);
    writeFileSync(snapshotPath, snapshot);
  }

  db.query(
    `INSERT INTO incidents
      (id, camera_id, receiver_id, started_at, status, snapshot_path, notify_count, last_notified_at)
     VALUES (?, ?, ?, ?, 'open', ?, 0, ?)`,
  ).run(id, cameraId, receiverId, startedAt, snapshotPath, startedAt);

  return {
    incident: {
      id,
      cameraId,
      receiverId,
      startedAt,
      status: "open",
      acknowledgedBy: null,
      acknowledgedAt: null,
      note: null,
      snapshotPath,
      notifyCount: 0,
      lastNotifiedAt: startedAt,
    },
    created: true,
  };
}

export function incidentById(id: string): Incident | null {
  const row = db.query("SELECT * FROM incidents WHERE id = ?").get(id) as IncidentRow | null;
  return row ? toIncident(row) : null;
}

export function incidentsOf(receiverId: string, limit = 50): Incident[] {
  const rows = db
    .query("SELECT * FROM incidents WHERE receiver_id = ? ORDER BY started_at DESC LIMIT ?")
    .all(receiverId, limit) as IncidentRow[];
  return rows.map(toIncident);
}

export function acknowledge(
  incidentId: string,
  caregiverId: string,
  note: string | null,
): Incident {
  const existing = incidentById(incidentId);
  if (!existing) throw new Error("Incident not found");
  if (existing.status === "acknowledged") return existing;

  db.query(
    "UPDATE incidents SET status = 'acknowledged', acknowledged_by = ?, acknowledged_at = ?, note = ? WHERE id = ? AND status = 'open'",
  ).run(caregiverId, now(), note, incidentId);
  return incidentById(incidentId)!;
}

export function markNotified(incidentId: string): void {
  db.query(
    "UPDATE incidents SET notify_count = notify_count + 1, last_notified_at = ? WHERE id = ?",
  ).run(now(), incidentId);
}

export function incidentsDueForEscalation(): Incident[] {
  const rows = db
    .query(
      `SELECT * FROM incidents
       WHERE status = 'open'
         AND notify_count < 3
         AND last_notified_at IS NOT NULL
         AND last_notified_at <= ?
       ORDER BY started_at`,
    )
    .all(now() - 60_000) as IncidentRow[];
  return rows.map(toIncident);
}
