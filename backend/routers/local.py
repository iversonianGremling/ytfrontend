from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, UploadFile, File, Form
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from typing import Optional
from services.music_tags import get_music_tag_descendant_ids
from services.database import (
    save_watch_progress, get_watch_progress, get_continue_watching, delete_watch_progress,
    get_db,
    get_subscriptions, add_subscription, remove_subscription, is_subscribed,
    get_playlists, create_playlist, delete_playlist, update_playlist, get_playlist,
    add_video_to_playlist, remove_video_from_playlist,
    get_feed, clear_feed, save_recommendations, list_feed_recommendations_for_source, get_history_genres,
    get_ppr_feed, get_feed_categories,
    get_rating, set_rating, delete_rating,
    get_channel_rating, set_channel_rating, delete_channel_rating,
    normalize_album_key, get_album_rating, set_album_rating, delete_album_rating, upsert_album_tracks,
    add_to_history, get_history, delete_history_item, clear_history,
    save_playlist_progress, get_playlist_progress, delete_playlist_progress,
    get_weight_rules, add_weight_rule, delete_weight_rule,
    get_attributes, add_attribute, remove_attribute,
    get_video_attribute_scores, set_video_attribute_score, delete_video_attribute_score,
    get_channel_attribute_scores, set_channel_attribute_score, delete_channel_attribute_score,
    get_feed_filters, add_feed_filter, delete_feed_filter,
    get_feed_feedback, set_feed_feedback, delete_feed_feedback, ensure_channel_in_music_section,
    get_liked_videos,
    save_channel_stats, get_stale_channel_ids, get_channel_browse_page,
    get_channel_stats_summary,
)
from services.invidious_client import api_get
from services.ppr_engine import update_ppr_scores, explain_recommendation, explore_from_seeds
from services.subscription_rss import get_subscription_feed, invalidate_subscription_feed_cache
from services.youtube_rss import fetch_channel_videos_rss
from services.takeout_imports import (
    create_import_job,
    get_import_job,
    list_import_jobs,
    safe_upload_path,
    submit_import_job,
)
from services.categorizer import (
    get_all_categories, get_category_tree, set_video_category,
    add_custom_category, remove_custom_category,
)
from services.crawler import get_crawler_stats, reset_failed

router = APIRouter()


def _detect_takeout_upload(files: list[UploadFile]) -> tuple[str, str]:
    if not files:
        raise HTTPException(status_code=400, detail="Upload at least one Google Takeout file")

    zip_uploads = [upload for upload in files if (upload.filename or "").lower().endswith(".zip")]
    if zip_uploads:
        if len(zip_uploads) != 1 or len(files) != 1:
            raise HTTPException(status_code=400, detail="Upload either one zip archive or a set of extracted files")
        return "zip", zip_uploads[0].filename or "takeout.zip"

    first_name = (files[0].filename or "").replace("\\", "/")
    if "/" in first_name:
        top_level = first_name.split("/", 1)[0] or "Google Takeout"
        return "folder", top_level

    if len(files) == 1:
        return "files", files[0].filename or "takeout-file"
    return "files", f"{len(files)} takeout files"


async def _store_takeout_upload(upload: UploadFile, payload_root: Path) -> None:
    relative_path = safe_upload_path(upload.filename or "upload.bin")
    destination = payload_root / relative_path
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open("wb") as handle:
        while True:
            chunk = await upload.read(1024 * 1024)
            if not chunk:
                break
            handle.write(chunk)
    await upload.close()


# --- Subscriptions ---

@router.get("/subscriptions")
async def list_subscriptions():
    return get_subscriptions()


@router.get("/subscriptions/{channel_id}/check")
async def check_subscription(channel_id: str):
    return {"subscribed": is_subscribed(channel_id)}


class SubscribeRequest(BaseModel):
    channel_id: str
    channel_name: str
    thumbnail: Optional[str] = None


@router.post("/subscriptions")
async def subscribe(body: SubscribeRequest):
    add_subscription(body.channel_id, body.channel_name, body.thumbnail)
    invalidate_subscription_feed_cache()
    return {"ok": True}


@router.delete("/subscriptions/{channel_id}")
async def unsubscribe(channel_id: str):
    remove_subscription(channel_id)
    invalidate_subscription_feed_cache()
    return {"ok": True}


@router.get("/subscriptions/feed")
async def subscription_feed(
    page: Optional[int] = Query(None),
    per_page: Optional[int] = Query(None),
    limit: int = Query(12),
    offset: int = Query(0),
    music_labeled_only: bool = Query(False),
):
    if page is not None or per_page is not None:
        effective_limit = max(1, per_page or limit)
        effective_offset = max(0, ((page or 1) - 1) * effective_limit)
        return await get_subscription_feed(
            limit=effective_limit, offset=effective_offset, music_labeled_only=music_labeled_only
        )

    return await get_subscription_feed(limit=limit, offset=offset, music_labeled_only=music_labeled_only)


