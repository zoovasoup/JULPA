export const cfg = {
  port: Number(process.env.PORT ?? 3000),
  dataDir: process.env.DATA_DIR ?? "./data",
  visionUrl: process.env.VISION_WS_URL ?? "ws://127.0.0.1:8000/ws",
  telegramToken: process.env.TELEGRAM_BOT_TOKEN ?? "",
  publicUrl: process.env.PUBLIC_URL ?? "http://localhost:3000",
  secureCookies: process.env.NODE_ENV === "production",
};
