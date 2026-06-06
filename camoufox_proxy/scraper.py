"""
Parse ytInitialData / ytInitialPlayerResponse from a YouTube watch page
and return an Invidious-compatible dict.
"""
from __future__ import annotations
import re
import datetime
import logging
from typing import Any

logger = logging.getLogger("scraper")


# ---------------------------------------------------------------------------
# Generic helpers
# ---------------------------------------------------------------------------

def dig(obj: Any, *keys, default: Any = None) -> Any:
    for key in keys:
        if obj is None:
            return default
        if isinstance(obj, dict):
            obj = obj.get(key)
        elif isinstance(obj, list) and isinstance(key, int) and key < len(obj):
            obj = obj[key]
        else:
            return default
    return obj if obj is not None else default


def runs_text(obj: dict | None) -> str:
    if not obj:
        return ""
    if simple := obj.get("simpleText"):
        return str(simple)
    return "".join(r.get("text", "") for r in obj.get("runs", []))


def parse_length(text: str) -> int:
    """'1:23:45' → seconds"""
    if not text:
        return 0
    parts = text.strip().split(":")
    try:
        if len(parts) == 2:
            return int(parts[0]) * 60 + int(parts[1])
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    except ValueError:
        pass
    return 0


def video_thumbnails(video_id: str) -> list[dict]:
    base = f"https://i.ytimg.com/vi/{video_id}"
    return [
        {"quality": "default",  "url": f"{base}/default.jpg",    "width": 120,  "height": 90},
        {"quality": "medium",   "url": f"{base}/mqdefault.jpg",   "width": 320,  "height": 180},
        {"quality": "high",     "url": f"{base}/hqdefault.jpg",   "width": 480,  "height": 360},
        {"quality": "standard", "url": f"{base}/sddefault.jpg",   "width": 640,  "height": 480},
        {"quality": "maxres",   "url": f"{base}/maxresdefault.jpg","width": 1280, "height": 720},
    ]


# ---------------------------------------------------------------------------
# ytInitialData parsers
# ---------------------------------------------------------------------------

def _watch_contents(data: dict) -> list[dict]:
    return dig(data, "contents", "twoColumnWatchNextResults",
               "results", "results", "contents", default=[])


def _extract_like_count(data: dict) -> int:
    for c in _watch_contents(data):
        primary = c.get("videoPrimaryInfoRenderer", {})
        if not primary:
            continue
        buttons = dig(primary, "videoActions", "menuRenderer", "topLevelButtons", default=[])
        for btn in buttons:
            # 2024+ UI: segmentedLikeDislikeButtonViewModel
            label = dig(btn,
                        "segmentedLikeDislikeButtonViewModel",
                        "likeButtonViewModel", "likeButtonViewModel",
                        "toggleButtonViewModel", "toggleButtonViewModel",
                        "defaultButtonViewModel", "buttonViewModel", "accessibilityText",
                        default="")
            if label:
                m = re.search(r"[\d,]+", label.replace(",", ""))
                if m:
                    try:
                        return int(m.group().replace(",", ""))
                    except ValueError:
                        pass
            # Older UI: segmentedLikeDislikeButtonRenderer
            label2 = dig(btn,
                         "segmentedLikeDislikeButtonRenderer",
                         "likeButton", "toggleButtonRenderer",
                         "defaultText", "accessibility", "accessibilityData", "label",
                         default="")
            if label2:
                m = re.search(r"[\d,]+", label2)
                if m:
                    try:
                        return int(m.group().replace(",", ""))
                    except ValueError:
                        pass
    return 0


def _extract_channel_info(data: dict) -> tuple[list[dict], str]:
    """Returns (author_thumbnails, subscriber_count_text)."""
    for c in _watch_contents(data):
        secondary = c.get("videoSecondaryInfoRenderer", {})
        if not secondary:
            continue
        owner = dig(secondary, "owner", "videoOwnerRenderer", default={})
        thumbs = [
            {"url": t.get("url", ""), "width": t.get("width", 0), "height": t.get("height", 0)}
            for t in dig(owner, "thumbnail", "thumbnails", default=[])
            if t.get("url")
        ]
        sub_text = runs_text(owner.get("subscriberCountText"))
        return thumbs, sub_text
    return [], ""


