import Player from './Player'

interface MusicPlayerProps {
  videoId: string
  mini?: boolean
  bottomBar?: boolean
  onMinimize?: () => void
  onMaximize?: () => void
  onOpenQueue?: () => void
  onClose?: () => void
}

export default function MusicPlayer(props: MusicPlayerProps) {
  return (
    <Player
      {...props}
      forceMode="music"
      embeddedWatchOverlay={false}
      cinemaView={false}
      showCinemaToggle={false}
      onToggleCinema={undefined}
    />
  )
}
