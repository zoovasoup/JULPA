# Panjul

Remote care monitor for a household. A **Care Receiver** shares their laptop webcam from the browser; linked **Caregivers** watch live from their own laptops, receive a Telegram alert when a fall is detected, and acknowledge the resulting **Incident**.

Every v1 must-have is present: real-time fall detection, camera integration (laptop webcam now, RTSP adapter next), caregiver notification, incident dashboard, acknowledgement. Escalation re-notifies every 60 seconds, up to three times.

## How it works

```
Care Receiver browser (getUserMedia, ~10 fps JPEG)
        │ WebSocket
        ▼
Bun web app ── SQLite, sessions, incidents, Telegram, live relay
        │ WebSocket (local network)
        ▼
Python vision worker (MediaPipe pose + fall detection + annotation)
        │ annotated JPEG + fall/recovered events
        ▼
Caregiver browsers (live view, fall banner, acknowledge)
```

Frames live in memory only. One snapshot is stored per **Incident**. A camera is **Offline** after 5 seconds without frames. See `docs/adr/` and `GLOSSARY.md`.

## Run locally

Camera access requires a secure context: `http://localhost` works, a plain LAN IP does not.

```bash
cp .env.example .env          # optional; Telegram can stay empty
docker compose up --build
```

Open http://localhost:3000, create a **Care Receiver** account, press *Start sharing*, then in a second browser (or private window) create a **Caregiver** account, link it with the invite code, and watch.

Split development (vision needs Python 3.12 for MediaPipe):

```bash
docker compose up vision
cd web && bun install && bun run dev
```

## Telegram

1. Create a bot with [@BotFather](https://t.me/BotFather) and put its token in `TELEGRAM_BOT_TOKEN`.
2. Set `PUBLIC_URL` to the public HTTPS origin.
3. As a Caregiver, press *Connect Telegram* on the dashboard and open the deep link.

Without a token, alerts and linking are disabled and logged instead.

## Tests

```bash
cd web && bun test
python3 -m unittest discover -s vision/tests     # detector is pure Python
```

Accepted proof: synthetic landmark tracks trigger exactly one fall, recovery clears it, and the API enforces caregiver-only acknowledgement of linked incidents. Real falls are not staged.

## Deploy (Dokploy)

1. Create a Compose service pointing at this repository (`compose.yaml`).
2. Set `PUBLIC_URL`, `TELEGRAM_BOT_TOKEN`, and optionally `TZ`.
3. Attach the domain to the `web` service on port `3000`.
4. Keep the `panjul-data` volume — SQLite database and snapshots live there.

## Not built yet

RTSP/CCTV capture, incident history export, camera health alerts to caregivers, snapshot retention controls, multi-facility tenancy, recording.

Deploy on at least 2 GB RAM: MediaPipe plus JAX is the heavy part; frames are processed one at a time per camera.
