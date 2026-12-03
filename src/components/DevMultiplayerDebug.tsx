import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNetLog, type NetLogEntry } from '../net/netLog'
import { joinLink, newRoomCode, readJoinCode } from '../net/roomCode'
import type { Transport } from '../net/transport'

/**
 * Development tool (VITE_MULTIPLAYER_DEBUG): the multiplayer proof of concept and message
 * inspector (docs/MULTIPLAYER.md). Host a room, open its link in another tab or device, and
 * every message between them is listed with its payload. Ping measures the round trip over
 * the data channel. Closing the panel keeps the connection.
 */

type Role = 'host' | 'guest'
type Session = { role: Role; code: string; transport: Transport; startedAt: number }
type Peer = { peerId: string; userId: string; joinedAfterMs: number; rttMs?: number }

/** Proof-of-concept messages: ping/pong for round trips, note for free text. */
type PocMessage = { t: 'ping'; at: number } | { t: 'pong'; at: number } | { t: 'note'; text: string }

function isPocMessage(data: unknown): data is PocMessage {
  if (typeof data !== 'object' || data === null) return false
  const msg = data as Record<string, unknown>
  return ((msg.t === 'ping' || msg.t === 'pong') && typeof msg.at === 'number') || (msg.t === 'note' && typeof msg.text === 'string')
}

/** A link opened as `#join=<code>` joins once per page load (Strict Mode runs effects twice). */
let autoJoined = false

const short = (id: string) => id.slice(0, 6)

export default function DevMultiplayerDebug() {
  const { t } = useTranslation()
  const entries = useNetLog((s) => s.entries)
  const addEvent = useNetLog((s) => s.add)
  const clearLog = useNetLog((s) => s.clear)
  const [open, setOpen] = useState(false)
  const [session, setSession] = useState<Session | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [peers, setPeers] = useState<Peer[]>([])
  const [note, setNote] = useState('')
  const [filter, setFilter] = useState('')
  const [expanded, setExpanded] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)

  const start = async (role: Role, code: string) => {
    setConnecting(true)
    const startedAt = Date.now()
    let transport: Transport
    try {
      // Lazy: Trystero is only downloaded once someone hosts or joins.
      const { connect } = await import('../net/transport')
      transport = connect(code, addEvent)
    } catch (err) {
      addEvent({ kind: 'error', message: `connect failed: ${String(err)}` })
      setConnecting(false)
      return
    }
    transport.onPeerJoin(({ peerId, userId }) =>
      setPeers((list) => [...list.filter((p) => p.peerId !== peerId), { peerId, userId, joinedAfterMs: Date.now() - startedAt }]),
    )
    transport.onPeerLeave(({ peerId }) => setPeers((list) => list.filter((p) => p.peerId !== peerId)))
    transport.onMessage((data, { peerId }) => {
      if (!isPocMessage(data)) return
      if (data.t === 'ping') transport.send({ t: 'pong', at: data.at }, peerId)
      else if (data.t === 'pong') {
        const rttMs = Date.now() - data.at
        setPeers((list) => list.map((p) => (p.peerId === peerId ? { ...p, rttMs } : p)))
      }
    })
    setSession({ role, code, transport, startedAt })
    setConnecting(false)
  }

  const leave = () => {
    void session?.transport.leave()
    setSession(null)
    setPeers([])
    if (readJoinCode(location.hash)) history.replaceState(null, '', location.pathname + location.search)
  }

  // Opening an invite link joins its room straight away, so the handshake time is measured.
  useEffect(() => {
    const code = readJoinCode(location.hash)
    if (!code || autoJoined) return
    autoJoined = true
    setOpen(true)
    void start('guest', code)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per page load
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const link = session ? joinLink(location.href, session.code) : ''
  const copyLink = () => {
    void navigator.clipboard.writeText(link).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  const sendNote = () => {
    if (!session || !note.trim()) return
    session.transport.send({ t: 'note', text: note.trim() })
    setNote('')
  }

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
        📡 {t('dev.net.open')}
        {session && ` · ${peers.length}`}
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={t('dev.net.title')} className="fixed inset-0 z-60 overflow-y-auto bg-stone-900/80 p-2 backdrop-blur-sm sm:p-4">
          <div className="mx-auto flex max-w-4xl flex-col gap-3 text-sm text-stone-900">
            <header className="sticky top-0 z-10 flex items-center justify-between gap-2 rounded-lg bg-white/95 px-3 py-2 shadow">
              <h2 className="font-bold">📡 {t('dev.net.title')}</h2>
              <button type="button" autoFocus onClick={() => setOpen(false)} className={BUTTON}>
                {t('dev.net.close')}
              </button>
            </header>

            <section className="flex flex-col gap-2 rounded-lg bg-white/95 px-3 py-2">
              {!session ? (
                <div className="flex items-center gap-2">
                  <button type="button" disabled={connecting} onClick={() => void start('host', newRoomCode())} className={PRIMARY}>
                    {t('dev.net.host')}
                  </button>
                  {connecting && <span className="text-stone-500">{t('dev.net.connecting')}</span>}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-900">
                      {t(session.role === 'host' ? 'dev.net.roleHost' : 'dev.net.roleGuest')}
                    </span>
                    <code className="font-mono">{session.code}</code>
                    <button type="button" onClick={leave} className={BUTTON}>
                      {t('dev.net.leave')}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input readOnly value={link} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 rounded border border-stone-300 px-2 py-1 font-mono text-xs" />
                    <button type="button" onClick={copyLink} className={BUTTON}>
                      {t(copied ? 'dev.net.copied' : 'dev.net.copy')}
                    </button>
                    <a href={link} target="_blank" rel="noreferrer" className={BUTTON}>
                      {t('dev.net.openTab')}
                    </a>
                  </div>

                  <h3 className="font-semibold">{t('dev.net.peers', { count: peers.length })}</h3>
                  {peers.length === 0 ? (
                    <p className="text-stone-500">{t('dev.net.waiting')}</p>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {peers.map((p) => (
                        <li key={p.peerId} className="flex flex-wrap items-center gap-2 rounded bg-stone-100 px-2 py-1">
                          <code className="font-mono text-xs" title={`peer ${p.peerId} · user ${p.userId}`}>
                            {short(p.peerId)} / {short(p.userId)}
                          </code>
                          <span>{t('dev.net.joinedAfter', { seconds: (p.joinedAfterMs / 1000).toFixed(1) })}</span>
                          {p.rttMs !== undefined && <span>{t('dev.net.rtt', { ms: p.rttMs })}</span>}
                          <button type="button" onClick={() => session.transport.send({ t: 'ping', at: Date.now() }, p.peerId)} className={BUTTON}>
                            {t('dev.net.ping')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault()
                      sendNote()
                    }}
                  >
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder={t('dev.net.notePlaceholder')}
                      className="min-w-0 flex-1 rounded border border-stone-300 px-2 py-1"
                    />
                    <button type="submit" disabled={!note.trim()} className={PRIMARY}>
                      {t('dev.net.send')}
                    </button>
                  </form>
                </>
              )}
            </section>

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
const PRIMARY = 'cursor-pointer rounded-md bg-emerald-700 px-3 py-1 font-semibold text-white hover:bg-emerald-800 disabled:cursor-default disabled:opacity-50'
