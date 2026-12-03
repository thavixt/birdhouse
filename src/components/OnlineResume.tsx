import { useTranslation } from 'react-i18next'
import { formatRoomCode } from '../net/roomCode'
import { useNetStore } from '../store/netStore'
import { BUTTON } from '../theme'

/**
 * Start screen: an online game this device hosted (reopen it in the same room) or joined
 * (rejoin with the same name), saved for after a reload. The installed app has no link to
 * reopen, so this is how it gets back in.
 */
export default function OnlineResume() {
  const { t } = useTranslation()
  const hosted = useNetStore((s) => s.hostedSave)
  const joined = useNetStore((s) => s.joinedSave)
  const connecting = useNetStore((s) => s.connecting)
  const { resumeHosted, rejoin, discardSaved } = useNetStore.getState()
  if (!hosted && !joined) return null

  const card = (title: string, details: string, action: string, onAction: () => void, onDiscard: () => void) => (
    <section className="flex items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 p-3">
      <div className="min-w-0">
        <h2 className="text-sm font-bold text-sky-900">🌐 {title}</h2>
        <p className="truncate text-xs text-stone-600">{details}</p>
      </div>
      <div className="flex shrink-0 gap-1">
        <button type="button" className={`${BUTTON} bg-sky-700 text-white hover:bg-sky-800`} disabled={connecting} onClick={onAction}>
          {connecting ? t('online.connecting') : action}
        </button>
        <button type="button" className={`${BUTTON} bg-white px-2 ring-1 ring-sky-200 hover:bg-sky-100`} onClick={onDiscard} aria-label={t('online.discard')} title={t('online.discard')}>
          ✕
        </button>
      </div>
    </section>
  )

  return (
    <>
      {hosted &&
        card(
          t('online.resumeHostedTitle'),
          t('online.resumeHostedDetails', {
            round: hosted.game.round,
            players: hosted.game.players.map((p) => p.name).join(', '),
            code: formatRoomCode(hosted.roomCode),
          }),
          t('start.continue'),
          () => void resumeHosted((i) => t('start.defaultPlayer', { n: i + 1 })),
          () => discardSaved('hosted'),
        )}
      {joined &&
        card(
          t('online.rejoinTitle'),
          t('online.rejoinDetails', { name: joined.name, code: formatRoomCode(joined.roomCode) }),
          t('online.rejoin'),
          () => void rejoin(),
          () => discardSaved('joined'),
        )}
    </>
  )
}