def _parse_compact_video(r: dict) -> dict | None:
    """Legacy compactVideoRenderer (older YouTube UI)."""
    vid_id = r.get("videoId")
    if not vid_id:
        return None
    title = runs_text(r.get("title"))
    author = runs_text(r.get("shortBylineText"))
    channel_id = dig(r, "shortBylineText", "runs", 0,
                     "navigationEndpoint", "browseEndpoint", "browseId", default="")
    length_sec = parse_length(runs_text(r.get("lengthText")))
    view_text = runs_text(r.get("viewCountText"))
    published_text = runs_text(r.get("publishedTimeText"))
    return {
        "videoId": vid_id,
        "title": title,
        "videoThumbnails": video_thumbnails(vid_id),
        "author": author,
        "authorId": channel_id,
        "authorUrl": f"/channel/{channel_id}" if channel_id else "",
        "lengthSeconds": length_sec,
        "viewCountText": view_text,
        "publishedText": published_text,
    }


def _parse_lockup_video(lv: dict) -> dict | None:
    """Modern lockupViewModel renderer (current YouTube UI)."""
    vid_id = lv.get("contentId")
    if not vid_id or lv.get("contentType") != "LOCKUP_CONTENT_TYPE_VIDEO":
        return None
    mm = dig(lv, "metadata", "lockupMetadataViewModel", default={})
    title = dig(mm, "title", "content", default="")
    # "Go to channel ChannelName"
    a11y = dig(mm, "image", "decoratedAvatarViewModel", "a11yLabel", default="")
    author = a11y.removeprefix("Go to channel ").strip() if a11y else ""
    channel_id = dig(mm, "image", "decoratedAvatarViewModel",
                     "rendererContext", "commandContext", "onTap",
                     "innertubeCommand", "browseEndpoint", "browseId", default="")
    duration_text = dig(lv, "contentImage", "thumbnailViewModel", "overlays", 0,
                        "thumbnailBottomOverlayViewModel", "badges", 0,
                        "thumbnailBadgeViewModel", "text", default="")
    length_sec = parse_length(duration_text)
    # Metadata rows: [channel_row, views+date_row, ...]
    rows = dig(mm, "metadata", "contentMetadataViewModel", "metadataRows", default=[])
    view_text = published_text = ""
    for row in rows:
        parts = row.get("metadataParts", [])
        if len(parts) >= 2:
            p0 = dig(parts, 0, "text", "content", default="")
            p1 = dig(parts, 1, "text", "content", default="")
            if p0 and p1:
                view_text, published_text = p0, p1
                break
    return {
        "videoId": vid_id,
        "title": title,
        "videoThumbnails": video_thumbnails(vid_id),
        "author": author,
        "authorId": channel_id,
        "authorUrl": f"/channel/{channel_id}" if channel_id else "",
        "lengthSeconds": length_sec,
        "viewCountText": view_text,
        "publishedText": published_text,
    }


def _extract_recommendations(data: dict) -> list[dict]:
    secondary = dig(data, "contents", "twoColumnWatchNextResults",
                    "secondaryResults", "secondaryResults", "results", default=[])
    recs: list[dict] = []
    for item in secondary:
        # Modern UI: recommendations live inside itemSectionRenderer.contents
        if isr := item.get("itemSectionRenderer"):
            for c in isr.get("contents", []):
                if lv := c.get("lockupViewModel"):
                    if rec := _parse_lockup_video(lv):
                        recs.append(rec)
                elif cvr := c.get("compactVideoRenderer"):
                    if rec := _parse_compact_video(cvr):
                        recs.append(rec)
        # Legacy flat list
        elif cvr := item.get("compactVideoRenderer"):
            if rec := _parse_compact_video(cvr):
                recs.append(rec)
        elif car := item.get("compactAutoplayRenderer"):
            for sub in car.get("contents", []):
                if cvr := sub.get("compactVideoRenderer"):
                    if rec := _parse_compact_video(cvr):
                        recs.append(rec)
    return recs


# ---------------------------------------------------------------------------
# Main entry point
# ---------------------------------------------------------------------------

