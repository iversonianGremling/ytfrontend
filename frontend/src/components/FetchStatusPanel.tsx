import { useEffect, useState } from 'react'
import { api, type FetchHealth } from '../lib/api'

/**
 * Floating, collapsible widget that shows the live YouTube fetch pipeline:
 * which exit IP/relay is in use, which source (Invidious / camoufox / yt-dlp)
 * is healthy or failing, rotation activity, and per-relay reliability stats.
 * Polls /fetch/health every few seconds.
 */
const STORAGE_KEY = 'ytfront_fetchpanel_open'

function dotColor(status: string): string {
  switch (status) {
    case 'up': return 'bg-green-400'
    case 'degraded': return 'bg-yellow-400'
    case 'down': return 'bg-red-400'
    case 'disabled': return 'bg-white/20'
    default: return 'bg-white/30'
  }
}

function relayCodeOf(relay: string | null): string {
  return (relay || '').match(/[a-z]{2}-[a-z]{3}-wg-\d+/)?.[0] || '—'
}

export default function FetchStatusPanel() {
  const [health, setHealth] = useState<FetchHealth | null>(null)
  const [open, setOpen] = useState(() => window.localStorage.getItem(STORAGE_KEY) === 'true')
  const [rotating, setRotating] = useState(false)

  useEffect(() => {
    let stop = false
    const tick = async () => {
      try { const h = await api.fetchHealth(); if (!stop) setHealth(h) } catch { /* ignore */ }
    }
    tick()
    const iv = setInterval(tick, 4000)
    return () => { stop = true; clearInterval(iv) }
  }, [])

  useEffect(() => { window.localStorage.setItem(STORAGE_KEY, String(open)) }, [open])

  if (!health) return null
  const ex = health.exit
  const methods = health.methods
  const anyDown = Object.values(methods).some(m => m.status === 'down')
  const anyDegraded = Object.values(methods).some(m => m.status === 'degraded')
  const overallColor = ex.rotating
    ? 'bg-blue-400 animate-pulse'
    : anyDown ? 'bg-red-400'
    : anyDegraded ? 'bg-yellow-400'
    : 'bg-green-400'
  const relayCode = relayCodeOf(ex.current_relay)

  return (
    <div className="relative font-mono text-[11px] text-white/80 select-none">
      {open && (
        <div className="pop-in absolute right-0 top-full z-[600] mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-panel border border-border bg-bg-2 p-3 shadow-2xl ring-1 ring-black/50">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-white/70">exit IP</span>
            <span className="text-white/90">{ex.current_ip || '—'}</span>
          </div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-white/70">relay</span>
            <span className="text-white/90">{relayCode}{ex.rotating ? ' · rotating…' : ''}</span>
          </div>

          <div className="mb-2 space-y-1 border-t border-white/10 pt-2">
            {(['invidious', 'camoufox', 'ytdlp'] as const).map(name => {
              const m = methods[name]
              if (!m) return null
              const detail = m.last_err && m.status !== 'up' ? ` · ${m.last_err.slice(0, 26)}` : ''
              return (
                <div key={name} className="flex items-center gap-2">
                  <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${dotColor(m.status)}`} />
                  <span className="w-16 shrink-0">{name}</span>
                  <span className="flex-1 truncate text-white/60" title={m.last_err || m.status}>{m.status}{detail}</span>
                </div>
              )
            })}
          </div>

          <div className="mb-2 flex items-center justify-between text-white/70">
            <span>rotations {ex.rotations_total}</span>
            <span>bot-blocks/10m {ex.recent_bot_blocks}</span>
          </div>

          {ex.relay_stats.length > 0 && (
            <div className="mb-2 border-t border-white/10 pt-2">
              <div className="mb-1 text-white/60">relays (best first · ✕ blocked · ⚠ conn-fail)</div>
              <div className="max-h-32 space-y-[2px] overflow-auto">
                {ex.relay_stats.slice(0, 8).map(r => (
                  <div key={r.relay} className="flex items-center justify-between gap-2">
                    <span className={`truncate ${r.on_cooldown ? 'text-white/30 line-through' : 'text-white/70'}`} title={r.on_cooldown ? 'on cooldown — recently blocked/failed' : ''}>{r.relay}</span>
                    <span className={`shrink-0 ${r.blocks > 0 || r.conn_fail > 0 ? 'text-yellow-300/80' : 'text-green-300/70'}`}>
                      {r.picks}✓ {r.blocks}✕{r.conn_fail > 0 ? ` ${r.conn_fail}⚠` : ''} {Math.round(r.score * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={async () => { setRotating(true); try { await api.fetchRotate() } catch { /* ignore */ } finally { setRotating(false) } }}
            disabled={rotating}
            className="w-full rounded border border-white/15 bg-white/5 px-2 py-1 text-white/80 transition-colors hover:border-accent/40 hover:text-accent disabled:opacity-50"
          >{rotating ? 'rotating…' : 'rotate exit IP'}</button>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="flex h-9 w-9 items-center justify-center gap-2 rounded-full border-0 bg-bg-3/70 text-text-2 transition-colors hover:bg-bg-3 hover:text-text sm:w-auto sm:px-3"
        title="Fetch pipeline status"
      >
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${overallColor}`} />
        <span className="hidden font-mono text-[11px] sm:inline">{relayCode}</span>
      </button>
    </div>
  )
}
