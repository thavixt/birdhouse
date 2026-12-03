import type { ReactNode } from 'react'
import ScreenControls from './ScreenControls'

/** The card layout of the online lobby and join screens (matches the start screen). */
export default function OnlineScreen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-linear-to-b from-sky-50 to-stone-100 p-4 text-stone-900">
      <div className="flex w-full max-w-xl flex-col gap-4 rounded-2xl border border-stone-200 bg-white p-6 shadow-lg">
        <div className="flex flex-col-reverse items-center gap-2 sm:flex-row sm:justify-between">
          <h1 className="text-3xl font-bold text-sky-900">🌐 {title}</h1>
          <ScreenControls rules className="shrink-0 self-end sm:self-auto" />
        </div>
        {children}
      </div>
    </main>
  )
}