@router.get("/subscriptions/recent-uploads")
async def subscription_recent_uploads(
    limit: int = Query(36),
    offset: int = Query(0),
):
    """Return all recently fetched subscription videos sorted chronologically, no scoring."""
    from services.subscription_rss import _load_channel_meta
    import time, json

    def _run():
        subscriptions = get_subscriptions()
        if not subscriptions:
            return {"videos": [], "total": 0, "limit": limit, "offset": offset, "has_more": False}

        channel_meta = _load_channel_meta()
        now = time.time()
        max_age_seconds = 45 * 86400
        seen: set[str] = set()
        videos: list[dict] = []

        for sub in subscriptions:
            channel_id = sub["channel_id"]
            meta = channel_meta.get(channel_id, {})
            recent = list(meta.get("recent_videos") or [])
            for raw in recent:
                video_id = str(raw.get("video_id") or raw.get("videoId") or "").strip()
                if not video_id or video_id in seen:
                    continue
                published = int(raw.get("published") or 0)
                if published and (now - published) > max_age_seconds:
                    continue
                seen.add(video_id)
                thumb = raw.get("thumbnail") or f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"
                videos.append({
                    "videoId": video_id,
                    "title": raw.get("title") or video_id,
                    "author": meta.get("channel_name") or sub["channel_name"],
                    "authorId": channel_id,
                    "lengthSeconds": int(raw.get("length_seconds") or raw.get("lengthSeconds") or 0) or None,
                    "viewCount": int(raw.get("view_count") or raw.get("viewCount") or 0) or None,
                    "published": published or None,
                    "videoThumbnails": [{"url": thumb}],
                })

        videos.sort(key=lambda v: v.get("published") or 0, reverse=True)
        safe_limit = max(1, min(limit, 100))
        safe_offset = max(0, offset)
        return {
            "videos": videos[safe_offset:safe_offset + safe_limit],
            "total": len(videos),
            "limit": safe_limit,
            "offset": safe_offset,
            "has_more": safe_offset + safe_limit < len(videos),
        }

    return await run_in_threadpool(_run)


# --- Channel browse / stats ---

import math
import re
import json
import logging
import asyncio

_BROWSE_STOP = {
    "the","a","an","and","or","of","in","on","at","to","for","with","by","from",
    "is","it","its","this","that","was","are","be","been","have","has","had",
    "i","my","you","your","we","our","they","their","he","she","his","her",
    "how","what","why","when","where","which","who","not","no","all","more",
    "but","so","if","as","up","do","did","get","got","can","will","just","also",
    "about","after","into","over","out","than","then","s","t","re","ve","d",
    "1","2","3","4","5","6","7","8","9","10","100",
    "ft","feat","official","video","audio","new","vs","ep","full","live",
    "part","best","top","most","feat","mr","dr","st","episode","series","season",
    "vol","feat","mix","remix","cover","reaction","review","trailer","clip","short",
}


def _analyze_upload_pattern(videos: list) -> dict:
    timestamps = sorted(
        [v.get("published", 0) for v in videos if v.get("published")], reverse=True
    )
    if not timestamps:
        return {"pattern": "unknown", "avg_interval_days": None, "last_upload_at": None}

    last_upload = timestamps[0]
    now = __import__("time").time()
    days_since = (now - last_upload) / 86400

    if days_since > 365:
        return {"pattern": "inactive", "avg_interval_days": None, "last_upload_at": last_upload}

    if len(timestamps) < 3:
        pattern = "inactive" if days_since > 180 else "unknown"
        return {"pattern": pattern, "avg_interval_days": None, "last_upload_at": last_upload}

    recent = timestamps[:20]
    intervals = [(recent[i] - recent[i + 1]) / 86400 for i in range(len(recent) - 1)]
    avg = sum(intervals) / len(intervals)
    variance = sum((x - avg) ** 2 for x in intervals) / len(intervals)
    std_dev = math.sqrt(variance)
    cv = std_dev / avg if avg > 0 else 0  # coefficient of variation

    if days_since > 180:
        pattern = "inactive"
    elif cv > 1.8:
        pattern = "bursty"
    elif avg < 1.5:
        pattern = "daily"
    elif avg < 5:
        pattern = "frequent"
    elif avg < 12:
        pattern = "weekly"
    elif avg < 30:
        pattern = "biweekly"
    elif avg < 65:
        pattern = "monthly"
    elif avg < 150:
        pattern = "sporadic"
    else:
        pattern = "rare"

    return {
        "pattern": pattern,
        "avg_interval_days": round(avg, 1),
        "last_upload_at": last_upload,
    }


def _extract_themes(videos: list, top_n: int = 6) -> list:
    from collections import Counter
    counter: Counter = Counter()
    for v in videos:
        words = re.findall(r"[a-z]{4,}", (v.get("title") or "").lower())
        for w in words:
            if w not in _BROWSE_STOP:
                counter[w] += 1
    return [w for w, c in counter.most_common(top_n * 2) if c >= 2][:top_n]


def _build_recent_videos(videos: list) -> list:
    recent = []
    for v in videos[:20]:
        vt = v.get("videoThumbnails") or []
        thumb = vt[0]["url"] if vt else None
        if thumb and thumb.startswith("/"):
            from services.invidious_client import INVIDIOUS_URL as _INV_URL
            thumb = _INV_URL + thumb
        recent.append({
            "video_id": v.get("videoId"),
            "title": v.get("title"),
            "thumbnail": thumb,
            "published": v.get("published"),
            "view_count": v.get("viewCount"),
            "length_seconds": v.get("lengthSeconds"),
        })
    return recent


async def _refresh_channel_rss(channel_id: str, channel_name: str) -> bool:
    """Lightweight RSS-only refresh — no Invidious calls. Used by the background worker.

    Returns True if channel_stats were saved, False if RSS failed.
    """
    _log = logging.getLogger(__name__)
    try:
        rss_data = await fetch_channel_videos_rss(channel_id, channel_name)
        if not rss_data:
            _log.debug("RSS refresh: no data for %s", channel_id)
            return False

        videos = rss_data.get("videos") or []
        resolved_name = rss_data.get("channel_name") or channel_name
        thumbnail = rss_data.get("thumbnail")

        pattern_info = _analyze_upload_pattern(videos)
        themes = _extract_themes(videos)

        save_channel_stats(
            channel_id=channel_id,
            channel_name=resolved_name,
            thumbnail=thumbnail,
            sub_count=None,
            video_count=len(videos),
            last_upload_at=pattern_info.get("last_upload_at"),
            avg_interval_days=pattern_info.get("avg_interval_days"),
            pattern=pattern_info.get("pattern"),
            themes=themes,
            recent_videos=_build_recent_videos(videos),
        )
        return True
    except Exception as exc:
        logging.getLogger(__name__).warning("RSS refresh failed for %s: %s", channel_id, exc)
        return False


