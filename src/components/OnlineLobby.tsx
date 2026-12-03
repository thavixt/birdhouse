import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HostSeat } from '../net/host'
import { MAX_SEATS } from '../net/host'
import type { SeatInfo } from '../net/protocol'
import { formatRoomCode, joinLink } from '../net/roomCode'
import { loadTutorialEnabled } from '../persistence'
import { useNetStore } from '../store/netStore'
import { BUTTON } from '../theme'
import OnlineScreen from './OnlineScreen'
import OnlineSeatRow from './OnlineSeatRow'

const toInfo = (s: HostSeat): SeatInfo => ({ kind: s.kind, name: s.name, connected: s.kind === 'guest' ? s.peerId !== null : s.kind !== 'open' })

/** The host's lobby: the invite link and the line-up, until the host starts the game. */
export default function OnlineLobby() {
  const { t } = useTranslation()
  const roomCode = useNetStore((s) => s.roomCode)
  const seats = useNetStore((s) => s.hostSeats)
  const { renameSeat, addSeat, removeSeat, kick, start, leave } = useNetStore.getState()
  const [copied, setCopied] = useState<'link' | 'code' | null>(null)
  if (!roomCode) return null

  const link = joinLink(location.href, roomCode)
  const code = formatRoomCode(roomCode)
  const copy = (what: 'link' | 'code') =>
    void navigator.clipboard.writeText(what === 'link' ? link : code).then(() => {
      setCopied(what)
      setTimeout(() => setCopied(null), 1500)
    })
  const canShare = typeof navigator.share === 'function'
  const share = () => void navigator.share({ title: t('app.title'), text: t('online.shareText', { code }), url: link }).catch(() => {})

  const full = seats.length >= MAX_SEATS
  const names = new Set(seats.map((s) => s.name))
  const freshBotName = () => [1, 2, 3, 4].map((n) => t(`start.botName${n}`)).find((n) => !names.has(n)) ?? t('start.botFallback')
  // Seats nobody took are dropped on Start.
  const canStart = seats.some((s) => s.kind === 'guest') && seats.every((s) => s.kind === 'open' || s.name.trim() !== '')

  return (
    <OnlineScreen title={t('online.lobbyTitle')}>
      <section className="flex flex-col gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3">
        <p className="text-sm text-stone-700">{t('online.inviteHint')}</p>
        {/* The code on its own: the installed app has no address bar, so friends type or paste it there. */}
        <div className="flex items-center gap-2">
          <span className="text-sm text-stone-600">{t('online.codeTitle')}</span>
          <output aria-label={t('online.codeTitle')} className="flex-1 font-mono text-2xl font-bold tracking-widest text-sky-900 select-all">
            {code}
          </output>
          <button type="button" className={`${BUTTON} bg-sky-100 text-sky-950 hover:bg-sky-200`} onClick={() => copy('code')}>
            {copied === 'code' ? t('online.copied') : t('online.copyCode')}
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            readOnly
            value={link}
            aria-label={t('online.inviteLabel')}
            onFocus={(e) => e.target.select()}
            className="min-w-0 flex-1 rounded-md border border-stone-300 bg-white px-2 py-1 font-mono text-xs"
          />
          <button type="button" className={`${BUTTON} bg-sky-700 text-white hover:bg-sky-800`} onClick={() => copy('link')}>
            {copied === 'link' ? t('online.copied') : t('online.copy')}
          </button>
          {canShare && (
            <button type="button" className={`${BUTTON} bg-sky-100 text-sky-950 hover:bg-sky-200`} onClick={share}>
              {t('online.share')}
            </button>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-bold text-stone-700">{t('online.seats')}</h2>
        <ul className="flex flex-col gap-1.5">
          {seats.map((seat, i) => {
            const editable = seat.kind === 'host' || seat.kind === 'local' || seat.kind === 'bot'
            const removable = i > 0 && seat.kind !== 'guest'
            return (
              <OnlineSeatRow
                key={i}
                seat={toInfo(seat)}
                you={seat.kind === 'host'}
                name={
                  editable ? (
                    <input
                      value={seat.name}
                      onChange={(e) => renameSeat(i, e.target.value)}
                      aria-label={t('online.nameLabel', { n: i + 1 })}
                      maxLength={20}
                      className="w-full rounded-md border border-stone-300 bg-white px-2 py-0.5"
                    />
                  ) : undefined
                }
                actions={
                  seat.kind === 'guest' ? (
                    <button
                      type="button"
                      className={`${BUTTON} bg-stone-100 hover:bg-stone-200`}
                      onClick={() => kick(i)}
                      aria-label={t('online.kick', { name: seat.name })}
                      title={t('online.kick', { name: seat.name })}
                    >
                      ✕
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`${BUTTON} bg-stone-100 hover:bg-stone-200 ${removable ? '' : 'invisible'}`}
                      disabled={!removable}
                      onClick={() => removeSeat(i)}
                      aria-label={t('online.removeSeat')}
                    >
                      ✕
                    </button>
                  )
                }
              />
            )
          })}
          {/* Friends get a seat as they join; this row says there's room for more. */}
          {!full && (
            <li className="flex min-h-10 items-center gap-2 rounded-md border border-dashed border-stone-300 px-2 py-1">
              <span aria-hidden className="size-2.5 shrink-0 animate-pulse rounded-full bg-stone-300" />
              <span className="text-sm text-stone-500 italic">{t('online.roomForMore', { count: MAX_SEATS - seats.length })}</span>
            </li>
          )}
        </ul>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`${BUTTON} flex-1 bg-stone-100 hover:bg-stone-200`} disabled={full} onClick={() => addSeat({ kind: 'bot', name: freshBotName() })}>
            {t('online.addBot')}
          </button>
          <button
            type="button"
            className={`${BUTTON} flex-1 bg-stone-100 hover:bg-stone-200`}
            disabled={full}
            onClick={() => addSeat({ kind: 'local', name: t('start.defaultPlayer', { n: seats.length + 1 }) })}
          >
            {t('online.addLocal')}
          </button>
        </div>
      </section>

      <div className="flex flex-col gap-1">
        <div className="flex gap-2">
          <button type="button" className={`${BUTTON} bg-stone-200 py-2.5 hover:bg-stone-300`} onClick={leave}>
            {t('online.leave')}
          </button>
          <button
            type="button"
            className={`${BUTTON} flex-1 bg-violet-700 py-2.5 text-base text-white hover:bg-violet-800`}
            disabled={!canStart}
            onClick={() => start(loadTutorialEnabled())}
          >
            {t('online.start')}
          </button>
        </div>
        {!canStart && <p className="text-center text-xs text-stone-500">{t('online.startHint')}</p>}
      </div>
    </OnlineScreen>
  )
}
