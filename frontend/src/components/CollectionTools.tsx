import {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
} from 'react'

import { api } from '../lib/api'
import type { AutoscanStatus, CrawlerStats, MusicJob, Playlist, TakeoutImportJob } from '../types'
import { SectionCard, SectionTitle } from './PageChrome'

type FileWithRelativePath = File & { webkitRelativePath?: string }

type DirectoryInputProps = InputHTMLAttributes<HTMLInputElement> & {
  webkitdirectory?: string
  directory?: string
}

const DirectoryInput = forwardRef<HTMLInputElement, DirectoryInputProps>(function DirectoryInput(props, ref) {
  return <input {...props} ref={ref} />
})

function progressWidth(current: number, total: number) {
  if (total <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((current / total) * 100)))
}

function ProgressBar({ value, tone = 'accent' }: { value: number; tone?: 'accent' | 'success' | 'warning' }) {
  const toneClass = tone === 'success'
    ? 'bg-emerald-400'
    : tone === 'warning'
      ? 'bg-amber-400'
      : 'bg-accent'

  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-bg-3">
      <div
        className={`h-full rounded-full transition-[width] duration-300 ${toneClass}`}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  )
}

function statusPill(status: string) {
  if (status === 'done' || status === 'complete') {
    return 'border-emerald-400/25 bg-emerald-500/12 text-emerald-200'
  }
  if (status === 'failed') {
    return 'border-rose-400/25 bg-rose-500/12 text-rose-200'
  }
  if (status === 'running') {
    return 'border-accent/30 bg-accent/12 text-accent'
  }
  return 'border-border bg-bg-3/80 text-text-2'
}

function useCrawlerStats() {
  const [stats, setStats] = useState<CrawlerStats | null>(null)

  const refresh = useCallback(async () => {
    try {
      setStats(await api.crawlerStatus())
    } catch {
      // Ignore transient polling failures.
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!stats || stats.pending === 0) return
    const timer = window.setInterval(() => {
      void refresh()
    }, 10000)
    return () => window.clearInterval(timer)
  }, [refresh, stats?.pending])

  return { stats, refresh }
}

function summarizeImport(job: TakeoutImportJob) {
  return [
    `${job.subscriptions_imported} channels`,
    `${job.playlists_imported} playlists`,
    `${job.history_imported} history videos`,
  ].join(' · ')
}

