"""Fall detection on MediaPipe pose landmarks.

Ported from the reference project's FallDetector (app.py). Kept free of
MediaPipe/cv2 imports so the state machine can be tested with synthetic
landmarks.

Returns an edge event per stream: "fall" when a fall episode starts and
"recovered" when the person is upright again.
"""

from __future__ import annotations

import time
from typing import Protocol, Sequence


class Landmark(Protocol):
    x: float
    y: float


NOSE = 0
LEFT_SHOULDER = 11
RIGHT_SHOULDER = 12
LEFT_HIP = 23
RIGHT_HIP = 24


class FallDetector:
    def __init__(self) -> None:
        self.positions: list[tuple[float, float]] = []
        self.velocities: list[float] = []
        self.accelerations: list[float] = []
        self.max_history = 10

        self.fall_threshold_velocity = -2.0  # normalized height per second
        self.fall_threshold_acceleration = -15.0  # normalized height per second^2
        self.ground_proximity_threshold = 0.3  # relative to frame height
        self.recovery_time = 3.0

        self.active = False
        self.started_at: float | None = None

    def step(self, landmarks: Sequence[Landmark] | None, now: float | None = None) -> str | None:
        if not landmarks:
            return None
        t = time.monotonic() if now is None else now

        try:
            nose = landmarks[NOSE]
            left_shoulder = landmarks[LEFT_SHOULDER]
            right_shoulder = landmarks[RIGHT_SHOULDER]
            left_hip = landmarks[LEFT_HIP]
            right_hip = landmarks[RIGHT_HIP]
        except IndexError:
            return None

        com_y = (nose.y + left_shoulder.y + right_shoulder.y + left_hip.y + right_hip.y) / 5.0
        hip_y = (left_hip.y + right_hip.y) / 2.0
        head_to_hip = abs(nose.y - hip_y)
        horizontal_orientation = head_to_hip < 0.3

        previous = self.positions[-1] if self.positions else None
        self.positions.append((com_y, t))
        if len(self.positions) > self.max_history:
            self.positions.pop(0)

        event: str | None = None

        if len(self.positions) >= 3 and previous is not None:
            dt = t - previous[1]
            if dt > 0:
                velocity = (com_y - previous[0]) / dt
                self.velocities.append(velocity)
                if len(self.velocities) > self.max_history:
                    self.velocities.pop(0)

                if len(self.velocities) >= 2:
                    acceleration = (velocity - self.velocities[-2]) / dt
                    self.accelerations.append(acceleration)
                    if len(self.accelerations) > self.max_history:
                        self.accelerations.pop(0)

                    rapid_descent = velocity > abs(self.fall_threshold_velocity)
                    near_ground = com_y > (1.0 - self.ground_proximity_threshold)
                    sudden_impact = acceleration > abs(self.fall_threshold_acceleration)

                    if (rapid_descent and near_ground) or horizontal_orientation or sudden_impact:
                        if not self.active:
                            self.active = True
                            self.started_at = t
                            event = "fall"

        if self.active and self.started_at is not None:
            if t - self.started_at > self.recovery_time:
                if head_to_hip > 0.4 and com_y < 0.7:
                    self.active = False
                    self.started_at = None
                    event = "recovered"

        return event