async def _refresh_one_channel(channel_id: str, channel_name: str):
    """Full refresh: RSS + Invidious enrichment (sub counts, view counts, lengths). Used by autoscan."""
    try:
        info, vids_resp, rss = await asyncio.gather(
            api_get(f"/channels/{channel_id}", timeout=15),
            api_get(f"/channels/{channel_id}/videos", {"sort_by": "newest"}, timeout=15),
            fetch_channel_videos_rss(channel_id, channel_name),
            return_exceptions=True,
        )
        inv_info = None if isinstance(info, Exception) else info
        rss_data = None if isinstance(rss, Exception) else rss

        videos: list = []
        if not isinstance(vids_resp, Exception):
            videos = list(vids_resp.get("videos") or [])
        if inv_info is not None and not videos:
            videos = list(inv_info.get("latestVideos") or [])

        rss_videos = (rss_data.get("videos") or []) if rss_data else []
        if rss_data is not None:
            if inv_info is None:
                inv_info = {
                    "author": rss_data["channel_name"],
                    "authorThumbnails": [{"url": rss_data["thumbnail"]}] if rss_data.get("thumbnail") else [],
                    "subCount": None,
                    "videoCount": len(rss_videos),
                }
                videos = rss_videos
            elif rss_videos:
                inv_newest = max((v.get("published") or 0 for v in videos), default=0) if videos else 0
                rss_newest = max((v.get("published") or 0 for v in rss_videos), default=0)
                if not videos or rss_newest > inv_newest:
                    videos = rss_videos

        if inv_info is None:
            # Invidious totally down and RSS also failed — nothing to save.
            return

        thumbs = inv_info.get("authorThumbnails", [])
        thumbnail = thumbs[-1]["url"] if thumbs else None
        if thumbnail and thumbnail.startswith("/"):
            from services.invidious_client import INVIDIOUS_URL as INV_URL
            thumbnail = INV_URL + thumbnail
        if thumbnail is None and videos:
            vt0 = videos[0].get("videoThumbnails") or []
            if vt0:
                thumbnail = vt0[0].get("url")

        pattern_info = _analyze_upload_pattern(videos)
        themes = _extract_themes(videos)

        save_channel_stats(
            channel_id=channel_id,
            channel_name=inv_info.get("author", channel_name),
            thumbnail=thumbnail,
            sub_count=inv_info.get("subCount"),
            video_count=inv_info.get("videoCount") or len(videos),
            last_upload_at=pattern_info.get("last_upload_at"),
            avg_interval_days=pattern_info.get("avg_interval_days"),
            pattern=pattern_info.get("pattern"),
            themes=themes,
            recent_videos=_build_recent_videos(videos),
        )
    except Exception as exc:
        logging.getLogger(__name__).warning(f"channel stats refresh failed for {channel_id}: {exc}")


@router.get("/subscriptions/browse")
async def browse_subscriptions(
    page: int = Query(1),
    per_page: int = Query(20),
    pattern: str = Query(''),
    hide_rated: bool = Query(False),
    sort: str = Query('name'),
    search: str = Query(''),
    hide_categorized: bool = Query(False),
):
    return await run_in_threadpool(
        get_channel_browse_page, page, per_page, pattern, hide_rated, sort, search, hide_categorized
    )


@router.get("/subscriptions/browse/summary")
async def browse_summary():
    return await run_in_threadpool(get_channel_stats_summary)


@router.post("/subscriptions/refresh-stats")
async def refresh_stats_batch(batch: int = Query(10)):
    """Refresh stats for up to `batch` stale channels."""
    stale = get_stale_channel_ids(max_age_hours=48)[:batch]
    await asyncio.gather(*[_refresh_one_channel(ch["channel_id"], ch["channel_name"]) for ch in stale])
    invalidate_subscription_feed_cache()
    return {"ok": True, "refreshed": len(stale), "remaining": max(0, len(get_stale_channel_ids(48)) )}


# --- RSS scan (bulk RSS refresh for all channels) ---

_rss_scan_state: dict = {
    "running": False,
    "total": 0,
    "done": 0,
    "ok": 0,
    "failed": 0,
}
_rss_scan_task = None

RSS_SCAN_CONCURRENT = 20  # channels fetched in parallel within each batch


async def _run_rss_scan():
    global _rss_scan_state
    _log = logging.getLogger(__name__)
    subs = get_subscriptions()
    _rss_scan_state.update({"total": len(subs), "done": 0, "ok": 0, "failed": 0})

    for i in range(0, len(subs), RSS_SCAN_CONCURRENT):
        if not _rss_scan_state["running"]:
            break
        chunk = subs[i: i + RSS_SCAN_CONCURRENT]
        results = await asyncio.gather(*[
            _refresh_channel_rss(ch["channel_id"], ch["channel_name"]) for ch in chunk
        ])
        _rss_scan_state["done"] += len(chunk)
        _rss_scan_state["ok"] += sum(1 for r in results if r)
        _rss_scan_state["failed"] += sum(1 for r in results if not r)

    invalidate_subscription_feed_cache()
    _log.info(
        "RSS scan complete: %d/%d channels updated",
        _rss_scan_state["ok"], _rss_scan_state["total"],
    )
    _rss_scan_state["running"] = False


@router.post("/subscriptions/rss-scan/start")
async def rss_scan_start():
    global _rss_scan_task, _rss_scan_state
    if _rss_scan_state["running"]:
        return {"ok": False, "reason": "Already running"}
    _rss_scan_state["running"] = True
    _rss_scan_task = asyncio.create_task(_run_rss_scan())
    return {"ok": True, "total": len(get_subscriptions())}


@router.post("/subscriptions/rss-scan/stop")
async def rss_scan_stop():
    _rss_scan_state["running"] = False
    return {"ok": True}


