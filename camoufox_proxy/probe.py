"""
Probe script: scrape 'Never Gonna Give You Up' and inspect ytInitialData structure.
Handles YouTube consent pages automatically.

Usage:
    python probe.py [video_id]
"""
import asyncio
import json
import sys
from camoufox.async_api import AsyncCamoufox
from scraper import dig, runs_text, _extract_recommendations, _watch_contents, build_video_payload

VIDEO_ID = sys.argv[1] if len(sys.argv) > 1 else "dQw4w9WgXcQ"


def _section(title: str):
    print(f"\n{'='*60}")
    print(f"  {title}")
    print('='*60)


async def _accept_consent(page):
    """Click through YouTube's consent / cookie banner if present."""
    for selector in [
        "button[aria-label*='Accept']",
        "button[aria-label*='Agree']",
        ".eom-buttons button:first-child",   # "Accept all" on consent.youtube.com
        "form[action*='consent'] button",
        "[id*='accept']",
    ]:
        try:
            btn = page.locator(selector).first
            if await btn.is_visible(timeout=1000):
                await btn.click()
                print(f"  [consent] clicked: {selector}")
                await page.wait_for_load_state("domcontentloaded", timeout=8000)
                return True
        except Exception:
            pass
    return False


async def main():
    print(f"Probing video: {VIDEO_ID}")
    async with AsyncCamoufox(headless=True, addons=[]) as browser:
        page = await browser.new_page()

        # No init script needed — we read data directly from inline <script> text.

        async def _abort_media(route):
            if route.request.resource_type in ("image", "media", "font"):
                await route.abort()
            else:
                await route.continue_()

        await page.route("**/*", _abort_media)
        await page.goto(
            f"https://www.youtube.com/watch?v={VIDEO_ID}",
            wait_until="domcontentloaded",
            timeout=30_000,
        )

        # Debug: what did we land on?
        _section("Page info after initial load")
        print(f"  URL:   {page.url}")
        print(f"  Title: {await page.title()}")
        snippet = (await page.content())[:800]
        print(f"  HTML snippet:\n{snippet}\n...")

        # Handle consent page
        consented = await _accept_consent(page)
        if consented:
            print("  Accepted consent; waiting for page reload…")
            await page.wait_for_load_state("domcontentloaded", timeout=15_000)
            _section("Page info after consent")
            print(f"  URL:   {page.url}")
            print(f"  Title: {await page.title()}")

        # Wait for page to stabilize
        try:
            await page.wait_for_load_state("load", timeout=25_000)
        except Exception:
            pass

        await page.unroute("**/*", _abort_media)

        # ---- Inspect what inline scripts contain ----
        scripts_info = await page.evaluate("""
            () => {
                const out = [];
                for (const s of document.querySelectorAll('script:not([src])')) {
                    const t = s.textContent || '';
                    if (t.length > 50) {
                        out.push({
                            len: t.length,
                            preview: t.slice(0, 200),
                            hasYtInitialData: t.includes('ytInitialData'),
                            hasYtInitialPlayer: t.includes('ytInitialPlayerResponse'),
                        });
                    }
                }
                return out;
            }
        """)
        _section(f"Inline scripts ({len(scripts_info)} total)")
        for i, s in enumerate(scripts_info):
            marker = ' *** MATCH ***' if s['hasYtInitialData'] or s['hasYtInitialPlayer'] else ''
            print(f"  [{i}] len={s['len']}{marker}")
            if s['hasYtInitialData'] or s['hasYtInitialPlayer']:
                print(f"       preview: {s['preview']}")

        # Try reading directly from the DOM
        raw_yt = await page.evaluate("""
            () => {
                for (const s of document.querySelectorAll('script:not([src])')) {
                    const t = s.textContent || '';
                    if (t.includes('ytInitialPlayerResponse')) return t.slice(0, 300);
                }
                return null;
            }
        """)
        _section("ytInitialPlayerResponse script snippet")
        print(raw_yt or "(not found in any inline script)")

        # Also check ytcfg
        ytcfg_keys = await page.evaluate("() => { try { return Object.keys(window.ytcfg?.data_ || {}).slice(0,20) } catch(e) { return [] } }")
        _section("ytcfg.data_ keys (first 20)")
        print(ytcfg_keys)

        _EXTRACT_JS = """
            (prefix) => {
                for (const s of document.querySelectorAll('script:not([src])')) {
                    const t = (s.textContent || '').trim();
                    if (!t.startsWith(prefix)) continue;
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
        player = await page.evaluate(_EXTRACT_JS, "var ytInitialPlayerResponse = ") or {}
        data   = await page.evaluate(_EXTRACT_JS, "var ytInitialData = ") or {}

    # ------------------------------------------------------------------ player
    _section("ytInitialPlayerResponse.videoDetails keys")
    vd = player.get("videoDetails", {})
    if not vd:
        print("  (empty)")
        print("  playabilityStatus:", dig(player, "playabilityStatus", "status", default="n/a"))
    for k, v in vd.items():
        print(f"  {k}: {str(v)[:80]}")

    _section("ytInitialPlayerResponse.microformat keys")
    mf = dig(player, "microformat", "microformatDataRenderer", default={})
    for k, v in mf.items():
        if not isinstance(v, (dict, list)):
            print(f"  {k}: {v}")

    # ------------------------------------------------------------------ data
    _section("ytInitialData top-level keys")
    print(" ", list(data.keys()))

    _section("twoColumnWatchNextResults structure")
    tcwnr = dig(data, "contents", "twoColumnWatchNextResults", default=None)
    if tcwnr is None:
        print("  !! NOT FOUND")
        print("  contents keys:", list(dig(data, "contents", default={}).keys()))
    else:
        print("  Keys:", list(tcwnr.keys()))

    _section("Watch contents renderers")
    for i, c in enumerate(_watch_contents(data)):
        print(f"  [{i}] {list(c.keys())}")

    _section("videoPrimaryInfoRenderer title")
    for c in _watch_contents(data):
        if p := c.get("videoPrimaryInfoRenderer"):
            print("  title:", runs_text(p.get("title")))
            buttons = dig(p, "videoActions", "menuRenderer", "topLevelButtons", default=[])
            print(f"  topLevelButtons ({len(buttons)} items):")
            for j, btn in enumerate(buttons[:3]):
                print(f"    [{j}] keys:", list(btn.keys()))
            break

    _section("videoSecondaryInfoRenderer owner")
    for c in _watch_contents(data):
        if s := c.get("videoSecondaryInfoRenderer"):
            owner = dig(s, "owner", "videoOwnerRenderer", default={})
            print("  owner keys:", list(owner.keys()))
            print("  channel:", runs_text(owner.get("title")))
            print("  subs:", runs_text(owner.get("subscriberCountText")))
            break

    _section("Recommendations (first 5)")
    recs = _extract_recommendations(data)
    print(f"  Total: {len(recs)}")
    for r in recs[:5]:
        print(f"  - [{r['videoId']}] {r['title'][:50]} | {r['author']} | {r['lengthSeconds']}s")

    _section("Full payload from build_video_payload")
    payload = build_video_payload(VIDEO_ID, player, data)
    for k, v in payload.items():
        if isinstance(v, list):
            print(f"  {k}: [{len(v)} items]")
        else:
            print(f"  {k}: {str(v)[:80]}")

    print("\nDone. Full payload written to probe_output.json")
    with open("probe_output.json", "w") as f:
        json.dump(payload, f, indent=2)


asyncio.run(main())
