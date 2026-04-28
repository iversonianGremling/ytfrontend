#!/usr/bin/env python3
"""
Enrich ytfrontend DB metadata.

Strategy:
  - Thumbnails for videos:   set directly from predictable YouTube CDN URL — zero API calls
  - Titles for playlists:    query Invidious (rate-limited, only where title == video_id)
  - Channel thumbnails:      query Invidious (rate-limited, one per missing channel)

Usage:
  python3 enrich_metadata.py [--workers N] [--rps N] [--only thumbnails|titles|channels] [--dry-run]

Defaults: 2 workers, 1 request/sec/worker (≈ 2 req/s total). Safe for personal Invidious.
"""

import argparse
import os
import sqlite3
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests

DB_PATH = os.getenv("DB_PATH", "/opt/ytfrontend/data/ytfrontend.db")
INVIDIOUS_URL = os.getenv("INVIDIOUS_URL", "http://192.168.1.173:3000")

session = requests.Session()
session.headers["User-Agent"] = "ytfrontend-enricher/1.0"


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def yt_thumbnail(video_id: str) -> str:
    """YouTube CDN thumbnail — no API call, always works for existing videos."""
    return f"https://i.ytimg.com/vi/{video_id}/mqdefault.jpg"


def fetch_video_title(video_id: str, delay: float) -> dict | None:
    """Fetch title (and other fields) from Invidious. Rate-limited by delay."""
    time.sleep(delay)
    try:
        r = session.get(
            f"{INVIDIOUS_URL}/api/v1/videos/{video_id}",
            params={"fields": "title,lengthSeconds,author,authorId"},
            timeout=10,
        )
        if r.status_code != 200:
            return None
        d = r.json()
        return {
            "title": d.get("title", ""),
            "duration": d.get("lengthSeconds"),
            "author": d.get("author", ""),
            "author_id": d.get("authorId", ""),
        }
    except Exception:
        return None


def fetch_channel_thumb(channel_id: str, delay: float) -> str:
    """Fetch channel avatar from Invidious. Rate-limited by delay."""
    time.sleep(delay)
    try:
        r = session.get(
            f"{INVIDIOUS_URL}/api/v1/channels/{channel_id}",
            params={"fields": "authorThumbnails"},
            timeout=10,
        )
        if r.status_code != 200:
            return ""
        d = r.json()
        thumbs = d.get("authorThumbnails", [])
        # Pick largest available
        if thumbs:
            return thumbs[-1].get("url", "")
        return ""
    except Exception:
        return ""


# ---------------------------------------------------------------------------
# Step 1: Set video thumbnails via CDN URL (no API calls)
# ---------------------------------------------------------------------------
def fill_video_thumbnails(conn, dry_run: bool):
    pl_rows = conn.execute(
        "SELECT id, video_id FROM playlist_videos WHERE thumbnail IS NULL OR thumbnail = ''"
    ).fetchall()
    hist_rows = conn.execute(
        "SELECT video_id FROM watch_history WHERE thumbnail IS NULL OR thumbnail = ''"
    ).fetchall()

    print(f"  [thumbnails] {len(pl_rows)} playlist videos, {len(hist_rows)} history entries need thumbnails")

    if not dry_run:
        for row in pl_rows:
            conn.execute(
                "UPDATE playlist_videos SET thumbnail=? WHERE id=?",
                (yt_thumbnail(row["video_id"]), row["id"])
            )
        for row in hist_rows:
            conn.execute(
                "UPDATE watch_history SET thumbnail=? WHERE video_id=?",
                (yt_thumbnail(row["video_id"]), row["video_id"])
            )
        conn.commit()
        print(f"  [thumbnails] done — no API calls used")
    else:
        print(f"  [thumbnails] (dry run) would set {len(pl_rows) + len(hist_rows)} thumbnails")


