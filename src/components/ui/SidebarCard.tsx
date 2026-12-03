import type { ReactNode } from 'react'
import { useId } from 'react'
import { cn } from 'cn'

type Props = {
  title: string
  className?: string
  children: ReactNode
  /** Collapsible: whether the body is shown. Omit for a plain card. */
  open?: boolean
  /** Collapsible: the heading toggles the body. */
  onToggle?: () => void
}

/** White card with a small grey heading, as used in the game sidebar (players, log). */
export default function SidebarCard({ title, className, children, open, onToggle }: Props) {
  const bodyId = useId()
  const collapsible = onToggle !== undefined
  const shown = !collapsible || open !== false
  return (
    <section className={cn('rounded-xl border border-stone-200 bg-white/80 p-3 text-sm shadow-sm', className)}>
      {collapsible ? (
        <h3 className={cn('text-sm font-semibold text-stone-600', shown && 'mb-1')}>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={shown}
            aria-controls={bodyId}
            className="-m-1 flex w-[calc(100%+0.5rem)] cursor-pointer items-center justify-between rounded p-1 text-left hover:bg-stone-100"
          >
            {title}
            <span aria-hidden className={cn('text-xs transition-transform motion-reduce:transition-none', shown ? 'rotate-180' : '')}>
              ▾
            </span>
          </button>
        </h3>
      ) : (
        <h3 className="mb-1 text-sm font-semibold text-stone-600">{title}</h3>
      )}
      <div id={bodyId} hidden={!shown}>
        {children}
      </div>
    </section>
  )
}
