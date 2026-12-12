#!/usr/bin/env python3
"""Ticket planner. Status lives in plan/state.json."""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TICKETS = ROOT / "plan" / "tickets.json"
STATE = ROOT / "plan" / "state.json"


def load() -> tuple[list[dict], dict]:
    tickets = json.loads(TICKETS.read_text(encoding="utf-8"))
    state = json.loads(STATE.read_text(encoding="utf-8"))
    return tickets, state


def save(state: dict) -> None:
    state["updated"] = datetime.now(timezone.utc).isoformat()
    STATE.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")


def by_id(tickets: list[dict]) -> dict[str, dict]:
    return {t["id"]: t for t in tickets}


def deps_done(ticket: dict, state: dict) -> bool:
    for dep in ticket["depends_on"]:
        st = state["tickets"].get(dep, {}).get("status")
        if st != "done":
            return False
    return True


def eligible(tickets: list[dict], state: dict) -> list[dict]:
    out = []
    for t in tickets:
        st = state["tickets"][t["id"]]["status"]
        if st in {"done", "blocked", "in_progress"}:
            continue
        if deps_done(t, state):
            out.append(t)
    out.sort(key=lambda t: (t["phase"], t["priority"], t["id"]))
    return out


def cmd_check(_: argparse.Namespace) -> int:
    tickets, state = load()
    ids = [t["id"] for t in tickets]
    errors = []
    if len(ids) != len(set(ids)):
        errors.append("duplicate ticket ids")
    known = set(ids)
    for t in tickets:
        for d in t["depends_on"]:
            if d not in known:
                errors.append(f"{t['id']} depends on unknown {d}")
        if t["id"] not in state["tickets"]:
            errors.append(f"state missing {t['id']}")
    extra = set(state["tickets"]) - known
    if extra:
        errors.append(f"state extra {sorted(extra)}")
    if errors:
        print("CHECK FAIL")
        for e in errors:
            print(" -", e)
        return 1
    counts: dict[str, int] = {}
    for rec in state["tickets"].values():
        counts[rec["status"]] = counts.get(rec["status"], 0) + 1
    print("CHECK OK", json.dumps(counts, sort_keys=True))
    return 0


def cmd_next(_: argparse.Namespace) -> int:
    tickets, state = load()
    ready = eligible(tickets, state)
    if not ready:
        print("NONE")
        return 0
    t = ready[0]
    print(json.dumps({"id": t["id"], "title": t["title"], "depends_on": t["depends_on"], "phase": t["phase"]}, indent=2))
    return 0


def cmd_list(args: argparse.Namespace) -> int:
    tickets, state = load()
    for t in tickets:
        if args.phase and t["phase"] != args.phase:
            continue
        rec = state["tickets"][t["id"]]
        print(f"{t['id']}\t{rec['status']}\tP{t['phase']}\t{t['title']}")
    return 0


def cmd_set(args: argparse.Namespace) -> int:
    tickets, state = load()
    ids = by_id(tickets)
    if args.id not in ids:
        print("unknown ticket", args.id, file=sys.stderr)
        return 1
    rec = state["tickets"][args.id]
    rec["status"] = args.status
    if args.note:
        rec["notes"] = args.note
    if args.reason:
        rec["blocked_reason"] = args.reason
    if args.evidence:
        rec["evidence"] = list(dict.fromkeys(rec.get("evidence", []) + args.evidence))
    save(state)
    print(args.id, rec["status"])
    return 0


def main() -> int:
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check")
    sub.add_parser("next")
    lp = sub.add_parser("list")
    lp.add_argument("--phase", type=int)
    sp = sub.add_parser("set")
    sp.add_argument("id")
    sp.add_argument("status", choices=["todo", "in_progress", "done", "blocked"])
    sp.add_argument("--note")
    sp.add_argument("--reason")
    sp.add_argument("--evidence", nargs="*")
    args = p.parse_args()
    return {"check": cmd_check, "next": cmd_next, "list": cmd_list, "set": cmd_set}[args.cmd](args)


if __name__ == "__main__":
    raise SystemExit(main())
