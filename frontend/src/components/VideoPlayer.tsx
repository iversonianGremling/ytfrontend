import Player from './Player'

interface VideoPlayerProps {
  videoId: string
  mini?: boolean
  bottomBar?: boolean
  embeddedWatchOverlay?: boolean
  onMinimize?: () => void
  onMaximize?: () => void
  onOpenQueue?: () => void
  onClose?: () => void
  cinemaView?: boolean
  showCinemaToggle?: boolean
  onToggleCinema?: () => void
}

export default function VideoPlayer(props: VideoPlayerProps) {
  return <Player {...props} forceMode="video" />
}
