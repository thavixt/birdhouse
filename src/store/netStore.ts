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
import type { HostedGame, JoinedGame } from '../net/onlineSave'
import { readJoinCode } from '../net/roomCode'
import type { NetEvent, Transport } from '../net/transport'
import {
  clearHostedGame,
  clearJoinedGame,
  loadHostedGame,
  loadJoinedGame,
  loadTutorialEnabled,
  saveHostedGame,
  saveJoinedGame,
  saveOnlineName,
} from '../persistence'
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

/** Names for seats without one; the UI passes a translated "Player N". */
export type FallbackName = (seat: number) => string

/** Backgrounded longer than this, the connections are likely dead (phones suspend WebRTC): reconnect. */
export const WAKE_RECONNECT_MS = 10_000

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
  /** Host: guest (or freed) seats the host's bot plays while nobody is there. */
  botSeats: number[]
  /** Guest: the session as the host describes it. */
  guest: GuestState | null
  /** An online game this device hosted, saved, to reopen (start screen). */
  hostedSave: HostedGame | null
  /** An online game this device joined, to rejoin (start screen). */
  joinedSave: JoinedGame | null

  openJoin: (code: string | null) => void
  /** Creates a room with the host in seat 0; friends get seats as they join (up to 4). */
  host: (name: string, roomCode: string, fallbackName: FallbackName) => Promise<void>
  join: (roomCode: string, name: string) => Promise<void>
  /** Reopens the saved hosted game in the same room; guests find it again by themselves. */
  resumeHosted: (fallbackName: FallbackName) => Promise<void>
  /** Joins the saved joined game's room again, with the same name. */
  rejoin: () => Promise<void>
  discardSaved: (which: 'hosted' | 'joined') => void
  /** Drops the connection and opens a new one, keeping the game and the seats. */
  reconnect: () => Promise<void>

  // ---- host lobby
  /** Renames a seat on this device (the host's own, a local player or a bot). */
  renameSeat: (idx: number, name: string) => void
  addSeat: (seat: AddableSeat) => void
  removeSeat: (idx: number) => void
  kick: (idx: number) => void
  release: (idx: number) => void
  /** Starts the game with whoever has joined (seats nobody took are dropped). */
  start: (tutorial?: boolean) => void
  /** Host, during the game: the bot plays a missing guest's seat (until they come back). */
  setBotSeat: (idx: number, on: boolean) => void

  /** Leaves the room (host: ends it for everyone). */
  leave: () => void
}

// The live session. Not store state: plain objects with connections inside.
let transport: Transport | null = null
let hostSession: HostSession | null = null
let guestSession: GuestSession | null = null
let unsubscribeGame: (() => void) | null = null
let guestName = ''
let fallbackNameFn: FallbackName = (i) => `Player ${i + 1}`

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

const isLocalSeat = (s: HostSeat) => s.kind === 'host' || s.kind === 'local'

/** One line per seat for the debug log, e.g. "Ann (host), Bob (guest, away), – (open)". */
const describeSeats = (seats: readonly HostSeat[]) =>
  seats.map((s) => `${s.name || '–'} (${s.kind}${s.kind === 'guest' && s.peerId === null ? ', away' : ''})`).join(', ')

/** Seats are saved and restored without live connections. */
const disconnected = (seats: readonly HostSeat[]): HostSeat[] => seats.map((s) => (s.kind === 'guest' ? { ...s, peerId: null } : s))