# ---------------------------------------------------------------------------
# Step 2: Fetch titles for playlist videos where title == video_id
# ---------------------------------------------------------------------------
def fill_playlist_titles(conn, workers: int, delay: float, dry_run: bool):
    rows = conn.execute(
        "SELECT id, video_id FROM playlist_videos WHERE title = video_id ORDER BY id"
    ).fetchall()

    if not rows:
        print("  [titles] all playlist videos already have titles")
        return

    print(f"  [titles] {len(rows)} playlist videos need titles ({workers} workers, {delay:.2f}s delay each)")
    if not dry_run:
        est = len(rows) * delay / workers
        print(f"  [titles] estimated time: ~{est/60:.1f} min")

    updated = failed = 0
    start = time.time()

    def process(row):
        meta = fetch_video_title(row["video_id"], delay)
        return row["id"], row["video_id"], meta

    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(process, row) for row in rows]
        for i, future in enumerate(as_completed(futures), 1):
            row_id, video_id, meta = future.result()
            if meta and meta["title"]:
                if not dry_run:
                    conn.execute(
                        "UPDATE playlist_videos SET title=?, duration=?, author=?, author_id=? WHERE id=?",
                        (meta["title"], meta["duration"], meta["author"], meta["author_id"], row_id)
                    )
                updated += 1
            else:
                failed += 1

            if i % 100 == 0:
                if not dry_run:
                    conn.commit()
                elapsed = time.time() - start
                rate = i / elapsed
                remaining = (len(rows) - i) / rate if rate > 0 else 0
                print(f"    {i}/{len(rows)} — {rate:.1f}/s — ~{remaining/60:.1f}min remaining")

    if not dry_run:
        conn.commit()

    elapsed = time.time() - start
    print(f"  [titles] updated={updated} failed={failed} in {elapsed/60:.1f}min")


# ---------------------------------------------------------------------------
# Step 3: Fetch channel thumbnails for subscriptions
# ---------------------------------------------------------------------------
def fill_channel_thumbnails(conn, workers: int, delay: float, dry_run: bool):
    rows = conn.execute(
        "SELECT channel_id, channel_name FROM subscriptions WHERE thumbnail IS NULL OR thumbnail = '' ORDER BY channel_name"
    ).fetchall()

    if not rows:
        print("  [channels] all subscriptions already have thumbnails")
        return

    print(f"  [channels] {len(rows)} channels need thumbnails ({workers} workers, {delay:.2f}s delay each)")
    if not dry_run:
        est = len(rows) * delay / workers
        print(f"  [channels] estimated time: ~{est/60:.1f} min")

    updated = failed = 0
    start = time.time()

    def process(row):
        thumb = fetch_channel_thumb(row["channel_id"], delay)
        return row["channel_id"], thumb

    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(process, row) for row in rows]
        for i, future in enumerate(as_completed(futures), 1):
            channel_id, thumb = future.result()
            if thumb:
                if not dry_run:
                    conn.execute(
                        "UPDATE subscriptions SET thumbnail=? WHERE channel_id=?",
                        (thumb, channel_id)
                    )
                updated += 1
            else:
                failed += 1

            if i % 50 == 0:
                if not dry_run:
                    conn.commit()
                elapsed = time.time() - start
                rate = i / elapsed
                remaining = (len(rows) - i) / rate if rate > 0 else 0
                print(f"    {i}/{len(rows)} — {rate:.1f}/s — ~{remaining/60:.1f}min remaining")

    if not dry_run:
        conn.commit()

    elapsed = time.time() - start
    print(f"  [channels] updated={updated} failed={failed} in {elapsed/60:.1f}min")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main():
    parser = argparse.ArgumentParser(description="Enrich ytfrontend DB metadata")
    parser.add_argument("--workers", type=int, default=2,
                        help="Concurrent Invidious requests (default: 2, be gentle)")
    parser.add_argument("--delay", type=float, default=0.5,
                        help="Seconds to sleep per request/worker (default: 0.5 → ~4 req/s total)")
    parser.add_argument("--only", choices=["thumbnails", "titles", "channels"],
                        help="Run only one step")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    print(f"DB path   : {DB_PATH}")
    print(f"Invidious : {INVIDIOUS_URL}")
    print(f"Workers   : {args.workers}")
    print(f"Delay     : {args.delay}s/req")
    print(f"Dry run   : {args.dry_run}")
    print()

    conn = get_db()
    only = args.only

    if only in (None, "thumbnails"):
        fill_video_thumbnails(conn, args.dry_run)
        print()

    if only in (None, "titles"):
        fill_playlist_titles(conn, args.workers, args.delay, args.dry_run)
        print()

    if only in (None, "channels"):
        fill_channel_thumbnails(conn, args.workers, args.delay, args.dry_run)
        print()

    conn.close()
    print("Done.")


if __name__ == "__main__":
    main()
