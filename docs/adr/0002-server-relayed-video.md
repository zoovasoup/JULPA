# Server-relayed video with a separate vision worker

Fall detection must run continuously, not only while a **Caregiver** has the dashboard open, and CCTV integration later feeds RTSP sources that no browser can read. Both force frames through a server-side pipeline. The system is therefore two services: a Bun web app (accounts, dashboards, WebSocket relay, incidents, Telegram) and a Python vision worker (MediaPipe pose, fall detection, annotation) in the same compose stack.

Frames are relayed browser → web → worker → web → **Caregiver**, held in memory only. Nothing is recorded; one **Snapshot** is written per **Incident**. WebRTC was rejected because it cannot feed always-on detection without a second frame path, and its TURN fallback relays video through a server anyway.

## Consequences

- The server sees live frames by design; the privacy promise is "no recording", not "no server video".
- A laptop webcam is just one **Camera** source. An RTSP adapter replaces the browser feed with a server-side capture on the same worker protocol.
- Multi-camera support needs one worker process per few cameras, since MediaPipe is CPU-bound; the protocol is already keyed by `cameraId`.
