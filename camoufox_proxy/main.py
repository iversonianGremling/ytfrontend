"""
camoufox_proxy — stealthy YouTube scraper with layered parallel fallbacks.

Strategies (run concurrently, first success wins):
  A  pool page + resource blocking        (immediate)
  B  pool page + no blocking              (after DELAY_NOBLOCK seconds)
  C  fresh browser + blocking             (after DELAY_FRESH seconds)
  D  VPN IP rotation + fresh browser      (if CAMOUFOX_VPN_ROTATE_CMD is set)

The pool keeps pages pre-warmed on the YouTube homepage so connections stay
alive. A background task tops up lost pages automatically.

Env vars
--------
CAMOUFOX_POOL_SIZE         Pre-warmed pages in pool (default: 3)
CAMOUFOX_DELAY_NOBLOCK     Seconds before launching strategy B (default: 2.5)
CAMOUFOX_DELAY_FRESH       Seconds before launching strategy C (default: 4.0)
CAMOUFOX_VPN_ROTATE_CMD    Shell command to rotate VPN IP (e.g. "mullvad reconnect")
CAMOUFOX_VPN_RECONNECT_WAIT  Seconds to wait after VPN rotation (default: 5)
CAMOUFOX_PORT              Listen port (default: 8081)
CAMOUFOX_SOCKS_PROXY       SOCKS5 proxy URL for browser (e.g. "socks5://10.10.10.29:9050")
"""
from __future__ import annotations

import asyncio
import logging
import os
import time
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse

from scraper import scrape_video

logging.basicConfig(level=logging.INFO, format="%(levelname)s  %(name)s  %(message)s")
logger = logging.getLogger("main")

POOL_SIZE            = int(os.getenv("CAMOUFOX_POOL_SIZE", "3"))
DELAY_NOBLOCK        = float(os.getenv("CAMOUFOX_DELAY_NOBLOCK", "2.5"))
DELAY_FRESH          = float(os.getenv("CAMOUFOX_DELAY_FRESH", "4.0"))
VPN_ROTATE_CMD       = os.getenv("CAMOUFOX_VPN_ROTATE_CMD", "")
VPN_RECONNECT_WAIT   = float(os.getenv("CAMOUFOX_VPN_RECONNECT_WAIT", "5"))
SOCKS_PROXY          = os.getenv("CAMOUFOX_SOCKS_PROXY", "")   # e.g. "socks5://10.10.10.29:9050"

_browser = None
_browser_cm = None
_pool: asyncio.Queue = asyncio.Queue()
_pool_health_task: asyncio.Task | None = None


# ---------------------------------------------------------------------------
# Pool management
# ---------------------------------------------------------------------------

async def _new_page() -> Any:
    page = await _browser.new_page()
    return page


async def _prewarm(page: Any) -> None:
    """Reset page to blank between requests."""
    try:
        await page.goto("about:blank", wait_until="commit", timeout=3_000)
    except Exception:
        pass


async def _return_page(page: Any, *, healthy: bool = True) -> None:
    """Reset a page and put it back in the pool. Replaces broken pages."""
    if not healthy:
        try:
            await page.close()
        except Exception:
            pass
        try:
            page = await _new_page()
            await _prewarm(page)
        except Exception as e:
            logger.error("[pool] could not replace broken page: %s", e)
            return
    else:
        # Pre-warm asynchronously so the page goes back in the pool only
        # after the YouTube connection is warm for the next caller.
        await _prewarm(page)
    _pool.put_nowait(page)


async def _pool_health_loop() -> None:
    """Background task: top up pool if pages have been lost."""
    while True:
        await asyncio.sleep(20)
        available = _pool.qsize()
        if available < POOL_SIZE:
            deficit = POOL_SIZE - available
            logger.warning("[pool] %d/%d pages available — adding %d", available, POOL_SIZE, deficit)
            for _ in range(deficit):
                try:
                    page = await _new_page()
                    await _prewarm(page)
                    _pool.put_nowait(page)
                except Exception as e:
                    logger.error("[pool] failed to add replacement page: %s", e)


@asynccontextmanager
async def lifespan(_: FastAPI):
    global _browser, _browser_cm, _pool_health_task
    from camoufox.async_api import AsyncCamoufox
    logger.info("[pool] launching browser…")
    _proxy = {"server": SOCKS_PROXY} if SOCKS_PROXY else None
    _browser_cm = AsyncCamoufox(headless=True, addons=[], proxy=_proxy)
    _browser = await _browser_cm.__aenter__()
    logger.info("[pool] browser ready — warming %d page(s)…", POOL_SIZE)
    for _ in range(POOL_SIZE):
        try:
            page = await _new_page()
            await _prewarm(page)
            _pool.put_nowait(page)
        except Exception as e:
            logger.error("[pool] failed to warm page: %s", e)
    logger.info("[pool] %d page(s) ready", _pool.qsize())
    _pool_health_task = asyncio.create_task(_pool_health_loop())
    yield
    _pool_health_task.cancel()
    logger.info("[pool] shutting down")
    await _browser_cm.__aexit__(None, None, None)