@router.get("/subscriptions/rss-scan/status")
async def rss_scan_status():
    return dict(_rss_scan_state)


@router.post("/subscriptions/{channel_id}/refresh-stats")
async def refresh_one_stats(channel_id: str):
    subs = get_subscriptions()
    ch = next((s for s in subs if s["channel_id"] == channel_id), None)
    if not ch:
        raise HTTPException(status_code=404, detail="Not subscribed to this channel")
    await _refresh_one_channel(channel_id, ch["channel_name"])
    invalidate_subscription_feed_cache()
    return {"ok": True}



# --- Channel Autoscan ---

_autoscan_state: dict = {
    "running": False,
    "total": 0,
    "done": 0,
    "current_channel": None,
    "errors": 0,
}
_autoscan_task = None


async def _run_autoscan(skip_fresh_hours: int = 0):
    global _autoscan_state
    import random as _random
    import time as _time
    _log = logging.getLogger(__name__)
    _autoscan_state["errors"] = 0
    _autoscan_state["done"] = 0

    subs = get_subscriptions()
    if not subs:
        _autoscan_state["running"] = False
        return

    # Determine which channels need scanning
    conn = get_db()
    cutoff = _time.time() - skip_fresh_hours * 3600
    fresh = {r["channel_id"] for r in conn.execute(
        "SELECT channel_id FROM channel_stats WHERE fetched_at > ?", (cutoff,)
    ).fetchall()}
    conn.close()

    to_scan = [s for s in subs if s["channel_id"] not in fresh]
    _autoscan_state["total"] = len(to_scan)

    MAX_RETRIES = 3
    BASE_RETRY_DELAY = 15.0  # seconds

    for sub in to_scan:
        if not _autoscan_state["running"]:
            break
        success = False
        for attempt in range(MAX_RETRIES + 1):
            if not _autoscan_state["running"]:
                break
            if attempt == 0:
                _autoscan_state["current_channel"] = sub["channel_name"]
            else:
                retry_wait = BASE_RETRY_DELAY * attempt + _random.uniform(0, 5.0)
                _autoscan_state["current_channel"] = f"{sub['channel_name']} (retry {attempt}/{MAX_RETRIES}, wait {retry_wait:.0f}s)"
                _log.info(f"Autoscan retry {attempt} for {sub['channel_id']} after {retry_wait:.1f}s")
                await asyncio.sleep(retry_wait)
                if not _autoscan_state["running"]:
                    break
            try:
                await _refresh_one_channel(sub["channel_id"], sub["channel_name"])
                success = True
                break
            except Exception as exc:
                _log.warning(f"Autoscan error {sub['channel_id']} attempt {attempt}: {exc}")
                if attempt == MAX_RETRIES:
                    _autoscan_state["errors"] += 1
        _autoscan_state["done"] += 1
        if _autoscan_state["running"]:
            await asyncio.sleep(3.0 + _random.uniform(0, 2.0))

    _autoscan_state["running"] = False
    _autoscan_state["current_channel"] = None


@router.get("/subscriptions/autoscan/status")
async def autoscan_status():
    return dict(_autoscan_state)


@router.post("/subscriptions/autoscan/start")
async def autoscan_start(skip_fresh_hours: int = Query(0), force_all: bool = Query(False)):
    global _autoscan_task, _autoscan_state
    if _autoscan_state["running"]:
        return {"ok": False, "reason": "Already running"}
    _autoscan_state["running"] = True
    _autoscan_task = asyncio.create_task(_run_autoscan(0 if force_all else skip_fresh_hours))
    return {"ok": True}


@router.post("/subscriptions/autoscan/stop")
async def autoscan_stop():
    global _autoscan_state
    _autoscan_state["running"] = False
    return {"ok": True}


async def subscription_stats_background_worker() -> None:
    """Refresh stale subscribed channels via RSS on a tight interval.

    Uses RSS-only refresh (fast, no Invidious dependency). Each tick processes a batch
    of the stalest channels concurrently, then sleeps before the next batch.

    Controlled with env:
    - SUBSCRIPTION_STATS_REFRESH_ENABLED (default 1): set 0/false to disable
    - SUBSCRIPTION_STATS_REFRESH_INTERVAL_SEC (default 60): seconds between ticks
    - SUBSCRIPTION_STATS_REFRESH_BATCH (default 30): channels per tick
    - SUBSCRIPTION_STATS_STALE_HOURS (default 6): treat channel_stats older than this as stale
    """
    import os

    _log = logging.getLogger(__name__)
    if os.getenv("SUBSCRIPTION_STATS_REFRESH_ENABLED", "1").strip().lower() in ("0", "false", "no", "off"):
        _log.info("subscription stats background refresh disabled (SUBSCRIPTION_STATS_REFRESH_ENABLED)")
        return

    interval = float(os.getenv("SUBSCRIPTION_STATS_REFRESH_INTERVAL_SEC", "60"))
    batch = max(1, int(os.getenv("SUBSCRIPTION_STATS_REFRESH_BATCH", "30")))
    stale_hours = max(1, int(os.getenv("SUBSCRIPTION_STATS_STALE_HOURS", "6")))
    _log.info(
        "subscription stats background refresh: every %.0fs, batch=%s, stale>%sh (RSS-only)",
        interval,
        batch,
        stale_hours,
    )

    await asyncio.sleep(30.0)

    while True:
        try:
            stale = get_stale_channel_ids(max_age_hours=stale_hours)[:batch]
            if stale:
                results = await asyncio.gather(*[
                    _refresh_channel_rss(ch["channel_id"], ch["channel_name"]) for ch in stale
                ])
                saved = sum(1 for r in results if r)
                invalidate_subscription_feed_cache()
                _log.info(
                    "subscription stats refresh: %d/%d channel(s) updated via RSS",
                    saved, len(stale),
                )
            else:
                _log.debug("subscription stats refresh: all channels fresh")
        except asyncio.CancelledError:
            raise
        except Exception:
            _log.exception("subscription stats background refresh tick failed")
        await asyncio.sleep(max(10.0, interval))


