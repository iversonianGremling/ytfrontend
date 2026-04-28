import { useCategoryPanel } from '../stores/categoryPanel'
import { catApi } from '../lib/api'

interface Props {
  videoId?: string
  channelId?: string
  /** If true, only shows channel toggle (no video state) */
  channelOnly?: boolean
}

export default function CategoryToggle({ videoId, channelId, channelOnly = false }: Props) {
  const { selected, videoIds, channelIds, addVideoId, removeVideoId, addChannelId, removeChannelId } = useCategoryPanel()

  if (!selected) return null

  const inChan = channelId ? channelIds.has(channelId) : false
  const inVid = videoId ? videoIds.has(videoId) : false

  // For channel-only mode: 0=none, 1=channel-in-cat
  if (channelOnly) {
    async function toggleChan(e: React.MouseEvent) {
      e.preventDefault(); e.stopPropagation()
      if (!selected || !channelId) return
      if (inChan) {
        await catApi.removeChannelCategory(channelId)
        removeChannelId(channelId)
      } else {
        await catApi.setChannelCategory(channelId, selected.id)
        addChannelId(channelId)
      }
    }
    return (
      <button
        onClick={toggleChan}
        title={inChan ? `Remove channel from "${selected.name}"` : `Add channel to "${selected.name}"`}
        className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] transition-all flex-shrink-0
          ${inChan ? 'bg-blue-500/90 text-white' : 'bg-black/40 text-white/60 hover:bg-black/70 hover:text-white'}`}
      >
        {inChan ? '⊕' : '○'}
      </button>
    )
  }

  // For video cards: state 0=none, 1=video-in-cat, 2=channel-in-cat
  const state: 0 | 1 | 2 = inChan ? 2 : inVid ? 1 : 0

  async function cycle(e: React.MouseEvent) {
    e.preventDefault(); e.stopPropagation()
    if (!selected) return
    if (state === 0) {
      if (videoId) { await catApi.setVideoCategory(videoId, selected.id); addVideoId(videoId) }
    } else if (state === 1) {
      if (channelId) { await catApi.setChannelCategory(channelId, selected.id); addChannelId(channelId) }
      if (videoId) { await catApi.removeVideoCategory(videoId); removeVideoId(videoId) }
    } else {
      if (channelId) { await catApi.removeChannelCategory(channelId); removeChannelId(channelId) }
    }
  }

  const icons = ['○', '●', '⊕']
  const colors = [
    'bg-black/40 text-white/60 hover:bg-black/70 hover:text-white',
    'bg-green-600/90 text-white',
    'bg-blue-500/90 text-white',
  ]
  const tips = [
    `Add video to "${selected.name}"`,
    `Video in category – click to assign channel instead`,
    `Channel in category – click to remove`,
  ]

  return (
    <button
      onClick={cycle}
      title={tips[state]}
      className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] transition-all ${colors[state]}`}
    >
      {icons[state]}
    </button>
  )
}
