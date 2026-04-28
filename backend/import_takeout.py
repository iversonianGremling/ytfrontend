#!/usr/bin/env python3
"""
Google Takeout → ytfrontend SQLite importer.

Usage:
  python3 import_takeout.py <takeout_dir> [--fetch-metadata] [--dry-run] [--only ...]

  <takeout_dir>  Path to "Takeout/YouTube and YouTube Music" folder (or any parent).

Imports:
  - subscriptions  from subscriptions/subscriptions.csv
  - playlists      from playlists/*-videos.csv
  - watch history  from history/watch-history.html (or .json)
"""

import argparse
import csv
import json
import os
import re
import sqlite3
import sys
import time
from datetime import datetime, timezone
from html import unescape
from pathlib import Path
from urllib.parse import urlparse, parse_qs

DB_PATH = os.getenv("DB_PATH", "/opt/ytfrontend/data/ytfrontend.db")
INVIDIOUS_URL = os.getenv("INVIDIOUS_URL", "http://192.168.1.173:3000")


# ---------------------------------------------------------------------------
# DB
# ---------------------------------------------------------------------------
def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db(conn):
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS subscriptions (
            channel_id TEXT PRIMARY KEY,
            channel_name TEXT NOT NULL,
            thumbnail TEXT,
            added_at REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS playlists (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            description TEXT DEFAULT '',
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS playlist_videos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
            video_id TEXT NOT NULL,
            title TEXT NOT NULL,
            thumbnail TEXT,
            duration INTEGER,
            author TEXT,
            author_id TEXT,
            position INTEGER NOT NULL,
            added_at REAL NOT NULL,
            UNIQUE(playlist_id, video_id)
        );
        CREATE TABLE IF NOT EXISTS watch_history (
            video_id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            thumbnail TEXT,
            duration INTEGER,
            author TEXT,
            author_id TEXT,
            watched_at REAL NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_history_watched ON watch_history(watched_at DESC);
        CREATE INDEX IF NOT EXISTS idx_pv_playlist ON playlist_videos(playlist_id, position);
    """)
    conn.commit()


# ---------------------------------------------------------------------------
# Invidious metadata
# ---------------------------------------------------------------------------
def fetch_video_meta(video_id):
    try:
        import urllib.request
        url = f"{INVIDIOUS_URL}/api/v1/videos/{video_id}?fields=title,videoThumbnails,lengthSeconds,author,authorId"
        with urllib.request.urlopen(url, timeout=8) as r:
            d = json.loads(r.read())
        thumb = ""
        for t in d.get("videoThumbnails", []):
            if t.get("quality") in ("medium", "default"):
                thumb = t.get("url", "")
                break
        if not thumb and d.get("videoThumbnails"):
            thumb = d["videoThumbnails"][0].get("url", "")
        return d.get("title", ""), thumb, d.get("lengthSeconds"), d.get("author", ""), d.get("authorId", "")
    except Exception:
        return None


def fetch_channel_thumb(channel_id):
    try:
        import urllib.request
        url = f"{INVIDIOUS_URL}/api/v1/channels/{channel_id}?fields=authorThumbnails"
        with urllib.request.urlopen(url, timeout=8) as r:
            d = json.loads(r.read())
        thumbs = d.get("authorThumbnails", [])
        return thumbs[-1].get("url", "") if thumbs else ""
    except Exception:
        return ""


# ---------------------------------------------------------------------------
# File finders
# ---------------------------------------------------------------------------
def find_file(root: Path, *patterns):
    for pat in patterns:
        for p in root.rglob(pat):
            return p
    return None


def find_dir(root: Path, *names):
    for name in names:
        for p in root.rglob("*"):
            if p.is_dir() and p.name.lower() == name.lower():
                return p
    return None


# ---------------------------------------------------------------------------
# Parse timestamp strings
# ---------------------------------------------------------------------------
MONTHS = {"jan":1,"feb":2,"mar":3,"apr":4,"may":5,"jun":6,
          "jul":7,"aug":8,"sep":9,"oct":10,"nov":11,"dec":12}

def parse_timestamp(s: str) -> float:
    """Parse various date strings to Unix timestamp. Returns time.time() on failure."""
    s = s.strip()
    # ISO format: 2026-03-26T07:28:49+00:00 or Z suffix
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    except Exception:
        pass
    # "Mar 27, 2026, 1:41:39 AM CET" → strip timezone name at end
    try:
        clean = re.sub(r'\s+[A-Z]{2,5}$', '', s)  # strip TZ abbreviation
        # Try multiple formats
        for fmt in ("%b %d, %Y, %I:%M:%S %p", "%b %d, %Y, %H:%M:%S",
                    "%B %d, %Y, %I:%M:%S %p", "%B %d, %Y"):
            try:
                return datetime.strptime(clean, fmt).replace(tzinfo=timezone.utc).timestamp()
            except Exception:
                pass
    except Exception:
        pass
    return time.time()


# ---------------------------------------------------------------------------
# Import subscriptions
# ---------------------------------------------------------------------------
def import_subscriptions(conn, root: Path, fetch_meta: bool, dry_run: bool):
    csv_path = find_file(root, "subscriptions.csv")
    if not csv_path:
        print("  [subscriptions] subscriptions.csv not found — skipping")
        return 0

    print(f"  [subscriptions] {csv_path}")
    now = time.time()
    added = skipped = 0

    with open(csv_path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        rows = list(reader)

    print(f"  [subscriptions] {len(rows)} entries found")

    for row in rows:
        channel_id = (row.get("Channel Id") or row.get("channel_id") or "").strip()
        channel_name = (row.get("Channel Title") or row.get("Channel title") or
                        row.get("channel_name") or "").strip()
        if not channel_id or not channel_name:
            skipped += 1
            continue

        existing = conn.execute("SELECT 1 FROM subscriptions WHERE channel_id=?", (channel_id,)).fetchone()
        if existing:
            skipped += 1
            continue

        thumbnail = fetch_channel_thumb(channel_id) if fetch_meta else ""

        if not dry_run:
            conn.execute(
                "INSERT OR IGNORE INTO subscriptions (channel_id, channel_name, thumbnail, added_at) VALUES (?,?,?,?)",
                (channel_id, channel_name, thumbnail, now)
            )
        added += 1

    if not dry_run:
        conn.commit()

    print(f"  [subscriptions] added={added} skipped={skipped}")
    return added


# ---------------------------------------------------------------------------
# Import playlists
# ---------------------------------------------------------------------------
def playlist_title_from_filename(stem: str) -> str:
    """'2watch-videos' -> '2watch', 'Watch later-videos' -> 'Watch later'"""
    title = re.sub(r'-videos$', '', stem, flags=re.IGNORECASE).strip()
    return title


def load_playlist_metadata(root: Path) -> dict:
    metadata_path = find_file(root, "playlists.csv")
    metadata = {}
    if not metadata_path:
        return metadata

    with open(metadata_path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            title = (
                row.get("Playlist Title (Original)")
                or row.get("Playlist Title")
                or row.get("playlist_title")
                or ""
            ).strip()
            if not title:
                continue
            metadata[title] = row
    return metadata


def ensure_playlist_sync_schema(conn):
    cols = {row[1] for row in conn.execute("PRAGMA table_info(playlists)").fetchall()}
    if "source_playlist_id" not in cols:
        conn.execute("ALTER TABLE playlists ADD COLUMN source_playlist_id TEXT")
    if "source_updated_at" not in cols:
        conn.execute("ALTER TABLE playlists ADD COLUMN source_updated_at REAL")
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_playlists_source_playlist_id "
        "ON playlists(source_playlist_id) WHERE source_playlist_id IS NOT NULL"
    )

    playlist_video_cols = {row[1] for row in conn.execute("PRAGMA table_info(playlist_videos)").fetchall()}
    if "source_managed" not in playlist_video_cols:
        conn.execute("ALTER TABLE playlist_videos ADD COLUMN source_managed INTEGER NOT NULL DEFAULT 0")

    conn.execute("""
        CREATE TABLE IF NOT EXISTS playlist_video_overrides (
            playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
            video_id TEXT NOT NULL,
            is_deleted INTEGER NOT NULL DEFAULT 1,
            updated_at REAL NOT NULL,
            PRIMARY KEY (playlist_id, video_id)
        )
    """)

    conn.execute("""
        UPDATE playlist_videos
        SET source_managed = 1
        WHERE source_managed = 0
          AND EXISTS (
              SELECT 1
              FROM playlists p
              WHERE p.id = playlist_videos.playlist_id
                AND (p.source_playlist_id IS NOT NULL OR p.source_updated_at IS NOT NULL)
                AND COALESCE(playlist_videos.added_at, 0) <= COALESCE(p.source_updated_at, p.updated_at, 0) + 1
          )
    """)
    conn.commit()


def _playlist_meta_times(meta: dict | None, fallback_now: float) -> tuple[float, float | None]:
    created_at = fallback_now
    source_updated_at = None
    if meta:
        created_raw = (meta.get("Playlist Create Timestamp") or "").strip()
        updated_raw = (meta.get("Playlist Update Timestamp") or "").strip()
        if created_raw:
            created_at = parse_timestamp(created_raw)
        if updated_raw:
            source_updated_at = parse_timestamp(updated_raw)
    return created_at, source_updated_at


def _playlist_source_snapshot_at(csv_path: Path, source_updated_at: float | None) -> float:
    # Some playlists in Takeout do not carry update metadata. Falling back to the
    # CSV mtime gives us a stable source version so repeated imports do not
    # clobber local edits with the exact same snapshot forever.
    if source_updated_at is not None:
        return source_updated_at
    return csv_path.stat().st_mtime


def import_playlists(conn, root: Path, fetch_meta: bool, dry_run: bool):
    ensure_playlist_sync_schema(conn)
    playlists_dir = find_dir(root, "playlists")
    if not playlists_dir:
        print("  [playlists] playlists/ directory not found - skipping")
        return 0

    playlist_meta = load_playlist_metadata(root)
    csv_files = [p for p in playlists_dir.glob("*.csv") if p.name.lower() != "playlists.csv"]
    if not csv_files:
        print("  [playlists] no playlist CSV files found - skipping")
        return 0

    print(f"  [playlists] {len(csv_files)} playlist file(s)")
    total_pl = total_added = total_skipped = 0
    now = time.time()

    for csv_path in sorted(csv_files):
        with open(csv_path, newline="", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            rows = list(reader)

        playlist_title = playlist_title_from_filename(csv_path.stem)
        if rows:
            from_row = (rows[0].get("Playlist Title") or rows[0].get("playlist_title") or "").strip()
            if from_row:
                playlist_title = from_row
        if not playlist_title:
            playlist_title = csv_path.stem

        meta = playlist_meta.get(playlist_title)
        source_playlist_id = None
        if meta:
            source_playlist_id = (meta.get("Playlist ID") or "").strip() or None
        created_at, source_updated_at = _playlist_meta_times(meta, now)
        source_snapshot_at = _playlist_source_snapshot_at(csv_path, source_updated_at)

        desired = []
        seen_video_ids = set()
        for row in rows:
            video_id = (
                row.get("Video ID")
                or row.get("Video Id")
                or row.get("video_id")
                or row.get("videoId")
                or ""
            ).strip()
            if not video_id or video_id.lower() in ("video id", "video_id"):
                continue
            if video_id in seen_video_ids:
                continue
            seen_video_ids.add(video_id)

            title = (row.get("Video Title") or row.get("video_title") or "").strip()
            added_at_raw = (
                row.get("Playlist Video Creation Timestamp")
                or row.get("Time Added")
                or row.get("time_added")
                or ""
            ).strip()
            added_at = parse_timestamp(added_at_raw) if added_at_raw else now

            thumbnail = ""
            author = ""
            author_id = ""
            duration = None
            if fetch_meta and not title:
                meta_tuple = fetch_video_meta(video_id)
                if meta_tuple:
                    title, thumbnail, duration, author, author_id = meta_tuple

            desired.append(
                {
                    "video_id": video_id,
                    "title": title,
                    "thumbnail": thumbnail,
                    "duration": duration,
                    "author": author,
                    "author_id": author_id,
                    "added_at": added_at,
                }
            )

        existing_pl = None
        if not dry_run:
            if source_playlist_id:
                existing_pl = conn.execute(
                    "SELECT id, title, updated_at, source_playlist_id, source_updated_at FROM playlists WHERE source_playlist_id=?",
                    (source_playlist_id,),
                ).fetchone()
            if not existing_pl:
                existing_pl = conn.execute(
                    "SELECT id, title, updated_at, source_playlist_id, source_updated_at FROM playlists WHERE title=?",
                    (playlist_title,),
                ).fetchone()

        if existing_pl:
            total_skipped += 1
            reason = "already imported"
            if source_playlist_id and existing_pl["source_playlist_id"] != source_playlist_id:
                reason = "title already exists locally"
            print(f"    [skip] '{playlist_title}' - {reason}")
            continue

        total_pl += 1
        added_vids = 0
        if not dry_run:
            cur = conn.execute(
                "INSERT INTO playlists (title, description, created_at, updated_at, source_playlist_id, source_updated_at) VALUES (?,?,?,?,?,?)",
                (playlist_title, "", created_at, source_snapshot_at or now, source_playlist_id, source_snapshot_at),
            )
            playlist_id = cur.lastrowid
            for pos, item in enumerate(desired, start=1):
                conn.execute(
                    """INSERT INTO playlist_videos
                       (playlist_id, video_id, title, thumbnail, duration, author, author_id, position, added_at, source_managed)
                       VALUES (?,?,?,?,?,?,?,?,?,0)""",
                    (
                        playlist_id,
                        item["video_id"],
                        item["title"] or item["video_id"],
                        item["thumbnail"],
                        item["duration"],
                        item["author"],
                        item["author_id"],
                        pos,
                        item["added_at"],
                    ),
                )
                added_vids += 1
                total_added += 1
            conn.commit()

        print(f"    [new] '{playlist_title}' - csv={len(desired)} added={added_vids}")

    print(
        f"  [playlists] created={total_pl} skipped={total_skipped} "
        f"videos_added={total_added}"
    )
    return total_pl

# ---------------------------------------------------------------------------
# Import watch history (HTML format)
# ---------------------------------------------------------------------------
def parse_history_html(path: Path):
    """
    Parse Google Takeout watch-history.html.
    Each entry looks like:
      Watched\xa0<a href="...?v=VIDEO_ID">Title</a><br>
      <a href="...channel/CHANNEL_ID">Channel</a><br>
      Date string<br>
    Yields dicts: video_id, title, author, author_id, watched_at
    """
    with open(path, encoding="utf-8") as f:
        content = f.read()

    # Match each watch entry block
    # The pattern: "Watched" followed by a video link, optional channel link, then a date
    pattern = re.compile(
        r'Watched[\xa0\s]+'
        r'<a\s+href="https://www\.youtube\.com/watch\?v=([^"&]+)[^"]*"[^>]*>([^<]+)</a>'
        r'(?:<br>)?'
        r'(?:\s*<a\s+href="([^"]*)"[^>]*>([^<]*)</a>)?'
        r'(?:<br>)?'
        r'\s*([^<\n]{5,50}?)'           # date string
        r'(?:<br>|\n)',
        re.IGNORECASE
    )

    for m in pattern.finditer(content):
        video_id = m.group(1).strip()
        title = unescape(m.group(2).strip())
        ch_url = (m.group(3) or "").strip()
        author = (m.group(4) or "").strip()
        date_str = (m.group(5) or "").strip()

        author_id = ""
        ch_match = re.search(r'/channel/([A-Za-z0-9_-]+)', ch_url)
        if ch_match:
            author_id = ch_match.group(1)

        watched_at = parse_timestamp(date_str)

        yield {
            "video_id": video_id,
            "title": title,
            "author": author,
            "author_id": author_id,
            "watched_at": watched_at,
        }


def extract_video_id_from_url(url: str) -> str:
    parsed = urlparse(url)
    qs = parse_qs(parsed.query)
    if "v" in qs:
        return qs["v"][0]
    if parsed.netloc == "youtu.be":
        return parsed.path.lstrip("/")
    return ""


def import_history(conn, root: Path, fetch_meta: bool, dry_run: bool):
    # Try HTML first (newer Takeout format), then JSON (older format)
    html_path = find_file(root, "watch-history.html")
    json_path = find_file(root, "watch-history.json")

    if html_path:
        print(f"  [history] {html_path} (HTML format)")
        entries = list(parse_history_html(html_path))
    elif json_path:
        print(f"  [history] {json_path} (JSON format)")
        with open(json_path, encoding="utf-8") as f:
            raw = json.load(f)
        entries = []
        for e in raw:
            url = e.get("titleUrl", "")
            video_id = extract_video_id_from_url(url)
            if not video_id:
                continue
            title = re.sub(r'^Watched\s+', '', e.get("title", ""), flags=re.IGNORECASE).strip()
            subs = e.get("subtitles", [])
            author = subs[0].get("name", "") if subs else ""
            ch_url = subs[0].get("url", "") if subs else ""
            ch_match = re.search(r'/channel/([A-Za-z0-9_-]+)', ch_url)
            author_id = ch_match.group(1) if ch_match else ""
            watched_at = parse_timestamp(e.get("time", ""))
            entries.append({"video_id": video_id, "title": title, "author": author,
                             "author_id": author_id, "watched_at": watched_at})
    else:
        print("  [history] watch-history.html / .json not found — skipping")
        return 0

    print(f"  [history] {len(entries)} entries parsed")

    added = skipped = 0
    for entry in entries:
        video_id = entry["video_id"]
        existing = conn.execute("SELECT 1 FROM watch_history WHERE video_id=?", (video_id,)).fetchone()
        if existing:
            skipped += 1
            continue

        title = entry["title"] or video_id
        author = entry["author"]
        author_id = entry["author_id"]
        watched_at = entry["watched_at"]
        thumbnail = ""
        duration = None

        # Skip ads: no author + title looks like a filename, asset code, or raw URL
        if not author and (title.startswith("http") or len(title) > 80 or
                           re.search(r'\.(mp4|mov|avi)\b|_[A-Z0-9]{4,}_', title)):
            skipped += 1
            continue

        if fetch_meta:
            meta = fetch_video_meta(video_id)
            if meta:
                m_title, thumbnail, duration, m_author, m_author_id = meta
                if not title or title == video_id:
                    title = m_title
                if not author:
                    author = m_author
                if not author_id:
                    author_id = m_author_id

        if not dry_run:
            conn.execute(
                """INSERT OR IGNORE INTO watch_history
                   (video_id, title, thumbnail, duration, author, author_id, watched_at)
                   VALUES (?,?,?,?,?,?,?)""",
                (video_id, title, thumbnail, duration, author, author_id, watched_at)
            )
        added += 1

    if not dry_run:
        conn.commit()

    print(f"  [history] added={added} skipped={skipped}")
    return added


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main():
    parser = argparse.ArgumentParser(description="Import Google Takeout YouTube data into ytfrontend DB")
    parser.add_argument("takeout_dir")
    parser.add_argument("--fetch-metadata", action="store_true",
                        help="Query Invidious for thumbnails/durations (slow)")
    parser.add_argument("--dry-run", action="store_true",
                        help="Parse without writing to DB")
    parser.add_argument("--only", choices=["subscriptions", "playlists", "history"])
    args = parser.parse_args()

    root = Path(args.takeout_dir).expanduser().resolve()
    if not root.exists():
        print(f"Error: {root} does not exist", file=sys.stderr)
        sys.exit(1)

    print(f"Takeout root : {root}")
    print(f"DB path      : {DB_PATH}")
    print(f"Fetch meta   : {args.fetch_metadata}")
    print(f"Dry run      : {args.dry_run}")
    print()

    conn = get_db()
    init_db(conn)

    only = args.only
    fetch = args.fetch_metadata
    dry = args.dry_run

    if only in (None, "subscriptions"):
        import_subscriptions(conn, root, fetch, dry)
        print()
    if only in (None, "playlists"):
        import_playlists(conn, root, fetch, dry)
        print()
    if only in (None, "history"):
        import_history(conn, root, fetch, dry)
        print()

    conn.close()
    print("Done.")


if __name__ == "__main__":
    main()
