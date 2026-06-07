import { useMemo } from 'react'
import { Shuffle, Repeat, Repeat1, Radio } from 'lucide-react'
import { useQueueStore } from '../stores/queue'

interface QueuePanelProps {
  onSelectVideo: (i: number) => void
}

function formatDuration(secs?: number): string {
  if (!secs) return ''
  const total = Math.floor(secs)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

function isUnavailableTitle(title: string | undefined) {
  if (!title) return false
  return /\b(private|deleted|unavailable)\s+video\b/i.test(title)
}

const repeatLabels: Record<string, string> = { off: 'No repeat', all: 'Repeat all', one: 'Repeat one' }

function QueueShuffleIcon({ className = 'h-6 w-6' }: { className?: string }) {
  return <Shuffle aria-hidden="true" className={className} />
}

function QueueRepeatIcon({
  mode,
  className = 'h-6 w-6',
}: {
  mode: 'off' | 'all' | 'one'
  className?: string
}) {
  if (mode === 'one') return <Repeat1 aria-hidden="true" className={className} />
  return <Repeat aria-hidden="true" className={className} />
}

function QueueRadioIcon({ className = 'h-6 w-6' }: { className?: string }) {
  return <Radio aria-hidden="true" className={className} />
}

export default function QueuePanel({ onSelectVideo }: QueuePanelProps) {
  const queue = useQueueStore((s) => s.queue)
  const queueIndex = useQueueStore((s) => s.queueIndex)
  const queueSource = useQueueStore((s) => s.queueSource)
  const shuffleMode = useQueueStore((s) => s.shuffleMode)
  const repeatMode = useQueueStore((s) => s.repeatMode)
  const removeFromQueue = useQueueStore((s) => s.removeFromQueue)
  const clearQueue = useQueueStore((s) => s.clearQueue)
  const toggleShuffle = useQueueStore((s) => s.toggleShuffle)
  const cycleRepeat = useQueueStore((s) => s.cycleRepeat)
  const radioActive = useQueueStore((s) => s.radioActive)
  const radioLoading = useQueueStore((s) => s.radioLoading)
  const setRadioActive = useQueueStore((s) => s.setRadioActive)

  const totalDuration = useMemo(
    () => queue.reduce((sum, item) => sum + (item.duration || 0), 0),
    [queue]
  )

  return (
    <div className="flex h-full flex-col overflow-hidden bg-bg-2">
      <div className="border-b border-border/70 px-3 py-3">
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 truncate text-[11px] text-text-2">
            {queueSource
              ? `${queueSource.kind === 'album' ? 'Album' : 'Playlist'} · ${queueSource.title}`
              : totalDuration > 0
                ? `${formatDuration(totalDuration)} total`
                : 'Nothing queued'}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className={
                radioActive
                  ? 'nav-chip nav-chip-active inline-flex h-9 min-w-9 items-center justify-center px-2 py-0'
                  : 'nav-chip inline-flex h-9 min-w-9 items-center justify-center px-2 py-0'
              }
              title={radioActive ? 'Radio on — auto-playing similar tracks' : 'Start radio from the current track'}
              aria-pressed={radioActive}
              onClick={() => setRadioActive(!radioActive)}
            >
              {radioLoading ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : (
                <QueueRadioIcon />
              )}
            </button>
            <button
              type="button"
              className={
                shuffleMode
                  ? 'nav-chip nav-chip-active inline-flex h-9 min-w-9 items-center justify-center px-2 py-0'
                  : 'nav-chip inline-flex h-9 min-w-9 items-center justify-center px-2 py-0'
              }
              title="Shuffle"
              onClick={toggleShuffle}
            >
              <QueueShuffleIcon />
            </button>
            <button
              type="button"
              className={
                repeatMode !== 'off'
                  ? 'nav-chip nav-chip-active inline-flex h-9 min-w-9 items-center justify-center px-2 py-0'
                  : 'nav-chip inline-flex h-9 min-w-9 items-center justify-center px-2 py-0'
              }
              title={repeatLabels[repeatMode]}
              onClick={cycleRepeat}
            >
              <QueueRepeatIcon
                mode={repeatMode}
                className={repeatMode === 'off' ? 'h-6 w-6 opacity-55' : 'h-6 w-6'}
              />
            </button>
            <button className="nav-chip h-8 px-2.5 py-0" onClick={clearQueue} title="Clear queue">
              Clear
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2">
        {queue.length > 0 ? (
          <div className="flex flex-col gap-2">
            {queue.map((item, i) => {
              const unavailable = isUnavailableTitle(item.title)
              return (
              <button
                key={`${item.videoId}-${i}`}
                type="button"
                className={`group relative flex items-center justify-start gap-3 rounded-panel border px-3 py-3 text-left ${
                  i === queueIndex
                    ? 'border-accent/35 bg-accent/12'
                    : 'border-border/70 bg-bg-2/70 hover:border-accent/20'
                }`}
                onClick={() => onSelectVideo(i)}
              >
                <span className="min-w-[24px] text-right text-[11px] font-semibold text-text-2">
                  {String(i + 1).padStart(2, '0')}
                </span>
                {item.thumbnail ? (
                  <img
                    src={item.thumbnail}
                    alt=""
                    loading="lazy"
                    className="h-[42px] w-[74px] flex-shrink-0 rounded-card object-cover"
                  />
                ) : (
                  <div className="flex h-[42px] w-[74px] flex-shrink-0 items-center justify-center rounded-card bg-bg-3 text-lg text-text-2">
                    ▶
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <span className="block line-clamp-2 text-[13px] font-medium text-text">
                    {item.title}
                  </span>
                  <span className="mt-1 block truncate text-[11px] text-text-2">
                    {item.author || 'Unknown channel'}
                  </span>
                  {unavailable ? (
                    <span className="mt-1 inline-flex rounded-full border border-yellow-400/25 bg-yellow-500/10 px-2 py-0.5 text-[10px] text-yellow-200">
                      Will be skipped
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-col items-end gap-2">
                  {item.duration != null ? (
                    <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-text-2">
                      {formatDuration(item.duration)}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    className="h-8 w-8 rounded-full border border-border bg-bg-3/80 px-0 py-0 text-xs text-text-2 opacity-70 hover:opacity-100"
                    onClick={(e) => {
                      e.stopPropagation()
                      removeFromQueue(i)
                    }}
                    title="Remove from queue"
                  >
                    ✕
                  </button>
                </div>
              </button>
              )
            })}
          </div>
        ) : (
          <div className="empty-state min-h-[220px] border-dashed">
            <div className="mx-auto max-w-sm">
              <p className="text-base font-semibold tracking-[-0.02em] text-text">Queue is empty</p>
              <p className="mt-2 text-[13px] leading-6 text-text-2">
                Add videos with `Queue` or `Next`.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
