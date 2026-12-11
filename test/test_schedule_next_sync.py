#!/usr/bin/env python3
"""Hourly follow-up decisions for scripts/schedule_next_sync.py."""

from __future__ import annotations

import importlib.util
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "schedule_next_sync", ROOT / "scripts" / "schedule_next_sync.py"
)
schedule = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(schedule)


def at(hour, minute=0, second=0):
    return datetime(2026, 12, 11, hour, minute, second, tzinfo=timezone.utc)


class ScheduleNextTests(unittest.TestCase):
    def test_delay_fills_the_hour_and_does_not_go_negative(self):
        started = at(12, 5, 0)
        self.assertEqual(schedule.delay_seconds(started, at(12, 5, 30)), 3570)
        self.assertEqual(schedule.delay_seconds(started, started + timedelta(hours=1)), 0)
        self.assertEqual(schedule.delay_seconds(started, started + timedelta(hours=2)), 0)

    def test_a_run_younger_than_45_minutes_is_not_old_enough(self):
        started = at(12)
        self.assertFalse(schedule.old_enough(started, started + timedelta(minutes=44)))
        self.assertTrue(schedule.old_enough(started, started + timedelta(minutes=45)))

    def test_the_newest_open_run_owns_the_follow_up(self):
        self.assertTrue(schedule.follow_up_owner(10, []))
        self.assertTrue(schedule.follow_up_owner(10, [4, 10]))
        self.assertFalse(schedule.follow_up_owner(10, [10, 11]))

    def test_outside_actions_main_does_not_wait(self):
        import os

        env = {
            "GITHUB_RUN_ID": os.environ.pop("GITHUB_RUN_ID", None),
            "GITHUB_TOKEN": os.environ.pop("GITHUB_TOKEN", None),
        }
        try:
            self.assertEqual(schedule.main(), 0)
        finally:
            for key, value in env.items():
                if value is not None:
                    os.environ[key] = value


if __name__ == "__main__":
    unittest.main()
