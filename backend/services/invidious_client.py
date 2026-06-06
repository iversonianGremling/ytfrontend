import logging
import os
import re
from typing import Optional

import httpx

INVIDIOUS_URL = os.getenv("INVIDIOUS_URL", "http://192.168.1.173:3000")
CAMOUFOX_URL  = os.getenv("CAMOUFOX_URL", "")   # e.g. "http://localhost:8081"

logger = logging.getLogger("invidious_client")

_client: Optional[httpx.AsyncClient] = None
_camoufox_client: Optional[httpx.AsyncClient] = None

# Only these path prefixes are handled by the camoufox proxy.
_CAMOUFOX_PATH_RE = re.compile(r"^/videos/[A-Za-z0-9_-]{11}$")


def get_client() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(base_url=INVIDIOUS_URL, timeout=30.0)
    return _client


def _get_camoufox_client() -> httpx.AsyncClient:
    global _camoufox_client
    if _camoufox_client is None or _camoufox_client.is_closed:
        _camoufox_client = httpx.AsyncClient(base_url=CAMOUFOX_URL, timeout=70.0)
    return _camoufox_client


async def camoufox_get(path: str) -> dict:
    """Call the camoufox proxy directly (Invidious-compatible path)."""
    if not CAMOUFOX_URL:
        raise Exception("camoufox proxy not configured (CAMOUFOX_URL not set)")
    try:
        resp = await _get_camoufox_client().get(f"/api/v1{path}")
        resp.raise_for_status()
        return resp.json()
    except httpx.HTTPStatusError as e:
        raise Exception(f"camoufox proxy returned {e.response.status_code} for {path}")
    except httpx.TimeoutException:
        raise Exception("camoufox proxy timed out")
    except httpx.ConnectError:
        raise Exception(f"Cannot connect to camoufox proxy at {CAMOUFOX_URL}")


async def api_get(path: str, params: dict = None, token: str = None, timeout: float = None) -> dict:
    headers = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        kwargs = {"params": params, "headers": headers}
        if timeout is not None:
            kwargs["timeout"] = timeout
        resp = await get_client().get(f"/api/v1{path}", **kwargs)
        resp.raise_for_status()
        return resp.json()
    except httpx.HTTPStatusError as e:
        raise Exception(f"Invidious returned {e.response.status_code} for {path}")
    except httpx.TimeoutException:
        raise Exception(f"Invidious timed out for {path}")
    except httpx.ConnectError:
        raise Exception(f"Cannot connect to Invidious at {INVIDIOUS_URL}")


async def api_get_with_camoufox_fallback(path: str, params: dict = None, token: str = None) -> dict:
    """
    Try Invidious; if it fails and the path is supported by the camoufox proxy,
    fall back to it automatically.
    """
    try:
        return await api_get(path, params=params, token=token)
    except Exception as inv_err:
        if CAMOUFOX_URL and _CAMOUFOX_PATH_RE.match(path):
            logger.warning("[invidious_client] Invidious failed (%s), trying camoufox proxy", inv_err)
            return await camoufox_get(path)
        raise


async def api_post(path: str, json: dict = None, token: str = None) -> dict:
    headers = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        resp = await get_client().post(f"/api/v1{path}", json=json, headers=headers)
        resp.raise_for_status()
        return resp.json()
    except httpx.HTTPStatusError as e:
        raise Exception(f"Invidious returned {e.response.status_code} for {path}")
    except httpx.TimeoutException:
        raise Exception(f"Invidious timed out for {path}")
    except httpx.ConnectError:
        raise Exception(f"Cannot connect to Invidious at {INVIDIOUS_URL}")


async def api_delete(path: str, token: str = None) -> httpx.Response:
    headers = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        resp = await get_client().delete(f"/api/v1{path}", headers=headers)
        resp.raise_for_status()
        return resp
    except httpx.HTTPStatusError as e:
        raise Exception(f"Invidious returned {e.response.status_code} for {path}")
    except httpx.TimeoutException:
        raise Exception(f"Invidious timed out for {path}")
    except httpx.ConnectError:
        raise Exception(f"Cannot connect to Invidious at {INVIDIOUS_URL}")
