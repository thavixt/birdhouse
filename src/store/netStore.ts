// The online session (docs/MULTIPLAYER.md): hosting or joining a room, the lobby, and the glue
// between the host/guest sessions (src/net/) and the game store. The game itself stays in the
// game store; this store only knows who sits where and how the connection is doing.
import { create } from 'zustand'
import { validateAction } from '../game/engine'
import { gameLog } from '../game/logger'
import type { GameAction } from '../game/types'
import { createGuestSession, type GuestSession, type GuestState } from '../net/guest'
import { createHostSession, type HostSeat, type HostSession } from '../net/host'
import { useNetLog } from '../net/netLog'
import { readJoinCode } from '../net/roomCode'
import type { NetEvent, Transport } from '../net/transport'
import { saveOnlineName } from '../persistence'
import { useGameStore, type OnlineGame } from './gameStore'

/** Opens the connection for a room. The real one lazy-loads Trystero; tests pass a memory network. */
export type Connector = (roomCode: string, onEvent?: (event: NetEvent) => void) => Promise<Transport>

const trystero: Connector = async (code, onEvent) => (await import('../net/transport')).connect(code, onEvent)
let connector: Connector = trystero

/** Tests: connect through `c` instead of Trystero (null restores it). */
export function setConnector(c: Connector | null): void {
  connector = c ?? trystero
}

/** The dev message inspector's record, only when it is turned on. */
function debugEvents(): ((event: NetEvent) => void) | undefined {
  return import.meta.env.VITE_MULTIPLAYER_DEBUG ? useNetLog.getState().add : undefined
}

/** A seat the host can add in the lobby. */
export type AddableSeat = { kind: 'open' | 'bot' | 'local'; name: string }

export type NetStore = {
  role: 'host' | 'guest' | null
  roomCode: string | null
  /** An invite code waiting for the player's name (from a #join= link, or typed in). */
  pendingJoin: string | null
  connecting: boolean
  /** The last connection attempt failed (Trystero couldn't load). */
  failed: boolean
  /** Host: the line-up. */
  hostSeats: readonly HostSeat[]
  /** Guest: the session as the host describes it. */
  guest: GuestState | null

  openJoin: (code: string | null) => void
  /** Creates a room with the host in seat 0; friends get seats as they join (up to 4). */
  host: (name: string, roomCode: string, fallbackName: (seat: number) => string) => Promise<void>
  join: (roomCode: string, name: string) => Promise<void>

  // ---- host lobby
  /** Renames a seat on this device (the host's own, a local player or a bot). */
  renameSeat: (idx: number, name: string) => void
  addSeat: (seat: AddableSeat) => void
  removeSeat: (idx: number) => void
  kick: (idx: number) => void
  release: (idx: number) => void
  /** Starts the game with whoever has joined (seats nobody took are dropped). */
  start: (tutorial?: boolean) => void

  /** Leaves the room (host: ends it for everyone). */
  leave: () => void
}

// The live session. Not store state: plain objects with connections inside.
let hostSession: HostSession | null = null
let guestSession: GuestSession | null = null
let unsubscribeGame: (() => void) | null = null

const initialJoin = () => (typeof location === 'undefined' ? null : readJoinCode(location.hash))

/** Host: a guest's action goes through the same engine and store as the host's own. */
function applyGuestAction(action: GameAction) {
  const { game, dispatch } = useGameStore.getState()
  if (!game) return { key: 'error.gameOver' }
  const error = validateAction(game, action)
  if (error) return error
  dispatch(action)
  return null
}

