import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { newRoomCode, parseRoomCode } from '../net/roomCode'
import { useNetStore } from '../store/netStore'
import { BUTTON } from '../theme'

/**
 * Start screen section: host an online game, or join one with a code. Opening an invite link
 * goes to the join screen directly; the code box is for the installed app (no address bar)
 * or a code read out loud. It takes a code in any form, or a whole pasted link.
 */
export default function OnlinePlay({ hostName }: { hostName: string }) {
  const { t } = useTranslation()
  const host = useNetStore((s) => s.host)
  const openJoin = useNetStore((s) => s.openJoin)
  const connecting = useNetStore((s) => s.connecting)
  const failed = useNetStore((s) => s.failed)
  const [invite, setInvite] = useState('')
  const code = parseRoomCode(invite)
  // Reading the clipboard needs a secure page and the browser's support (and may ask first).
  const canPaste = typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function'
  const paste = () =>
    void navigator.clipboard
      .readText()
      .then((text) => {
        setInvite(text)
        const pasted = parseRoomCode(text)
        if (pasted) openJoin(pasted)
      })
      .catch(() => {})

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3">
      <div>
        <h2 className="text-sm font-bold text-sky-900">🌐 {t('online.title')}</h2>
        <p className="text-xs text-stone-600">{t('online.hint')}</p>
      </div>
      <button
        type="button"
        className={`${BUTTON} bg-sky-700 text-white hover:bg-sky-800`}
        disabled={connecting}
        onClick={() => void host(hostName, newRoomCode(), (i) => t('start.defaultPlayer', { n: i + 1 }))}
      >
        {connecting ? t('online.connecting') : t('online.host')}
      </button>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (code) openJoin(code)
        }}
      >
        <input
          value={invite}
          onChange={(e) => setInvite(e.target.value)}
          aria-label={t('online.codeLabel')}
          placeholder={t('online.codePlaceholder')}
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-md border border-stone-300 bg-white px-2 py-1 font-mono text-sm"
        />
        {canPaste && !invite && (
          <button type="button" className={`${BUTTON} bg-white text-sky-950 ring-1 ring-sky-200 hover:bg-sky-100`} onClick={paste}>
            {t('online.paste')}
          </button>
        )}
        <button type="submit" className={`${BUTTON} bg-sky-100 text-sky-950 hover:bg-sky-200`} disabled={!code}>
          {t('online.join')}
        </button>
      </form>
      {failed && <p className="text-xs text-red-700">{t('online.failed')}</p>}
    </section>
  )
}
