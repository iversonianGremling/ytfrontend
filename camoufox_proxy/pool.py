"""
Pool of camoufox browser contexts.

One Firefox process is kept alive for the lifetime of the service.
Each slot in the pool is an independent BrowserContext + Page pair so
requests are fully isolated (separate cookies, storage, JS heap).
"""
from __future__ import annotations
import asyncio
import logging
from contextlib import asynccontextmanager
from typing import Any

logger = logging.getLogger("pool")


class BrowserPool:
    def __init__(self, size: int = 3):
        self._size = size
        self._cam_ctx = None   # AsyncCamoufox context manager
        self._browser = None
        # Queue holds (context, page) pairs ready to use.
        self._queue: asyncio.Queue[tuple[Any, Any]] = asyncio.Queue()

    async def start(self) -> None:
        from camoufox.async_api import AsyncCamoufox
        self._cam_ctx = AsyncCamoufox(headless=True, addons=[])
        self._browser = await self._cam_ctx.__aenter__()
        logger.info("[pool] browser started, allocating %d contexts", self._size)
        for _ in range(self._size):
            ctx, page = await self._new_slot()
            self._queue.put_nowait((ctx, page))
        logger.info("[pool] ready")

    async def stop(self) -> None:
        if self._cam_ctx:
            try:
                await self._cam_ctx.__aexit__(None, None, None)
            except Exception:
                pass
        self._cam_ctx = None
        self._browser = None

    async def _new_slot(self) -> tuple[Any, Any]:
        ctx = await self._browser.new_context()
        page = await ctx.new_page()
        return ctx, page

    async def _replace_slot(self) -> tuple[Any, Any]:
        """Create a fresh slot when the current one is broken."""
        try:
            return await self._new_slot()
        except Exception as e:
            logger.error("[pool] could not create replacement slot: %s", e)
            raise

    @asynccontextmanager
    async def acquire(self):
        """
        Async context manager that yields a ready Page.
        After the block the page is navigated to about:blank and returned
        to the pool; if the page errored a fresh slot replaces it.
        """
        ctx, page = await self._queue.get()
        ok = False
        try:
            yield page
            ok = True
        finally:
            if ok:
                # Reset the page so the next caller starts clean.
                try:
                    await page.goto("about:blank", wait_until="commit", timeout=5_000)
                    self._queue.put_nowait((ctx, page))
                except Exception:
                    logger.warning("[pool] could not reset page, replacing slot")
                    try:
                        await ctx.close()
                    except Exception:
                        pass
                    try:
                        slot = await self._replace_slot()
                        self._queue.put_nowait(slot)
                    except Exception:
                        pass
            else:
                # Page may be in an undefined state — replace it.
                logger.warning("[pool] page errored, replacing slot")
                try:
                    await ctx.close()
                except Exception:
                    pass
                try:
                    slot = await self._replace_slot()
                    self._queue.put_nowait(slot)
                except Exception:
                    pass


pool = BrowserPool(size=3)
