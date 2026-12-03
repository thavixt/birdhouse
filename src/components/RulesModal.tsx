import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Trans, useTranslation } from 'react-i18next'
import { actionCount, eggCostForSlot, ROW_SIZE } from '../game/engine'
import { GOAL_POINTS } from '../game/goals'
import { FOODS, HABITATS, type Board } from '../game/types'
import { BIRD_FACTS_BY_ID, wikipediaUrl } from '../bird-facts'
import { BIRD_IMAGES } from '../bird-images'
import { FOOD_ICON, HABITAT_ICON } from '../theme'
import PointsBadge from './PointsBadge'

type Props = { onClose: () => void }

const bold = { b: <b /> }

const GOALS = [
  "habitat-birds",
  "total-birds",
  "habitat-eggs",
  "total-eggs",
  "birds-with-eggs",
  "bird-points",
]

/** Bulleted list of translation keys (which may contain <b>…</b>). */
function KeyList({ keys }: { keys: readonly string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {keys.map((k) => (
        <li key={k}>
          <Trans i18nKey={k} components={bold} />
        </li>
      ))}
    </ul>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-base font-bold text-emerald-900">{title}</h3>
      {children}
    </section>
  )
}

const CARD_PARTS = ['rules.cards.points', 'rules.cards.cost', 'rules.cards.habitats', 'rules.cards.eggLimit', 'rules.cards.power'] as const
const ACTIONS = ['rules.turn.playBird', 'rules.turn.gainFood', 'rules.turn.layEggs', 'rules.turn.drawCards'] as const
const POWERS = [
  'rules.powers.gainFood',
  'rules.powers.layEggSelf',
  'rules.powers.layEggAny',
  'rules.powers.drawCard',
  'rules.powers.allGainFood',
] as const
const POWER_NOTES = ['rules.powers.notes.ownTurn', 'rules.powers.notes.extra', 'rules.powers.notes.skipped'] as const
const DECK = ['rules.deck.copies', 'rules.deck.refill', 'rules.deck.newRound', 'rules.deck.empty'] as const
const FINAL_SCORE = ['rules.end.birds', 'rules.end.eggs', 'rules.end.food', 'rules.end.goals'] as const
const ONLINE = [
  'rules.online.host',
  'rules.online.join',
  'rules.online.seats',
  'rules.online.turns',
  'rules.online.away',
  'rules.online.reload',
  'rules.online.network',
] as const
const TIPS = [
  'rules.tips.engine',
  'rules.tips.powers',
  'rules.tips.eggs',
  'rules.tips.food',
  'rules.tips.lastRound',
  'rules.tips.goals',
] as const

/** Icons used on the board and cards that aren't food or habitats: icon + `rules.icons.*` key. */
const OTHER_ICONS = [
  { icon: '❔', key: 'anyFood' },
  { icon: '🥚', key: 'egg' },
  { icon: '○', key: 'eggSpace', className: 'text-stone-400' },
  { icon: '⚡', key: 'power' },
  { icon: '🤚', key: 'hand' },
  { icon: '🐦', key: 'tray' },
  { icon: '🂠', key: 'deck' },
  { icon: '🧑', key: 'human' },
  { icon: '🤖', key: 'bot' },
  { icon: '🥇🥈🥉', key: 'medals' },
] as const

