// The host's side of an online game (docs/MULTIPLAYER.md). The host holds the only full
// GameState: guests send actions, the host checks and applies them through `apply` (the
// store's dispatch) and sends every guest its own view. No React, no storage: the game lives
// wherever `getGame` / `apply` point, so tests can drive this with a plain variable.
import type { GameAction, GameMessage, GameState, PlayerConfig } from '../game/types'
import { viewFor } from '../game/view'
import { cleanName, HELLO, parseGuestMessage, type HostMessage, type SeatInfo } from './protocol'
import type { PeerRef, Transport } from './transport'

/** A seat on the host. Guest seats remember the device (`userId`) so it can come back. */
export type HostSeat =
  | { kind: 'host' | 'local' | 'bot' | 'open'; name: string }
  | { kind: 'guest'; name: string; userId: string; peerId: string | null }

export type HostSessionOptions = {
  transport: Transport
  /** The line-up, in player order. Seat 0 is the host. */
  seats: HostSeat[]
  /** The game on the host (null before it starts). */
  getGame: () => GameState | null
  /** Validates and applies a guest's action; returns the engine's error, or null if applied. */
  apply: (action: GameAction) => GameMessage | null
  /** Seats changed: someone joined, left, came back, or the host edited the line-up. */
  onSeatsChange?: (seats: readonly HostSeat[]) => void
  /** Name for a guest who didn't give one (the UI passes a translated "Player N"). */
  fallbackName?: (seat: number) => string
}

export type HostSession = {
  seats: () => readonly HostSeat[]
  /** Lobby only. Replace a seat that isn't a guest's (kick a guest first). */
  setSeat: (idx: number, seat: Exclude<HostSeat, { kind: 'guest' }>) => boolean
  /** Lobby only, up to 4 seats. */
  addSeat: (seat: Exclude<HostSeat, { kind: 'guest' }>) => boolean
  /** Lobby only; not the host's own seat (0) or a guest's. */
  removeSeat: (idx: number) => boolean
  /** Removes a guest for good: their seat opens and their device is refused from now on. */
  kick: (idx: number) => boolean
  /** Opens a disconnected guest's seat for another device (also during the game). */
  release: (idx: number) => boolean
  /** Lobby only: drops seats nobody took, so the game starts with whoever joined. */
  removeOpenSeats: () => void
  /** The line-up for `createGame`, or null while a seat is still open. */
  playerConfigs: () => PlayerConfig[] | null
  /** Sends the game to every guest if it changed since the last call. Call after every change. */
  sync: () => void
  /** Ends the session: tells the guests and leaves the room. */
  close: () => void
}

export const MAX_SEATS = 4

const err = (key: string): GameMessage => ({ key: `error.${key}` })

