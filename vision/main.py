"""Panjul vision worker.

Receives JPEG frames over WebSocket, runs MediaPipe pose + fall detection,
and returns an annotated JPEG followed by an edge event ("fall" / "recovered").
One worker connection per active Camera; state is per connection.
"""

from __future__ import annotations

import asyncio
import json
import os

import cv2
import mediapipe as mp
import numpy as np
from websockets.asyncio.server import ServerConnection, serve
from websockets.exceptions import ConnectionClosed

from detector import FallDetector

mp_drawing = mp.solutions.drawing_utils
mp_pose = mp.solutions.pose

PORT = int(os.environ.get("VISION_PORT", "8000"))
MIN_DETECTION_CONFIDENCE = float(os.environ.get("MIN_DETECTION_CONFIDENCE", "0.6"))
MIN_TRACKING_CONFIDENCE = float(os.environ.get("MIN_TRACKING_CONFIDENCE", "0.6"))


class Stream:
    def __init__(self) -> None:
        self.pose = mp_pose.Pose(
            min_detection_confidence=MIN_DETECTION_CONFIDENCE,
            min_tracking_confidence=MIN_TRACKING_CONFIDENCE,
        )
        self.detector = FallDetector()

    def close(self) -> None:
        self.pose.close()

    def process(self, frame: np.ndarray) -> tuple[np.ndarray, str | None]:
        height, width = frame.shape[:2]
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        rgb.flags.writeable = False
        results = self.pose.process(rgb)
        rgb.flags.writeable = True
        frame = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)

        event: str | None = None
        if results.pose_landmarks:
            landmarks = results.pose_landmarks.landmark
            event = self.detector.step(landmarks)
            mp_drawing.draw_landmarks(frame, results.pose_landmarks, mp_pose.POSE_CONNECTIONS)
        else:
            cv2.putText(
                frame,
                "No person detected",
                (16, 32),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.8,
                (0, 200, 255),
                2,
                cv2.LINE_AA,
            )

        if self.detector.active:
            cv2.rectangle(frame, (0, 0), (width - 1, height - 1), (0, 0, 255), 10)
            cv2.putText(
                frame,
                "FALL DETECTED",
                (16, 70),
                cv2.FONT_HERSHEY_SIMPLEX,
                1.0,
                (0, 0, 255),
                3,
                cv2.LINE_AA,
            )

        cv2.putText(
            frame,
            "Panjul",
            (16, height - 16),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.6,
            (255, 255, 255),
            2,
            cv2.LINE_AA,
        )
        return frame, event


async def handle(ws: ServerConnection) -> None:
    camera_id = "unknown"
    stream = Stream()
    try:
        async for message in ws:
            if isinstance(message, str):
                try:
                    data = json.loads(message)
                except json.JSONDecodeError:
                    continue
                if data.get("type") == "hello":
                    camera_id = str(data.get("cameraId", "unknown"))
                continue

            frame = cv2.imdecode(np.frombuffer(message, np.uint8), cv2.IMREAD_COLOR)
            if frame is None:
                continue

            annotated, event = stream.process(frame)
            ok, encoded = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 70])
            if not ok:
                continue

            # Frame first: the web app snapshots the latest frame when an event arrives.
            await ws.send(encoded.tobytes())
            if event == "fall":
                await ws.send(json.dumps({"type": "fall", "cameraId": camera_id}))
            elif event == "recovered":
                await ws.send(json.dumps({"type": "recovered", "cameraId": camera_id}))
    except ConnectionClosed:
        pass
    finally:
        stream.close()


async def main() -> None:
    async with serve(handle, "0.0.0.0", PORT, max_size=4 * 1024 * 1024):
        print(f"panjul vision worker listening on ws://0.0.0.0:{PORT}")
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
