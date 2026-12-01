import { randomBytes } from "node:crypto";
import { cfg } from "./config";
import { db, now } from "./db";
import { caregiversOf } from "./pairing";
import type { Incident } from "./incidents";
import { incidentsDueForEscalation, markNotified } from "./incidents";

const api = (method: string) => `https://api.telegram.org/bot${cfg.telegramToken}/${method}`;

export const telegramEnabled = () => cfg.telegramToken.length > 0;

let botUsername: string | null = null;
let botCheckedAt = 0;

export async function getBotUsername(): Promise<string | null> {
  if (!telegramEnabled()) return null;
  if (botUsername) return botUsername;
  if (Date.now() - botCheckedAt < 5 * 60 * 1000) return null;
  botCheckedAt = Date.now();
  try {
    const res = await fetch(api("getMe"), { signal: AbortSignal.timeout(3000) });
    const body = (await res.json()) as { ok: boolean; result?: { username: string } };
    botUsername = body.ok ? body.result!.username : null;
  } catch {
    botUsername = null;
  }
  return botUsername;
}

async function sendMessage(chatId: string, text: string): Promise<boolean> {
  if (!telegramEnabled()) {
    console.log(`[telegram disabled] would send to ${chatId}: ${text}`);
    return false;
  }
  const res = await fetch(api("sendMessage"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  if (!res.ok) console.error(`telegram send failed (${res.status})`);
  return res.ok;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString("en-GB", { timeZone: process.env.TZ ?? "Asia/Jakarta" });
}

function incidentText(incident: Incident, receiverName: string, escalation: boolean): string {
  const head = escalation ? "Still unacknowledged" : "Fall detected";
  return [
    `⚠️ ${head} — ${receiverName}`,
    `Time: ${formatTime(incident.startedAt)}`,
    `Acknowledge: ${cfg.publicUrl}/`,
  ].join("\n");
}

export async function notifyIncident(
  incident: Incident,
  receiverName: string,
  escalation = false,
): Promise<void> {
  const caregivers = caregiversOf(incident.receiverId);
  if (caregivers.length === 0) return;
  const chats = db
    .query(
      "SELECT chat_id AS chatId FROM telegram_links WHERE user_id IN (" +
        caregivers.map(() => "?").join(",") +
        ")",
    )
    .all(...caregivers.map((c) => c.id)) as { chatId: string }[];
  await Promise.all(
    chats.map((c) => sendMessage(c.chatId, incidentText(incident, receiverName, escalation))),
  );
}

export function linkToken(userId: string): string {
  const token = randomBytes(8).toString("hex");
  db.query("INSERT INTO telegram_tokens (token, user_id, expires_at) VALUES (?, ?, ?)").run(
    token,
    userId,
    now() + 15 * 60 * 1000,
  );
  return token;
}

export function telegramLinked(userId: string): boolean {
  return !!db.query("SELECT 1 FROM telegram_links WHERE user_id = ?").get(userId);
}

async function handleUpdate(update: {
  message?: { text?: string; chat?: { id: number } };
}): Promise<void> {
  const text = update.message?.text?.trim();
  const chatId = update.message?.chat?.id;
  if (!text || chatId === undefined) return;

  if (!text.startsWith("/start")) return;
  const token = text.split(/\s+/)[1];
  if (!token) {
    await sendMessage(String(chatId), "Open Panjul's caregiver dashboard and press Connect Telegram to get a link.");
    return;
  }

  const row = db.query("SELECT * FROM telegram_tokens WHERE token = ?").get(token) as
    | { user_id: string; expires_at: number }
    | null;
  if (!row || row.expires_at < now()) {
    await sendMessage(String(chatId), "This Telegram link has expired. Create a new one from the caregiver dashboard.");
    return;
  }

  db.query(
    "INSERT INTO telegram_links (user_id, chat_id, linked_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET chat_id = excluded.chat_id, linked_at = excluded.linked_at",
  ).run(row.user_id, String(chatId), now());
  db.query("DELETE FROM telegram_tokens WHERE token = ?").run(token);
  await sendMessage(String(chatId), "Connected. You will receive fall alerts here.");
}

export function startTelegramPolling(): void {
  if (!telegramEnabled()) {
    console.warn("TELEGRAM_BOT_TOKEN not set — Telegram linking and alerts are disabled");
    return;
  }
  let offset = 0;
  void (async () => {
    while (true) {
      try {
        const res = await fetch(api("getUpdates") + `?timeout=25&offset=${offset}`, {
          signal: AbortSignal.timeout(35_000),
        });
        const body = (await res.json()) as {
          ok: boolean;
          result?: { update_id: number; message?: { text?: string; chat?: { id: number } } }[];
        };
        if (!body.ok || !body.result) continue;
        for (const update of body.result) {
          offset = update.update_id + 1;
          await handleUpdate(update);
        }
      } catch (err) {
        console.error("telegram polling error", err);
        await Bun.sleep(5000);
      }
    }
  })();
}

export function startEscalation(): void {
  setInterval(() => {
    for (const incident of incidentsDueForEscalation()) {
      const receiver = db.query("SELECT name FROM users WHERE id = ?").get(incident.receiverId) as
        | { name: string }
        | null;
      if (!receiver) continue;
      markNotified(incident.id);
      void notifyIncident(incident, receiver.name, true);
    }
  }, 15_000);
}
