// The app's game state in one zustand store: the game itself (changed only through the
// engine's pure `reduce`) plus the UI state of the turn in progress, which used to be spread
// over App's reducer, GameScreen's useState calls and the useTurnDraft hook and passed down
// as props. Components read what they need with `useGameStore(selector)`.
import { create } from 'zustand'
import {
  describeDraft,
  drop,
  IDLE,
  needsHandoff,
  viewedPlayer,
  type Draft,
  type LocalSeats,
  type DragItem,
  type DropTarget,
} from '../draft'
import { reduce } from '../game/engine'
import { gameLog } from '../game/logger'
import { createGame } from '../game/setup'
import type { GameAction, GameState, PlayerConfig } from '../game/types'
import { clearSavedGame, loadSavedGame, recordWinners, saveGame } from '../persistence'

/**
 * An online game (docs/MULTIPLAYER.md), set by the net store. The host runs the engine as
 * usual; a guest sends its actions to the host and shows the game the host sends back.
 */
export type OnlineGame = {
  role: 'host' | 'guest'
  /** The seats this device plays; other humans are played on other devices. */
  localSeats: number[]
  /** Guest only: sends an action to the host instead of running the engine. */
  send?: (action: GameAction) => void
  /** Host only: other devices' seats the host's bot plays while their player is away. */
  botSeats?: number[]
  /** Leaves the session (Quit). */
  leave: () => void
}

export type GameStore = {
  /** The game on screen; null on the start screen. */
  game: GameState | null
  /** Set while playing online; null for a game on this device only. */
  online: OnlineGame | null
  /** An unfinished game that can be continued from the start screen. */
  resumable: GameState | null
  /** Guided tour on each human's first turn (start screen switch). Not saved: a continued game has none. */
  tutorial: boolean

  // ---- the turn in progress (UI only, never saved; reset by every game action)
  /** The human's choices before Confirm. */
  draft: Draft
  /** Hot-seat: the human whose hand is currently uncovered (null until someone reveals). */
  revealedTo: number | null
  /** The bird shown in the info card: the last bird card clicked (or dragged). */
  inspected: string | null
  /** Players who finished or skipped the tutorial tour this game. */
  toured: number[]

  // ---- game lifecycle
  /** `online`: the host starting an online game (not saved: resuming those comes later). */
  newGame: (players: PlayerConfig[], tutorial?: boolean, online?: OnlineGame | null) => void
  /** Same line-up, new seed, no tutorial. */
  rematch: () => void
  resume: () => void
  quit: () => void
  /** Applies a game action through the engine; saves, and records winners once the game ends. A guest sends it to the host instead. */
  dispatch: (action: GameAction) => void
  /**
   * Shows an online game: a guest's view from the host, or the host's resumed game.
   * `tutorial` applies when it first comes on screen (the tour only runs on a first turn).
   */
  showOnlineGame: (game: GameState, online: OnlineGame, tutorial?: boolean) => void
  /** Online session over (host left, or we were refused): back to the start screen, no Quit hook. */
  endOnline: () => void
  /** Changes the online settings of the game on screen (e.g. which seats the bot covers). */
  updateOnline: (patch: Partial<OnlineGame>) => void

  // ---- turn UI
  setDraft: (draft: Draft) => void
  inspect: (cardId: string | null) => void
  revealHand: () => void
  finishTour: (playerIdx: number) => void
  /**
   * Start of a drag: picking up a hand or tray card shows its info, like clicking it (once a
   * drag starts the browser never fires the click, so a click that moved a bit while pressed
   * would otherwise do nothing).
   */
  startDrag: (item: DragItem) => void
  /** End of a drag: drop it on `target` (null: dropped nowhere, nothing happens). */
  endDrag: (item: DragItem, target: DropTarget | null) => void
}

/** Turn UI state for a fresh screen (new game, continue, quit). */
const FRESH_TURN = { draft: IDLE, revealedTo: null, inspected: null, toured: [] } satisfies Partial<GameStore>

function newSeed(): number {
  return Math.floor(Math.random() * 2 ** 31)
}

function initialState() {
  const saved = loadSavedGame()
  return { game: null, online: null, resumable: saved?.phase === 'playing' ? saved : null, tutorial: false, ...FRESH_TURN }
}

