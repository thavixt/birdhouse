import { describe, expect, it } from 'vitest'
import { newGame } from '../../game/__tests__/helpers'
import type { HostSeat } from '../host'
import { deserializeHostedGame, deserializeJoinedGame, serializeHostedGame, serializeJoinedGame, type HostedGame } from '../onlineSave'

const seats: HostSeat[] = [
  { kind: 'host', name: 'Ann' },
  { kind: 'guest', name: 'Bob', userId: 'user-bob', peerId: 'peer7' },
]
const hosted: HostedGame = { roomCode: 'abcdefghjk', seats, botSeats: [1], game: newGame(3, 2) }

describe('hosted game save', () => {
  it('round-trips, forgetting guests’ connections', () => {
    const back = deserializeHostedGame(serializeHostedGame(hosted))
    expect(back).toEqual({ ...hosted, seats: [seats[0], { ...seats[1], peerId: null }] })
  })

  it('rejects missing, outdated or malformed saves', () => {
    const json = () => JSON.parse(serializeHostedGame(hosted))
    const text = (patch: object) => JSON.stringify({ ...json(), ...patch })
    expect(deserializeHostedGame(null)).toBeNull()
    expect(deserializeHostedGame('{oops')).toBeNull()
    expect(deserializeHostedGame(text({ version: { save: -1, protocol: 1 } }))).toBeNull()
    expect(deserializeHostedGame(text({ roomCode: 'nope' }))).toBeNull()
    expect(deserializeHostedGame(text({ seats: [seats[0]] }))).toBeNull() // seats ≠ players
    expect(deserializeHostedGame(text({ seats: [{ kind: 'guest', name: 'x', userId: 'u', peerId: null }, seats[0]] }))).toBeNull() // host not first
    expect(deserializeHostedGame(text({ botSeats: [0] }))).toBeNull() // the host's own seat
    expect(deserializeHostedGame(text({ game: { ...hosted.game, round: 7 } }))).toBeNull()
  })
})

describe('joined game save', () => {
  it('round-trips', () => {
    expect(deserializeJoinedGame(serializeJoinedGame({ roomCode: 'abcdefghjk', name: 'Bob' }))).toEqual({ roomCode: 'abcdefghjk', name: 'Bob' })
  })

  it('rejects malformed saves', () => {
    expect(deserializeJoinedGame(null)).toBeNull()
    expect(deserializeJoinedGame(JSON.stringify({ roomCode: 'abcdefghjk', name: 'Bob' }))).toBeNull() // no version
    expect(deserializeJoinedGame(serializeJoinedGame({ roomCode: 'bad', name: 'Bob' }))).toBeNull()
  })
})
