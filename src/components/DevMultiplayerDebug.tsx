import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BIRDS } from '../game/birds'

const LOG_LENGTH = 20;

/**
 * @TODO
 * Development tool to show payloads sent between players during multiplayer sessions.
 */
export default function DevMultiplayerDebug() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed top-2 left-2 z-60 cursor-pointer rounded-md bg-fuchsia-700 px-2 py-1 text-xs font-bold text-white opacity-60 shadow hover:opacity-100"
        title={t('dev.cards.title', { count: BIRDS.length })}
      >
        🃏 {t('dev.cards.open')}
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={t('dev.cards.title', { count: BIRDS.length })} className="fixed inset-0 z-60 overflow-y-auto bg-stone-900/80 p-2 backdrop-blur-sm sm:p-4">
          <div className="mx-auto flex max-w-7xl flex-col gap-3">
            <header className="sticky top-0 z-10 flex items-center justify-between gap-2 rounded-lg bg-white/95 px-3 py-2 shadow">
              <h2 className="font-bold text-stone-900">🃏 {t('dev.cards.title', { count: BIRDS.length })}</h2>
              <button
                type="button"
                autoFocus
                onClick={() => setOpen(false)}
                className="cursor-pointer rounded-md bg-stone-200 px-3 py-1 text-sm font-semibold hover:bg-stone-300"
              >
                {t('dev.cards.close')}
              </button>
            </header>
            <ul className="rounded-lg bg-white/95 px-3 py-2 overflow-y-auto">
              {new Array(123).slice().fill(null).map((_, i) =>
                <li key={i}>message {i}</li>
              ).slice(LOG_LENGTH).reverse()}
            </ul>
          </div>
        </div>
      )}
    </>
  )
}