/** Every icon in the game and what it means. Food and habitat rows come from theme.ts. */
function IconTable() {
  const { t } = useTranslation()
  const rows: { id: string; icon: ReactNode; meaning: string }[] = [
    ...FOODS.map((f) => ({ id: f, icon: FOOD_ICON[f], meaning: t('rules.icons.food', { food: t(`foods.${f}`) }) })),
    ...HABITATS.map((h) => ({
      id: h,
      icon: HABITAT_ICON[h],
      meaning: t('rules.icons.habitat', { habitat: t(`habitats.${h}.name`), action: t(`habitats.${h}.action`) }),
    })),
    { id: 'points', icon: <PointsBadge points={3} />, meaning: t('rules.icons.points') },
    ...OTHER_ICONS.map(({ icon, key, ...rest }) => ({
      id: key,
      icon: 'className' in rest ? <span className={rest.className}>{icon}</span> : icon,
      meaning: t(`rules.icons.${key}`),
    })),
  ]
  return (
    <table className="w-full text-sm">
      <thead className={headClass}>
        <tr>
          <th className="w-20 py-1 text-center">{t('rules.icons.icon')}</th>
          <th className="py-1 text-left">{t('rules.icons.meaning')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className="border-t border-stone-100">
            <td className="py-1 text-center text-lg leading-none">{r.icon}</td>
            <td className="py-1">{r.meaning}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** A board with `n` birds in every row, to ask the engine how strong each action is. */
const boardWith = (n: number): Board => {
  const row = () => Array.from({ length: n }, () => ({ cardId: '', eggs: 0 }))
  return { forest: row(), grassland: row(), wetland: row() }
}
/** Bird counts that share an action strength: 0–1, 2–3, 4–5. */
const STRENGTH_ROWS = Array.from({ length: Math.ceil((ROW_SIZE + 1) / 2) }, (_, k) => 2 * k)
const SLOTS = Array.from({ length: ROW_SIZE }, (_, i) => i)

/** Tie example uses round 2's points, so it always matches GOAL_POINTS. */
const TIE_ROUND = 2
const tieFirst = GOAL_POINTS.first[TIE_ROUND - 1]
const tieSecond = GOAL_POINTS.second[TIE_ROUND - 1]
const TIE_PARAMS = {
  round: TIE_ROUND,
  first: tieFirst,
  second: tieSecond,
  split: Math.floor((tieFirst + tieSecond) / 2),
  half: Math.floor(tieSecond / 2),
}

const tableClass = 'w-full max-w-sm text-center text-sm'
const headClass = 'text-xs text-stone-500 uppercase'

/**
 * Rendered into document.body (portal), so it looks the same wherever it's opened from
 * and never inherits the caller's styles (e.g. the start screen's `text-center`).
 */
export default function RulesModal({ onClose }: Props) {
  const { t, i18n } = useTranslation()
  // Credits in alphabetical order of the bird names as shown (the language's own collation,
  // so e.g. Hungarian "Ö" sorts after "O", not at the end).
  const collator = new Intl.Collator(i18n.language)
  const photoCredits = BIRD_IMAGES.toSorted((a, b) => collator.compare(t(`birds.${a.id}`), t(`birds.${b.id}`)))
  return createPortal(
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-2 sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label={t('rules.title')}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white text-left text-sm text-stone-900 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-2 border-b border-stone-200 px-4 py-3 sm:px-5">
          <h2 className="text-xl font-bold">{t('rules.title')}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('rules.closeLabel')}
            className="cursor-pointer rounded-md px-2 py-1 text-lg text-stone-500 hover:bg-stone-100"
          >
            ✕
          </button>
        </header>

        <div className="flex flex-col gap-5 overflow-y-auto px-4 py-4 leading-relaxed sm:px-5">
          <Section title={t('rules.icons.title')}>
            <IconTable />
          </Section>

          <Section title={t('rules.aim.title')}>
            <p>
              <Trans i18nKey="rules.aim.text" components={bold} />
            </p>
          </Section>

          <Section title={t('rules.setup.title')}>
            <p>{t('rules.setup.text')}</p>
          </Section>

          <Section title={t('rules.board.title')}>
            <p>
              <Trans i18nKey="rules.board.text" components={bold} />
            </p>
            <p>{t('rules.board.strength')}</p>
            {/* Built from actionCount so the table always matches the engine. */}
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead className={headClass}>
                  <tr>
                    <th className="py-1 text-left">{t('rules.board.birdsInRow')}</th>
                    {HABITATS.map((h) => (
                      <th key={h}>
                        {HABITAT_ICON[h]} {t(`habitats.${h}.action`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {STRENGTH_ROWS.map((n) => (
                    <tr key={n} className="border-t border-stone-200">
                      <td className="py-1 text-left">
                        {n}–{Math.min(n + 1, ROW_SIZE)}
                      </td>
                      {HABITATS.map((h) => (
                        <td key={h}>×{actionCount(boardWith(n), h)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>{t('rules.board.slots')}</p>
            <table className={tableClass}>
              <tbody className="tabular-nums">
                <tr>
                  <th className={`${headClass} py-1 text-left`}>{t('rules.board.slot')}</th>
                  {SLOTS.map((i) => (
                    <td key={i}>{i + 1}.</td>
                  ))}
                </tr>
                <tr className="border-t border-stone-200">
                  <th className={`${headClass} py-1 text-left`}>{t('rules.board.eggCost')}</th>
                  {SLOTS.map((i) => (
                    <td key={i}>{eggCostForSlot(i) ? `🥚 ${eggCostForSlot(i)}` : '—'}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </Section>

          <Section title={t('rules.cards.title')}>
            <KeyList keys={CARD_PARTS} />
          </Section>

          <Section title={t('rules.turn.title')}>
            <p>
              <Trans i18nKey="rules.turn.text" components={bold} />
            </p>
            <KeyList keys={ACTIONS} />
            <p>{t('rules.turn.after')}</p>
          </Section>

          <Section title={t('rules.powers.title')}>
            <p>{t('rules.powers.text')}</p>
            <KeyList keys={POWERS} />
            <KeyList keys={POWER_NOTES} />
          </Section>

          <Section title={t('rules.deck.title')}>
            <KeyList keys={DECK} />
          </Section>

          <Section title={t('rules.rounds.title')}>
            <p>{t('rules.rounds.text')}</p>
            <p>{t('rules.rounds.goals')}</p>
            {/* Built from GOAL_POINTS so the table always matches the scoring code. */}
            <table className={tableClass}>
              <thead className={headClass}>
                <tr>
                  <th className="py-1 text-left">{t('rules.rounds.round')}</th>
                  <th>{t('rules.rounds.first')}</th>
                  <th>{t('rules.rounds.second')}</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {GOAL_POINTS.first.map((first, i) => (
                  <tr key={i} className="border-t border-stone-200">
                    <td className="py-1 text-left">{i + 1}.</td>
                    <td>{first}</td>
                    <td>{GOAL_POINTS.second[i]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>{t('rules.rounds.ties')}</p>
            <p>{t('rules.rounds.tieExample', TIE_PARAMS)}</p>
            <p>{t('rules.rounds.goalList')}</p>
            <ul className="list-disc space-y-1 pl-5">
              {GOALS.map((id) => (
                <li key={id}>{t(`goals.${id}`)}</li>
              ))}
            </ul>
            <p>{t('rules.rounds.solo')}</p>
          </Section>

          <Section title={t('rules.end.title')}>
            <p>{t('rules.end.text')}</p>
            <KeyList keys={FINAL_SCORE} />
            <p>{t('rules.end.tie')}</p>
          </Section>

          <Section title={t('rules.online.title')}>
            <p>{t('rules.online.text')}</p>
            <KeyList keys={ONLINE} />
          </Section>

          <Section title={t('rules.tips.title')}>
            <KeyList keys={TIPS} />
          </Section>

          {/* Required attribution for the card photos (CC BY / CC BY-SA). */}
          <Section title={t('rules.photos.title')}>
            <p>{t('rules.photos.text')}</p>
            <ul className="columns-1 gap-4 text-xs text-stone-600 sm:columns-2">
              {/* Bird name → its Wikipedia article (UI language); author + licence → the photo's Commons page. */}
              {photoCredits.map((img) => {
                const facts = BIRD_FACTS_BY_ID[img.id]
                const name = t(`birds.${img.id}`)
                return (
                  <li key={img.id} className="break-inside-avoid">
                    {facts ? (
                      <a
                        href={wikipediaUrl(facts, i18n.language)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-emerald-800 underline"
                      >
                        {name}
                      </a>
                    ) : (
                      <span className="font-semibold text-emerald-800">{name}</span>
                    )}
                    :{' '}
                    <a href={img.source} target="_blank" rel="noopener noreferrer" className="underline hover:text-emerald-800">
                      {img.author} ({img.license})
                    </a>
                  </li>
                )
              })}
            </ul>
          </Section>
        </div>

        <footer className="border-t border-stone-200 px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md bg-violet-700 px-4 py-1.5 font-semibold text-white hover:bg-violet-800"
          >
            {t('rules.close')}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
