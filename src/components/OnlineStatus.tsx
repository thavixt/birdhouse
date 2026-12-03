import { useTranslation } from 'react-i18next'
import { formatMessage } from '../i18n/message'
import { formatRoomCode } from '../net/roomCode'
import { useGameStore } from '../store/gameStore'
import { useNetStore } from '../store/netStore'
import { BUTTON } from '../theme'

const SMALL_BUTTON = `${BUTTON} shrink-0 bg-white px-2 py-1 text-xs ring-1 ring-sky-200 hover:bg-sky-100`

/**
 * Online games only, at the top of the game sidebar: the connection, a move on its way to the
 * host, why the host rejected one, and (host) who is missing, with the bot to cover their seat
 * or a way to free it. Reconnect drops the connection and opens a new one.
 */
export default function OnlineStatus() {
  const { t } = useTranslation()
  const online = useGameStore((s) => s.online)
  const roomCode = useNetStore((s) => s.roomCode)
  const guest = useNetStore((s) => s.guest)
  const hostSeats = useNetStore((s) => s.hostSeats)
  const botSeats = useNetStore((s) => s.botSeats)
  const connecting = useNetStore((s) => s.connecting)
  const { release, setBotSeat, reconnect } = useNetStore.getState()
  if (!online) return null

  // Host: seats nobody is playing right now (a guest who dropped, or a freed seat).
  const missing = hostSeats.flatMap((s, i) =>
    (s.kind === 'guest' && s.peerId === null) || s.kind === 'open' ? [{ name: s.name, i, freed: s.kind === 'open' }] : [],
  )
  const lost = guest?.status === 'hostLost' || guest?.status === 'connecting'
  const reconnectButton = (
    <button type="button" className={SMALL_BUTTON} disabled={connecting} onClick={() => void reconnect()}>
      {connecting ? t('online.connecting') : t('online.reconnect')}
    </button>
  )

  return (
    <section role="status" aria-live="polite" className="flex flex-col gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-sky-900">
          {online.role === 'host' && roomCode ? t('online.badgeHost', { code: formatRoomCode(roomCode) }) : t('online.badgeGuest')}
        </span>
        {(lost || missing.some((m) => !m.freed)) && reconnectButton}
      </div>
      {lost && <p className="text-amber-800">{guest?.status === 'hostLost' ? t('online.hostLost') : t('online.searching')}</p>}
      {guest?.pending && <p className="text-sky-800">{t('online.sending')}</p>}
      {guest?.error && <p className="text-red-700">{formatMessage(t, guest.error)}</p>}
      {online.role === 'host' &&
        missing.map(({ name, i, freed }) => {
          const bot = botSeats.includes(i)
          return (
            <div key={i} className="flex flex-col gap-1 border-t border-sky-200 pt-1.5">
              <span className="text-amber-800">
                {freed ? t('online.seatFreed', { name }) : t('online.guestDisconnected', { name })}
                {bot && ` ${t('online.botPlaying')}`}
              </span>
              <div className="flex flex-wrap gap-1">
                <button type="button" className={SMALL_BUTTON} title={t('online.botSeatHint', { name })} onClick={() => setBotSeat(i, !bot)}>
                  {bot ? t('online.botStop') : t('online.botStart')}
                </button>
                {!freed && (
                  <button type="button" className={SMALL_BUTTON} title={t('online.releaseHint', { name })} onClick={() => release(i)}>
                    {t('online.release')}
                  </button>
                )}
              </div>
            </div>
          )
        })}
    </section>
  )
}