# --- Google Takeout imports ---

@router.get("/imports/takeout/jobs")
async def takeout_jobs():
    return list_import_jobs()


@router.get("/imports/takeout/jobs/{job_id}")
async def takeout_job(job_id: int):
    job = get_import_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Import job not found")
    return job


@router.post("/imports/takeout/jobs")
async def create_takeout_job(
    files: list[UploadFile] = File(...),
    fetch_metadata: bool = Form(False),
):
    source_kind, source_name = _detect_takeout_upload(files)
    job = create_import_job(source_name, source_kind, fetch_metadata)
    payload_root = Path(job["storage_path"]) / "payload"

    for upload in files:
        await _store_takeout_upload(upload, payload_root)

    await submit_import_job(int(job["id"]))
    created = get_import_job(int(job["id"]))
    if not created:
        raise HTTPException(status_code=500, detail="Import job was created but could not be loaded")
    return created

# --- Playlists ---

@router.get("/playlists")
async def list_playlists(tag_id: Optional[int] = Query(None), include_descendants: bool = Query(True)):
    if tag_id is None:
        return get_playlists()
    conn = get_db()
    try:
        tag_ids = get_music_tag_descendant_ids(conn, tag_id) if include_descendants else [tag_id]
        if not tag_ids:
            return []
        placeholders = ",".join("?" for _ in tag_ids)
        rows = conn.execute(f"""
            SELECT p.*, COUNT(pv.id) as video_count,
                   (SELECT pv2.thumbnail
                    FROM playlist_videos pv2
                    WHERE pv2.playlist_id = p.id
                    ORDER BY pv2.added_at DESC, pv2.position DESC, pv2.id DESC
                    LIMIT 1) as first_thumb
            FROM playlists p
            JOIN music_tag_playlist_links l ON l.playlist_id = p.id
            LEFT JOIN playlist_videos pv ON pv.playlist_id = p.id
            WHERE l.tag_id IN ({placeholders})
            GROUP BY p.id
            ORDER BY p.updated_at DESC
        """, tag_ids).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


class CreatePlaylistRequest(BaseModel):
    title: str
    description: Optional[str] = ""


@router.post("/playlists")
async def create_pl(body: CreatePlaylistRequest):
    pid = create_playlist(body.title, body.description)
    return {"id": pid, "title": body.title}


@router.get("/playlists/{playlist_id}")
async def get_pl(playlist_id: int, limit: int = Query(100), offset: int = Query(0)):
    pl = get_playlist(playlist_id, limit, offset)
    if not pl:
        raise HTTPException(status_code=404, detail="Playlist not found")
    return pl


