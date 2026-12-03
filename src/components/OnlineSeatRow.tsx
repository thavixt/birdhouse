import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SeatInfo } from '../net/protocol'

const KIND_LABEL: Record<SeatInfo['kind'], string> = {
  host: 'online.seatHost',
  local: 'online.seatLocal',
  bot: 'online.seatBot',
  guest: 'online.seatGuest',
  open: 'online.seatGuest',
}

type Props = {
  seat: SeatInfo
  /** This device's own seat. */
  you?: boolean
  /** Replaces the name (the host edits its own seats' names). */
  name?: ReactNode
  /** Buttons at the end of the row. */
  actions?: ReactNode
}

/** One seat in an online line-up: name, who plays it, and whether they're connected. */
export default function OnlineSeatRow({ seat, you = false, name, actions }: Props) {
  const { t } = useTranslation()
  const open = seat.kind === 'open'
  return (
    <li className={`flex min-h-10 items-center gap-2 rounded-md px-2 py-1 ${you ? 'bg-sky-50 ring-1 ring-sky-200' : 'bg-stone-50'}`}>
      <span
        aria-hidden
        className={`size-2.5 shrink-0 rounded-full ${open ? 'animate-pulse bg-stone-300' : seat.connected ? 'bg-emerald-500' : 'bg-amber-500'}`}
      />
      <div className="min-w-0 flex-1">
        {open ? (
          <span className="text-sm text-stone-500 italic">{t('online.open')}</span>
        ) : (
          (name ?? (
            <span className="font-semibold">
              {seat.name}
              {you && <span className="font-normal text-sky-700"> ({t('online.you')})</span>}
            </span>
          ))
        )}
      </div>
      <span className="shrink-0 text-xs text-stone-500">
        {!open && !seat.connected ? t('online.disconnected') : !open && t(KIND_LABEL[seat.kind])}
      </span>
      {actions}
    </li>
  )
}
