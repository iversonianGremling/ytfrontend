import sqlite3
import os
import time
import random
import re

DB_PATH = os.getenv("DB_PATH", "/opt/ytfrontend/data/ytfrontend.db")
LONG_MUSIC_PROGRESS_SECONDS = 15 * 60


def _norm_token(value: str | None) -> str:
    if not value:
        return ""
    value = value.lower()
    value = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", value)
    value = re.sub(r"[^a-z0-9]+", " ", value)
    return " ".join(value.split())


def normalize_album_key(album_title: str | None, album_artist: str | None = None) -> str:
    title = _norm_token(album_title)
    artist = _norm_token(album_artist)
    if title and artist:
        return f"{artist}::{title}"
    return title or artist


def normalize_artist_key(artist_name: str | None) -> str:
    return _norm_token(artist_name)


def _ensure_dir():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)


def get_db() -> sqlite3.Connection:
    _ensure_dir()
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db():
    conn = get_db()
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

        CREATE TABLE IF NOT EXISTS playlist_video_overrides (
            playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
            video_id TEXT NOT NULL,
            is_deleted INTEGER NOT NULL DEFAULT 1,
            updated_at REAL NOT NULL,
            PRIMARY KEY (playlist_id, video_id)
        );

        CREATE TABLE IF NOT EXISTS feed_recommendations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            video_id TEXT NOT NULL,
            title TEXT NOT NULL,
            thumbnail TEXT,
            duration INTEGER,
            author TEXT,
            author_id TEXT,
            source_video_id TEXT NOT NULL,
            source_video_title TEXT,
            added_at REAL NOT NULL,
            published_at REAL
        );

        CREATE TABLE IF NOT EXISTS video_ratings (
            video_id TEXT PRIMARY KEY,
            rating TEXT NOT NULL,
            rated_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS watch_history (
            video_id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            thumbnail TEXT,
            duration INTEGER,
            author TEXT,
            author_id TEXT,
            listen_count INTEGER NOT NULL DEFAULT 1,
            first_listened_at REAL,
            watched_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS watch_progress (
            video_id TEXT PRIMARY KEY,
            title TEXT,
            thumbnail TEXT,
            duration INTEGER,
            author TEXT,
            author_id TEXT,
            media_type TEXT NOT NULL DEFAULT 'video',
            position INTEGER NOT NULL,
            last_updated REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS playlist_progress (
            playlist_id TEXT PRIMARY KEY,
            title TEXT,
            thumbnail TEXT,
            author TEXT,
            author_id TEXT,
            current_video_id TEXT,
            current_video_title TEXT,
            current_video_thumbnail TEXT,
            current_video_position INTEGER NOT NULL,
            current_video_duration INTEGER,
            queue_index INTEGER NOT NULL DEFAULT 0,
            total_items INTEGER,
            kind TEXT NOT NULL DEFAULT 'playlist',
            last_updated REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS video_media_overrides (
            video_id TEXT PRIMARY KEY,
            media_override TEXT NOT NULL,
            updated_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS recommendation_edges (
            source_video_id TEXT NOT NULL,
            target_video_id TEXT NOT NULL,
            weight REAL NOT NULL DEFAULT 1.0,
            added_at REAL NOT NULL,
            PRIMARY KEY (source_video_id, target_video_id)
        );

        CREATE TABLE IF NOT EXISTS video_categories (
            video_id TEXT PRIMARY KEY,
            category TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'auto',
            updated_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS custom_categories (
            name TEXT PRIMARY KEY,
            keywords TEXT NOT NULL DEFAULT '',
            created_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ppr_scores (
            video_id TEXT PRIMARY KEY,
            score REAL NOT NULL,
            spam_mass REAL,
            computed_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS crawl_queue (
            video_id TEXT PRIMARY KEY,
            title TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            added_at REAL NOT NULL,
            crawled_at REAL,
            retry_count INTEGER NOT NULL DEFAULT 0,
            next_retry_at REAL
        );

        CREATE TABLE IF NOT EXISTS channel_ratings (
            channel_id TEXT PRIMARY KEY,
            channel_name TEXT,
            rating TEXT NOT NULL,
            rated_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS album_ratings (
            album_key TEXT PRIMARY KEY,
            album_title TEXT NOT NULL,
            album_artist TEXT,
            cover_art TEXT,
            source TEXT,
            playlist_id TEXT,
            playlist_title TEXT,
            rating INTEGER NOT NULL,
            rated_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS album_tracks (
            video_id TEXT PRIMARY KEY,
            album_key TEXT NOT NULL,
            album_title TEXT NOT NULL,
            album_artist TEXT,
            playlist_id TEXT,
            playlist_title TEXT,
            track_index INTEGER,
            added_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS artist_follows (
            artist_key TEXT PRIMARY KEY,
            artist_name TEXT NOT NULL,
            image TEXT,
            source TEXT,
            spotify_artist_id TEXT,
            deezer_artist_id TEXT,
            itunes_artist_id TEXT,
            last_release_key TEXT,
            last_release_title TEXT,
            last_release_date TEXT,
            last_release_cover_art TEXT,
            last_release_source TEXT,
            last_checked_at REAL,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_artist_follows_name
        ON artist_follows(lower(artist_name));

        CREATE TABLE IF NOT EXISTS artist_release_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            artist_key TEXT NOT NULL,
            artist_name TEXT NOT NULL,
            release_key TEXT NOT NULL,
            title TEXT NOT NULL,
            release_date TEXT,
            cover_art TEXT,
            source TEXT,
            created_at REAL NOT NULL,
            UNIQUE(artist_key, release_key)
        );
        CREATE INDEX IF NOT EXISTS idx_artist_release_events_created
        ON artist_release_events(created_at DESC);

        CREATE TABLE IF NOT EXISTS video_metadata (
            video_id TEXT PRIMARY KEY,
            genre TEXT,
            description TEXT,
            view_count INTEGER,
            like_count INTEGER,
            fetched_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS video_keywords (
            video_id TEXT NOT NULL,
            keyword TEXT NOT NULL,
            PRIMARY KEY (video_id, keyword)
        );

        CREATE TABLE IF NOT EXISTS weight_rules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            rule_type TEXT NOT NULL,
            match_value TEXT NOT NULL,
            multiplier REAL NOT NULL DEFAULT 2.0,
            created_at REAL NOT NULL,
            UNIQUE(rule_type, match_value)
        );

        CREATE TABLE IF NOT EXISTS attributes (
            name TEXT PRIMARY KEY,
            description TEXT DEFAULT '',
            created_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS video_attribute_scores (
            video_id TEXT NOT NULL,
            attribute TEXT NOT NULL,
            score REAL NOT NULL,
            scored_at REAL NOT NULL,
            PRIMARY KEY (video_id, attribute)
        );

        CREATE TABLE IF NOT EXISTS channel_attribute_scores (
            channel_id TEXT NOT NULL,
            channel_name TEXT,
            attribute TEXT NOT NULL,
            score REAL NOT NULL,
            scored_at REAL NOT NULL,
            PRIMARY KEY (channel_id, attribute)
        );

        CREATE INDEX IF NOT EXISTS idx_cq_status ON crawl_queue(status);
        CREATE INDEX IF NOT EXISTS idx_feed_added ON feed_recommendations(added_at DESC);
        CREATE INDEX IF NOT EXISTS idx_feed_video ON feed_recommendations(video_id);
        CREATE INDEX IF NOT EXISTS idx_pv_playlist ON playlist_videos(playlist_id, position);
        CREATE INDEX IF NOT EXISTS idx_history_watched ON watch_history(watched_at DESC);
        CREATE INDEX IF NOT EXISTS idx_re_target ON recommendation_edges(target_video_id);
        CREATE INDEX IF NOT EXISTS idx_playlist_progress_updated ON playlist_progress(last_updated DESC);
        CREATE INDEX IF NOT EXISTS idx_album_ratings_rated_at ON album_ratings(rated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_album_tracks_album_key ON album_tracks(album_key);
        CREATE INDEX IF NOT EXISTS idx_video_media_overrides_updated ON video_media_overrides(updated_at DESC);
        CREATE TABLE IF NOT EXISTS music_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            playlist_id INTEGER,
            playlist_title TEXT,
            status TEXT DEFAULT 'pending',
            total INTEGER DEFAULT 0,
            processed INTEGER DEFAULT 0,
            errors INTEGER DEFAULT 0,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS takeout_import_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source_name TEXT NOT NULL,
            source_kind TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            phase TEXT,
            message TEXT,
            error_text TEXT,
            storage_path TEXT NOT NULL,
            fetch_metadata INTEGER NOT NULL DEFAULT 0,
            total_steps INTEGER NOT NULL DEFAULT 3,
            completed_steps INTEGER NOT NULL DEFAULT 0,
            subscriptions_imported INTEGER NOT NULL DEFAULT 0,
            playlists_imported INTEGER NOT NULL DEFAULT 0,
            history_imported INTEGER NOT NULL DEFAULT 0,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL,
            finished_at REAL
        );
        CREATE INDEX IF NOT EXISTS idx_takeout_import_jobs_created ON takeout_import_jobs(created_at DESC);

        CREATE TABLE IF NOT EXISTS music_library (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            video_id TEXT NOT NULL UNIQUE,
            title TEXT,
            thumbnail TEXT,
            duration INTEGER,
            author TEXT,
            author_id TEXT,
            track TEXT,
            artist TEXT,
            album TEXT,
            genre TEXT,
            source_job_id INTEGER,
            source_video_id TEXT,
            added_at REAL NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ml_genre ON music_library(genre);
        CREATE INDEX IF NOT EXISTS idx_ml_added ON music_library(added_at DESC);

        CREATE TABLE IF NOT EXISTS music_tag_groups (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            system_key TEXT UNIQUE,
            position INTEGER NOT NULL DEFAULT 0,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_music_tag_groups_name
        ON music_tag_groups(lower(name));

        CREATE TABLE IF NOT EXISTS music_tags (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT 'existing',
            group_id INTEGER REFERENCES music_tag_groups(id) ON DELETE SET NULL,
            parent_id INTEGER REFERENCES music_tags(id) ON DELETE SET NULL,
            position INTEGER NOT NULL DEFAULT 0,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_music_tags_parent ON music_tags(parent_id, position);

        CREATE TABLE IF NOT EXISTS music_tag_assignments (
            tag_id INTEGER NOT NULL REFERENCES music_tags(id) ON DELETE CASCADE,
            video_id TEXT NOT NULL REFERENCES music_library(video_id) ON DELETE CASCADE,
            created_at REAL NOT NULL,
            PRIMARY KEY (tag_id, video_id)
        );
        CREATE INDEX IF NOT EXISTS idx_music_tag_assignments_video ON music_tag_assignments(video_id);

        CREATE TABLE IF NOT EXISTS music_tag_playlist_links (
            playlist_id INTEGER PRIMARY KEY,
            tag_id INTEGER NOT NULL REFERENCES music_tags(id) ON DELETE CASCADE,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_music_tag_playlist_links_tag ON music_tag_playlist_links(tag_id);

        CREATE INDEX IF NOT EXISTS idx_vc_category ON video_categories(category);
        CREATE INDEX IF NOT EXISTS idx_ppr_score ON ppr_scores(score DESC);
        CREATE INDEX IF NOT EXISTS idx_vk_keyword ON video_keywords(keyword);
        CREATE INDEX IF NOT EXISTS idx_vas_attr ON video_attribute_scores(attribute);
        CREATE INDEX IF NOT EXISTS idx_cas_attr ON channel_attribute_scores(attribute);

        CREATE TABLE IF NOT EXISTS feed_filters (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            filter_type TEXT NOT NULL,
            match_value TEXT NOT NULL,
            created_at REAL NOT NULL,
            UNIQUE(filter_type, match_value)
        );

        CREATE TABLE IF NOT EXISTS feed_feedback (
            video_id TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT '',
            feedback INTEGER NOT NULL,
            author_id TEXT,
            dislike_reason TEXT,
            created_at REAL NOT NULL,
            PRIMARY KEY (video_id, category)
        );
        CREATE INDEX IF NOT EXISTS idx_ff_category ON feed_feedback(category);
        CREATE INDEX IF NOT EXISTS idx_ff_author ON feed_feedback(author_id);
    """)
    conn.close()


def migrate_edges():
    """Populate recommendation_edges from existing feed_recommendations (one-time)."""
    conn = get_db()
    has_edges = conn.execute("SELECT 1 FROM recommendation_edges LIMIT 1").fetchone()
    has_recs = conn.execute("SELECT 1 FROM feed_recommendations LIMIT 1").fetchone()
    if not has_edges and has_recs:
        conn.execute("""
            INSERT OR IGNORE INTO recommendation_edges (source_video_id, target_video_id, weight, added_at)
            SELECT source_video_id, video_id, 1.0, added_at
            FROM feed_recommendations
        """)
        conn.commit()

    # Add retry columns to crawl_queue if they don't exist yet (idempotent migration)
    cols = {r[1] for r in conn.execute("PRAGMA table_info(crawl_queue)").fetchall()}
    if "retry_count" not in cols:
        conn.execute("ALTER TABLE crawl_queue ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0")
    if "next_retry_at" not in cols:
        conn.execute("ALTER TABLE crawl_queue ADD COLUMN next_retry_at REAL")
    conn.commit()

    ff_cols = {r[1] for r in conn.execute("PRAGMA table_info(feed_feedback)").fetchall()}
    if "dislike_reason" not in ff_cols:
        conn.execute("ALTER TABLE feed_feedback ADD COLUMN dislike_reason TEXT")
    conn.commit()
    conn.close()


def migrate_playlist_sync_schema():
    conn = get_db()

    playlist_cols = {r[1] for r in conn.execute("PRAGMA table_info(playlists)").fetchall()}
    if "source_playlist_id" not in playlist_cols:
        conn.execute("ALTER TABLE playlists ADD COLUMN source_playlist_id TEXT")
    if "source_updated_at" not in playlist_cols:
        conn.execute("ALTER TABLE playlists ADD COLUMN source_updated_at REAL")
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_playlists_source_playlist_id "
        "ON playlists(source_playlist_id) WHERE source_playlist_id IS NOT NULL"
    )

    playlist_video_cols = {r[1] for r in conn.execute("PRAGMA table_info(playlist_videos)").fetchall()}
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

    # Best-effort backfill for already-imported playlist rows: rows whose timestamps
    # do not extend beyond the last imported source snapshot are treated as source-managed.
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
    conn.close()


def migrate_music_tag_schema():
    conn = get_db()

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS music_tag_groups (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            system_key TEXT UNIQUE,
            position INTEGER NOT NULL DEFAULT 0,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        )
        """
    )

    tag_cols = {r[1] for r in conn.execute("PRAGMA table_info(music_tags)").fetchall()}
    if "kind" not in tag_cols:
        conn.execute("ALTER TABLE music_tags ADD COLUMN kind TEXT NOT NULL DEFAULT 'existing'")
    if "group_id" not in tag_cols:
        conn.execute("ALTER TABLE music_tags ADD COLUMN group_id INTEGER REFERENCES music_tag_groups(id) ON DELETE SET NULL")

    now = time.time()
    default_groups = (
        ("existing", "Existing tags", 0),
        ("new", "New tags", 1),
    )
    group_ids: dict[str, int] = {}
    for system_key, default_name, default_position in default_groups:
        row = conn.execute(
            "SELECT id FROM music_tag_groups WHERE system_key=?",
            (system_key,),
        ).fetchone()
        if row:
            group_id = int(row["id"])
            conn.execute(
                "UPDATE music_tag_groups SET position=COALESCE(position, ?), updated_at=? WHERE id=?",
                (default_position, now, group_id),
            )
        else:
            group_id = int(conn.execute(
                """
                INSERT INTO music_tag_groups (name, system_key, position, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (default_name, system_key, default_position, now, now),
            ).lastrowid)
        group_ids[system_key] = group_id

    conn.execute(
        """
        UPDATE music_tags
        SET kind='existing'
        WHERE kind IS NULL OR TRIM(kind) = ''
        """
    )
    conn.execute(
        "UPDATE music_tags SET group_id=? WHERE group_id IS NULL AND kind='new'",
        (group_ids["new"],),
    )
    conn.execute(
        """
        UPDATE music_tags
        SET group_id=?
        WHERE group_id IS NULL AND (kind IS NULL OR kind != 'new')
        """,
        (group_ids["existing"],),
    )

    root_rows = conn.execute(
        """
        SELECT id, group_id
        FROM music_tags
        WHERE parent_id IS NULL
        ORDER BY group_id ASC, position ASC, id ASC
        """
    ).fetchall()
    next_root_position: dict[int, int] = {}
    for row in root_rows:
        group_id = int(row["group_id"] or group_ids["existing"])
        position = next_root_position.get(group_id, 0)
        conn.execute(
            "UPDATE music_tags SET position=?, updated_at=? WHERE id=?",
            (position, now, int(row["id"])),
        )
        next_root_position[group_id] = position + 1

    conn.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_music_tags_kind_parent
        ON music_tags(kind, parent_id, position)
        """
    )
    conn.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_music_tags_group_parent
        ON music_tags(group_id, parent_id, position)
        """
    )
    conn.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS idx_music_tag_groups_name
        ON music_tag_groups(lower(name))
        """
    )

    conn.commit()
    conn.close()


# --- Feed Filters ---

def get_feed_filters():
    conn = get_db()
    rows = conn.execute("SELECT id, filter_type, match_value, created_at FROM feed_filters ORDER BY created_at DESC").fetchall()
    conn.close()
    return [dict(r) for r in rows]


def add_feed_filter(filter_type: str, match_value: str):
    conn = get_db()
    conn.execute(
        "INSERT OR IGNORE INTO feed_filters (filter_type, match_value, created_at) VALUES (?, ?, ?)",
        (filter_type, match_value.lower().strip(), time.time())
    )
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


def delete_feed_filter(filter_id: int):
    conn = get_db()
    conn.execute("DELETE FROM feed_filters WHERE id = ?", (filter_id,))
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


# --- Feed Feedback ---

def get_feed_feedback(video_id: str, category: str = ''):
    conn = get_db()

    if category:
        row = conn.execute(
            "SELECT feedback, category, dislike_reason FROM feed_feedback WHERE video_id = ? AND category = ?",
            (video_id, category)
        ).fetchone()
        if row:
            conn.close()
            return {
                "feedback": int(row["feedback"]),
                "category": row["category"],
                "dislike_reason": row["dislike_reason"],
            }

    row = conn.execute(
        "SELECT feedback, category, dislike_reason FROM feed_feedback WHERE video_id = ? AND category = ''",
        (video_id,)
    ).fetchone()
    conn.close()

    if row:
        return {
            "feedback": int(row["feedback"]),
            "category": row["category"],
            "dislike_reason": row["dislike_reason"],
        }

    return {"feedback": None, "category": category, "dislike_reason": None}


def set_feed_feedback(
    video_id: str,
    category: str,
    feedback: int,
    author_id: str = None,
    dislike_reason: str | None = None,
):
    conn = get_db()
    reason = dislike_reason if feedback == -1 else None
    conn.execute(
        "INSERT OR REPLACE INTO feed_feedback (video_id, category, feedback, author_id, dislike_reason, created_at) VALUES (?,?,?,?,?,?)",
        (video_id, category, feedback, author_id, reason, time.time()),
    )
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


def delete_feed_feedback(video_id: str, category: str = ''):
    conn = get_db()
    conn.execute(
        "DELETE FROM feed_feedback WHERE video_id = ? AND category = ?",
        (video_id, category)
    )
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


# --- Subscriptions ---

def get_subscriptions():
    conn = get_db()
    rows = conn.execute("SELECT * FROM subscriptions ORDER BY channel_name COLLATE NOCASE").fetchall()
    conn.close()
    return [dict(r) for r in rows]


def add_subscription(channel_id: str, channel_name: str, thumbnail: str = None):
    conn = get_db()
    conn.execute(
        "INSERT OR REPLACE INTO subscriptions (channel_id, channel_name, thumbnail, added_at) VALUES (?, ?, ?, ?)",
        (channel_id, channel_name, thumbnail, time.time())
    )
    conn.commit()
    conn.close()


def remove_subscription(channel_id: str):
    conn = get_db()
    conn.execute("DELETE FROM subscriptions WHERE channel_id = ?", (channel_id,))
    conn.commit()
    conn.close()


def is_subscribed(channel_id: str) -> bool:
    conn = get_db()
    row = conn.execute("SELECT 1 FROM subscriptions WHERE channel_id = ?", (channel_id,)).fetchone()
    conn.close()
    return row is not None


# --- Playlists ---

def get_playlists():
    conn = get_db()
    rows = conn.execute("""
        SELECT p.*, COUNT(pv.id) as video_count,
               (SELECT pv2.thumbnail
                FROM playlist_videos pv2
                WHERE pv2.playlist_id = p.id
                ORDER BY pv2.added_at DESC, pv2.position DESC, pv2.id DESC
                LIMIT 1) as first_thumb
        FROM playlists p
        LEFT JOIN playlist_videos pv ON pv.playlist_id = p.id
        GROUP BY p.id
        ORDER BY p.updated_at DESC
    """).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def create_playlist(title: str, description: str = ""):
    conn = get_db()
    now = time.time()
    cur = conn.execute(
        "INSERT INTO playlists (title, description, created_at, updated_at) VALUES (?, ?, ?, ?)",
        (title, description, now, now)
    )
    pid = cur.lastrowid
    conn.commit()
    conn.close()
    return pid


def delete_playlist(playlist_id: int):
    conn = get_db()
    conn.execute("DELETE FROM playlists WHERE id = ?", (playlist_id,))
    conn.commit()
    conn.close()


def update_playlist(playlist_id: int, title: str = None, description: str = None):
    conn = get_db()
    if title is not None:
        conn.execute("UPDATE playlists SET title = ?, updated_at = ? WHERE id = ?", (title, time.time(), playlist_id))
    if description is not None:
        conn.execute("UPDATE playlists SET description = ?, updated_at = ? WHERE id = ?", (description, time.time(), playlist_id))
    conn.commit()
    conn.close()


def get_playlist(playlist_id: int, limit: int = None, offset: int = 0):
    conn = get_db()
    pl = conn.execute("SELECT * FROM playlists WHERE id = ?", (playlist_id,)).fetchone()
    if not pl:
        conn.close()
        return None
    total = conn.execute("SELECT COUNT(*) FROM playlist_videos WHERE playlist_id = ?", (playlist_id,)).fetchone()[0]
    query = "SELECT * FROM playlist_videos WHERE playlist_id = ? ORDER BY added_at DESC, position DESC"
    params: list = [playlist_id]
    if limit is not None:
        query += " LIMIT ? OFFSET ?"
        params.extend([limit, offset])
    videos = conn.execute(query, params).fetchall()
    conn.close()
    result = dict(pl)
    result["video_count"] = total
    result["videos"] = [dict(v) for v in videos]
    return result


def add_video_to_playlist(playlist_id: int, video_id: str, title: str, thumbnail: str = None,
                          duration: int = None, author: str = None, author_id: str = None) -> bool:
    conn = get_db()
    row = conn.execute("SELECT MAX(position) as mx FROM playlist_videos WHERE playlist_id = ?", (playlist_id,)).fetchone()
    pos = (row["mx"] or 0) + 1
    now = time.time()
    try:
        conn.execute(
            "DELETE FROM playlist_video_overrides WHERE playlist_id = ? AND video_id = ?",
            (playlist_id, video_id),
        )
        conn.execute(
            "INSERT INTO playlist_videos (playlist_id, video_id, title, thumbnail, duration, author, author_id, position, added_at, source_managed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)",
            (playlist_id, video_id, title, thumbnail, duration, author, author_id, pos, now)
        )
        conn.execute("UPDATE playlists SET updated_at = ? WHERE id = ?", (now, playlist_id))
        # Invalidate PPR scores since playlist videos affect seed weights
        conn.execute("DELETE FROM ppr_scores")
        conn.commit()
        return True
    except sqlite3.IntegrityError:
        conn.rollback()
        return False
    finally:
        conn.close()


def remove_video_from_playlist(playlist_id: int, video_id: str):
    conn = get_db()
    now = time.time()
    row = conn.execute(
        """
        SELECT pv.source_managed, p.source_playlist_id, p.source_updated_at
        FROM playlist_videos pv
        JOIN playlists p ON p.id = pv.playlist_id
        WHERE pv.playlist_id = ? AND pv.video_id = ?
        """,
        (playlist_id, video_id),
    ).fetchone()
    if row and row["source_managed"] and (row["source_playlist_id"] is not None or row["source_updated_at"] is not None):
        conn.execute(
            """
            INSERT INTO playlist_video_overrides (playlist_id, video_id, is_deleted, updated_at)
            VALUES (?, ?, 1, ?)
            ON CONFLICT(playlist_id, video_id) DO UPDATE SET
                is_deleted = excluded.is_deleted,
                updated_at = excluded.updated_at
            """,
            (playlist_id, video_id, now),
        )
    else:
        conn.execute(
            "DELETE FROM playlist_video_overrides WHERE playlist_id = ? AND video_id = ?",
            (playlist_id, video_id),
        )
    conn.execute("DELETE FROM playlist_videos WHERE playlist_id = ? AND video_id = ?", (playlist_id, video_id))
    conn.execute("UPDATE playlists SET updated_at = ? WHERE id = ?", (now, playlist_id))
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


def delete_music_library_item(video_id: str, playlist_id: int | None = None) -> dict:
    removed_from_playlist = False
    if playlist_id is not None:
        remove_video_from_playlist(playlist_id, video_id)
        removed_from_playlist = True

    conn = get_db()
    try:
        deleted = conn.execute(
            "DELETE FROM music_library WHERE video_id = ?",
            (video_id,),
        ).rowcount > 0
        conn.commit()
        return {
            "deleted": deleted,
            "removed_from_playlist": removed_from_playlist,
        }
    finally:
        conn.close()


# --- Feed Recommendations ---

def _published_ts_from_invidious_rec(r: dict) -> float | None:
    """Invidious uses `published` as unix seconds for the real upload / public time."""
    p = r.get("published")
    if p is None:
        return None
    try:
        v = float(p)
        return v if v > 0 else None
    except (TypeError, ValueError):
        return None


def save_recommendations(source_video_id: str, source_video_title: str, recs: list, max_save: int = 10):
    """Save a random sample of recommendations from a watched video."""
    if not recs:
        return
    conn = get_db()
    existing = conn.execute(
        "SELECT 1 FROM feed_recommendations WHERE source_video_id = ? LIMIT 1", (source_video_id,)
    ).fetchone()
    if existing:
        conn.close()
        return

    sample = random.sample(recs, min(max_save, len(recs)))
    now = time.time()
    for r in sample:
        vid = r.get("videoId") or r.get("video_id", "")
        if not vid:
            continue
        thumb = ""
        if r.get("videoThumbnails"):
            thumb = r["videoThumbnails"][0].get("url", "")
        elif r.get("thumbnail"):
            thumb = r["thumbnail"]
        pub = _published_ts_from_invidious_rec(r)
        conn.execute(
            "INSERT INTO feed_recommendations (video_id, title, thumbnail, duration, author, author_id, source_video_id, source_video_title, added_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                vid,
                r.get("title", ""),
                thumb,
                r.get("lengthSeconds") or r.get("duration"),
                r.get("author") or r.get("uploader", ""),
                r.get("authorId") or r.get("author_id", ""),
                source_video_id,
                source_video_title,
                now,
                pub,
            )
        )
    conn.commit()

    # Insert edges for PPR graph
    for r in sample:
        vid = r.get("videoId") or r.get("video_id", "")
        if not vid:
            continue
        conn.execute(
            "INSERT OR IGNORE INTO recommendation_edges (source_video_id, target_video_id, weight, added_at) VALUES (?, ?, ?, ?)",
            (source_video_id, vid, 1.0, now)
        )
    conn.commit()

    # Safety-valve: prevent unbounded growth if PPR recompute stops running.
    # Actual quality-based pruning to 2000 happens in update_ppr_scores.
    conn.execute("""
        DELETE FROM feed_recommendations WHERE id NOT IN (
            SELECT id FROM feed_recommendations ORDER BY added_at DESC LIMIT 50000
        )
    """)
    conn.commit()

    # Categorize new videos
    from services.categorizer import bulk_categorize
    cat_videos = []
    for r in sample:
        vid = r.get("videoId") or r.get("video_id", "")
        if vid:
            cat_videos.append({
                "video_id": vid,
                "title": r.get("title", ""),
                "author": r.get("author") or r.get("uploader", ""),
            })
    if cat_videos:
        bulk_categorize(cat_videos)

    # Invalidate PPR scores
    conn2 = get_db()
    conn2.execute("DELETE FROM ppr_scores")
    conn2.commit()
    conn2.close()

    conn.close()


def list_feed_recommendations_for_source(source_video_id: str, limit: int = 24) -> list[dict]:
    """Targets previously saved for this source video (Invidious related list snapshot)."""
    conn = get_db()
    try:
        rows = conn.execute(
            """
            SELECT video_id, title, thumbnail, duration, author, author_id, source_video_id, added_at, published_at
            FROM feed_recommendations
            WHERE source_video_id = ?
            ORDER BY added_at DESC
            LIMIT ?
            """,
            (source_video_id, limit),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def get_feed(limit: int = 100, offset: int = 0):
    """Return recommendations only from highly-rated source videos, excluding blocked items."""
    conn = get_db()
    rows = conn.execute("""
        SELECT fr.* FROM feed_recommendations fr
        INNER JOIN video_ratings vr_src
            ON vr_src.video_id = fr.source_video_id
            AND vr_src.rating >= 6
        LEFT JOIN video_ratings vr_vid ON vr_vid.video_id = fr.video_id
        WHERE (vr_vid.rating IS NULL OR vr_vid.rating > 1)
        ORDER BY vr_src.rating DESC, fr.added_at DESC
        LIMIT ? OFFSET ?
    """, (limit, offset)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def clear_feed():
    conn = get_db()
    conn.execute("DELETE FROM feed_recommendations")
    conn.execute("DELETE FROM recommendation_edges")
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


def _diversify_ppr_feed_rows(rows: list[dict], out_limit: int) -> list[dict]:
    """Spread recommendations across channels: strong channels get a higher per-page quota,
    but no single channel can dominate the ordering (round-robin within quotas).

    Expects rows sorted by effective_ppr_score descending (as returned by the feed query).
    """
    if not rows or out_limit <= 0:
        return rows[:out_limit]

    def ch_key(r: dict) -> str:
        aid = r.get("author_id")
        if aid:
            return str(aid)
        return (r.get("author") or "").strip().lower() or "_unknown"

    by_channel: dict[str, list[dict]] = {}
    for r in rows:
        by_channel.setdefault(ch_key(r), []).append(r)

    scores = {k: float(v[0].get("effective_ppr_score") or 0) for k, v in by_channel.items() if v}
    gmax = max(scores.values()) if scores else 1e-12

    def quota_for(ch: str) -> int:
        top = scores.get(ch, 0.0)
        ratio = top / gmax if gmax > 0 else 0.0
        return max(1, min(6, 1 + int(ratio * 5)))

    quotas = {ch: quota_for(ch) for ch in by_channel}
    ch_order = sorted(by_channel.keys(), key=lambda k: scores[k], reverse=True)
    taken = {k: 0 for k in ch_order}
    out: list[dict] = []

    while len(out) < out_limit:
        progressed = False
        for k in ch_order:
            if len(out) >= out_limit:
                break
            if taken[k] >= quotas[k]:
                continue
            bucket = by_channel[k]
            if not bucket:
                continue
            out.append(bucket.pop(0))
            taken[k] += 1
            progressed = True
        if not progressed:
            break

    if len(out) < out_limit:
        remainder: list[dict] = []
        for k in ch_order:
            remainder.extend(by_channel[k])
        remainder.sort(key=lambda r: float(r.get("effective_ppr_score") or 0), reverse=True)
        seen = {r["video_id"] for r in out}
        for r in remainder:
            if len(out) >= out_limit:
                break
            vid = r.get("video_id")
            if vid in seen:
                continue
            out.append(r)
            seen.add(vid)

    return out[:out_limit]


def get_ppr_feed(limit: int = 100, offset: int = 0, category: str = None, sort: str = 'score',
                 max_spam_mass: float = 1.0):
    """Return PPR-ranked recommendations, optionally filtered by category, sorted, and
    filtered by spam_mass threshold.

    max_spam_mass: 0.0–1.0. Videos with spam_mass > this are excluded.
      spam_mass ≈ 0 → reachable from your taste seeds (good)
      spam_mass ≈ 1 → globally popular but not from your taste (slop candidate)
    Default 1.0 = no filtering.
    """
    conn = get_db()

    # Check if PPR scores need recomputing.
    # Only run the expensive global PPR pass (spam_mass) when the caller is
    # actually filtering by spam_mass; otherwise skip it to save ~2s.
    row = conn.execute("SELECT MIN(computed_at) as oldest FROM ppr_scores").fetchone()
    if not row or not row["oldest"] or (time.time() - row["oldest"]) > 300:
        conn.close()
        from services.ppr_engine import update_ppr_scores
        update_ppr_scores(compute_spam_mass=(max_spam_mass < 1.0))
        conn = get_db()

    params = []
    category_filter = ""
    if category:
        category_filter = "AND (vc.category = ? OR vc.category LIKE ?)"
        params.append(category)
        params.append(category + "/%")

    spam_filter = ""
    if max_spam_mass < 1.0:
        spam_filter = "AND (ppr.spam_mass IS NULL OR ppr.spam_mass <= ?)"
        params.append(max_spam_mass)

    sql_limit = min(limit * 4, 600) if sort == 'score' else limit
    params.extend([sql_limit, offset])

    # rating_mult(r) expressed in SQL:
    #   NULL  → 1.0  (unrated: no boost, no penalty)
    #   1     → 0.0  (blocked — already excluded by WHERE, kept for safety)
    #   2–5   → r / 5.0  (mild penalty for low ratings)
    #   6–10  → (r-4)²   (strong boost: 6→4, 7→9, 8→16, 9→25, 10→36)
    # This mirrors get_seed_weights() so video/album/channel ratings influence feed
    # ranking directly, not only through PPR seed propagation.
    _RATING_MULT_SQL = """CASE
        WHEN COALESCE(vr_vid.rating, ar.rating, cr.rating) IS NULL THEN 1.0
        WHEN CAST(COALESCE(vr_vid.rating, ar.rating, cr.rating) AS INTEGER) <= 1 THEN 0.0
        WHEN CAST(COALESCE(vr_vid.rating, ar.rating, cr.rating) AS INTEGER) <= 5
            THEN CAST(COALESCE(vr_vid.rating, ar.rating, cr.rating) AS REAL) / 5.0
        ELSE (CAST(COALESCE(vr_vid.rating, ar.rating, cr.rating) AS INTEGER) - 4)
           * (CAST(COALESCE(vr_vid.rating, ar.rating, cr.rating) AS INTEGER) - 4) * 1.0
    END"""

    # Mild recency: up to +8% score for uploads in the last ~14 days (linear decay to 0 at 14d+).
    # Uses real upload time when known, else falls back to when the rec row was saved.
    _RECENCY_MULT_SQL = """(1.0 + CASE
        WHEN (CAST(strftime('%s','now') AS REAL) - COALESCE(MAX(fr.published_at), MAX(fr.added_at))) < 0 THEN 0.0
        ELSE min(0.08, 0.08 * max(0.0, 1.0 - min(1.0,
            (CAST(strftime('%s','now') AS REAL) - COALESCE(MAX(fr.published_at), MAX(fr.added_at))) / 1209600.0)))
    END)"""
    _EFFECTIVE_PPR_SQL = f"(COALESCE(ppr.score, 0) * {_RATING_MULT_SQL}) * {_RECENCY_MULT_SQL}"

    order_clause = f"{_EFFECTIVE_PPR_SQL} DESC, fr.added_at DESC"
    if sort == 'date':
        order_clause = "COALESCE(MAX(fr.published_at), MAX(fr.added_at)) DESC"
    elif sort == 'title':
        order_clause = "LOWER(fr.title) ASC"
    elif sort == 'channel':
        order_clause = f"LOWER(fr.author) ASC, {_EFFECTIVE_PPR_SQL} DESC"
    elif sort == 'duration':
        order_clause = "fr.duration DESC"
    elif sort == 'spam_mass':
        order_clause = f"COALESCE(ppr.spam_mass, 1.0) ASC, {_EFFECTIVE_PPR_SQL} DESC"

    # Channels tagged "music" or under a category named "music" (any ancestor) are for the Music
    # experience; omit them from the main recommendations feed (GET /feed).
    _exclude_music_labeled_channels_sql = """
        AND NOT EXISTS (
            SELECT 1 FROM channel_tags ct
            INNER JOIN tags t ON t.id = ct.tag_id
            WHERE ct.channel_id = fr.author_id AND LOWER(t.name) = 'music'
        )
        AND NOT EXISTS (
            SELECT 1 FROM channel_category_assignments cca
            WHERE cca.channel_id = fr.author_id AND cca.category_id IS NOT NULL
            AND EXISTS (
                WITH RECURSIVE cat_anc AS (
                    SELECT id, name, parent_id FROM categories WHERE id = cca.category_id
                    UNION ALL
                    SELECT c.id, c.name, c.parent_id FROM categories c INNER JOIN cat_anc ON c.id = cat_anc.parent_id
                )
                SELECT 1 FROM cat_anc WHERE LOWER(name) = 'music' LIMIT 1
            )
        )"""

    query_params = params[:]
    rows = conn.execute(f"""
        SELECT fr.video_id, fr.title, fr.thumbnail, fr.duration,
               fr.author, fr.author_id, fr.source_video_title,
               COALESCE(ppr.score, 0) as ppr_score,
               {_EFFECTIVE_PPR_SQL} AS effective_ppr_score,
               CAST(COALESCE(vr_vid.rating, ar.rating, cr.rating) AS INTEGER) AS effective_rating,
               ppr.spam_mass,
               vc.category,
               fr.added_at,
               MAX(fr.published_at) AS published_at
        FROM feed_recommendations fr
        LEFT JOIN ppr_scores ppr ON ppr.video_id = fr.video_id
        LEFT JOIN video_categories vc ON vc.video_id = fr.video_id
        LEFT JOIN video_ratings vr_vid ON vr_vid.video_id = fr.video_id
        LEFT JOIN album_tracks at ON at.video_id = fr.video_id
        LEFT JOIN album_ratings ar ON ar.album_key = at.album_key
        LEFT JOIN watch_history wh ON wh.video_id = fr.video_id
        LEFT JOIN channel_ratings cr ON cr.channel_id = fr.author_id
        WHERE (vr_vid.rating IS NULL OR vr_vid.rating > 1)
        AND (ar.rating IS NULL OR ar.rating > 1)
        AND (cr.rating IS NULL OR cr.rating > 1)
        AND wh.video_id IS NULL
        AND NOT EXISTS (
            SELECT 1 FROM feed_feedback ffb
            WHERE ffb.video_id = fr.video_id AND ffb.feedback = -1
        )
        AND NOT EXISTS (
            SELECT 1 FROM feed_filters ff
            WHERE (ff.filter_type = 'keyword' AND LOWER(fr.title) LIKE '%' || ff.match_value || '%')
               OR (ff.filter_type = 'channel_id' AND fr.author_id = ff.match_value)
               OR (ff.filter_type = 'channel_name' AND LOWER(fr.author) LIKE '%' || ff.match_value || '%')
        )
        {_exclude_music_labeled_channels_sql}
        {category_filter}
        {spam_filter}
        GROUP BY fr.video_id
        ORDER BY {order_clause}
        LIMIT ? OFFSET ?
    """, query_params).fetchall()
    conn.close()
    result = [dict(r) for r in rows]
    if sort == 'score' and result:
        result = _diversify_ppr_feed_rows(result, limit)
    return result


def get_music_labeled_channel_ids() -> set[str]:
    """Channels tagged *music* or assigned under a category tree that contains the name *music*.

    Matches the feed exclusion logic in `get_ppr_feed` so subscription surfaces can include only
    these channels without duplicating SQL semantics.
    """
    conn = get_db()
    ids: set[str] = set()
    for r in conn.execute(
        """
        SELECT ct.channel_id FROM channel_tags ct
        INNER JOIN tags t ON t.id = ct.tag_id
        WHERE LOWER(t.name) = 'music'
        """
    ).fetchall():
        ids.add(str(r["channel_id"]))
    for r in conn.execute(
        """
        SELECT cca.channel_id FROM channel_category_assignments cca
        WHERE cca.category_id IS NOT NULL
        AND EXISTS (
            WITH RECURSIVE cat_anc AS (
                SELECT id, name, parent_id FROM categories WHERE id = cca.category_id
                UNION ALL
                SELECT c.id, c.name, c.parent_id FROM categories c INNER JOIN cat_anc ON c.id = cat_anc.parent_id
            )
            SELECT 1 FROM cat_anc WHERE LOWER(name) = 'music' LIMIT 1
        )
        """
    ).fetchall():
        ids.add(str(r["channel_id"]))
    conn.close()
    return ids


def get_feed_categories():
    """Return categories that have recommended videos in the feed."""
    conn = get_db()
    rows = conn.execute("""
        SELECT DISTINCT vc.category
        FROM feed_recommendations fr
        INNER JOIN video_categories vc ON vc.video_id = fr.video_id
        LEFT JOIN video_ratings vr ON vr.video_id = fr.video_id
        LEFT JOIN album_tracks at ON at.video_id = fr.video_id
        LEFT JOIN album_ratings ar ON ar.album_key = at.album_key
        LEFT JOIN watch_history wh ON wh.video_id = fr.video_id
        WHERE (vr.rating IS NULL OR vr.rating > 1)
        AND (ar.rating IS NULL OR ar.rating > 1)
        AND wh.video_id IS NULL
        AND vc.category IS NOT NULL
        ORDER BY vc.category
    """).fetchall()
    conn.close()
    return [r["category"] for r in rows]


# --- Video Ratings ---

def get_rating(video_id: str):
    conn = get_db()
    row = conn.execute("SELECT rating FROM video_ratings WHERE video_id = ?", (video_id,)).fetchone()
    conn.close()
    return int(row["rating"]) if row else None


def get_ratings_for_video_ids(video_ids: list[str]) -> dict[str, int]:
    if not video_ids:
        return {}
    conn = get_db()
    placeholders = ",".join("?" * len(video_ids))
    rows = conn.execute(
        f"SELECT video_id, CAST(rating AS INTEGER) AS rating FROM video_ratings WHERE video_id IN ({placeholders})",
        video_ids,
    ).fetchall()
    conn.close()
    return {str(r["video_id"]): int(r["rating"]) for r in rows}


def get_playlists_for_video_ids(video_ids: list[str], per_video_limit: int = 6) -> dict[str, list[dict]]:
    """Local playlist titles that contain each video (Invidious ids)."""
    if not video_ids:
        return {}
    conn = get_db()
    placeholders = ",".join("?" * len(video_ids))
    rows = conn.execute(
        f"""
        SELECT pv.video_id AS video_id, p.id AS playlist_id, p.title AS playlist_title
        FROM playlist_videos pv
        JOIN playlists p ON p.id = pv.playlist_id
        WHERE pv.video_id IN ({placeholders})
        """,
        video_ids,
    ).fetchall()
    conn.close()
    buckets: dict[str, list[tuple[int, str]]] = {}
    for r in rows:
        vid = str(r["video_id"])
        pid = int(r["playlist_id"])
        title = r["playlist_title"] or f"Playlist {pid}"
        buckets.setdefault(vid, []).append((pid, title))
    per: dict[str, list[dict]] = {}
    for vid, pairs in buckets.items():
        pairs.sort(key=lambda t: (t[1].lower(), t[0]))
        per[vid] = [{"id": pid, "title": title} for pid, title in pairs[:per_video_limit]]
    return per


def get_music_library_genres_for_video_ids(video_ids: list[str]) -> dict[str, str]:
    if not video_ids:
        return {}
    conn = get_db()
    placeholders = ",".join("?" * len(video_ids))
    rows = conn.execute(
        f"""
        SELECT video_id, genre
        FROM music_library
        WHERE video_id IN ({placeholders})
          AND NULLIF(TRIM(genre), '') IS NOT NULL
        """,
        video_ids,
    ).fetchall()
    conn.close()
    return {str(r["video_id"]): str(r["genre"]).strip() for r in rows}


def set_music_library_genre(video_id: str, genre: str | None) -> None:
    """Set `music_library.genre`; creates a minimal row if none exists."""
    conn = get_db()
    now = time.time()
    g = (genre or "").strip() or None
    try:
        row = conn.execute("SELECT video_id FROM music_library WHERE video_id=?", (video_id,)).fetchone()
        if row:
            conn.execute("UPDATE music_library SET genre=? WHERE video_id=?", (g, video_id))
        else:
            conn.execute(
                """
                INSERT INTO music_library (video_id, title, genre, added_at)
                VALUES (?, ?, ?, ?)
                """,
                (video_id, video_id, g, now),
            )
        if g:
            from services.music_tags import ensure_slash_genre_subtag

            ensure_slash_genre_subtag(conn, g)
        conn.commit()
    finally:
        conn.close()


def get_music_tags_for_video_ids(video_ids: list[str], per_video_limit: int = 12) -> dict[str, list[dict]]:
    """Music tag names assigned to library rows for these video ids."""
    if not video_ids:
        return {}
    conn = get_db()
    placeholders = ",".join("?" * len(video_ids))
    rows = conn.execute(
        f"""
        SELECT mta.video_id AS video_id, mt.id AS tag_id, mt.name AS tag_name,
               g.name AS group_name
        FROM music_tag_assignments mta
        JOIN music_tags mt ON mt.id = mta.tag_id
        LEFT JOIN music_tag_groups g ON g.id = mt.group_id
        WHERE mta.video_id IN ({placeholders})
        """,
        video_ids,
    ).fetchall()
    conn.close()
    buckets: dict[str, list[tuple[int, str, str]]] = {}
    for r in rows:
        vid = str(r["video_id"])
        tid = int(r["tag_id"])
        name = str(r["tag_name"] or "").strip()
        group_name = str(r["group_name"] or "").strip()
        buckets.setdefault(vid, []).append((tid, name or f"Tag {tid}", group_name))
    per: dict[str, list[dict]] = {}
    for vid, triples in buckets.items():
        triples.sort(key=lambda t: (t[1].lower(), t[0]))
        per[vid] = [
            {"id": tid, "name": name, "group_name": group_name or None}
            for tid, name, group_name in triples[:per_video_limit]
        ]
    return per


def set_rating(video_id: str, rating: int):
    conn = get_db()
    conn.execute(
        "INSERT OR REPLACE INTO video_ratings (video_id, rating, rated_at) VALUES (?, ?, ?)",
        (video_id, int(rating), time.time())
    )
    # Invalidate PPR scores since ratings affect seed weights
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


def delete_rating(video_id: str):
    conn = get_db()
    conn.execute("DELETE FROM video_ratings WHERE video_id = ?", (video_id,))
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


# --- Channel Ratings ---

def get_channel_rating(channel_id: str):
    conn = get_db()
    row = conn.execute("SELECT rating, channel_name FROM channel_ratings WHERE channel_id = ?", (channel_id,)).fetchone()
    conn.close()
    return {"rating": int(row["rating"]), "channel_name": row["channel_name"]} if row else None


def set_channel_rating(channel_id: str, channel_name: str, rating: int):
    conn = get_db()
    conn.execute(
        "INSERT OR REPLACE INTO channel_ratings (channel_id, channel_name, rating, rated_at) VALUES (?, ?, ?, ?)",
        (channel_id, channel_name, int(rating), time.time())
    )
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


def delete_channel_rating(channel_id: str):
    conn = get_db()
    conn.execute("DELETE FROM channel_ratings WHERE channel_id = ?", (channel_id,))
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


# --- Watch History ---

def add_to_history(video_id: str, title: str, thumbnail: str = None,
                   duration: int = None, author: str = None, author_id: str = None):
    """Insert or update a history entry, bumping watched_at to now."""
    conn = get_db()
    now = time.time()
    conn.execute(
        """INSERT INTO watch_history (
               video_id,
               title,
               thumbnail,
               duration,
               author,
               author_id,
               listen_count,
               first_listened_at,
               watched_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(video_id) DO UPDATE SET
               title = excluded.title,
               thumbnail = excluded.thumbnail,
               duration = excluded.duration,
               author = excluded.author,
               author_id = excluded.author_id,
               listen_count = COALESCE(watch_history.listen_count, 1) + 1,
               first_listened_at = COALESCE(watch_history.first_listened_at, excluded.first_listened_at),
               watched_at = excluded.watched_at""",
        (video_id, title, thumbnail, duration, author, author_id, 1, now, now)
    )
    conn.commit()
    conn.close()


def get_history(limit: int = 100, offset: int = 0, search: str = '', category: str = '',
                liked_only: bool = False, order_by: str = 'watched_at'):
    conn = get_db()
    where_clauses = []
    params: list = []

    if search:
        where_clauses.append("(h.title LIKE ? OR h.author LIKE ?)")
        params.extend([f'%{search}%', f'%{search}%'])

    if category:
        where_clauses.append("""(
            EXISTS (SELECT 1 FROM video_metadata vm WHERE vm.video_id = h.video_id AND LOWER(vm.genre) LIKE ?)
            OR EXISTS (SELECT 1 FROM video_categories vc WHERE vc.video_id = h.video_id AND LOWER(vc.category) LIKE ?)
        )""")
        params.extend([f'%{category.lower()}%', f'%{category.lower()}%'])

    if liked_only:
        where_clauses.append("CAST(vr.rating AS INTEGER) >= 7")

    valid_orders = {
        'watched_at': 'h.watched_at DESC',
        'score': 'CASE WHEN vr.rating IS NULL THEN 1 ELSE 0 END, CAST(vr.rating AS INTEGER) DESC, h.watched_at DESC',
        'title': 'LOWER(COALESCE(h.title, "")) ASC, h.watched_at DESC',
        'channel': 'LOWER(COALESCE(h.author, "")) ASC, h.watched_at DESC',
        'duration': 'COALESCE(h.duration, 0) DESC, h.watched_at DESC',
    }
    order_clause = valid_orders.get(order_by, valid_orders['watched_at'])

    where = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""
    params.extend([limit, offset])

    rows = conn.execute(f"""
        SELECT h.*,
               CAST(vr.rating AS INTEGER) as rating,
               (SELECT vm.genre FROM video_metadata vm WHERE vm.video_id = h.video_id LIMIT 1) as genre,
               (SELECT vc.category FROM video_categories vc WHERE vc.video_id = h.video_id LIMIT 1) as category
        FROM watch_history h
        LEFT JOIN video_ratings vr ON vr.video_id = h.video_id
        {where}
        ORDER BY {order_clause}
        LIMIT ? OFFSET ?
    """, params).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_history_genres():
    """Return all genres/categories present in watch history."""
    conn = get_db()
    genres = conn.execute("""
        SELECT DISTINCT vm.genre
        FROM watch_history h
        JOIN video_metadata vm ON vm.video_id = h.video_id
        WHERE vm.genre IS NOT NULL AND vm.genre != ''
        ORDER BY vm.genre
    """).fetchall()
    categories = conn.execute("""
        SELECT DISTINCT vc.category
        FROM watch_history h
        JOIN video_categories vc ON vc.video_id = h.video_id
        WHERE vc.category IS NOT NULL AND vc.category != ''
        ORDER BY vc.category
    """).fetchall()
    conn.close()
    result = [r['genre'] for r in genres] + [r['category'] for r in categories]
    return sorted(set(result))


def delete_history_item(video_id: str):
    conn = get_db()
    conn.execute("DELETE FROM watch_history WHERE video_id = ?", (video_id,))
    conn.commit()
    conn.close()


def clear_history():
    conn = get_db()
    conn.execute("DELETE FROM watch_history")
    conn.commit()
    conn.close()


# --- Weight Rules ---

def get_weight_rules():
    conn = get_db()
    rows = conn.execute("SELECT * FROM weight_rules ORDER BY created_at DESC").fetchall()
    conn.close()
    return [dict(r) for r in rows]


def add_weight_rule(rule_type: str, match_value: str, multiplier: float):
    conn = get_db()
    conn.execute(
        "INSERT OR REPLACE INTO weight_rules (rule_type, match_value, multiplier, created_at) VALUES (?,?,?,?)",
        (rule_type, match_value, multiplier, time.time())
    )
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


def delete_weight_rule(rule_id: int):
    conn = get_db()
    conn.execute("DELETE FROM weight_rules WHERE id = ?", (rule_id,))
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


# --- Attributes ---

def get_attributes():
    conn = get_db()
    rows = conn.execute("SELECT name, description FROM attributes ORDER BY name").fetchall()
    conn.close()
    return [dict(r) for r in rows]


def add_attribute(name: str, description: str = ""):
    conn = get_db()
    conn.execute(
        "INSERT OR IGNORE INTO attributes (name, description, created_at) VALUES (?,?,?)",
        (name, description, time.time())
    )
    conn.commit()
    conn.close()


def remove_attribute(name: str):
    conn = get_db()
    conn.execute("DELETE FROM attributes WHERE name = ?", (name,))
    conn.execute("DELETE FROM video_attribute_scores WHERE attribute = ?", (name,))
    conn.execute("DELETE FROM channel_attribute_scores WHERE attribute = ?", (name,))
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


# --- Video Attribute Scores ---

def get_video_attribute_scores(video_id: str):
    conn = get_db()
    rows = conn.execute(
        "SELECT attribute, score FROM video_attribute_scores WHERE video_id = ? ORDER BY attribute",
        (video_id,)
    ).fetchall()
    conn.close()
    return {r["attribute"]: r["score"] for r in rows}


def set_video_attribute_score(video_id: str, attribute: str, score: float):
    conn = get_db()
    conn.execute(
        "INSERT OR REPLACE INTO video_attribute_scores (video_id, attribute, score, scored_at) VALUES (?,?,?,?)",
        (video_id, attribute, max(0.0, min(10.0, score)), time.time())
    )
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


def delete_video_attribute_score(video_id: str, attribute: str):
    conn = get_db()
    conn.execute(
        "DELETE FROM video_attribute_scores WHERE video_id = ? AND attribute = ?",
        (video_id, attribute)
    )
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


# --- Channel Attribute Scores ---

def get_channel_attribute_scores(channel_id: str):
    conn = get_db()
    rows = conn.execute(
        "SELECT attribute, score FROM channel_attribute_scores WHERE channel_id = ? ORDER BY attribute",
        (channel_id,)
    ).fetchall()
    conn.close()
    return {r["attribute"]: r["score"] for r in rows}


def set_channel_attribute_score(channel_id: str, channel_name: str, attribute: str, score: float):
    conn = get_db()
    conn.execute(
        "INSERT OR REPLACE INTO channel_attribute_scores (channel_id, channel_name, attribute, score, scored_at) VALUES (?,?,?,?,?)",
        (channel_id, channel_name, attribute, max(0.0, min(10.0, score)), time.time())
    )
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


def delete_channel_attribute_score(channel_id: str, attribute: str):
    conn = get_db()
    conn.execute(
        "DELETE FROM channel_attribute_scores WHERE channel_id = ? AND attribute = ?",
        (channel_id, attribute)
    )
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


# Initialize on import
def migrate_progress_schema():
    conn = get_db()
    cols = {row[1] for row in conn.execute("PRAGMA table_info(watch_progress)").fetchall()}
    if "media_type" not in cols:
        conn.execute("ALTER TABLE watch_progress ADD COLUMN media_type TEXT NOT NULL DEFAULT 'video'")
        conn.commit()
    conn.close()


def migrate_history_listen_counts():
    conn = get_db()
    cols = {row[1] for row in conn.execute("PRAGMA table_info(watch_history)").fetchall()}
    if "listen_count" not in cols:
        conn.execute("ALTER TABLE watch_history ADD COLUMN listen_count INTEGER NOT NULL DEFAULT 1")
    if "first_listened_at" not in cols:
        conn.execute("ALTER TABLE watch_history ADD COLUMN first_listened_at REAL")
    conn.execute(
        """
        UPDATE watch_history
        SET listen_count = COALESCE(listen_count, 1),
            first_listened_at = COALESCE(first_listened_at, watched_at)
        """
    )
    conn.commit()
    conn.close()


def migrate_feed_published_at():
    """YouTube upload time (unix seconds) for display and mild recency ranking; optional on older rows."""
    conn = get_db()
    cols = {row[1] for row in conn.execute("PRAGMA table_info(feed_recommendations)").fetchall()}
    if "published_at" not in cols:
        conn.execute("ALTER TABLE feed_recommendations ADD COLUMN published_at REAL")
        conn.commit()
    conn.close()


def migrate_ratings_to_numeric():
    """Convert TEXT ratings (like/dislike/life_changing) to INTEGER 1-10 (idempotent)."""
    conn = get_db()

    # Check if video_ratings still uses text by looking for known text values
    row = conn.execute("SELECT rating FROM video_ratings WHERE rating IN ('like', 'dislike', 'life_changing') LIMIT 1").fetchone()
    if row:
        TEXT_TO_INT = {'life_changing': 10, 'like': 7, 'dislike': 1}
        for text, num in TEXT_TO_INT.items():
            conn.execute("UPDATE video_ratings SET rating = ? WHERE rating = ?", (num, text))
        conn.commit()

    row = conn.execute("SELECT rating FROM channel_ratings WHERE rating IN ('like', 'dislike', 'life_changing') LIMIT 1").fetchone()
    if row:
        TEXT_TO_INT = {'life_changing': 10, 'like': 7, 'dislike': 1}
        for text, num in TEXT_TO_INT.items():
            conn.execute("UPDATE channel_ratings SET rating = ? WHERE rating = ?", (num, text))
        conn.commit()

    conn.close()


init_db()
migrate_edges()
migrate_playlist_sync_schema()
migrate_music_tag_schema()
migrate_progress_schema()
migrate_history_listen_counts()
migrate_ratings_to_numeric()
migrate_feed_published_at()


# ─── Channel stats (browse / manage subscriptions) ───────────────────────────

def _init_channel_stats():
    conn = get_db()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS channel_stats (
            channel_id TEXT PRIMARY KEY,
            channel_name TEXT,
            thumbnail TEXT,
            sub_count INTEGER,
            video_count INTEGER,
            last_upload_at REAL,
            avg_interval_days REAL,
            pattern TEXT,
            themes TEXT,
            recent_videos TEXT,
            fetched_at REAL
        )
    """)
    conn.commit()
    conn.close()

_init_channel_stats()


def save_channel_stats(channel_id: str, channel_name: str, thumbnail: str,
                       sub_count, video_count, last_upload_at, avg_interval_days,
                       pattern: str, themes: list, recent_videos: list):
    import json
    conn = get_db()
    conn.execute("""
        INSERT OR REPLACE INTO channel_stats
        (channel_id, channel_name, thumbnail, sub_count, video_count, last_upload_at,
         avg_interval_days, pattern, themes, recent_videos, fetched_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)
    """, (channel_id, channel_name, thumbnail, sub_count, video_count,
          last_upload_at, avg_interval_days, pattern,
          ','.join(themes), json.dumps(recent_videos), time.time()))
    conn.commit()
    conn.close()


def get_stale_channel_ids(max_age_hours: int = 48) -> list:
    """Return subscribed channels that haven't been refreshed recently."""
    conn = get_db()
    cutoff = time.time() - max_age_hours * 3600
    rows = conn.execute("""
        SELECT s.channel_id, s.channel_name FROM subscriptions s
        LEFT JOIN channel_stats cs ON cs.channel_id = s.channel_id
        WHERE cs.channel_id IS NULL OR cs.fetched_at < ?
        ORDER BY cs.fetched_at ASC
    """, (cutoff,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_channel_browse_page(page: int = 1, per_page: int = 20,
                             pattern: str = '', hide_rated: bool = False,
                             sort: str = 'name', search: str = '',
                             hide_categorized: bool = False):
    """Return paginated subscribed channels with cached stats for the browse view."""
    conn = get_db()
    where = []
    params: list = []

    if search:
        where.append("s.channel_name LIKE ?")
        params.append(f'%{search}%')
    if pattern:
        where.append("COALESCE(cs.pattern,'unknown') = ?")
        params.append(pattern)
    if hide_rated:
        where.append("cr.rating IS NULL")
    if hide_categorized:
        where.append("cca.category_id IS NULL")

    where_clause = ("WHERE " + " AND ".join(where)) if where else ""

    order_map = {
        'name':        's.channel_name COLLATE NOCASE ASC',
        'last_upload': 'cs.last_upload_at DESC NULLS LAST',
        'rating':      'CAST(cr.rating AS INTEGER) DESC NULLS LAST',
        'rating_date': 'CAST(cr.rating AS INTEGER) DESC NULLS LAST, cs.last_upload_at DESC NULLS LAST',
        'video_count': 'cs.video_count DESC NULLS LAST',
        'pattern':     'COALESCE(cs.pattern,"zzz") ASC',
    }
    order = order_map.get(sort, order_map['name'])

    total = conn.execute(f"""
        SELECT COUNT(*) FROM subscriptions s
        LEFT JOIN channel_stats cs ON cs.channel_id = s.channel_id
        LEFT JOIN channel_ratings cr ON cr.channel_id = s.channel_id
        LEFT JOIN channel_category_assignments cca ON cca.channel_id = s.channel_id
        {where_clause}
    """, params).fetchone()[0]

    offset = (page - 1) * per_page
    rows = conn.execute(f"""
        SELECT s.channel_id, s.channel_name,
               COALESCE(cs.thumbnail, s.thumbnail) as thumbnail,
               cs.sub_count, cs.video_count,
               cs.last_upload_at, cs.avg_interval_days, cs.pattern,
               cs.themes, cs.recent_videos, cs.fetched_at,
               cr.rating,
               cat.name as category_name, cat.id as category_id
        FROM subscriptions s
        LEFT JOIN channel_stats cs ON cs.channel_id = s.channel_id
        LEFT JOIN channel_ratings cr ON cr.channel_id = s.channel_id
        LEFT JOIN channel_category_assignments cca ON cca.channel_id = s.channel_id
        LEFT JOIN categories cat ON cat.id = cca.category_id
        {where_clause}
        ORDER BY {order}
        LIMIT ? OFFSET ?
    """, params + [per_page, offset]).fetchall()

    # Gather all video_ids across cards to batch-fetch ratings
    import json
    all_video_ids = []
    items = []
    for r in rows:
        d = dict(r)
        videos = []
        if d.get('recent_videos'):
            try:
                videos = json.loads(d['recent_videos'])
            except Exception:
                videos = []
        d['recent_videos'] = videos
        d['themes'] = [t.strip() for t in (d.get('themes') or '').split(',') if t.strip()]
        all_video_ids.extend(v.get('video_id') for v in videos if v.get('video_id'))
        items.append(d)

    # Batch-fetch video ratings for all recent videos
    video_ratings: dict = {}
    if all_video_ids:
        ph = ','.join('?' * len(all_video_ids))
        rating_rows = conn.execute(
            f"SELECT video_id, rating FROM video_ratings WHERE video_id IN ({ph})",
            all_video_ids
        ).fetchall()
        video_ratings = {r['video_id']: r['rating'] for r in rating_rows}

    conn.close()

    for item in items:
        for v in item['recent_videos']:
            vid = v.get('video_id')
            if vid and vid in video_ratings:
                v['my_rating'] = video_ratings[vid]

    return {'items': items, 'total': total, 'page': page, 'per_page': per_page}


def get_channel_stats_summary():
    """Return count of cached vs total subscriptions and pattern breakdown."""
    conn = get_db()
    total = conn.execute("SELECT COUNT(*) FROM subscriptions").fetchone()[0]
    cached = conn.execute("SELECT COUNT(*) FROM channel_stats").fetchone()[0]
    patterns = conn.execute("""
        SELECT COALESCE(cs.pattern, 'uncached') as pattern, COUNT(*) as cnt
        FROM subscriptions s
        LEFT JOIN channel_stats cs ON cs.channel_id = s.channel_id
        GROUP BY pattern
    """).fetchall()
    conn.close()
    return {
        'total': total,
        'cached': cached,
        'patterns': {r['pattern']: r['cnt'] for r in patterns},
    }


def get_liked_videos(limit: int = 200, offset: int = 0, sort: str = 'rating'):
    """Return videos rated 7+, enriched with metadata from history/feed, with sorting."""
    valid_orders = {
        'rating': 'vr.rating DESC, vr.rated_at DESC',
        'date': 'vr.rated_at DESC',
        'title': 'LOWER(COALESCE(wh.title, fr.title)) ASC',
        'channel': 'LOWER(COALESCE(wh.author, fr.author)) ASC',
        'duration': 'COALESCE(wh.duration, fr.duration) DESC',
    }
    order_clause = valid_orders.get(sort, valid_orders['rating'])
    conn = get_db()
    rows = conn.execute(f"""
        SELECT vr.video_id, vr.rating, vr.rated_at,
               COALESCE(wh.title, fr.title) as title,
               COALESCE(wh.thumbnail, fr.thumbnail) as thumbnail,
               COALESCE(wh.duration, fr.duration) as duration,
               COALESCE(wh.author, fr.author) as author,
               COALESCE(wh.author_id, fr.author_id) as author_id
        FROM video_ratings vr
        LEFT JOIN watch_history wh ON wh.video_id = vr.video_id
        LEFT JOIN (
            SELECT video_id, title, thumbnail, duration, author, author_id
            FROM feed_recommendations
            GROUP BY video_id
        ) fr ON fr.video_id = vr.video_id
        WHERE vr.rating >= 7
        ORDER BY {order_clause}
        LIMIT ? OFFSET ?
    """, (limit, offset)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


# ============================================================
# V2 CATEGORIES / TAGS  (appended migration)
# ============================================================

def init_categories_db():
    """Initialize the v2 category/tag tables."""
    conn = get_db()
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS categories (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
            description TEXT DEFAULT '',
            created_at REAL NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_cat_name_parent
            ON categories(name, COALESCE(parent_id, -1));

        CREATE TABLE IF NOT EXISTS tags (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE COLLATE NOCASE,
            description TEXT DEFAULT '',
            created_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS category_tags (
            category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
            tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
            PRIMARY KEY (category_id, tag_id)
        );

        CREATE TABLE IF NOT EXISTS video_tags (
            video_id TEXT NOT NULL,
            tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
            PRIMARY KEY (video_id, tag_id)
        );

        CREATE TABLE IF NOT EXISTS channel_tags (
            channel_id TEXT NOT NULL,
            tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
            PRIMARY KEY (channel_id, tag_id)
        );

        CREATE TABLE IF NOT EXISTS video_category_assignments (
            video_id TEXT PRIMARY KEY,
            category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
            source TEXT NOT NULL DEFAULT 'user',
            updated_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS channel_category_assignments (
            channel_id TEXT PRIMARY KEY,
            category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
            source TEXT NOT NULL DEFAULT 'user',
            updated_at REAL NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_vca_cat ON video_category_assignments(category_id);
        CREATE INDEX IF NOT EXISTS idx_cca_cat ON channel_category_assignments(category_id);
        CREATE INDEX IF NOT EXISTS idx_vtag_tag ON video_tags(tag_id);
        CREATE INDEX IF NOT EXISTS idx_ctag_tag ON channel_tags(tag_id);
        CREATE INDEX IF NOT EXISTS idx_cattag_cat ON category_tags(category_id);
    """)
    conn.commit()
    conn.close()


def _get_category_path(conn, category_id):
    parts = []
    cur_id = category_id
    visited = set()
    while cur_id is not None:
        if cur_id in visited:
            break
        visited.add(cur_id)
        row = conn.execute('SELECT name, parent_id FROM categories WHERE id=?', (cur_id,)).fetchone()
        if not row:
            break
        parts.append(row['name'])
        cur_id = row['parent_id']
    parts.reverse()
    return '/'.join(parts)


def _build_category_tree(conn, parent_id=None):
    rows = conn.execute(
        'SELECT id, name, description FROM categories WHERE parent_id IS ? ORDER BY name COLLATE NOCASE',
        (parent_id,)
    ).fetchall()
    result = []
    for r in rows:
        vid_count = conn.execute('SELECT COUNT(*) FROM video_category_assignments WHERE category_id=?', (r['id'],)).fetchone()[0]
        ch_count = conn.execute('SELECT COUNT(*) FROM channel_category_assignments WHERE category_id=?', (r['id'],)).fetchone()[0]
        tags = conn.execute('''
            SELECT t.id, t.name FROM category_tags ct
            JOIN tags t ON t.id = ct.tag_id
            WHERE ct.category_id=? ORDER BY t.name COLLATE NOCASE
        ''', (r['id'],)).fetchall()
        children = _build_category_tree(conn, r['id'])
        result.append({
            'id': r['id'], 'name': r['name'], 'description': r['description'] or '',
            'video_count': vid_count, 'channel_count': ch_count,
            'tags': [dict(t) for t in tags], 'children': children,
        })
    return result


def create_category(name: str, parent_id=None, description: str = '') -> int:
    conn = get_db()
    cur = conn.execute(
        'INSERT INTO categories (name, parent_id, description, created_at) VALUES (?,?,?,?)',
        (name.strip(), parent_id, description, time.time())
    )
    conn.commit()
    cat_id = cur.lastrowid
    conn.close()
    return cat_id


def update_category(cat_id: int, name: str = None, parent_id=None, description: str = None, clear_parent: bool = False):
    conn = get_db()
    if name is not None:
        conn.execute('UPDATE categories SET name=? WHERE id=?', (name.strip(), cat_id))
    if description is not None:
        conn.execute('UPDATE categories SET description=? WHERE id=?', (description, cat_id))
    if clear_parent:
        conn.execute('UPDATE categories SET parent_id=NULL WHERE id=?', (cat_id,))
    elif parent_id is not None:
        conn.execute('UPDATE categories SET parent_id=? WHERE id=?', (parent_id, cat_id))
    conn.commit()
    conn.close()


def delete_category(cat_id: int):
    conn = get_db()
    row = conn.execute('SELECT parent_id FROM categories WHERE id=?', (cat_id,)).fetchone()
    if row:
        parent_id = row['parent_id']
        conn.execute('UPDATE categories SET parent_id=? WHERE parent_id=?', (parent_id, cat_id))
        conn.execute('UPDATE video_category_assignments SET category_id=NULL WHERE category_id=?', (cat_id,))
        conn.execute('UPDATE channel_category_assignments SET category_id=NULL WHERE category_id=?', (cat_id,))
        conn.execute('DELETE FROM categories WHERE id=?', (cat_id,))
    conn.commit()
    conn.close()


def get_category_by_id(cat_id: int):
    conn = get_db()
    row = conn.execute('SELECT id, name, parent_id, description, created_at FROM categories WHERE id=?', (cat_id,)).fetchone()
    if not row:
        conn.close()
        return None
    path = _get_category_path(conn, cat_id)
    tags = conn.execute('''
        SELECT t.id, t.name, t.description FROM category_tags ct
        JOIN tags t ON t.id = ct.tag_id WHERE ct.category_id=? ORDER BY t.name COLLATE NOCASE
    ''', (cat_id,)).fetchall()
    vc = conn.execute('SELECT COUNT(*) FROM video_category_assignments WHERE category_id=?', (cat_id,)).fetchone()[0]
    cc = conn.execute('SELECT COUNT(*) FROM channel_category_assignments WHERE category_id=?', (cat_id,)).fetchone()[0]
    # parent info
    parent = None
    if row['parent_id']:
        pr = conn.execute('SELECT id, name FROM categories WHERE id=?', (row['parent_id'],)).fetchone()
        if pr:
            parent = {'id': pr['id'], 'name': pr['name'], 'path': _get_category_path(conn, pr['id'])}
    conn.close()
    return {
        'id': row['id'], 'name': row['name'], 'parent_id': row['parent_id'],
        'parent': parent, 'description': row['description'] or '',
        'path': path, 'created_at': row['created_at'],
        'tags': [dict(t) for t in tags], 'video_count': vc, 'channel_count': cc,
    }


def get_categories_tree():
    conn = get_db()
    tree = _build_category_tree(conn)
    conn.close()
    return tree


def search_categories(q: str, limit: int = 20):
    conn = get_db()
    rows = conn.execute(
        'SELECT id FROM categories WHERE name LIKE ? ORDER BY name COLLATE NOCASE LIMIT ?',
        (f'%{q}%', limit)
    ).fetchall()
    results = []
    for r in rows:
        cat = get_category_by_id(r['id'])
        if cat:
            results.append(cat)
    conn.close()
    return results


def get_category_descendant_ids(conn, cat_id: int):
    ids = [cat_id]
    queue = [cat_id]
    while queue:
        cur = queue.pop()
        children = conn.execute('SELECT id FROM categories WHERE parent_id=?', (cur,)).fetchall()
        for c in children:
            ids.append(c['id'])
            queue.append(c['id'])
    return ids


def get_category_videos(cat_id: int, include_children: bool = True, limit: int = 50, offset: int = 0):
    conn = get_db()
    cat_ids = get_category_descendant_ids(conn, cat_id) if include_children else [cat_id]
    ph = ','.join('?' * len(cat_ids))
    rows = conn.execute(f'''
        SELECT vca.video_id, vca.source, vca.updated_at,
               COALESCE(wh.title, fr.title) as title,
               COALESCE(wh.thumbnail, fr.thumbnail) as thumbnail,
               COALESCE(wh.duration, fr.duration) as duration,
               COALESCE(wh.author, fr.author) as author,
               COALESCE(wh.author_id, fr.author_id) as author_id
        FROM video_category_assignments vca
        LEFT JOIN watch_history wh ON wh.video_id = vca.video_id
        LEFT JOIN (SELECT video_id, title, thumbnail, duration, author, author_id
                   FROM feed_recommendations GROUP BY video_id) fr ON fr.video_id = vca.video_id
        WHERE vca.category_id IN ({ph})
        ORDER BY vca.updated_at DESC LIMIT ? OFFSET ?
    ''', (*cat_ids, limit, offset)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_category_channels(cat_id: int, include_children: bool = True, limit: int = 50, offset: int = 0):
    conn = get_db()
    cat_ids = get_category_descendant_ids(conn, cat_id) if include_children else [cat_id]
    ph = ','.join('?' * len(cat_ids))
    rows = conn.execute(f'''
        SELECT cca.channel_id, cca.source, cca.updated_at,
               COALESCE(s.channel_name, cs.channel_name) as channel_name,
               COALESCE(s.thumbnail, cs.thumbnail) as thumbnail
        FROM channel_category_assignments cca
        LEFT JOIN subscriptions s ON s.channel_id = cca.channel_id
        LEFT JOIN channel_stats cs ON cs.channel_id = cca.channel_id
        WHERE cca.category_id IN ({ph})
        ORDER BY cca.updated_at DESC LIMIT ? OFFSET ?
    ''', (*cat_ids, limit, offset)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def create_tag(name: str, description: str = '') -> int:
    conn = get_db()
    cur = conn.execute('INSERT INTO tags (name, description, created_at) VALUES (?,?,?)', (name.strip(), description, time.time()))
    conn.commit()
    tag_id = cur.lastrowid
    conn.close()
    return tag_id


def delete_tag(tag_id: int):
    conn = get_db()
    conn.execute('DELETE FROM tags WHERE id=?', (tag_id,))
    conn.commit()
    conn.close()


def get_all_tags(limit: int = 500):
    conn = get_db()
    rows = conn.execute('''
        SELECT t.id, t.name, t.description,
               (SELECT COUNT(*) FROM video_tags WHERE tag_id=t.id) as video_count,
               (SELECT COUNT(*) FROM channel_tags WHERE tag_id=t.id) as channel_count,
               (SELECT COUNT(*) FROM category_tags WHERE tag_id=t.id) as category_count
        FROM tags t ORDER BY t.name COLLATE NOCASE LIMIT ?
    ''', (limit,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def search_tags(q: str, limit: int = 15):
    conn = get_db()
    rows = conn.execute('''
        SELECT t.id, t.name, t.description,
               (SELECT COUNT(*) FROM video_tags WHERE tag_id=t.id) +
               (SELECT COUNT(*) FROM channel_tags WHERE tag_id=t.id) as uses
        FROM tags t WHERE t.name LIKE ?
        ORDER BY uses DESC, t.name COLLATE NOCASE LIMIT ?
    ''', (f'%{q}%', limit)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def check_tag_category_conflicts(tag_name: str):
    words = set(w.lower() for w in tag_name.split() if len(w) > 2)
    if not words:
        return []
    conn = get_db()
    cats = conn.execute('SELECT name FROM categories').fetchall()
    conn.close()
    conflicts = []
    for c in cats:
        cat_words = set(w.lower() for w in c['name'].split() if len(w) > 2)
        if words & cat_words:
            conflicts.append(c['name'])
    return conflicts


def add_category_tag(category_id: int, tag_id: int):
    conn = get_db()
    conn.execute('INSERT OR IGNORE INTO category_tags (category_id, tag_id) VALUES (?,?)', (category_id, tag_id))
    conn.commit()
    conn.close()


def remove_category_tag(category_id: int, tag_id: int):
    conn = get_db()
    conn.execute('DELETE FROM category_tags WHERE category_id=? AND tag_id=?', (category_id, tag_id))
    conn.commit()
    conn.close()


def set_video_category_v2(video_id: str, category_id: int, source: str = 'user'):
    conn = get_db()
    now = time.time()
    conn.execute(
        'INSERT OR REPLACE INTO video_category_assignments (video_id, category_id, source, updated_at) VALUES (?,?,?,?)',
        (video_id, category_id, source, now)
    )
    path = _get_category_path(conn, category_id)
    if path:
        conn.execute(
            'INSERT OR REPLACE INTO video_categories (video_id, category, source, updated_at) VALUES (?,?,?,?)',
            (video_id, path, source, now)
        )
    conn.commit()
    conn.close()


def remove_video_category_v2(video_id: str):
    conn = get_db()
    conn.execute('UPDATE video_category_assignments SET category_id=NULL WHERE video_id=?', (video_id,))
    conn.commit()
    conn.close()


def get_video_assignment(video_id: str):
    conn = get_db()
    row = conn.execute('SELECT category_id, source FROM video_category_assignments WHERE video_id=?', (video_id,)).fetchone()
    category = None
    if row and row['category_id']:
        cr = conn.execute('SELECT id, name FROM categories WHERE id=?', (row['category_id'],)).fetchone()
        if cr:
            category = {'id': cr['id'], 'name': cr['name'], 'path': _get_category_path(conn, cr['id'])}
    tags = conn.execute('''
        SELECT t.id, t.name FROM video_tags vt JOIN tags t ON t.id=vt.tag_id
        WHERE vt.video_id=? ORDER BY t.name COLLATE NOCASE
    ''', (video_id,)).fetchall()
    conn.close()
    return {'category': category, 'tags': [dict(t) for t in tags], 'source': row['source'] if row else None}


def add_video_tag(video_id: str, tag_id: int):
    conn = get_db()
    conn.execute('INSERT OR IGNORE INTO video_tags (video_id, tag_id) VALUES (?,?)', (video_id, tag_id))
    conn.commit()
    conn.close()


def remove_video_tag(video_id: str, tag_id: int):
    conn = get_db()
    conn.execute('DELETE FROM video_tags WHERE video_id=? AND tag_id=?', (video_id, tag_id))
    conn.commit()
    conn.close()


def set_channel_category_v2(channel_id: str, category_id: int, source: str = 'user'):
    conn = get_db()
    now = time.time()
    conn.execute(
        'INSERT OR REPLACE INTO channel_category_assignments (channel_id, category_id, source, updated_at) VALUES (?,?,?,?)',
        (channel_id, category_id, source, now)
    )
    conn.commit()
    conn.close()


def remove_channel_category_v2(channel_id: str):
    conn = get_db()
    conn.execute('UPDATE channel_category_assignments SET category_id=NULL WHERE channel_id=?', (channel_id,))
    conn.commit()
    conn.close()


def get_channel_assignment(channel_id: str):
    conn = get_db()
    row = conn.execute('SELECT category_id, source FROM channel_category_assignments WHERE channel_id=?', (channel_id,)).fetchone()
    category = None
    if row and row['category_id']:
        cr = conn.execute('SELECT id, name FROM categories WHERE id=?', (row['category_id'],)).fetchone()
        if cr:
            category = {'id': cr['id'], 'name': cr['name'], 'path': _get_category_path(conn, cr['id'])}
    tags = conn.execute('''
        SELECT t.id, t.name FROM channel_tags ct JOIN tags t ON t.id=ct.tag_id
        WHERE ct.channel_id=? ORDER BY t.name COLLATE NOCASE
    ''', (channel_id,)).fetchall()
    conn.close()
    return {'category': category, 'tags': [dict(t) for t in tags], 'source': row['source'] if row else None}


def add_channel_tag(channel_id: str, tag_id: int):
    conn = get_db()
    conn.execute('INSERT OR IGNORE INTO channel_tags (channel_id, tag_id) VALUES (?,?)', (channel_id, tag_id))
    conn.commit()
    conn.close()


def ensure_channel_in_music_section(channel_id: str | None) -> bool:
    """Tag the channel with *music* so it matches `get_music_labeled_channel_ids` / main-feed exclusion."""
    if not channel_id or not str(channel_id).strip():
        return False
    cid = str(channel_id).strip()
    conn = get_db()
    try:
        row = conn.execute("SELECT id FROM tags WHERE LOWER(name) = 'music' LIMIT 1").fetchone()
        if row:
            tag_id = int(row['id'])
        else:
            cur = conn.execute(
                'INSERT INTO tags (name, description, created_at) VALUES (?,?,?)',
                ('music', 'Music section / subscriptions', time.time()),
            )
            tag_id = int(cur.lastrowid)
        conn.execute('INSERT OR IGNORE INTO channel_tags (channel_id, tag_id) VALUES (?,?)', (cid, tag_id))
        conn.commit()
    finally:
        conn.close()
    return True


def remove_channel_tag(channel_id: str, tag_id: int):
    conn = get_db()
    conn.execute('DELETE FROM channel_tags WHERE channel_id=? AND tag_id=?', (channel_id, tag_id))
    conn.commit()
    conn.close()


def suggest_tags(q: str = '', category_id: int = None, video_id: str = None, channel_id: str = None, limit: int = 10):
    conn = get_db()
    excluded = set()
    if video_id:
        excluded = {r['tag_id'] for r in conn.execute('SELECT tag_id FROM video_tags WHERE video_id=?', (video_id,)).fetchall()}
    elif channel_id:
        excluded = {r['tag_id'] for r in conn.execute('SELECT tag_id FROM channel_tags WHERE channel_id=?', (channel_id,)).fetchall()}

    suggestions = []
    seen = set()

    if category_id:
        for t in conn.execute('''
            SELECT t.id, t.name, t.description, "category" as source FROM category_tags ct
            JOIN tags t ON t.id=ct.tag_id WHERE ct.category_id=? AND (? = "" OR t.name LIKE ?)
            ORDER BY t.name COLLATE NOCASE
        ''', (category_id, q, f'%{q}%')).fetchall():
            if t['id'] not in excluded and t['id'] not in seen:
                suggestions.append(dict(t)); seen.add(t['id'])

        for t in conn.execute('''
            SELECT t.id, t.name, t.description, COUNT(*) as uses, "peer" as source
            FROM video_category_assignments vca JOIN video_tags vt ON vt.video_id=vca.video_id
            JOIN tags t ON t.id=vt.tag_id
            WHERE vca.category_id=? AND (? = "" OR t.name LIKE ?)
            GROUP BY t.id ORDER BY uses DESC LIMIT ?
        ''', (category_id, q, f'%{q}%', limit)).fetchall():
            if t['id'] not in excluded and t['id'] not in seen:
                suggestions.append(dict(t)); seen.add(t['id'])

    for t in conn.execute('''
        SELECT t.id, t.name, t.description,
               (SELECT COUNT(*) FROM video_tags WHERE tag_id=t.id) +
               (SELECT COUNT(*) FROM channel_tags WHERE tag_id=t.id) as uses, "global" as source
        FROM tags t WHERE (? = "" OR t.name LIKE ?)
        ORDER BY uses DESC, t.name COLLATE NOCASE LIMIT ?
    ''', (q, f'%{q}%', limit * 2)).fetchall():
        if t['id'] not in excluded and t['id'] not in seen:
            suggestions.append(dict(t)); seen.add(t['id'])

    conn.close()
    return suggestions[:limit]


def get_tag_by_id(tag_id: int):
    conn = get_db()
    row = conn.execute('SELECT id, name, description, created_at FROM tags WHERE id=?', (tag_id,)).fetchone()
    if not row:
        conn.close()
        return None
    vc = conn.execute('SELECT COUNT(*) FROM video_tags WHERE tag_id=?', (tag_id,)).fetchone()[0]
    cc = conn.execute('SELECT COUNT(*) FROM channel_tags WHERE tag_id=?', (tag_id,)).fetchone()[0]
    conn.close()
    return {**dict(row), 'video_count': vc, 'channel_count': cc}


def get_album_rating(album_key: str):
    if not album_key:
        return None
    conn = get_db()
    row = conn.execute(
        """
        SELECT album_key, album_title, album_artist, cover_art, source,
               playlist_id, playlist_title, CAST(rating AS INTEGER) AS rating, rated_at
        FROM album_ratings
        WHERE album_key = ?
        """,
        (album_key,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def set_album_rating(album_key: str, album_title: str, album_artist: str, cover_art: str,
                     source: str, playlist_id: str | None, playlist_title: str | None,
                     rating: int):
    if not album_key:
        return
    conn = get_db()
    conn.execute(
        """
        INSERT OR REPLACE INTO album_ratings
            (album_key, album_title, album_artist, cover_art, source, playlist_id, playlist_title, rating, rated_at)
        VALUES (?,?,?,?,?,?,?,?,?)
        """,
        (
            album_key,
            album_title,
            album_artist,
            cover_art,
            source,
            playlist_id,
            playlist_title,
            int(rating),
            time.time(),
        ),
    )
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


def delete_album_rating(album_key: str):
    if not album_key:
        return
    conn = get_db()
    conn.execute("DELETE FROM album_ratings WHERE album_key = ?", (album_key,))
    conn.execute("DELETE FROM ppr_scores")
    conn.commit()
    conn.close()


def upsert_album_tracks(album_key: str, album_title: str, album_artist: str,
                        playlist_id: str | None, playlist_title: str | None,
                        video_ids: list[str]):
    if not album_key or not video_ids:
        return
    conn = get_db()
    now = time.time()
    for index, video_id in enumerate(video_ids):
        conn.execute(
            """
            INSERT INTO album_tracks
                (video_id, album_key, album_title, album_artist, playlist_id, playlist_title, track_index, added_at)
            VALUES (?,?,?,?,?,?,?,?)
            ON CONFLICT(video_id) DO UPDATE SET
                album_key=excluded.album_key,
                album_title=excluded.album_title,
                album_artist=excluded.album_artist,
                playlist_id=excluded.playlist_id,
                playlist_title=excluded.playlist_title,
                track_index=excluded.track_index,
                added_at=excluded.added_at
            """,
            (video_id, album_key, album_title, album_artist, playlist_id, playlist_title, index, now),
        )
    conn.commit()
    conn.close()


def get_artist_follow(artist_name: str):
    artist_key = normalize_artist_key(artist_name)
    if not artist_key:
        return None
    conn = get_db()
    row = conn.execute(
        """
        SELECT *
        FROM artist_follows
        WHERE artist_key = ?
        """,
        (artist_key,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def list_artist_follows(limit: int = 100):
    conn = get_db()
    rows = conn.execute(
        """
        SELECT *
        FROM artist_follows
        ORDER BY updated_at DESC, artist_name COLLATE NOCASE ASC
        LIMIT ?
        """,
        (max(1, int(limit)),),
    ).fetchall()
    conn.close()
    return [dict(row) for row in rows]


def save_artist_follow(
    artist_name: str,
    *,
    image: str | None = None,
    source: str | None = None,
    spotify_artist_id: str | None = None,
    deezer_artist_id: str | None = None,
    itunes_artist_id: str | None = None,
):
    artist_key = normalize_artist_key(artist_name)
    if not artist_key:
        return None

    existing = get_artist_follow(artist_name)
    now = time.time()
    conn = get_db()
    conn.execute(
        """
        INSERT INTO artist_follows (
            artist_key,
            artist_name,
            image,
            source,
            spotify_artist_id,
            deezer_artist_id,
            itunes_artist_id,
            last_release_key,
            last_release_title,
            last_release_date,
            last_release_cover_art,
            last_release_source,
            last_checked_at,
            created_at,
            updated_at
        )
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(artist_key) DO UPDATE SET
            artist_name=excluded.artist_name,
            image=COALESCE(NULLIF(excluded.image, ''), artist_follows.image),
            source=COALESCE(NULLIF(excluded.source, ''), artist_follows.source),
            spotify_artist_id=COALESCE(NULLIF(excluded.spotify_artist_id, ''), artist_follows.spotify_artist_id),
            deezer_artist_id=COALESCE(NULLIF(excluded.deezer_artist_id, ''), artist_follows.deezer_artist_id),
            itunes_artist_id=COALESCE(NULLIF(excluded.itunes_artist_id, ''), artist_follows.itunes_artist_id),
            last_release_key=COALESCE(excluded.last_release_key, artist_follows.last_release_key),
            last_release_title=COALESCE(excluded.last_release_title, artist_follows.last_release_title),
            last_release_date=COALESCE(excluded.last_release_date, artist_follows.last_release_date),
            last_release_cover_art=COALESCE(excluded.last_release_cover_art, artist_follows.last_release_cover_art),
            last_release_source=COALESCE(excluded.last_release_source, artist_follows.last_release_source),
            last_checked_at=COALESCE(excluded.last_checked_at, artist_follows.last_checked_at),
            updated_at=excluded.updated_at
        """,
        (
            artist_key,
            artist_name.strip(),
            image or (existing or {}).get("image"),
            source or (existing or {}).get("source"),
            spotify_artist_id or (existing or {}).get("spotify_artist_id"),
            deezer_artist_id or (existing or {}).get("deezer_artist_id"),
            itunes_artist_id or (existing or {}).get("itunes_artist_id"),
            (existing or {}).get("last_release_key"),
            (existing or {}).get("last_release_title"),
            (existing or {}).get("last_release_date"),
            (existing or {}).get("last_release_cover_art"),
            (existing or {}).get("last_release_source"),
            (existing or {}).get("last_checked_at"),
            (existing or {}).get("created_at") or now,
            now,
        ),
    )
    conn.commit()
    conn.close()
    return get_artist_follow(artist_name)


def delete_artist_follow(artist_name: str):
    artist_key = normalize_artist_key(artist_name)
    if not artist_key:
        return
    conn = get_db()
    conn.execute("DELETE FROM artist_follows WHERE artist_key = ?", (artist_key,))
    conn.commit()
    conn.close()


def sync_artist_follows_from_album_ratings(min_rating: int = 8) -> dict[str, int]:
    """Create artist_follows rows for every distinct album artist with rating >= min_rating.

    Call this to backfill follows for users who rated albums before auto-follow existed,
    or who rated from screens that did not trigger follow.
    """
    min_rating = max(1, min(10, int(min_rating)))
    conn = get_db()
    rows = conn.execute(
        """
        SELECT DISTINCT TRIM(album_artist) AS artist_name
        FROM album_ratings
        WHERE rating >= ? AND album_artist IS NOT NULL AND TRIM(album_artist) != ''
        """,
        (min_rating,),
    ).fetchall()
    conn.close()
    added = 0
    already_following = 0
    for row in rows:
        name = (row["artist_name"] or "").strip()
        if not name:
            continue
        if get_artist_follow(name):
            already_following += 1
            continue
        save_artist_follow(name)
        added += 1
    return {
        "added": added,
        "already_following": already_following,
        "distinct_artists": len(rows),
    }


def save_artist_release_snapshot(
    artist_name: str,
    *,
    release_key: str | None,
    title: str | None,
    release_date: str | None = None,
    cover_art: str | None = None,
    source: str | None = None,
    checked_at: float | None = None,
):
    artist_key = normalize_artist_key(artist_name)
    if not artist_key:
        return None
    now = checked_at if checked_at is not None else time.time()
    conn = get_db()
    conn.execute(
        """
        UPDATE artist_follows
        SET
            last_release_key = ?,
            last_release_title = ?,
            last_release_date = ?,
            last_release_cover_art = ?,
            last_release_source = ?,
            last_checked_at = ?,
            updated_at = ?
        WHERE artist_key = ?
        """,
        (
            release_key or None,
            title or None,
            release_date or None,
            cover_art or None,
            source or None,
            now,
            now,
            artist_key,
        ),
    )
    conn.commit()
    conn.close()
    return get_artist_follow(artist_name)


def record_artist_release_event(
    artist_name: str,
    *,
    release_key: str,
    title: str,
    release_date: str | None = None,
    cover_art: str | None = None,
    source: str | None = None,
):
    artist_key = normalize_artist_key(artist_name)
    if not artist_key or not release_key or not title:
        return False
    conn = get_db()
    cur = conn.execute(
        """
        INSERT OR IGNORE INTO artist_release_events (
            artist_key,
            artist_name,
            release_key,
            title,
            release_date,
            cover_art,
            source,
            created_at
        )
        VALUES (?,?,?,?,?,?,?,?)
        """,
        (
            artist_key,
            artist_name.strip(),
            release_key,
            title,
            release_date or None,
            cover_art or None,
            source or None,
            time.time(),
        ),
    )
    conn.commit()
    created = cur.rowcount > 0
    conn.close()
    return created


def list_artist_release_events(limit: int = 24):
    conn = get_db()
    rows = conn.execute(
        """
        SELECT are.*
        FROM artist_release_events are
        JOIN artist_follows af ON af.artist_key = are.artist_key
        ORDER BY created_at DESC, id DESC
        LIMIT ?
        """,
        (max(1, int(limit)),),
    ).fetchall()
    conn.close()
    return [dict(row) for row in rows]


def save_watch_progress(video_id, title, thumbnail, duration, author, author_id, position, media_type='video'):
    conn = get_db()
    conn.execute("""
        INSERT INTO watch_progress (video_id, title, thumbnail, duration, author, author_id, media_type, position, last_updated)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(video_id) DO UPDATE SET
            title=COALESCE(excluded.title, title),
            thumbnail=COALESCE(excluded.thumbnail, thumbnail),
            duration=COALESCE(excluded.duration, duration),
            author=COALESCE(excluded.author, author),
            author_id=COALESCE(excluded.author_id, author_id),
            media_type=COALESCE(excluded.media_type, media_type),
            position=excluded.position,
            last_updated=excluded.last_updated
    """, (video_id, title, thumbnail, duration, author, author_id, media_type, position, time.time()))
    conn.commit()
    conn.close()


def get_video_media_override(video_id: str):
    conn = get_db()
    row = conn.execute(
        "SELECT media_override FROM video_media_overrides WHERE video_id = ?",
        (video_id,),
    ).fetchone()
    conn.close()
    return row["media_override"] if row else None


def set_video_media_override(video_id: str, media_override: str):
    conn = get_db()
    conn.execute(
        """
        INSERT INTO video_media_overrides (video_id, media_override, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(video_id) DO UPDATE SET
            media_override=excluded.media_override,
            updated_at=excluded.updated_at
        """,
        (video_id, media_override, time.time()),
    )
    conn.commit()
    conn.close()


def delete_video_media_override(video_id: str):
    conn = get_db()
    conn.execute("DELETE FROM video_media_overrides WHERE video_id = ?", (video_id,))
    conn.commit()
    conn.close()


def get_watch_progress(video_id):
    conn = get_db()
    row = conn.execute('SELECT * FROM watch_progress WHERE video_id = ?', (video_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def save_playlist_progress(playlist_id, title, thumbnail, author, author_id,
                           current_video_id, current_video_title, current_video_thumbnail,
                           current_video_position, current_video_duration, queue_index,
                           total_items, kind='playlist'):
    conn = get_db()
    conn.execute(
        """
        INSERT INTO playlist_progress
            (playlist_id, title, thumbnail, author, author_id,
             current_video_id, current_video_title, current_video_thumbnail,
             current_video_position, current_video_duration, queue_index,
             total_items, kind, last_updated)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(playlist_id) DO UPDATE SET
            title=COALESCE(excluded.title, title),
            thumbnail=COALESCE(excluded.thumbnail, thumbnail),
            author=COALESCE(excluded.author, author),
            author_id=COALESCE(excluded.author_id, author_id),
            current_video_id=excluded.current_video_id,
            current_video_title=COALESCE(excluded.current_video_title, current_video_title),
            current_video_thumbnail=COALESCE(excluded.current_video_thumbnail, current_video_thumbnail),
            current_video_position=excluded.current_video_position,
            current_video_duration=COALESCE(excluded.current_video_duration, current_video_duration),
            queue_index=excluded.queue_index,
            total_items=COALESCE(excluded.total_items, total_items),
            kind=COALESCE(excluded.kind, kind),
            last_updated=excluded.last_updated
        """,
        (
            playlist_id,
            title,
            thumbnail,
            author,
            author_id,
            current_video_id,
            current_video_title,
            current_video_thumbnail,
            current_video_position,
            current_video_duration,
            queue_index,
            total_items,
            kind,
            time.time(),
        ),
    )
    conn.commit()
    conn.close()


def get_playlist_progress(playlist_id):
    conn = get_db()
    row = conn.execute("SELECT * FROM playlist_progress WHERE playlist_id = ?", (playlist_id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def delete_playlist_progress(playlist_id):
    conn = get_db()
    conn.execute("DELETE FROM playlist_progress WHERE playlist_id = ?", (playlist_id,))
    conn.commit()
    conn.close()


def get_continue_watching(limit=20):
    conn = get_db()
    video_rows = conn.execute("""
        SELECT *, 'video' AS kind FROM watch_progress
        WHERE position > 30
          AND (duration IS NULL OR position < duration - 30)
          AND (COALESCE(media_type, 'video') != 'music' OR COALESCE(duration, 0) >= ?)
          AND video_id NOT IN (
              SELECT current_video_id FROM playlist_progress
              WHERE current_video_id IS NOT NULL
          )
    """, (LONG_MUSIC_PROGRESS_SECONDS,)).fetchall()
    playlist_rows = conn.execute("""
        SELECT * FROM playlist_progress
        WHERE current_video_position > 30
        ORDER BY last_updated DESC
    """).fetchall()
    conn.close()
    items = [dict(r) for r in video_rows]
    items.extend(dict(r) for r in playlist_rows)
    items.sort(key=lambda item: item.get("last_updated", 0), reverse=True)
    return items[:limit]


def delete_watch_progress(video_id):
    conn = get_db()
    conn.execute('DELETE FROM watch_progress WHERE video_id = ?', (video_id,))
    conn.commit()
    conn.close()
