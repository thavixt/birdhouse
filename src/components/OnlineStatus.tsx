import { useTranslation } from 'react-i18next'
import { formatMessage } from '../i18n/message'
import { formatRoomCode } from '../net/roomCode'
import { useGameStore } from '../store/gameStore'
import { useNetStore } from '../store/netStore'
import { BUTTON } from '../theme'

/**
 * Online games only, at the top of the game sidebar: the connection, a move on its way to the
 * host, why the host rejected one, and (host) who has disconnected, with a way to free their seat.
 */
export default function OnlineStatus() {
  const { t } = useTranslation()
  const online = useGameStore((s) => s.online)
  const roomCode = useNetStore((s) => s.roomCode)
  const guest = useNetStore((s) => s.guest)
  const hostSeats = useNetStore((s) => s.hostSeats)
  const release = useNetStore((s) => s.release)
  if (!online) return null

  const gone = hostSeats.flatMap((s, i) => (s.kind === 'guest' && s.peerId === null ? [{ name: s.name, i }] : []))

  return (
    <section role="status" aria-live="polite" className="flex flex-col gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sm">
      <span className="text-xs font-semibold text-sky-900">
        {online.role === 'host' && roomCode ? t('online.badgeHost', { code: formatRoomCode(roomCode) }) : t('online.badgeGuest')}
      </span>
      {guest?.status === 'hostLost' && <p className="text-amber-800">{t('online.hostLost')}</p>}
      {guest?.pending && <p className="text-sky-800">{t('online.sending')}</p>}
      {guest?.error && <p className="text-red-700">{formatMessage(t, guest.error)}</p>}
      {online.role === 'host' &&
        gone.map(({ name, i }) => (
          <div key={i} className="flex items-center justify-between gap-2">
            <span className="text-amber-800">{t('online.guestDisconnected', { name })}</span>
            <button
              type="button"
              className={`${BUTTON} shrink-0 bg-white px-2 py-1 text-xs ring-1 ring-sky-200 hover:bg-sky-100`}
              title={t('online.releaseHint', { name })}
              onClick={() => release(i)}
            >
              {t('online.release')}
            </button>
          </div>
        ))}
    </section>
  )
}