export const useGameStore = create<GameStore>()((set, get) => {
  /** The game, for actions that only make sense during one. */
  const playing = () => {
    const { game } = get()
    return game && game.phase === 'playing' ? game : null
  }

  return {
    ...initialState(),

    newGame: (players, tutorial = false, online = null) => {
      const seed = newSeed()
      const game = createGame(seed, players)
      gameLog('info', `New ${online ? 'online ' : ''}game · seed ${seed} · ${players.map((p) => `${p.name} (${p.kind})`).join(', ')}`, {
        goals: game.goals,
        state: game,
      })
      if (online) {
        set({ game, online, tutorial, ...FRESH_TURN })
      } else {
        set({ game, online: null, resumable: null, tutorial, ...FRESH_TURN })
        saveGame(game)
      }
    },

    rematch: () => {
      const { game, online } = get()
      if (!game || online?.role === 'guest') return // online, only the host starts a new game
      get().newGame(
        game.players.map(({ name, kind }) => ({ name, kind })),
        false,
        online,
      )
    },

    resume: () => {
      const { resumable } = get()
      if (!resumable) return
      gameLog('info', `Continuing saved game (round ${resumable.round})`, resumable)
      set({ game: resumable, resumable: null, tutorial: false, ...FRESH_TURN })
    },

    quit: () => {
      const { game, online } = get()
      if (online) {
        gameLog('info', 'Left the online game')
        online.leave()
        set({ game: null, online: null, tutorial: false, ...FRESH_TURN })
        return
      }
      const keep = game?.phase === 'playing'
      gameLog('info', keep ? 'Quit to menu (game kept for Continue)' : 'Back to menu')
      set({ game: null, resumable: keep ? game : null, tutorial: false, ...FRESH_TURN })
    },

    dispatch: (action) => {
      const { game, online } = get()
      if (!game) return
      if (online?.send) {
        // Guest: the host decides. The draft stays until its answer (a new state) arrives.
        online.send(action)
        return
      }
      const next = reduce(game, action)
      if (next === game) return // rejected: the engine logged why; keep the draft
      set({ game: next, draft: IDLE })
      if (next.phase === 'playing') {
        if (!online) saveGame(next)
      } else if (online) {
        recordWinners(next)
      } else {
        // Only the action that ends the game gets here (later ones are rejected), so the
        // winners are recorded exactly once.
        clearSavedGame()
        recordWinners(next)
      }
    },

    showOnlineGame: (game, online, tutorial = false) => {
      const { game: current } = get()
      if (game === current) return
      if (!current) gameLog('info', `Online game on screen (seat ${online.localSeats.join(', ')})`, game)
      // A new state answers whatever we were doing: start the next turn from scratch.
      set({ game, online, draft: IDLE, ...(!current && { revealedTo: null, inspected: null, toured: [], tutorial }) })
      if (current?.phase === 'playing' && game.phase === 'gameOver') recordWinners(game)
    },

    endOnline: () => set({ game: null, online: null, tutorial: false, ...FRESH_TURN }),

    updateOnline: (patch) => {
      const { online } = get()
      if (online) set({ online: { ...online, ...patch } })
    },

    setDraft: (draft) => {
      const { game, draft: current } = get()
      if (!game || draft === current) return // a click that changed nothing (e.g. no room for another egg)
      gameLog('info', `Turn draft · ${game.players[game.currentPlayer].name}: ${describeDraft(draft)}`, { draft, state: game })
      set({ draft })
    },

    inspect: (inspected) => set({ inspected }),

    revealHand: () => {
      const game = playing()
      if (!game) return
      const viewIdx = viewedPlayer(game, get().revealedTo, get().online?.localSeats ?? null)
      gameLog('info', `Handoff · ${game.players[viewIdx].name} revealed their hand`, game)
      // The info card may show a card from the previous player's hand.
      set({ revealedTo: viewIdx, inspected: null })
    },

    finishTour: (playerIdx) => set(({ toured }) => ({ toured: [...toured, playerIdx] })),

    startDrag: (item) => {
      const game = playing()
      if (!game) return
      if (item.kind === 'hand') set({ inspected: item.cardId })
      else if (item.kind === 'tray') set({ inspected: game.tray[item.index] })
    },

    endDrag: (item, target) => {
      const game = playing()
      if (!game || !target) return
      const { draft, dispatch, setDraft } = get()
      const result = drop(game, draft, item, target)
      if (result && 'action' in result) dispatch(result.action)
      else if (result) setDraft(result.draft)
    },
  }
})

/** The game on screen. Only for components rendered during a game (GameScreen, ScoreScreen and below). */
export function useGame(): GameState {
  const game = useGameStore((s) => s.game)
  if (!game) throw new Error('useGame() used outside a game')
  return game
}

/** Who is acting, whose hand is shown, and whether the screen may take input. */
export type TurnView = {
  current: number
  /** Whose hand and board are shown up top. */
  viewIdx: number
  /** Hot-seat cover is up. */
  handoff: boolean
  /** The viewed player is the acting human and the screen is uncovered. */
  interactive: boolean
}

export function turnView(game: GameState, revealedTo: number | null, local: LocalSeats = null): TurnView {
  const current = game.currentPlayer
  const viewIdx = viewedPlayer(game, revealedTo, local)
  const handoff = needsHandoff(game, revealedTo, local)
  const interactive = !handoff && game.players[current].kind === 'human' && game.phase === 'playing' && viewIdx === current
  return { current, viewIdx, handoff, interactive }
}

/** `turnView` for the game on screen. */
export function useTurnView(): TurnView {
  const game = useGame()
  const revealedTo = useGameStore((s) => s.revealedTo)
  const online = useGameStore((s) => s.online)
  return turnView(game, revealedTo, online?.localSeats ?? null)
}