function MusicJobRow({
  job,
  onRetry,
  onDelete,
}: {
  job: MusicJob
  onRetry: (job: MusicJob) => void
  onDelete: (id: number) => void
}) {
  const active = job.status === 'pending' || job.status === 'running'
  const pct = job.status === 'done' ? 100 : progressWidth(job.processed, job.total || 1)

  return (
    <div className="rounded-[18px] border border-border/80 bg-bg-3/45 px-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-[13px] font-semibold text-text">{job.playlist_title}</p>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusPill(job.status)}`}>
              {job.status}
            </span>
            {active ? (
              <span className="text-[10px] text-text-2">{pct}%</span>
            ) : null}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-text-2">
            <span>{job.processed} / {job.total} videos</span>
            {job.errors > 0 ? <span className="text-amber-200">{job.errors} errors</span> : null}
          </div>
          {active ? (
            <div className="mt-3">
              <ProgressBar value={job.status === 'pending' ? 6 : pct} />
            </div>
          ) : null}
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          {!active ? (
            <button
              type="button"
              className="rounded-full border border-border px-2.5 py-1 text-[11px] text-text-2 transition-colors hover:border-accent/35 hover:text-text"
              onClick={() => onRetry(job)}
            >
              {job.status === 'failed' ? 'Retry' : 'Run again'}
            </button>
          ) : null}
          <button
            type="button"
            className="rounded-full border border-transparent px-2 py-1 text-[11px] text-text-2 transition-colors hover:border-border hover:text-text"
            onClick={() => onDelete(job.id)}
            aria-label={`Remove job ${job.id}`}
          >
            ×
          </button>
        </div>
      </div>
    </div>
  )
}

export function ChannelAutoscanPanel({
  className,
  onFinished,
}: {
  className?: string
  onFinished?: () => void
}) {
  const [status, setStatus] = useState<AutoscanStatus | null>(null)
  const previousRunningRef = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const next = await api.autoscanStatus()
      setStatus(next)
      if (previousRunningRef.current && !next.running && next.done > 0) {
        onFinished?.()
      }
      previousRunningRef.current = next.running
    } catch {
      // Ignore transient polling failures.
    }
  }, [onFinished])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!status?.running) return
    const timer = window.setInterval(() => {
      void refresh()
    }, 1500)
    return () => window.clearInterval(timer)
  }, [refresh, status?.running])

  async function start(skipFreshHours = 0) {
    const result = await api.autoscanStart(skipFreshHours, false)
    if (result.ok) {
      void refresh()
    }
  }

  async function stop() {
    await api.autoscanStop()
    void refresh()
  }

  const pct = status ? progressWidth(status.done, status.total || 1) : 0

  return (
    <SectionCard className={className}>
      <SectionTitle
        eyebrow="Analyze"
        title="Channel autoscan"
        description="Refresh subscription metadata and upload cadence. If a channel scan shows an error, run it again; successful scans are kept."
        actions={status?.running ? (
          <button type="button" className="secondary text-[12px]" onClick={stop}>
            Stop
          </button>
        ) : (
          <>
            <button type="button" className="btn-primary text-[12px]" onClick={() => start(0)}>
              Scan all
            </button>
            <button type="button" className="secondary text-[12px]" onClick={() => start(24)}>
              Skip recent
            </button>
          </>
        )}
      />

      <div className="mt-4 flex flex-col gap-3">
        <ProgressBar value={pct} />
        {status ? (
          <>
            <div className="flex flex-wrap gap-3 text-[11px] text-text-2">
              <span>{status.done} / {status.total} channels</span>
              {status.total > 0 ? <span>{Math.max(0, status.total - status.done)} left</span> : null}
              {status.errors > 0 ? <span className="text-amber-200">{status.errors} errors</span> : null}
            </div>
            {status.current_channel ? (
              <p className="text-[11px] text-text-2">
                Scanning <span className="text-text">{status.current_channel}</span>
              </p>
            ) : null}
          </>
        ) : (
          <p className="text-[11px] text-text-2">No channel scan is running.</p>
        )}
      </div>
    </SectionCard>
  )
}

export function MusicProcessingSection({
  className,
  onJobsChange,
  onLibraryChanged,
}: {
  className?: string
  onJobsChange?: (jobs: MusicJob[]) => void
  onLibraryChanged?: () => void
}) {
  const [jobs, setJobs] = useState<MusicJob[]>([])
  const [playlists, setPlaylists] = useState<Playlist[]>([])
  const [selectedPlaylist, setSelectedPlaylist] = useState<number | null>(null)
  const [openComposer, setOpenComposer] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const previousStatusesRef = useRef<Record<number, MusicJob['status']>>({})

  const refreshJobs = useCallback(async () => {
    try {
      const nextJobs = await api.musicJobs()
      const previousStatuses = previousStatusesRef.current
      for (const job of nextJobs) {
        const previous = previousStatuses[job.id]
        if ((previous === 'pending' || previous === 'running') && (job.status === 'done' || job.status === 'failed')) {
          onLibraryChanged?.()
        }
      }
      previousStatusesRef.current = Object.fromEntries(nextJobs.map((job) => [job.id, job.status]))
      setJobs(nextJobs)
      onJobsChange?.(nextJobs)
    } catch {
      // Ignore transient polling failures.
    }
  }, [onJobsChange, onLibraryChanged])

  useEffect(() => {
    void refreshJobs()
  }, [refreshJobs])

  useEffect(() => {
    const hasActiveJobs = jobs.some((job) => job.status === 'pending' || job.status === 'running')
    if (!hasActiveJobs) return
    const timer = window.setInterval(() => {
      void refreshJobs()
    }, 2000)
    return () => window.clearInterval(timer)
  }, [jobs, refreshJobs])

  useEffect(() => {
    if (!openComposer) return
    void api.localPlaylists().then(setPlaylists).catch(() => {})
  }, [openComposer])

  async function submitJob(playlistId: number) {
    setSubmitting(true)
    try {
      const created = await api.submitMusicJob(playlistId)
      const full = await api.musicJob(created.id)
      const nextJobs = [full, ...jobs.filter((job) => job.id !== full.id)]
      previousStatusesRef.current = Object.fromEntries(nextJobs.map((job) => [job.id, job.status]))
      setJobs(nextJobs)
      onJobsChange?.(nextJobs)
      setOpenComposer(false)
      setSelectedPlaylist(null)
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to queue playlist analysis')
    } finally {
      setSubmitting(false)
    }
  }

  async function retryJob(job: MusicJob) {
    await submitJob(job.playlist_id)
  }

  async function deleteJob(id: number) {
    await api.deleteMusicJob(id).catch(() => {})
    const nextJobs = jobs.filter((job) => job.id !== id)
    previousStatusesRef.current = Object.fromEntries(nextJobs.map((job) => [job.id, job.status]))
    setJobs(nextJobs)
    onJobsChange?.(nextJobs)
  }

  const activeJobs = jobs.filter((job) => job.status === 'pending' || job.status === 'running')
  const recentJobs = jobs.filter((job) => job.status === 'done' || job.status === 'failed').slice(0, 4)

  return (
    <SectionCard className={className}>
      <SectionTitle
        eyebrow="Analyze"
        title="Music recommendations"
        description="Process a playlist through music recognition and recommendation sources. If a playlist analysis fails, hit retry; finished recommendations stay in the library."
        actions={openComposer ? (
          <button type="button" className="secondary text-[12px]" onClick={() => setOpenComposer(false)}>
            Close
          </button>
        ) : (
          <button type="button" className="btn-primary text-[12px]" onClick={() => setOpenComposer(true)}>
            Analyze playlist
          </button>
        )}
      />

      {openComposer ? (
        <div className="mt-4 rounded-[18px] border border-border/80 bg-bg-3/45 p-3">
          <div className="flex flex-col gap-3">
            <p className="text-[11px] text-text-2">
              Pick a playlist to recognize music videos and add seed + recommended tracks to the Music library.
            </p>
            <select
              className="text-[13px]"
              value={selectedPlaylist ?? ''}
              onChange={(event) => setSelectedPlaylist(event.target.value ? Number(event.target.value) : null)}
            >
              <option value="">Choose playlist</option>
              {playlists.map((playlist) => (
                <option key={playlist.id} value={playlist.id}>
                  {playlist.title} ({playlist.video_count} videos)
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-primary text-[12px]"
                disabled={!selectedPlaylist || submitting}
                onClick={() => selectedPlaylist ? void submitJob(selectedPlaylist) : undefined}
              >
                {submitting ? 'Queueing...' : 'Start analysis'}
              </button>
              <button type="button" className="secondary text-[12px]" onClick={() => setOpenComposer(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="mt-4 flex flex-col gap-3">
        {activeJobs.length > 0 ? activeJobs.map((job) => (
          <MusicJobRow key={job.id} job={job} onRetry={retryJob} onDelete={deleteJob} />
        )) : (
          <p className="text-[11px] text-text-2">No playlist analysis is running right now.</p>
        )}

        {recentJobs.length > 0 ? (
          <div className="border-t border-border/70 pt-3">
            <p className="text-[10px] uppercase tracking-[0.18em] text-text-2">Recent runs</p>
            <div className="mt-3 flex flex-col gap-3">
              {recentJobs.map((job) => (
                <MusicJobRow key={job.id} job={job} onRetry={retryJob} onDelete={deleteJob} />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </SectionCard>
  )
}

export function CrawlerInlineStatus({ className }: { className?: string }) {
  const { stats, refresh } = useCrawlerStats()

  if (!stats || (stats.pending === 0 && stats.failed === 0)) return null

  return (
    <div className={`flex flex-wrap items-center justify-end gap-2 text-[10px] text-text-2 ${className ?? ''}`.trim()}>
      {stats.pending > 0 ? (
        <span>
          crawler {stats.done}/{stats.total} · {stats.pending} pending
        </span>
      ) : null}
      {stats.failed > 0 ? (
        <button
          type="button"
          className="border border-border/70 px-2 py-1 text-[10px] text-text-2 transition-colors hover:border-accent/35 hover:text-text"
          onClick={() => {
            void api.crawlerResetFailed().then(refresh)
          }}
        >
          retry {stats.failed}
        </button>
      ) : null}
    </div>
  )
}

export function CrawlerAnalysisPanel({ className }: { className?: string }) {
  const { stats, refresh } = useCrawlerStats()
  const pct = stats ? progressWidth(stats.done, stats.total || 1) : 0

  return (
    <SectionCard className={className}>
      <SectionTitle
        eyebrow="Analyze"
        title="Recommendation crawler"
        description="The crawler enriches imported and saved videos with metadata and recommendation edges. If failures show up here, hit retry and let it resume."
        actions={stats && stats.failed > 0 ? (
          <button
            type="button"
            className="btn-primary text-[12px]"
            onClick={() => {
              void api.crawlerResetFailed().then(refresh)
            }}
          >
            Retry failed
          </button>
        ) : null}
      />

      <div className="mt-4 flex flex-col gap-3">
        <ProgressBar value={pct} tone={stats && stats.failed > 0 ? 'warning' : 'accent'} />
        {stats ? (
          <div className="flex flex-wrap gap-3 text-[11px] text-text-2">
            <span>{stats.done} done</span>
            <span>{stats.pending} pending</span>
            <span>{stats.failed} failed</span>
            <span>{stats.retryable} retryable now</span>
          </div>
        ) : (
          <p className="text-[11px] text-text-2">Loading crawler status...</p>
        )}
      </div>
    </SectionCard>
  )
}

export function TakeoutImportPanel({
  className,
  onImportFinished,
}: {
  className?: string
  onImportFinished?: () => void
}) {
  const [jobs, setJobs] = useState<TakeoutImportJob[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const archiveInputRef = useRef<HTMLInputElement | null>(null)
  const folderInputRef = useRef<HTMLInputElement | null>(null)
  const filesInputRef = useRef<HTMLInputElement | null>(null)
  const previousStatusesRef = useRef<Record<number, TakeoutImportJob['status']>>({})

  const refreshJobs = useCallback(async () => {
    try {
      const nextJobs = await api.takeoutImportJobs()
      const previousStatuses = previousStatusesRef.current
      for (const job of nextJobs) {
        const previous = previousStatuses[job.id]
        if ((previous === 'pending' || previous === 'running') && job.status === 'done') {
          onImportFinished?.()
        }
      }
      previousStatusesRef.current = Object.fromEntries(nextJobs.map((job) => [job.id, job.status]))
      setJobs(nextJobs)
    } catch (jobError) {
      setError(jobError instanceof Error ? jobError.message : 'Failed to load import jobs')
    }
  }, [onImportFinished])

  useEffect(() => {
    void refreshJobs()
  }, [refreshJobs])

  useEffect(() => {
    const hasActiveJobs = jobs.some((job) => job.status === 'pending' || job.status === 'running')
    if (!hasActiveJobs) return
    const timer = window.setInterval(() => {
      void refreshJobs()
    }, 2000)
    return () => window.clearInterval(timer)
  }, [jobs, refreshJobs])

  async function submitFiles(files: FileWithRelativePath[]) {
    if (!files.length) return

    setSubmitting(true)
    setError(null)
    try {
      await api.submitTakeoutImport(
        files.map((file) => ({
          file,
          relativePath: file.webkitRelativePath || file.name,
        })),
      )
      await refreshJobs()
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Failed to start import')
    } finally {
      setSubmitting(false)
      if (archiveInputRef.current) archiveInputRef.current.value = ''
      if (folderInputRef.current) folderInputRef.current.value = ''
      if (filesInputRef.current) filesInputRef.current.value = ''
    }
  }

  async function handlePickerChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []) as FileWithRelativePath[]
    await submitFiles(files)
  }

  const latestJobs = useMemo(() => jobs.slice(0, 4), [jobs])

  return (
    <SectionCard className={className}>
      <SectionTitle
        eyebrow="Import"
        title="YouTube export"
        description="Import channels, playlists, and watch-history videos from Google Takeout."
        actions={
          <>
            <button type="button" className="btn-primary text-[12px]" disabled={submitting} onClick={() => archiveInputRef.current?.click()}>
              Upload zip
            </button>
            <button type="button" className="secondary text-[12px]" disabled={submitting} onClick={() => folderInputRef.current?.click()}>
              Upload folder
            </button>
            <button type="button" className="secondary text-[12px]" disabled={submitting} onClick={() => filesInputRef.current?.click()}>
              Choose files
            </button>
          </>
        }
      />

      <input
        ref={archiveInputRef}
        type="file"
        accept=".zip"
        className="hidden"
        onChange={(event) => {
          void handlePickerChange(event)
        }}
      />
      <DirectoryInput
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        directory=""
        className="hidden"
        onChange={(event) => {
          void handlePickerChange(event)
        }}
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept=".csv,.html,.json"
        className="hidden"
        onChange={(event) => {
          void handlePickerChange(event)
        }}
      />

      <div className="mt-4 flex flex-col gap-3 text-[11px] text-text-2">
        <p>
          Supported formats: a Google Takeout <span className="text-text">.zip</span>, an extracted folder upload, or the raw files
          <span className="text-text"> subscriptions.csv</span>, <span className="text-text">playlists.csv</span>,
          <span className="text-text"> *-videos.csv</span>, <span className="text-text">watch-history.html</span>, and
          <span className="text-text"> watch-history.json</span>. Missing sections are skipped automatically.
        </p>
        <p>
          After import, use the analyze cards below. If you see failures there, hit retry; the workers resume from what already succeeded.
        </p>
        {error ? <p className="text-rose-200">{error}</p> : null}
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {latestJobs.length > 0 ? latestJobs.map((job) => {
          const pct = job.status === 'done' ? 100 : progressWidth(job.completed_steps, job.total_steps || 1)
          return (
            <div key={job.id} className="rounded-[18px] border border-border/80 bg-bg-3/45 px-3 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[13px] font-semibold text-text">{job.source_name}</p>
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusPill(job.status)}`}>
                  {job.status}
                </span>
                <span className="text-[10px] uppercase tracking-[0.16em] text-text-2">{job.source_kind}</span>
              </div>
              <div className="mt-2">
                <ProgressBar value={pct} tone={job.status === 'failed' ? 'warning' : job.status === 'done' ? 'success' : 'accent'} />
              </div>
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-text-2">
                <span>{job.completed_steps} / {job.total_steps} steps</span>
                <span>{summarizeImport(job)}</span>
              </div>
              {job.message ? <p className="mt-2 text-[11px] text-text-2">{job.message}</p> : null}
              {job.error_text ? <p className="mt-2 text-[11px] text-rose-200">{job.error_text}</p> : null}
            </div>
          )
        }) : (
          <p className="text-[11px] text-text-2">No import jobs yet.</p>
        )}
      </div>
    </SectionCard>
  )
}

export function CollectionsToolsDeck({
  onCollectionsChanged,
}: {
  onCollectionsChanged?: () => void
}) {
  return (
    <div className="mt-4 grid gap-4 xl:grid-cols-2">
      <TakeoutImportPanel onImportFinished={onCollectionsChanged} />
      <ChannelAutoscanPanel onFinished={onCollectionsChanged} />
      <CrawlerAnalysisPanel />
    </div>
  )
}
