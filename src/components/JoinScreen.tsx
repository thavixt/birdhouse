import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cleanName } from '../net/protocol'
import { loadOnlineName } from '../persistence'
import { formatRoomCode } from '../net/roomCode'
import { useNetStore } from '../store/netStore'
import { BUTTON } from '../theme'
import OnlineScreen from './OnlineScreen'
import OnlineSeatRow from './OnlineSeatRow'

/** After this long without finding the host, explain what may be wrong. */
const SLOW_SEARCH_MS = 20_000

/**
 * A guest before the game: enter a name for an invite, find the host, wait in the lobby. Also
 * says why it ended (refused, host closed it). The game screen takes over once it starts.
 */
export default function JoinScreen() {
  const { t } = useTranslation()
  const role = useNetStore((s) => s.role)
  const pendingJoin = useNetStore((s) => s.pendingJoin)
  const connecting = useNetStore((s) => s.connecting)
  const failed = useNetStore((s) => s.failed)
  const guest = useNetStore((s) => s.guest)
  const { join, leave } = useNetStore.getState()
  const [name, setName] = useState(() => loadOnlineName() || t('start.defaultYou'))
  const [slow, setSlow] = useState(false)

  const searching = guest?.status === 'connecting' || guest?.status === 'hostLost'
  useEffect(() => {
    if (!searching) return
    const timer = setTimeout(() => setSlow(true), SLOW_SEARCH_MS)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [searching])

  const backButton = (label: string) => (
    <button type="button" className={`${BUTTON} bg-stone-200 py-2.5 hover:bg-stone-300`} onClick={leave}>
      {label}
    </button>
  )

  // An invite waiting for a name.
  if (role !== 'guest') {
    return (
      <OnlineScreen title={t('online.joinTitle')}>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (pendingJoin) void join(pendingJoin, cleanName(name, t('start.defaultYou')))
          }}
        >
          <label className="flex flex-col gap-1 text-sm font-semibold">
            {t('online.yourName')}
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={20}
              autoFocus
              className="rounded-md border border-stone-300 px-2 py-1.5 font-normal"
            />
          </label>
          {pendingJoin && <p className="font-mono text-xs text-stone-500">{t('online.code', { code: formatRoomCode(pendingJoin) })}</p>}
          {failed && <p className="text-sm text-red-700">{t('online.failed')}</p>}
          <div className="flex gap-2">
            {backButton(t('online.cancel'))}
            <button type="submit" className={`${BUTTON} flex-1 bg-sky-700 py-2.5 text-base text-white hover:bg-sky-800`} disabled={connecting || !name.trim()}>
              {connecting ? t('online.connecting') : t('online.join')}
            </button>
          </div>
        </form>
      </OnlineScreen>
    )
  }

  if (!guest) return null

  if (guest.status === 'refused' || guest.status === 'closed') {
    return (
      <OnlineScreen title={t('online.joinTitle')}>
        <p className="rounded-md bg-amber-50 p-3 text-amber-900">{guest.refused ? t(`online.refused.${guest.refused}`) : t('online.closed')}</p>
        {backButton(t('online.back'))}
      </OnlineScreen>
    )
  }

  return (
    <OnlineScreen title={t('online.joinTitle')}>
      {searching ? (
        <div role="status" className="flex items-center gap-3 rounded-md bg-sky-50 p-3 text-sky-900">
          <span aria-hidden className="size-5 shrink-0 animate-spin rounded-full border-[3px] border-sky-200 border-t-sky-700 motion-reduce:animate-none" />
          <span>{guest.status === 'hostLost' ? t('online.hostLost') : t('online.searching')}</span>
        </div>
      ) : (
        <p role="status" className="rounded-md bg-sky-50 p-3 text-sky-900">
          {t('online.waitingForHost')}
        </p>
      )}
      {slow && <p className="text-sm text-stone-600">{t('online.searchingSlow')}</p>}
      {guest.seats.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-bold text-stone-700">{t('online.seats')}</h2>
          <ul className="flex flex-col gap-1.5">
            {guest.seats.map((seat, i) => (
              <OnlineSeatRow key={i} seat={seat} you={i === guest.you} />
            ))}
          </ul>
        </section>
      )}
      {backButton(t('online.leave'))}
    </OnlineScreen>
  )
}