def build_video_payload(video_id: str, player: dict, data: dict) -> dict:
    vd = player.get("videoDetails", {})
    title = vd.get("title", "")
    description = vd.get("shortDescription", "")
    length = int(vd.get("lengthSeconds") or 0)
    view_count = int(vd.get("viewCount") or 0)
    author = vd.get("author", "")
    channel_id = vd.get("channelId", "")

    # playerMicroformatRenderer is used on watch pages; microformatDataRenderer on others.
    mf = (dig(player, "microformat", "playerMicroformatRenderer", default={}) or
          dig(player, "microformat", "microformatDataRenderer", default={}))
    # publishDate may be ISO-8601 ("2009-10-24T23:57:33-07:00") or date-only ("2023-10-12")
    upload_date = mf.get("publishDate") or mf.get("uploadDate") or ""
    category = mf.get("category", "")

    published = 0
    if upload_date:
        try:
            published = int(datetime.datetime.fromisoformat(upload_date).timestamp())
        except ValueError:
            try:
                published = int(datetime.datetime.strptime(upload_date, "%Y-%m-%d").timestamp())
            except ValueError:
                pass

    like_count = _extract_like_count(data)
    author_thumbs, sub_count_text = _extract_channel_info(data)
    recommended = _extract_recommendations(data)

    # Music fields — present on YouTube Music / Official Artist Channel uploads
    track = vd.get("track") or ""
    artist = vd.get("artist") or ""
    album = vd.get("album") or ""
    music_video_type = vd.get("musicVideoType") or None

    return {
        "type": "video",
        "videoId": video_id,
        "title": title,
        "description": description,
        "lengthSeconds": length,
        "author": author,
        "authorId": channel_id,
        "authorUrl": f"/channel/{channel_id}" if channel_id else "",
        "authorThumbnails": author_thumbs,
        "subCountText": sub_count_text,
        "published": published,
        "viewCount": view_count,
        "likeCount": like_count,
        "genre": category,
        "track": track,
        "song": track,
        "artist": artist,
        "album": album,
        "musicVideoType": music_video_type,
        "videoThumbnails": video_thumbnails(video_id),
        # Streams are intentionally omitted — main backend uses yt-dlp for those.
        "formatStreams": [],
        "adaptiveFormats": [],
        "captions": [],
        "recommendedVideos": recommended,
    }


_EXTRACT_JS = """
(prefix) => {
    for (const s of document.querySelectorAll('script:not([src])')) {
        const t = (s.textContent || '').trim();
        if (!t.startsWith(prefix)) continue;
        // Walk to find where the JSON value ends, respecting strings and nesting.
        const start = prefix.length;
        const opener = t[start];
        if (opener !== '{' && opener !== '[') continue;
        let depth = 0, inStr = false, esc = false, end = start;
        for (let i = start; i < t.length; i++) {
            const c = t[i];
            if (esc)   { esc = false; continue; }
            if (inStr) { if (c === '\\\\') esc = true; else if (c === '"') inStr = false; continue; }
            if (c === '"') { inStr = true; continue; }
            if (c === '{' || c === '[') depth++;
            else if (c === '}' || c === ']') { if (--depth === 0) { end = i; break; } }
        }
        try { return JSON.parse(t.slice(start, end + 1)); }
        catch(e) { return {_parseError: e.message}; }
    }
    return null;
}
"""


_BLOCK_TYPES = {"image", "media", "font", "stylesheet", "script"}


async def _abort_junk(route: Any) -> None:
    if route.request.resource_type in _BLOCK_TYPES:
        await route.abort()
    else:
        await route.continue_()


async def scrape_video(page: Any, video_id: str, *, block_resources: bool = True) -> dict:
    """Navigate to the watch page and extract structured data."""
    url = f"https://www.youtube.com/watch?v={video_id}"
    logger.info("[scraper] fetching %s (block=%s)", url, block_resources)

    if block_resources:
        await page.route("**/*", _abort_junk)
    try:
        await page.goto(url, wait_until="domcontentloaded", timeout=30_000)
    finally:
        if block_resources:
            try:
                await page.unroute("**/*", _abort_junk)
            except Exception:
                pass

    # Read ytInitialPlayerResponse and ytInitialData directly from inline <script> text.
    # Using var-prefix matching is more reliable than window.* access because
    # YouTube's SPA reads and deletes the global variables before we can access them.
    player: dict = await page.evaluate(_EXTRACT_JS, "var ytInitialPlayerResponse = ") or {}
    data: dict   = await page.evaluate(_EXTRACT_JS, "var ytInitialData = ") or {}

    if not player.get("videoDetails"):
        status = dig(player, "playabilityStatus", "status", default="UNKNOWN")
        reason = dig(player, "playabilityStatus", "errorScreen",
                     "playerErrorMessageRenderer", "reason", "simpleText", default="")
        raise RuntimeError(f"YouTube status={status}: {reason or 'no videoDetails'}")

    return build_video_payload(video_id, player, data)