export const useNetStore = create<NetStore>()((set, get) => {
  const leaveHook = () => get().leave()

  /** Opens the connection; false (and `failed`) if it couldn't. */
  const open = async (roomCode: string): Promise<boolean> => {
    try {
      transport = await connector(roomCode, debugEvents())
      return true
    } catch (err) {
      gameLog('warn', `Online: could not connect to room ${roomCode}`, err)
      set({ connecting: false, failed: true })
      return false
    }
  }

  /** Drops the connection without telling anyone (a reconnect, or a new room replacing it). */
  const dropConnection = () => {
    unsubscribeGame?.()
    unsubscribeGame = null
    void transport?.leave()
    transport = null
    hostSession = null
    guestSession = null
  }

  // ---- host

  /** Host: the session (room, seats, game) for a reload. A finished game has nothing to resume. */
  const persistHosted = () => {
    const { roomCode, botSeats } = get()
    const game = useGameStore.getState().game
    if (!hostSession || !roomCode || !game) return
    if (game.phase === 'gameOver') clearHostedGame()
    else saveHostedGame({ roomCode, seats: disconnected(hostSession.seats()), botSeats, game })
  }

  const onlineHost = (seats: readonly HostSeat[], botSeats: number[]): OnlineGame => ({
    role: 'host',
    localSeats: seats.flatMap((s, i) => (isLocalSeat(s) ? [i] : [])),
    botSeats,
    leave: leaveHook,
  })

  const setBotSeats = (botSeats: number[]) => {
    set({ botSeats })
    useGameStore.getState().updateOnline({ botSeats })
    persistHosted()
  }

  /** Host: a session over the open connection, with these seats (lobby or a game in progress). */
  const startHostSession = (roomCode: string, seats: HostSeat[]) => {
    const session = createHostSession({
      transport: transport!,
      seats,
      getGame: () => useGameStore.getState().game,
      apply: applyGuestAction,
      onSeatsChange: (next) => {
        gameLog('info', `Online: seats · ${describeSeats(next)}`, next)
        set({ hostSeats: [...next] })
        // A player who is back (or a newcomer in a freed seat) takes over from the bot.
        const { botSeats } = get()
        const back = botSeats.filter((i) => next[i]?.kind === 'guest' && next[i].peerId !== null)
        if (back.length > 0) setBotSeats(botSeats.filter((i) => !back.includes(i)))
        else persistHosted()
      },
      fallbackName: (i) => fallbackNameFn(i),
    })
    hostSession = session
    // Every change of the game (our moves, guests' moves, bots, a rematch) goes to the guests.
    unsubscribeGame = useGameStore.subscribe((s, prev) => {
      if (s.game === prev.game) return
      session.sync()
      persistHosted()
    })
    set({ role: 'host', roomCode, connecting: false, hostSeats: [...session.seats()] })
  }

  // ---- guest

  /** Guest: follow the host's game in the game store. */
  const onGuestChange = (state: GuestState) => {
    const prev = get().guest
    if (state.status !== prev?.status) gameLog('info', `Online: ${state.status}${state.refused ? ` (${state.refused})` : ''}`, state)
    if (state.error && state.error !== prev?.error) gameLog('warn', `Online: the host rejected our move (${state.error.key})`, state.error)
    set({ guest: state })
    const games = useGameStore.getState()
    if (state.status === 'refused' || state.status === 'closed' || state.game?.phase === 'gameOver') clearJoinedGame()
    if (state.game && state.you !== null && (state.status === 'playing' || state.status === 'hostLost')) {
      const you = state.you
      const online: OnlineGame = { role: 'guest', localSeats: [you], send: (action) => void guestSession?.sendAction(action), leave: leaveHook }
      // The guest's own tutorial switch (start screen); a game joined mid-way has no first turn left.
      games.showOnlineGame(state.game, online, loadTutorialEnabled())
    } else if ((state.status === 'refused' || state.status === 'closed') && games.online && games.game?.phase === 'playing') {
      // The host ended a running game: back to the join screen, which says so. A finished
      // game stays on its score screen.
      games.endOnline()
    }
  }

  const startGuestSession = (roomCode: string) => {
    guestSession = createGuestSession({ transport: transport!, name: guestName, onChange: onGuestChange })
    set({ role: 'guest', roomCode, connecting: false, guest: guestSession.state() })
  }

  return {
    role: null,
    roomCode: null,
    pendingJoin: initialJoin(),
    connecting: false,
    failed: false,
    hostSeats: [],
    botSeats: [],
    guest: null,
    hostedSave: loadHostedGame(),
    joinedSave: loadJoinedGame(),

    openJoin: (code) => set({ pendingJoin: code, failed: false }),

    host: async (name, roomCode, fallbackName) => {
      if (get().role || get().connecting) return
      set({ connecting: true, failed: false })
      if (!(await open(roomCode))) return
      fallbackNameFn = fallbackName
      saveOnlineName(name)
      // A new hosted game replaces the saved one once it starts.
      set({ botSeats: [] })
      startHostSession(roomCode, [{ kind: 'host', name }])
      gameLog('info', `Online: hosting room ${roomCode}`)
    },

    join: async (roomCode, name) => {
      if (get().role || get().connecting) return
      set({ connecting: true, failed: false, pendingJoin: null })
      if (!(await open(roomCode))) {
        set({ pendingJoin: roomCode })
        return
      }
      guestName = name
      saveOnlineName(name)
      saveJoinedGame({ roomCode, name })
      startGuestSession(roomCode)
      set({ joinedSave: null })
      gameLog('info', `Online: joining room ${roomCode} as ${name}`)
    },

    resumeHosted: async (fallbackName) => {
      const saved = get().hostedSave
      if (!saved || get().role || get().connecting) return
      set({ connecting: true, failed: false })
      if (!(await open(saved.roomCode))) return
      fallbackNameFn = fallbackName
      set({ botSeats: saved.botSeats, hostedSave: null })
      startHostSession(saved.roomCode, disconnected(saved.seats))
      useGameStore.getState().showOnlineGame(saved.game, onlineHost(saved.seats, saved.botSeats))
      gameLog('info', `Online: reopened hosted room ${saved.roomCode} (round ${saved.game.round})`)
    },

    rejoin: async () => {
      const saved = get().joinedSave
      if (saved) await get().join(saved.roomCode, saved.name)
    },

    discardSaved: (which) => {
      if (which === 'hosted') {
        clearHostedGame()
        set({ hostedSave: null })
      } else {
        clearJoinedGame()
        set({ joinedSave: null })
      }
    },

    reconnect: async () => {
      const { role, roomCode } = get()
      if (!role || !roomCode || get().connecting) return
      gameLog('info', `Online: reconnecting to room ${roomCode}`)
      const seats = hostSession ? disconnected(hostSession.seats()) : null
      dropConnection()
      set({ connecting: true, failed: false })
      if (!(await open(roomCode))) return
      if (role === 'host' && seats) startHostSession(roomCode, seats)
      else startGuestSession(roomCode)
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
      set({ botSeats: [] })
      useGameStore.getState().newGame(players, tutorial, onlineHost(hostSession.seats(), []))
      persistHosted()
    },

    setBotSeat: (idx, on) => {
      const seat = get().hostSeats[idx]
      if (!seat || (seat.kind !== 'guest' && seat.kind !== 'open')) return
      const { botSeats } = get()
      if (on === botSeats.includes(idx)) return
      gameLog('info', `Online: the bot ${on ? 'plays' : 'stops playing'} seat ${idx + 1} (${seat.name})`)
      setBotSeats(on ? [...botSeats, idx] : botSeats.filter((i) => i !== idx))
    },

    leave: () => {
      const { role, roomCode, pendingJoin } = get()
      if (!role && !pendingJoin) return
      gameLog('info', `Online: left room ${roomCode ?? pendingJoin}`)
      // Leaving on purpose: a guest forgets the room; a host keeps a running game to reopen later.
      if (role === 'guest') clearJoinedGame()
      const host = hostSession
      const guest = guestSession
      unsubscribeGame?.()
      unsubscribeGame = null
      hostSession = null
      guestSession = null
      transport = null
      host?.close()
      guest?.leave()
      // Drop the invite from the address bar, so a reload doesn't join again.
      if (typeof location !== 'undefined' && readJoinCode(location.hash)) history.replaceState(null, '', location.pathname + location.search)
      set({
        role: null,
        roomCode: null,
        pendingJoin: null,
        connecting: false,
        failed: false,
        hostSeats: [],
        botSeats: [],
        guest: null,
        hostedSave: role === 'host' ? loadHostedGame() : get().hostedSave,
      })
    },
  }
})

/**
 * Phones suspend a backgrounded page and its WebRTC connections. Coming back after a while,
 * reconnect rather than wait for connections that are gone. Call once at startup.
 */
export function reconnectOnWake(): () => void {
  let hiddenAt: number | null = null
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now()
      return
    }
    const away = hiddenAt === null ? 0 : Date.now() - hiddenAt
    hiddenAt = null
    const { role, guest, reconnect } = useNetStore.getState()
    if (role && (away >= WAKE_RECONNECT_MS || guest?.status === 'hostLost')) void reconnect()
  }
  document.addEventListener('visibilitychange', onVisibility)
  return () => document.removeEventListener('visibilitychange', onVisibility)
}