export function createHostSession(options: HostSessionOptions): HostSession {
  const { transport, getGame, apply } = options
  const fallbackName = options.fallbackName ?? ((i: number) => `Player ${i + 1}`)
  let seats: HostSeat[] = options.seats.map((s) => ({ ...s }))
  const banned = new Set<string>()
  /** Accepted game changes so far; guests send the move their action was built on. */
  let move = 0
  let published: GameState | null = null

  const started = () => getGame() !== null

  const seatInfo = (): SeatInfo[] =>
    seats.map((s) => ({ kind: s.kind, name: s.name, connected: s.kind === 'guest' ? s.peerId !== null : s.kind !== 'open' }))

  const send = (msg: HostMessage, to: string) => transport.send(msg, to)

  const guestAt = (peerId: string) => seats.findIndex((s) => s.kind === 'guest' && s.peerId === peerId)

  const sendState = (idx: number) => {
    const seat = seats[idx]
    const game = getGame()
    if (seat.kind !== 'guest' || !seat.peerId || !game) return
    send({ t: 'state', state: viewFor(game, idx), move, seats: seatInfo(), you: idx }, seat.peerId)
  }

  /** Tells every connected guest about the seats (the lobby before the game, `seats` during it). */
  const announce = () => {
    const info = seatInfo()
    seats.forEach((seat, idx) => {
      if (seat.kind !== 'guest' || !seat.peerId) return
      send(started() ? { t: 'seats', seats: info } : { t: 'lobby', seats: info, you: idx }, seat.peerId)
    })
    options.onSeatsChange?.(seats)
  }

  const replace = (idx: number, seat: HostSeat) => {
    seats = seats.map((s, i) => (i === idx ? seat : s))
  }

  const onHello = (from: PeerRef, name: string, protocol: number, saveVersion: number) => {
    if (protocol !== HELLO.protocol || saveVersion !== HELLO.saveVersion) return send({ t: 'refused', reason: 'version' }, from.peerId)
    if (banned.has(from.userId)) return send({ t: 'refused', reason: 'kicked' }, from.peerId)

    // A device we know gets its seat back (reload, new connection, second tab of the same browser).
    let idx = seats.findIndex((s) => s.kind === 'guest' && s.userId === from.userId)
    if (idx >= 0) {
      const seat = seats[idx] as Extract<HostSeat, { kind: 'guest' }>
      replace(idx, { ...seat, peerId: from.peerId, name: started() ? seat.name : cleanName(name, seat.name) })
    } else {
      idx = seats.findIndex((s) => s.kind === 'open')
      // In the lobby the line-up grows as friends arrive, up to MAX_SEATS.
      if (idx < 0 && !started() && seats.length < MAX_SEATS) {
        seats = [...seats, { kind: 'open', name: '' }]
        idx = seats.length - 1
      }
      if (idx < 0) return send({ t: 'refused', reason: started() ? 'started' : 'full' }, from.peerId)
      // Once the game has started the player's name is part of it, so a newcomer takes it over.
      const seatName = started() ? seats[idx].name : cleanName(name, fallbackName(idx))
      replace(idx, { kind: 'guest', name: seatName, userId: from.userId, peerId: from.peerId })
    }
    announce()
    sendState(idx)
  }

  const onAction = (from: PeerRef, action: GameAction, actionMove: number) => {
    const idx = guestAt(from.peerId)
    const game = getGame()
    if (idx < 0 || !game) return
    const reject = (error: GameMessage) => send({ t: 'rejected', error }, from.peerId)
    if (game.phase !== 'playing') return reject(err('gameOver'))
    if (game.currentPlayer !== idx) return reject(err('notYourTurn'))
    if (actionMove !== move) return reject(err('staleMove'))
    const error = apply(action)
    if (error) return reject(error)
    session.sync()
  }

  const onBye = (from: PeerRef) => {
    const idx = guestAt(from.peerId)
    if (idx < 0) return
    // Leaving the lobby removes the seat; leaving a game keeps it, so they can come back.
    if (started()) replace(idx, { ...(seats[idx] as Extract<HostSeat, { kind: 'guest' }>), peerId: null })
    else seats = seats.filter((_, i) => i !== idx)
    announce()
  }

  transport.onMessage((data, from) => {
    const msg = parseGuestMessage(data)
    if (!msg) return
    if (msg.t === 'hello') onHello(from, msg.name, msg.protocol, msg.saveVersion)
    else if (msg.t === 'action') onAction(from, msg.action, msg.move)
    else onBye(from)
  })

  transport.onPeerLeave((peer) => {
    const idx = guestAt(peer.peerId)
    if (idx < 0) return
    replace(idx, { ...(seats[idx] as Extract<HostSeat, { kind: 'guest' }>), peerId: null })
    announce()
  })

  const inLobby = (idx: number) => !started() && idx >= 0 && idx < seats.length

  const session: HostSession = {
    seats: () => seats,

    setSeat: (idx, seat) => {
      if (!inLobby(idx) || seats[idx].kind === 'guest' || (idx === 0) !== (seat.kind === 'host')) return false
      replace(idx, { ...seat })
      announce()
      return true
    },

    addSeat: (seat) => {
      if (started() || seats.length >= MAX_SEATS || seat.kind === 'host') return false
      seats = [...seats, { ...seat }]
      announce()
      return true
    },

    removeSeat: (idx) => {
      if (!inLobby(idx) || idx === 0 || seats[idx].kind === 'guest') return false
      seats = seats.filter((_, i) => i !== idx)
      announce() // guests after it moved up a seat: the lobby message tells each its new index
      return true
    },

    kick: (idx) => {
      const seat = seats[idx]
      if (seat?.kind !== 'guest') return false
      banned.add(seat.userId)
      if (seat.peerId) send({ t: 'refused', reason: 'kicked' }, seat.peerId)
      // In the lobby the seat goes; during the game it opens for someone else (the player stays).
      if (started()) replace(idx, { kind: 'open', name: seat.name })
      else seats = seats.filter((_, i) => i !== idx)
      announce()
      return true
    },

    release: (idx) => {
      const seat = seats[idx]
      if (seat?.kind !== 'guest' || seat.peerId !== null) return false
      replace(idx, { kind: 'open', name: started() ? seat.name : '' })
      announce()
      return true
    },

    removeOpenSeats: () => {
      if (started() || !seats.some((s) => s.kind === 'open')) return
      seats = seats.filter((s) => s.kind !== 'open')
      announce() // guests after a removed seat moved up: each learns its new index
    },

    playerConfigs: () =>
      seats.some((s) => s.kind === 'open') ? null : seats.map((s) => ({ name: s.name, kind: s.kind === 'bot' ? 'bot' : 'human' })),

    sync: () => {
      const game = getGame()
      if (game === published) return
      published = game
      if (!game) return
      move++
      seats.forEach((_, idx) => sendState(idx))
    },

    close: () => {
      for (const seat of seats) if (seat.kind === 'guest' && seat.peerId) send({ t: 'closed' }, seat.peerId)
      void transport.leave()
    },
  }
  return session
}
