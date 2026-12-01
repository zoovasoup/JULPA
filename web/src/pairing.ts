import { db, now } from "./db";
import type { User } from "./auth";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

function inviteCode(): string {
  let code = "";
  for (let i = 0; i < 8; i++) {
    code += CODE_ALPHABET[crypto.getRandomValues(new Uint8Array(1))[0] % CODE_ALPHABET.length];
  }
  return code;
}

export type Invite = {
  code: string;
  expiresAt: number;
};

export function createInvite(receiverId: string): Invite {
  let code = inviteCode();
  while (db.query("SELECT 1 FROM invites WHERE code = ?").get(code)) code = inviteCode();
  const expiresAt = now() + INVITE_TTL_MS;
  db.query("INSERT INTO invites (code, receiver_id, expires_at) VALUES (?, ?, ?)").run(
    code,
    receiverId,
    expiresAt,
  );
  return { code, expiresAt };
}

export function listInvites(receiverId: string): Invite[] {
  const rows = db
    .query(
      "SELECT code, expires_at AS expiresAt FROM invites WHERE receiver_id = ? AND used_by IS NULL AND expires_at > ? ORDER BY expires_at DESC",
    )
    .all(receiverId, now()) as Invite[];
  return rows;
}

export function redeemInvite(code: string, caregiverId: string): User {
  const invite = db
    .query("SELECT * FROM invites WHERE code = ?")
    .get(code.trim().toUpperCase()) as { receiver_id: string; expires_at: number; used_by: string | null } | null;
  if (!invite) throw new Error("Invalid invite code");
  if (invite.used_by) throw new Error("Invite code already used");
  if (invite.expires_at < now()) throw new Error("Invite code expired");
  if (invite.receiver_id === caregiverId) throw new Error("Cannot link to yourself");

  const tx = db.transaction(() => {
    db.query("UPDATE invites SET used_by = ?, used_at = ? WHERE code = ?").run(
      caregiverId,
      now(),
      code.trim().toUpperCase(),
    );
    db.query(
      "INSERT OR IGNORE INTO links (receiver_id, caregiver_id, created_at) VALUES (?, ?, ?)",
    ).run(invite.receiver_id, caregiverId, now());
  });
  tx();

  return db
    .query("SELECT id, role, name, email FROM users WHERE id = ?")
    .get(invite.receiver_id) as User;
}

export function caregiversOf(receiverId: string): User[] {
  return db
    .query(
      `SELECT u.id, u.role, u.name, u.email
       FROM links l JOIN users u ON u.id = l.caregiver_id
       WHERE l.receiver_id = ? ORDER BY u.name`,
    )
    .all(receiverId) as User[];
}

export function receiversOf(caregiverId: string): User[] {
  return db
    .query(
      `SELECT u.id, u.role, u.name, u.email
       FROM links l JOIN users u ON u.id = l.receiver_id
       WHERE l.caregiver_id = ? ORDER BY u.name`,
    )
    .all(caregiverId) as User[];
}

export function isLinked(receiverId: string, caregiverId: string): boolean {
  return !!db
    .query("SELECT 1 FROM links WHERE receiver_id = ? AND caregiver_id = ?")
    .get(receiverId, caregiverId);
}