# ---------------------------------------------------------------------------
# Parallel strategies
# ---------------------------------------------------------------------------

async def _first_success(tasks: list[asyncio.Task]) -> Any:
    """Return the first non-exception result; raise if all fail."""
    pending = set(tasks)
    errors: list[str] = []
    while pending:
        done, pending = await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            if task.cancelled():
                continue
            exc = task.exception()
            if exc is None:
                for t in pending:
                    t.cancel()
                return task.result()
            errors.append(f"{type(exc).__name__}: {exc}")
    raise RuntimeError("all strategies failed: " + "; ".join(errors))


async def _strategy_pool(video_id: str, *, block: bool, label: str) -> dict:
    page = await _pool.get()
    logger.info("[%s] acquired pool page", label)
    ok = False
    try:
        result = await scrape_video(page, video_id, block_resources=block)
        ok = True
        return result
    finally:
        asyncio.create_task(_return_page(page, healthy=ok))


async def _strategy_fresh(video_id: str, *, block: bool, label: str) -> dict:
    from camoufox.async_api import AsyncCamoufox
    logger.info("[%s] launching fresh browser", label)
    _proxy = {"server": SOCKS_PROXY} if SOCKS_PROXY else None
    async with AsyncCamoufox(headless=True, addons=[], proxy=_proxy) as browser:
        page = await browser.new_page()
        return await scrape_video(page, video_id, block_resources=block)


async def _strategy_vpn_fresh(video_id: str) -> dict:
    logger.info("[vpn+fresh] rotating VPN IP: %s", VPN_ROTATE_CMD)
    proc = await asyncio.create_subprocess_shell(
        VPN_ROTATE_CMD,
        stdout=asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.DEVNULL,
    )
    await proc.wait()
    logger.info("[vpn+fresh] waiting %.1fs for reconnect…", VPN_RECONNECT_WAIT)
    await asyncio.sleep(VPN_RECONNECT_WAIT)
    return await _strategy_fresh(video_id, block=True, label="vpn+fresh")


async def _delayed(coro, delay: float) -> Any:
    await asyncio.sleep(delay)
    return await coro


# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------

app = FastAPI(lifespan=lifespan, title="camoufox-proxy")


@app.get("/health")
async def health():
    return {"ok": True, "pool_available": _pool.qsize(), "pool_size": POOL_SIZE}


@app.get("/api/v1/videos/{video_id}")
async def videos(video_id: str):
    if not video_id or len(video_id) != 11:
        raise HTTPException(400, "invalid video_id")

    t0 = time.monotonic()
    tasks: list[asyncio.Task] = [
        # A — fastest: pool + blocking (immediate)
        asyncio.create_task(_strategy_pool(video_id, block=True,  label="pool+block")),
        # B — pool + no blocking (fires if A hasn't returned yet)
        asyncio.create_task(_delayed(
            _strategy_pool(video_id, block=False, label="pool+noblock"), DELAY_NOBLOCK)),
        # C — fresh browser (fires if neither pool strategy has returned)
        asyncio.create_task(_delayed(
            _strategy_fresh(video_id, block=True, label="fresh"), DELAY_FRESH)),
    ]
    if VPN_ROTATE_CMD:
        # D — VPN rotation + fresh (fires immediately so rotation starts early)
        tasks.append(asyncio.create_task(_strategy_vpn_fresh(video_id)))

    try:
        payload = await asyncio.wait_for(_first_success(tasks), timeout=90)
        logger.info("[main] %s ok in %.1fs", video_id, time.monotonic() - t0)
        return JSONResponse(payload)
    except asyncio.TimeoutError:
        raise HTTPException(504, "All strategies timed out")
    except RuntimeError as e:
        raise HTTPException(404, str(e))
    except Exception as e:
        logger.error("[main] %s all strategies failed in %.1fs: %s",
                     video_id, time.monotonic() - t0, e)
        raise HTTPException(502, f"All strategies failed: {e}")
    finally:
        for t in tasks:
            if not t.done():
                t.cancel()


if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("CAMOUFOX_PORT", "8081"))
    # Playwright's subprocess IPC is incompatible with uvloop — force stdlib asyncio.
    uvicorn.run("main:app", host="0.0.0.0", port=port, log_level="info", loop="asyncio")
