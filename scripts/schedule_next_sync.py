#!/usr/bin/env python3
"""Queue the next character sync about an hour after this run started.

GitHub's schedule event on this public repository starts a couple of times a
day, not every hour. A run that does start waits until an hour after it began,
then calls workflow_dispatch with the job's own token. That token is not
printed. Outside GitHub Actions the script exits without waiting.
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

INTERVAL_SECONDS = 60 * 60
MIN_AGE_SECONDS = 45 * 60
HEARTBEAT_SECONDS = 15 * 60
WORKFLOW_FILE = "sync-character.yml"
OPEN_STATUSES = {"queued", "in_progress", "waiting", "requested", "pending", "action_required"}


def log(message: str) -> None:
    print(message, flush=True)


def parse_github_time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def delay_seconds(started_at: datetime, now: datetime, interval: int = INTERVAL_SECONDS) -> int:
    remaining = interval - (now - started_at).total_seconds()
    if remaining <= 0:
        return 0
    return int(remaining + 0.999)


def old_enough(started_at: datetime, now: datetime, min_age: int = MIN_AGE_SECONDS) -> bool:
    return (now - started_at).total_seconds() >= min_age


def follow_up_owner(this_run_id: int, open_run_ids: list[int]) -> bool:
    """The newest open run queues the next check, so two runs cannot each start one."""
    if not open_run_ids:
        return True
    return this_run_id >= max(open_run_ids)


def _request(url: str, token: str, data: bytes | None = None) -> tuple[int, str]:
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "wow-forever-prebis-sync",
    }
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=45) as response:
            body = response.read().decode("utf-8", "replace")
            return response.status, body
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", "replace")
        if token:
            body = body.replace(token, "***")
        return exc.code, body[:500]


def sleep_for(seconds: int) -> None:
    remaining = seconds
    while remaining > 0:
        log(f"Next character check in {remaining}s.")
        chunk = min(remaining, HEARTBEAT_SECONDS)
        time.sleep(chunk)
        remaining -= chunk


def main() -> int:
    run_id = os.environ.get("GITHUB_RUN_ID", "").strip()
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    repo = os.environ.get("GITHUB_REPOSITORY", "").strip()
    ref = os.environ.get("GITHUB_REF_NAME", "").strip()
    api = os.environ.get("GITHUB_API_URL", "https://api.github.com").rstrip("/")
    if not run_id:
        log("Not in GitHub Actions; not scheduling a follow-up.")
        return 0
    if not token or not repo or not ref:
        log("GitHub Actions did not provide a token, repository, or ref. Not scheduling a follow-up.")
        return 1

    status, body = _request(f"{api}/repos/{repo}/actions/runs/{run_id}", token)
    if status != 200:
        log(f"Could not read this run ({status}). Not scheduling a follow-up.")
        return 1
    try:
        started_at = parse_github_time(json.loads(body)["run_started_at"])
    except (json.JSONDecodeError, KeyError, TypeError, ValueError):
        log("This run did not include a start time. Not scheduling a follow-up.")
        return 1

    now = datetime.now(timezone.utc)
    wait = delay_seconds(started_at, now)
    if wait:
        sleep_for(wait)

    now = datetime.now(timezone.utc)
    if not old_enough(started_at, now):
        log("This run is still under 45 minutes old. Refusing to queue another check.")
        return 1

    status, body = _request(
        f"{api}/repos/{repo}/actions/workflows/{WORKFLOW_FILE}/runs?per_page=20",
        token,
    )
    if status != 200:
        log(f"Could not list workflow runs ({status}). Not scheduling a follow-up.")
        return 1
    try:
        runs = json.loads(body).get("workflow_runs") or []
        open_ids = [
            int(run["id"])
            for run in runs
            if isinstance(run, dict) and run.get("status") in OPEN_STATUSES and run.get("id") is not None
        ]
    except (json.JSONDecodeError, TypeError, ValueError):
        log("Workflow run list was not readable. Not scheduling a follow-up.")
        return 1

    this_id = int(run_id)
    if not follow_up_owner(this_id, open_ids):
        log("A newer character sync is already open. Leaving the next check to it.")
        return 0

    status, body = _request(
        f"{api}/repos/{repo}/actions/workflows/{WORKFLOW_FILE}/dispatches",
        token,
        json.dumps({"ref": ref}).encode(),
    )
    if status != 204:
        log(f"Could not queue the next character sync ({status}).")
        return 1
    log(f"Queued the next character sync on {ref}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
