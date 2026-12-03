// The connection between devices (see docs/MULTIPLAYER.md). The only file importing Trystero:
// everything else talks to the small `Transport` interface, so tests can use a fake one.
// Load it with `import('./net/transport')` so Trystero stays out of the main bundle.
import { joinRoom, type JsonValue } from 'trystero'

export type NetPayload = JsonValue

/** Everything that happens on a connection, for debugging (the dev message inspector). */
export type NetEvent =
  | { kind: 'sent'; to: string | null; data: NetPayload }
  | { kind: 'received'; from: string; data: unknown }
  | { kind: 'peerJoin'; peerId: string; userId: string }
  | { kind: 'peerLeave'; peerId: string; userId: string }
  | { kind: 'error'; message: string }

export type Unsubscribe = () => void

export type Transport = {
  roomCode: string
  /** Sends to one peer, or to everyone when `to` is omitted. */
  send: (data: NetPayload, to?: string) => void
  /** Incoming data is untrusted: validate it before use. */
  onMessage: (handler: (data: unknown, from: string) => void) => Unsubscribe
  /** `userId` is Trystero's identity for the other device; `peerId` changes on every connection. */
  onPeerJoin: (handler: (peerId: string, userId: string) => void) => Unsubscribe
  onPeerLeave: (handler: (peerId: string, userId: string) => void) => Unsubscribe
  leave: () => Promise<void>
}

const APP_ID = 'birdhouse'

/**
 * Joins a room over Trystero (Nostr relays for the handshake, then direct WebRTC).
 * `onEvent` sees every message and peer change; it must not throw.
 */
export function connect(roomCode: string, onEvent?: (event: NetEvent) => void): Transport {
  // The room code is also the password: it encrypts the handshake on the public relays.
  const room = joinRoom({ appId: APP_ID, password: roomCode }, roomCode)
  const channel = room.makeAction<NetPayload>('msg')

  room.onError((error) => onEvent?.({ kind: 'error', message: `${error.code}: ${error.message}` }))
  room.onPeerJoin(({ peerId, userId }) => onEvent?.({ kind: 'peerJoin', peerId, userId }))
  room.onPeerLeave(({ peerId, userId }) => onEvent?.({ kind: 'peerLeave', peerId, userId }))
  channel.onMessage((data, { peerId }) => onEvent?.({ kind: 'received', from: peerId, data }))

  return {
    roomCode,
    send: (data, to) => {
      onEvent?.({ kind: 'sent', to: to ?? null, data })
      channel.send(data, to ? { target: to } : undefined).catch((err: unknown) => {
        onEvent?.({ kind: 'error', message: `send failed: ${String(err)}` })
      })
    },
    onMessage: (handler) => channel.onMessage((data, { peerId }) => handler(data, peerId)),
    onPeerJoin: (handler) => room.onPeerJoin(({ peerId, userId }) => handler(peerId, userId)),
    onPeerLeave: (handler) => room.onPeerLeave(({ peerId, userId }) => handler(peerId, userId)),
    leave: () => room.leave(),
  }
}
