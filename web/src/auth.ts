import { randomBytes } from "node:crypto";
import { db, newId, now } from "./db";

export type Role = "receiver" | "caregiver";

export type User = {
  id: string;
  role: Role;
  name: string;
  email: string;
};

type UserRow = {
  id: string;
  role: Role;
  name: string;
  email: string;
  password_hash: string;
};

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex");
}

export async function createUser(
  role: Role,
  name: string,
  email: string,
  password: string,
): Promise<User> {
  const normalized = email.trim().toLowerCase();
  const existing = db.query("SELECT id FROM users WHERE email = ?").get(normalized);
  if (existing) throw new Error("Email already registered");

  const id = newId();
  const passwordHash = await Bun.password.hash(password, { algorithm: "argon2id" });
  db.query(
    "INSERT INTO users (id, role, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(id, role, name.trim(), normalized, passwordHash, now());
  return { id, role, name: name.trim(), email: normalized };
}

export async function verifyLogin(email: string, password: string): Promise<User | null> {
  const row = db
    .query("SELECT * FROM users WHERE email = ?")
    .get(email.trim().toLowerCase()) as UserRow | null;
  if (!row) return null;
  const ok = await Bun.password.verify(password, row.password_hash);
  if (!ok) return null;
  return { id: row.id, role: row.role, name: row.name, email: row.email };
}

export function createSession(userId: string): string {
  const token = randomBytes(32).toString("base64url");
  db.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(
    hashToken(token),
    userId,
    now() + SESSION_TTL_MS,
  );
  return token;
}

export function sessionUser(token: string | null): User | null {
  if (!token) return null;
  const row = db
    .query(
      `SELECT u.id, u.role, u.name, u.email
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(hashToken(token), now()) as User | null;
  return row;
}

export function deleteSession(token: string): void {
  db.query("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
}

export function userById(id: string): User | null {
  return db.query("SELECT id, role, name, email FROM users WHERE id = ?").get(id) as User | null;
}
