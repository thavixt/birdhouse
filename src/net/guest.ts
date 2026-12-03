// A guest's side of an online game (docs/MULTIPLAYER.md). The guest never runs the engine:
// it sends its action to the host and shows whatever state the host sends back. No React,
// no storage; `onChange` hands each new GuestState to the UI.
import type { GameAction, GameMessage, GameState } from '../game/types'
import { HELLO, parseHostMessage, type GuestMessage, type RefuseReason, type SeatInfo } from './protocol'
import type { Transport } from './transport'

export type GuestStatus =
  /** Looking for the host. */
  | 'connecting'
  | 'lobby'
  | 'playing'
  /** The host disconnected; waiting for it to come back. */
  | 'hostLost'
  | 'refused'
  /** The host ended the session, or we left. */
  | 'closed'

export type GuestState = {
  status: GuestStatus
  /** Our seat (= player index), once the host has told us. */
  you: number | null
  seats: SeatInfo[]
  /** The game as we may see it (other hands and the deck hidden). */
  game: GameState | null
  /** The host's move counter for `game`; our actions carry it. */
  move: number
  /** An action was sent and the host hasn't answered yet. */
  pending: boolean
  /** Why the host rejected our last action. */
  error: GameMessage | null
  refused: RefuseReason | null
}

export type GuestSession = {
  state: () => GuestState
  /** Sends an action for our turn. False (nothing sent) if it isn't our turn or one is pending. */
  sendAction: (action: GameAction) => boolean
  leave: () => void
}

export type GuestSessionOptions = {
  transport: Transport
  name: string
  onChange?: (state: GuestState) => void
}

export const INITIAL_GUEST_STATE: GuestState = {
  status: 'connecting',
  you: null,
  seats: [],
  game: null,
  move: 0,
  pending: false,
  error: null,
  refused: null,
}

export function createGuestSession({ transport, name, onChange }: GuestSessionOptions): GuestSession {
  let state = INITIAL_GUEST_STATE
  /** The peer that answered our hello. Messages from anyone else are ignored. */
  let hostPeerId: string | null = null

  const update = (patch: Partial<GuestState>) => {
    state = { ...state, ...patch }
    onChange?.(state)
  }
  const send = (msg: GuestMessage, to: string) => transport.send(msg, to)
  const finished = () => state.status === 'refused' || state.status === 'closed'

  // We don't know which peer is the host, so we greet everyone we meet until one answers.
  // Other guests ignore a hello. After a host loss, the returning host is greeted the same way.
  transport.onPeerJoin((peer) => {
    if (hostPeerId === null && !finished()) send({ t: 'hello', ...HELLO, name }, peer.peerId)
  })

  transport.onPeerLeave((peer) => {
    if (peer.peerId !== hostPeerId) return
    hostPeerId = null
    if (!finished()) update({ status: 'hostLost', pending: false })
  })

  transport.onMessage((data, from) => {
    if (finished() || (hostPeerId !== null && from.peerId !== hostPeerId)) return
    const msg = parseHostMessage(data)
    if (!msg) return
    hostPeerId = from.peerId
    switch (msg.t) {
      case 'lobby':
        return update({ status: 'lobby', seats: msg.seats, you: msg.you, game: null })
      case 'state': {
        const newMove = msg.move !== state.move
        return update({
          status: 'playing',
          game: msg.state,
          move: msg.move,
          seats: msg.seats,
          you: msg.you,
          // A new move answers our pending action; a resend of the same move (we reconnected) doesn't.
          ...(newMove && { pending: false, error: null }),
          ...(state.status === 'hostLost' && { pending: false }),
        })
      }
      case 'seats':
        return update({ seats: msg.seats })
      case 'rejected':
        return update({ pending: false, error: msg.error })
      case 'refused':
        hostPeerId = null
        return update({ status: 'refused', refused: msg.reason, pending: false })
      case 'closed':
        hostPeerId = null
        return update({ status: 'closed', pending: false })
    }
  })

  return {
    state: () => state,

    sendAction: (action) => {
      const { status, game, you, pending, move } = state
      if (status !== 'playing' || !game || game.phase !== 'playing' || game.currentPlayer !== you || pending || !hostPeerId) return false
      send({ t: 'action', action, move }, hostPeerId)
      update({ pending: true, error: null })
      return true
    },

    leave: () => {
      if (hostPeerId) send({ t: 'bye' }, hostPeerId)
      hostPeerId = null
      update({ status: 'closed', pending: false })
      void transport.leave()
    },
  }
}