export const useNetStore = create<NetStore>()((set, get) => {
  const leaveHook = () => get().leave()

  /** Guest: follow the host's game in the game store. */
  const onGuestChange = (state: GuestState) => {
    set({ guest: state })
    const games = useGameStore.getState()
    if (state.game && state.you !== null && (state.status === 'playing' || state.status === 'hostLost')) {
      const you = state.you
      const online: OnlineGame = { role: 'guest', localSeats: [you], send: (action) => void guestSession?.sendAction(action), leave: leaveHook }
      games.showOnlineGame(state.game, online)
    } else if ((state.status === 'refused' || state.status === 'closed') && games.online && games.game?.phase === 'playing') {
      // The host ended a running game: back to the join screen, which says so. A finished
      // game stays on its score screen.
      games.endOnline()
    }
  }

  return {
    role: null,
    roomCode: null,
    pendingJoin: initialJoin(),
    connecting: false,
    failed: false,
    hostSeats: [],
    guest: null,

    openJoin: (code) => set({ pendingJoin: code, failed: false }),

    host: async (name, roomCode, fallbackName) => {
      if (get().role || get().connecting) return
      set({ connecting: true, failed: false })
      let transport: Transport
      try {
        transport = await connector(roomCode, debugEvents())
      } catch (err) {
        gameLog('warn', 'Online: could not open a room', err)
        set({ connecting: false, failed: true })
        return
      }
      saveOnlineName(name)
      const session = createHostSession({
        transport,
        seats: [{ kind: 'host', name }],
        getGame: () => useGameStore.getState().game,
        apply: applyGuestAction,
        onSeatsChange: (seats) => set({ hostSeats: [...seats] }),
        fallbackName,
      })
      hostSession = session
      // Every change of the game (our moves, guests' moves, bots, a rematch) goes to the guests.
      unsubscribeGame = useGameStore.subscribe((s, prev) => {
        if (s.game !== prev.game) session.sync()
      })
      gameLog('info', `Online: hosting room ${roomCode}`)
      set({ role: 'host', roomCode, connecting: false, hostSeats: [...session.seats()] })
    },

    join: async (roomCode, name) => {
      if (get().role || get().connecting) return
      set({ connecting: true, failed: false, pendingJoin: null })
      let transport: Transport
      try {
        transport = await connector(roomCode, debugEvents())
      } catch (err) {
        gameLog('warn', 'Online: could not join a room', err)
        set({ connecting: false, failed: true, pendingJoin: roomCode })
        return
      }
      saveOnlineName(name)
      guestSession = createGuestSession({ transport, name, onChange: onGuestChange })
      gameLog('info', `Online: joining room ${roomCode} as ${name}`)
      set({ role: 'guest', roomCode, connecting: false, guest: guestSession.state() })
    },

    renameSeat: (idx, name) => {
      const seat = hostSession?.seats()[idx]
      if (seat && seat.kind !== 'guest' && seat.kind !== 'open') hostSession?.setSeat(idx, { kind: seat.kind, name })
    },
    addSeat: (seat) => void hostSession?.addSeat(seat),
    removeSeat: (idx) => void hostSession?.removeSeat(idx),
    kick: (idx) => void hostSession?.kick(idx),
    release: (idx) => void hostSession?.release(idx),

    start: (tutorial = false) => {
      hostSession?.removeOpenSeats()
      const players = hostSession?.playerConfigs()
      if (!hostSession || !players) return
      const localSeats = hostSession.seats().flatMap((s, i) => (s.kind === 'host' || s.kind === 'local' ? [i] : []))
      useGameStore.getState().newGame(players, tutorial, { role: 'host', localSeats, leave: leaveHook })
    },

    leave: () => {
      if (!get().role && !get().pendingJoin) return
      gameLog('info', `Online: left room ${get().roomCode ?? get().pendingJoin}`)
      unsubscribeGame?.()
      unsubscribeGame = null
      const host = hostSession
      const guest = guestSession
      hostSession = null
      guestSession = null
      host?.close()
      guest?.leave()
      // Drop the invite from the address bar, so a reload doesn't join again.
      if (typeof location !== 'undefined' && readJoinCode(location.hash)) history.replaceState(null, '', location.pathname + location.search)
      set({ role: null, roomCode: null, pendingJoin: null, connecting: false, failed: false, hostSeats: [], guest: null })
    },
  }
})
