import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import VideoCard from '../components/VideoCard'
import type { InvidiousVideo } from '../types'

export default function Home() {
  const navigate = useNavigate()
  const [videos, setVideos] = useState<InvidiousVideo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.trending()
      .then(setVideos)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }, [])

  return (
    <div className="page-container">
      <h2 className="section-title mb-4">Trending</h2>
      {loading && <div className="spinner">Loading...</div>}
      {error && <div className="error-box">{error}</div>}
      {!loading && !error && (
        <div className="video-grid">
          {videos.map((v) => (
            <VideoCard key={v.videoId} video={v} onPlay={() => navigate(`/watch?v=${v.videoId}`)} />
          ))}
        </div>
      )}
    </div>
  )
}
