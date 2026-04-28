import os
import asyncio
import logging
import httpx
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, Response
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(level=logging.INFO)

from routers import video, invidious, auth, mpv, local, comments, categories, music
from services.crawler import crawl_worker
from services.artist_release_worker import artist_release_worker
from services.music_worker import music_worker
from services.takeout_imports import takeout_import_worker
from services import ytdlp_service
from services import category_recs


@asynccontextmanager
async def lifespan(app: FastAPI):
    ytdlp_service.cleanup_all_downloads()
    # Pre-warm yt-dlp worker pool so the first extraction doesn't pay cold-start cost.
    asyncio.create_task(ytdlp_service.start_worker_pool())
    task = asyncio.create_task(crawl_worker())
    music_task = asyncio.create_task(music_worker())
    artist_release_task = asyncio.create_task(artist_release_worker())
    import_task = asyncio.create_task(takeout_import_worker())
    subscription_stats_task = asyncio.create_task(local.subscription_stats_background_worker())
    try:
        category_recs.init_category_recs_db()
    except Exception:
        logging.exception("Failed to init category_recs tables")
    catrec_tasks = [
        asyncio.create_task(category_recs.category_recs_worker(i))
        for i in range(category_recs.WORKER_COUNT)
    ]
    yield
    task.cancel()
    music_task.cancel()
    artist_release_task.cancel()
    import_task.cancel()
    subscription_stats_task.cancel()
    for t in catrec_tasks:
        t.cancel()
    try:
        await task
    except asyncio.CancelledError:
        pass
    try:
        await music_task
    except asyncio.CancelledError:
        pass
    try:
        await artist_release_task
    except asyncio.CancelledError:
        pass
    try:
        await import_task
    except asyncio.CancelledError:
        pass
    try:
        await subscription_stats_task
    except asyncio.CancelledError:
        pass
    for t in catrec_tasks:
        try:
            await t
        except asyncio.CancelledError:
            pass


app = FastAPI(title="YT Frontend API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(video.router, prefix="/api/video", tags=["video"])
app.include_router(invidious.router, prefix="/api", tags=["invidious"])
app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(mpv.router, prefix="/api/mpv", tags=["mpv"])
app.include_router(local.router, prefix="/api/local", tags=["local"])
app.include_router(comments.router, prefix="/api/video", tags=["comments"])
app.include_router(categories.router, prefix="/api/local/v2", tags=["categories"])
app.include_router(music.router, prefix="/api/music", tags=["music"])

frontend_dist = "/opt/ytfrontend/frontend/dist"
INVIDIOUS_URL = os.getenv("INVIDIOUS_URL", "http://192.168.1.173:3000")

# Serve static assets (JS, CSS, images) directly
if os.path.isdir(frontend_dist):
    app.mount("/assets", StaticFiles(directory=f"{frontend_dist}/assets"), name="assets")

# Proxy /vi/... thumbnail paths stored from Invidious (before SPA fallback)
@app.get("/vi/{path:path}")
async def thumbnail_proxy(path: str):
    url = f"{INVIDIOUS_URL}/vi/{path}"
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.get(url)
            if r.status_code != 200:
                return Response(status_code=r.status_code)
            return Response(
                content=r.content,
                media_type=r.headers.get("content-type", "image/jpeg"),
                headers={"Cache-Control": "public, max-age=86400"},
            )
    except httpx.RequestError:
        return Response(status_code=502)

# Catch-all: serve static files if they exist, otherwise index.html for SPA routing
@app.get("/{full_path:path}")
async def spa_fallback(full_path: str, request: Request):
    static_file = os.path.join(frontend_dist, full_path)
    if full_path and os.path.isfile(static_file):
        return FileResponse(static_file)
    index = os.path.join(frontend_dist, "index.html")
    if os.path.isfile(index):
        return FileResponse(index)
    return {"detail": "Frontend not built"}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host=os.getenv("LISTEN_HOST", "0.0.0.0"),
        port=int(os.getenv("LISTEN_PORT", 8080)),
    )