class UpdatePlaylistRequest(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None


@router.put("/playlists/{playlist_id}")
async def update_pl(playlist_id: int, body: UpdatePlaylistRequest):
    update_playlist(playlist_id, body.title, body.description)
    return {"ok": True}


@router.delete("/playlists/{playlist_id}")
async def delete_pl(playlist_id: int):
    delete_playlist(playlist_id)
    return {"ok": True}


class AddVideoRequest(BaseModel):
    video_id: str
    title: Optional[str] = None
    thumbnail: Optional[str] = None
    duration: Optional[int] = None
    author: Optional[str] = None
    author_id: Optional[str] = None


@router.post("/playlists/{playlist_id}/videos")
async def add_video(playlist_id: int, body: AddVideoRequest):
    # Check existence with a lightweight query instead of loading all videos
    conn = get_db()
    row = conn.execute("SELECT id FROM playlists WHERE id = ?", (playlist_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Playlist not found")
    added = add_video_to_playlist(playlist_id, body.video_id, body.title or body.video_id, body.thumbnail,
                                  body.duration, body.author, body.author_id)
    return {"ok": True, "added": added}


@router.delete("/playlists/{playlist_id}/videos/{video_id}")
async def remove_video(playlist_id: int, video_id: str):
    remove_video_from_playlist(playlist_id, video_id)
    return {"ok": True}


class CreateCategoryFromPlaylistRequest(BaseModel):
    category_name: str = ""   # override; defaults to playlist title
    parent: str = ""          # optional parent category path
    boost: float = 2.0        # weight-rule multiplier for this category


@router.post("/playlists/{playlist_id}/create-category")
async def playlist_create_category(playlist_id: int, body: CreateCategoryFromPlaylistRequest):
    from services.categorizer import add_custom_category, set_video_category
    import re
    from collections import Counter

    pl = get_playlist(playlist_id, limit=500, offset=0)
    if not pl:
        raise HTTPException(status_code=404, detail="Playlist not found")

    videos = pl.get("videos", [])
    if not videos:
        raise HTTPException(status_code=400, detail="Playlist is empty")

    # Build category name
    cat_name = (body.category_name.strip() or pl["title"]).strip()
    full_cat = f"{body.parent}/{cat_name}" if body.parent else cat_name

    # --- Extract keywords ---
    STOP = {
        "the","a","an","and","or","of","in","on","at","to","for","with","by","from",
        "is","it","its","this","that","was","are","be","been","have","has","had",
        "i","my","you","your","we","our","they","their","he","she","his","her",
        "how","what","why","when","where","which","who","not","no","all","more",
        "but","so","if","as","up","do","did","get","got","can","will","just",
        "about","after","into","over","out","than","then","s","t","re","ve","d",
        "1","2","3","4","5","10","100","ft","feat","official","video","audio",
        "new","vs","ep","full","live","part","best","top","most",
    }

    conn = get_db()
    video_ids = [v["video_id"] for v in videos]

    # Stored keywords from video_keywords table (enriched videos)
    ph = ",".join("?" * len(video_ids))
    stored_kws = conn.execute(
        f"SELECT keyword FROM video_keywords WHERE video_id IN ({ph})", video_ids
    ).fetchall()
    kw_counter: Counter = Counter(r["keyword"].lower() for r in stored_kws)

    # Extract words from titles
    for v in videos:
        words = re.findall(r"[a-z]{3,}", (v.get("title") or "").lower())
        for w in words:
            if w not in STOP:
                kw_counter[w] += 1

    # Author names: if an author appears in ≥20% of videos, include it as keyword
    author_counter: Counter = Counter(
        v["author"].lower() for v in videos if v.get("author")
    )
    total = len(videos)
    dominant_authors = [a for a, c in author_counter.items() if c / total >= 0.2]

    # Top 15 keywords by frequency (min 2 occurrences)
    top_keywords = [kw for kw, cnt in kw_counter.most_common(20) if cnt >= 2][:15]

    conn.close()

    # Create the category with extracted keywords as hints
    all_keywords = top_keywords + dominant_authors
    add_custom_category(full_cat, ", ".join(all_keywords))

    # Assign all playlist videos to this category
    for v in videos:
        set_video_category(v["video_id"], full_cat)

    # Create a category weight rule to boost this category in the feed
    if body.boost > 1.0:
        add_weight_rule("category", full_cat, body.boost)

    # Invalidate PPR cache so feed reflects the change
    conn2 = get_db()
    conn2.execute("DELETE FROM ppr_scores")
    conn2.commit()
    conn2.close()

    return {
        "ok": True,
        "category": full_cat,
        "keywords": top_keywords,
        "dominant_authors": dominant_authors,
        "videos_assigned": len(videos),
        "boost": body.boost,
    }


# --- Feed (Recommendations) ---

@router.get("/feed")
async def feed(limit: int = Query(100), offset: int = Query(0), category: Optional[str] = Query(None), sort: str = Query('score'), max_spam_mass: float = Query(1.0)):
    return await run_in_threadpool(get_ppr_feed, limit, offset, category, sort, max_spam_mass)


@router.get("/feed/categories")
async def feed_categories():
    return get_feed_categories()


@router.post("/feed/recompute")
async def feed_recompute(min_seed_rating: int = Query(0)):
    await run_in_threadpool(update_ppr_scores, min_seed_rating)
    return {"ok": True}


@router.delete("/feed")
async def feed_clear():
    clear_feed()
    return {"ok": True}


@router.post("/feed/save-recs")
async def feed_save_recs(video_id: str = Query(...), title: str = Query("")):
    """Explicitly save recommendations for a video (called by frontend when watching)."""
    try:
        data = await api_get(f"/videos/{video_id}")
        recs = data.get("recommendedVideos", [])
        save_recommendations(video_id, title or data.get("title", ""), recs, max_save=10)
        return {"ok": True, "saved": min(10, len(recs))}
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))


@router.get("/feed/for-source")
async def feed_for_source(video_id: str = Query(...), limit: int = Query(24)):
    """Naive targets previously stored for this source (watch page \"Up next\" internal pool)."""
    lim = max(1, min(int(limit), 48))
    return await run_in_threadpool(list_feed_recommendations_for_source, video_id, lim)


@router.get("/feed/{video_id}/why")
async def feed_why(video_id: str):
    """Explain why a video appeared in the feed."""
    return explain_recommendation(video_id)


DISLIKE_REASON_VALUES = frozenset({"already_watched", "too_much_channel", "not_interesting", "its_music"})


class FeedFeedbackRequest(BaseModel):
    category: str = ''
    feedback: int
    author_id: Optional[str] = None
    dislike_reason: Optional[str] = None


@router.get("/feed/{video_id}/feedback")
async def get_feedback(video_id: str, category: str = Query('')):
    return get_feed_feedback(video_id, category)


@router.post("/feed/{video_id}/feedback")
async def set_feedback(video_id: str, body: FeedFeedbackRequest):
    if body.feedback not in (1, -1):
        raise HTTPException(status_code=400, detail="feedback must be 1 or -1")
    if body.feedback == -1 and body.dislike_reason is not None and body.dislike_reason not in DISLIKE_REASON_VALUES:
        raise HTTPException(
            status_code=400,
            detail=f"dislike_reason must be one of: {', '.join(sorted(DISLIKE_REASON_VALUES))}",
        )
    if body.feedback != -1 and body.dislike_reason:
        raise HTTPException(status_code=400, detail="dislike_reason is only valid when feedback is -1")
    set_feed_feedback(
        video_id,
        body.category,
        body.feedback,
        body.author_id or None,
        body.dislike_reason if body.feedback == -1 else None,
    )
    if body.feedback == -1 and body.dislike_reason == "its_music" and body.author_id:
        if ensure_channel_in_music_section(body.author_id):
            invalidate_subscription_feed_cache()
    return {"ok": True}


@router.delete("/feed/{video_id}/feedback")
async def remove_feedback(video_id: str, category: str = Query('')):
    delete_feed_feedback(video_id, category)
    return {"ok": True}


# --- Explore ---

class ExploreSeed(BaseModel):
    type: str  # 'video' | 'playlist' | 'channel'
    id: str
    label: Optional[str] = None

class ExploreRequest(BaseModel):
    seeds: list[ExploreSeed]
    limit: int = 50

class ExploreSaveRequest(BaseModel):
    name: str
    video_ids: list[str]

@router.post("/explore")
async def explore(body: ExploreRequest):
    seeds = [{"type": s.type, "id": s.id} for s in body.seeds]
    return await run_in_threadpool(explore_from_seeds, seeds, body.limit)

@router.post("/explore/save-category")
async def explore_save_category(body: ExploreSaveRequest):
    from services.categorizer import add_custom_category, set_video_category
    add_custom_category(body.name)
    for vid in body.video_ids:
        set_video_category(vid, body.name)
    return {"ok": True, "category": body.name, "count": len(body.video_ids)}


# --- Liked Videos ---

@router.get("/liked")
async def liked_videos(limit: int = Query(200), offset: int = Query(0), sort: str = Query('rating')):
    return get_liked_videos(limit, offset, sort)


# --- Ratings ---

class RatingRequest(BaseModel):
    rating: int


class AlbumRatingRequest(BaseModel):
    rating: int
    album_title: str
    album_artist: str = ""
    cover_art: str = ""
    source: str = ""
    playlist_id: Optional[str] = None
    playlist_title: Optional[str] = None
    video_ids: list[str] = []


@router.get("/ratings/{video_id}")
async def get_video_rating(video_id: str):
    rating = get_rating(video_id)
    return {"rating": rating}


@router.post("/ratings/{video_id}")
async def rate_video(video_id: str, body: RatingRequest):
    if not (1 <= body.rating <= 10):
        raise HTTPException(status_code=400, detail="Rating must be between 1 and 10")
    set_rating(video_id, body.rating)
    return {"ok": True, "rating": body.rating}


@router.delete("/ratings/{video_id}")
async def remove_video_rating(video_id: str):
    delete_rating(video_id)
    return {"ok": True}


@router.get("/ratings/album/{album_key}")
async def get_album_rating_endpoint(album_key: str):
    result = get_album_rating(album_key)
    return result or {"rating": None}


@router.post("/ratings/album/{album_key}")
async def set_album_rating_endpoint(album_key: str, body: AlbumRatingRequest):
    if not (1 <= body.rating <= 10):
        raise HTTPException(status_code=400, detail="Rating must be between 1 and 10")

    normalized = normalize_album_key(body.album_title, body.album_artist)
    if normalized and normalized != album_key:
        raise HTTPException(status_code=400, detail="Album key mismatch")
    if not normalized:
        raise HTTPException(status_code=400, detail="Album title or artist required")

    set_album_rating(
        normalized,
        body.album_title,
        body.album_artist,
        body.cover_art,
        body.source,
        body.playlist_id,
        body.playlist_title,
        body.rating,
    )
    if body.video_ids:
        upsert_album_tracks(
            normalized,
            body.album_title,
            body.album_artist,
            body.playlist_id,
            body.playlist_title,
            body.video_ids,
        )
    result = get_album_rating(normalized)
    return {"ok": True, "rating": body.rating, "album": result}


@router.delete("/ratings/album/{album_key}")
async def delete_album_rating_endpoint(album_key: str):
    delete_album_rating(album_key)
    return {"ok": True}


# --- Watch History ---

class HistoryRequest(BaseModel):
    video_id: str
    title: str
    thumbnail: Optional[str] = None
    duration: Optional[int] = None
    author: Optional[str] = None
    author_id: Optional[str] = None


@router.post("/history")
async def history_add(body: HistoryRequest):
    add_to_history(body.video_id, body.title, body.thumbnail, body.duration, body.author, body.author_id)
    return {"ok": True}


@router.get("/history/genres")
async def history_genres():
    return get_history_genres()


@router.get("/history")
async def history_list(limit: int = Query(100), offset: int = Query(0),
                       search: str = Query(''), category: str = Query(''),
                       liked_only: bool = Query(False), order_by: str = Query('watched_at')):
    return get_history(limit, offset, search, category, liked_only, order_by)


@router.delete("/history")
async def history_clear():
    clear_history()
    return {"ok": True}


@router.delete("/history/{video_id}")
async def history_remove(video_id: str):
    delete_history_item(video_id)
    return {"ok": True}


# --- Watch Progress ---

class WatchProgressRequest(BaseModel):
    position: int
    title: Optional[str] = None
    thumbnail: Optional[str] = None
    duration: Optional[int] = None
    author: Optional[str] = None
    author_id: Optional[str] = None
    media_type: str = "video"


class PlaylistProgressRequest(BaseModel):
    title: Optional[str] = None
    thumbnail: Optional[str] = None
    author: Optional[str] = None
    author_id: Optional[str] = None
    current_video_id: Optional[str] = None
    current_video_title: Optional[str] = None
    current_video_thumbnail: Optional[str] = None
    current_video_position: int
    current_video_duration: Optional[int] = None
    queue_index: int = 0
    total_items: Optional[int] = None
    kind: str = "playlist"


@router.post('/history/{video_id}/progress')
async def save_progress(video_id: str, body: WatchProgressRequest):
    save_watch_progress(video_id, body.title, body.thumbnail, body.duration,
                        body.author, body.author_id, body.position, body.media_type)
    return {'ok': True}


@router.get('/history/{video_id}/progress')
async def get_progress(video_id: str):
    p = get_watch_progress(video_id)
    return p if p else {'video_id': video_id, 'position': 0}


@router.delete('/history/{video_id}/progress')
async def remove_progress(video_id: str):
    delete_watch_progress(video_id)
    return {'ok': True}


@router.post('/playlists/progress/{playlist_id}')
async def save_playlist_progress_endpoint(playlist_id: str, body: PlaylistProgressRequest):
    save_playlist_progress(
        playlist_id,
        body.title,
        body.thumbnail,
        body.author,
        body.author_id,
        body.current_video_id,
        body.current_video_title,
        body.current_video_thumbnail,
        body.current_video_position,
        body.current_video_duration,
        body.queue_index,
        body.total_items,
        body.kind,
    )
    return {'ok': True}


@router.get('/playlists/progress/{playlist_id}')
async def get_playlist_progress_endpoint(playlist_id: str):
    p = get_playlist_progress(playlist_id)
    return p if p else {'playlist_id': playlist_id, 'queue_index': 0, 'current_video_position': 0}


@router.delete('/playlists/progress/{playlist_id}')
async def remove_playlist_progress_endpoint(playlist_id: str):
    delete_playlist_progress(playlist_id)
    return {'ok': True}


@router.get('/continue-watching')
async def continue_watching(limit: int = Query(20)):
    return get_continue_watching(limit)



# --- Categories ---

@router.get("/categories")
async def list_categories():
    """Return flat list of all category paths."""
    return get_all_categories()


@router.get("/categories/tree")
async def list_categories_tree():
    """Return hierarchical category tree."""
    return get_category_tree()


class CreateCategoryRequest(BaseModel):
    name: str
    parent: str = ""   # e.g. "Music" to create "Music/Russian Post Punk"
    keywords: str = ""


@router.post("/categories")
async def create_category(body: CreateCategoryRequest):
    full_name = f"{body.parent}/{body.name}" if body.parent else body.name
    add_custom_category(full_name, body.keywords)
    return {"ok": True, "name": full_name}


@router.delete("/categories")
async def delete_category(name: str = Query(...)):
    remove_custom_category(name)
    return {"ok": True}


class SetCategoryRequest(BaseModel):
    category: str


@router.put("/videos/{video_id}/category")
async def set_category(video_id: str, body: SetCategoryRequest):
    set_video_category(video_id, body.category)
    return {"ok": True}


# --- Channel Ratings ---

class ChannelRatingRequest(BaseModel):
    rating: int
    channel_name: str = ""


@router.get("/ratings/channel/{channel_id}")
async def get_channel_rating_endpoint(channel_id: str):
    result = get_channel_rating(channel_id)
    return result or {"rating": None}


@router.post("/ratings/channel/{channel_id}")
async def set_channel_rating_endpoint(channel_id: str, body: ChannelRatingRequest):
    if not (1 <= body.rating <= 10):
        raise HTTPException(status_code=400, detail="Rating must be between 1 and 10")
    set_channel_rating(channel_id, body.channel_name, body.rating)
    invalidate_subscription_feed_cache()
    return {"ok": True, "rating": body.rating}


@router.delete("/ratings/channel/{channel_id}")
async def delete_channel_rating_endpoint(channel_id: str):
    delete_channel_rating(channel_id)
    invalidate_subscription_feed_cache()
    return {"ok": True}


# --- Crawler ---

@router.get("/crawler/status")
async def crawler_status():
    return get_crawler_stats()


@router.post("/crawler/reset-failed")
async def crawler_reset_failed():
    reset_failed()
    return {"ok": True}


# --- Weight Rules ---

VALID_RULE_TYPES = {"keyword", "genre", "category", "channel_id", "attribute"}


class WeightRuleRequest(BaseModel):
    rule_type: str
    match_value: str
    multiplier: float = 2.0


@router.get("/weight-rules")
async def list_weight_rules():
    return get_weight_rules()


@router.post("/weight-rules")
async def create_weight_rule(body: WeightRuleRequest):
    if body.rule_type not in VALID_RULE_TYPES:
        raise HTTPException(status_code=400, detail=f"rule_type must be one of: {', '.join(VALID_RULE_TYPES)}")
    if body.multiplier <= 0:
        raise HTTPException(status_code=400, detail="multiplier must be positive")
    add_weight_rule(body.rule_type, body.match_value, body.multiplier)
    return {"ok": True}


@router.delete("/weight-rules/{rule_id}")
async def remove_weight_rule(rule_id: int):
    delete_weight_rule(rule_id)
    return {"ok": True}


# --- Attributes ---

class AttributeRequest(BaseModel):
    name: str
    description: str = ""


@router.get("/attributes")
async def list_attributes():
    return get_attributes()


@router.post("/attributes")
async def create_attribute(body: AttributeRequest):
    add_attribute(body.name, body.description)
    return {"ok": True}


@router.delete("/attributes/{name}")
async def delete_attribute(name: str):
    remove_attribute(name)
    return {"ok": True}


# --- Video Attribute Scores ---

class AttributeScoreRequest(BaseModel):
    score: float


@router.get("/videos/{video_id}/attributes")
async def get_vid_attributes(video_id: str):
    return get_video_attribute_scores(video_id)


@router.post("/videos/{video_id}/attributes/{attribute}")
async def set_vid_attribute(video_id: str, attribute: str, body: AttributeScoreRequest):
    set_video_attribute_score(video_id, attribute, body.score)
    return {"ok": True}


@router.delete("/videos/{video_id}/attributes/{attribute}")
async def delete_vid_attribute(video_id: str, attribute: str):
    delete_video_attribute_score(video_id, attribute)
    return {"ok": True}


# --- Channel Attribute Scores ---

class ChannelAttributeScoreRequest(BaseModel):
    score: float
    channel_name: str = ""


@router.get("/channels/{channel_id}/attributes")
async def get_chan_attributes(channel_id: str):
    return get_channel_attribute_scores(channel_id)


@router.post("/channels/{channel_id}/attributes/{attribute}")
async def set_chan_attribute(channel_id: str, attribute: str, body: ChannelAttributeScoreRequest):
    set_channel_attribute_score(channel_id, body.channel_name, attribute, body.score)
    return {"ok": True}


@router.delete("/channels/{channel_id}/attributes/{attribute}")
async def delete_chan_attribute(channel_id: str, attribute: str):
    delete_channel_attribute_score(channel_id, attribute)
    return {"ok": True}


# --- Feed Filters ---

class FeedFilterRequest(BaseModel):
    filter_type: str
    match_value: str


@router.get("/feed-filters")
async def list_feed_filters():
    return get_feed_filters()


@router.post("/feed-filters")
async def create_feed_filter(body: FeedFilterRequest):
    if body.filter_type not in ("keyword", "channel_id", "channel_name"):
        raise HTTPException(status_code=400, detail="Invalid filter_type")
    if not body.match_value.strip():
        raise HTTPException(status_code=400, detail="match_value required")
    add_feed_filter(body.filter_type, body.match_value)
    return {"ok": True}


@router.delete("/feed-filters/{filter_id}")
async def remove_feed_filter(filter_id: int):
    delete_feed_filter(filter_id)
    return {"ok": True}
