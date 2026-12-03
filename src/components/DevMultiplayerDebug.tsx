import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNetLog, type NetLogEntry } from '../net/netLog'
import { formatRoomCode } from '../net/roomCode'
import { useNetStore } from '../store/netStore'

/**
 * Development tool (VITE_MULTIPLAYER_DEBUG): the online session's message inspector
 * (docs/MULTIPLAYER.md). Every message the connection sends or receives, newest first, with
 * its whole payload a click away. Host and join from the start screen; this only watches.
 */

const short = (id: string) => id.slice(0, 6)

export default function DevMultiplayerDebug() {
  const { t } = useTranslation()
  const entries = useNetLog((s) => s.entries)
  const clearLog = useNetLog((s) => s.clear)
  const role = useNetStore((s) => s.role)
  const roomCode = useNetStore((s) => s.roomCode)
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const [expanded, setExpanded] = useState<number | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // Only while hosting or joined (or with a record left from a session that ended).
  if (!role && entries.length === 0) return null

  const query = filter.trim().toLowerCase()
  const shown = query ? entries.filter((e) => describe(e).toLowerCase().includes(query)) : entries

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed top-2 left-24 z-60 cursor-pointer rounded-md bg-fuchsia-700 px-2 py-1 text-xs font-bold text-white opacity-60 shadow hover:opacity-100"
        title={t('dev.net.title')}
      >
        📡 {t('dev.net.open')} · {entries.length}
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={t('dev.net.title')} className="fixed inset-0 z-60 overflow-y-auto bg-stone-900/80 p-2 backdrop-blur-sm sm:p-4">
          <div className="mx-auto flex max-w-4xl flex-col gap-3 text-sm text-stone-900">
            <header className="sticky top-0 z-10 flex items-center justify-between gap-2 rounded-lg bg-white/95 px-3 py-2 shadow">
              <h2 className="font-bold">📡 {t('dev.net.title')}</h2>
              {role && roomCode && (
                <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">
                  {t(role === 'host' ? 'dev.net.roleHost' : 'dev.net.roleGuest')} · <code className="font-mono">{formatRoomCode(roomCode)}</code>
                </span>
              )}
              <button type="button" autoFocus onClick={() => setOpen(false)} className={BUTTON}>
                {t('dev.net.close')}
              </button>
            </header>

            <section className="flex flex-col gap-2 rounded-lg bg-white/95 px-3 py-2">
              <div className="flex items-center gap-2">
                <h3 className="font-semibold">{t('dev.net.messages', { count: entries.length })}</h3>
                <input
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder={t('dev.net.filter')}
                  className="ml-auto w-40 rounded border border-stone-300 px-2 py-1 text-xs"
                />
                <button type="button" onClick={clearLog} className={BUTTON}>
                  {t('dev.net.clear')}
                </button>
              </div>
              {shown.length === 0 ? (
                <p className="text-stone-500">{t('dev.net.empty')}</p>
              ) : (
                <ul className="flex flex-col divide-y divide-stone-200 font-mono text-xs">
                  {shown.map((entry) => (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => setExpanded(expanded === entry.id ? null : entry.id)}
                        className={`flex w-full cursor-pointer gap-2 py-1 text-left hover:bg-stone-100 ${KIND_COLOR[entry.kind]}`}
                      >
                        <span className="text-stone-400">{new Date(entry.time).toLocaleTimeString()}</span>
                        <span className="flex-1 truncate">{describe(entry)}</span>
                        {entry.bytes > 0 && <span className="text-stone-400">{entry.bytes} B</span>}
                      </button>
                      {expanded === entry.id && <Payload entry={entry} />}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  )
}

function Payload({ entry }: { entry: NetLogEntry }) {
  const { t } = useTranslation()
  const json = JSON.stringify(entry, null, 2)
  return (
    <div className="relative mb-2 rounded bg-stone-900 p-2 text-stone-100">
      <button type="button" onClick={() => void navigator.clipboard.writeText(json)} className={`absolute top-1 right-1 ${BUTTON}`}>
        {t('dev.net.copy')}
      </button>
      <pre className="overflow-x-auto whitespace-pre">{json}</pre>
    </div>
  )
}

/** One-line summary of a log entry (also what the filter searches). Dev text, not translated. */
function describe(entry: NetLogEntry): string {
  switch (entry.kind) {
    case 'sent':
      return `→ ${entry.to ? short(entry.to) : 'all'} · ${tagOf(entry.data)}`
    case 'received':
      return `← ${short(entry.from)} · ${tagOf(entry.data)}`
    case 'peerJoin':
      return `+ peer ${short(entry.peerId)} (user ${short(entry.userId)})`
    case 'peerLeave':
      return `− peer ${short(entry.peerId)} (user ${short(entry.userId)})`
    case 'error':
      return `! ${entry.message}`
  }
}

/** The message tag (`t`), plus the move number and action type when the message has them. */
function tagOf(data: unknown): string {
  if (typeof data !== 'object' || data === null || !('t' in data)) return typeof data
  const msg = data as { t: unknown; move?: unknown; action?: { type?: unknown } }
  let tag = String(msg.t)
  if (msg.action?.type) tag += ` ${String(msg.action.type)}`
  if (typeof msg.move === 'number') tag += ` #${msg.move}`
  return tag
}

const KIND_COLOR: Record<NetLogEntry['kind'], string> = {
  sent: 'text-sky-800',
  received: 'text-emerald-800',
  peerJoin: 'text-stone-600',
  peerLeave: 'text-stone-600',
  error: 'text-red-700',
}

const BUTTON = 'cursor-pointer rounded-md bg-stone-200 px-2 py-1 text-xs font-semibold hover:bg-stone-300 disabled:cursor-default disabled:opacity-50'
