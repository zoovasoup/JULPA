import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from detector import FallDetector


class Point:
    def __init__(self, x: float, y: float) -> None:
        self.x = x
        self.y = y


def pose(nose_y: float, shoulder_y: float | None = None, hip_y: float | None = None) -> list[Point]:
    """33 MediaPipe-sized landmarks with the five points the detector reads."""
    shoulder_y = shoulder_y if shoulder_y is not None else nose_y + 0.12
    hip_y = hip_y if hip_y is not None else nose_y + 0.35
    points = [Point(0.5, nose_y) for _ in range(33)]
    points[11] = Point(0.42, shoulder_y)
    points[12] = Point(0.58, shoulder_y)
    points[23] = Point(0.44, hip_y)
    points[24] = Point(0.56, hip_y)
    return points


class FallDetectorTest(unittest.TestCase):
    def test_standing_still_does_not_trigger(self) -> None:
        detector = FallDetector()
        events = [detector.step(pose(0.2), now=t / 10) for t in range(20)]
        self.assertEqual([event for event in events if event], [])
        self.assertFalse(detector.active)

    def test_fast_descent_to_ground_emits_fall_once(self) -> None:
        detector = FallDetector()
        detector.step(pose(0.20), now=0.0)
        detector.step(pose(0.20), now=0.1)
        detector.step(pose(0.30), now=0.2)
        self.assertEqual(detector.step(pose(0.80), now=0.3), "fall")
        self.assertEqual(detector.step(pose(0.85), now=0.4), None)
        self.assertEqual(detector.step(pose(0.85), now=0.5), None)
        self.assertTrue(detector.active)

    def test_lying_horizontal_emits_fall(self) -> None:
        detector = FallDetector()
        events = [detector.step(pose(0.5, shoulder_y=0.5, hip_y=0.52), now=t / 10) for t in range(6)]
        self.assertEqual(events.count("fall"), 1)

    def test_recovery_after_three_seconds_upright(self) -> None:
        detector = FallDetector()
        detector.step(pose(0.20), now=0.0)
        detector.step(pose(0.20), now=0.1)
        detector.step(pose(0.30), now=0.2)
        self.assertEqual(detector.step(pose(0.80), now=0.3), "fall")

        self.assertEqual(detector.step(pose(0.20, hip_y=0.65), now=3.5), "recovered")
        self.assertFalse(detector.active)


if __name__ == "__main__":
    unittest.main()
