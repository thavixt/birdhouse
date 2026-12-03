import { describe, expect, it } from 'vitest'
import { newGame } from '../../game/__tests__/helpers'
import { viewFor } from '../../game/view'
import { cleanName, HELLO, isGameAction, MAX_NAME_LENGTH, parseGuestMessage, parseHostMessage, type SeatInfo } from '../protocol'

const seats: SeatInfo[] = [
  { kind: 'host', name: 'Ann', connected: true },
  { kind: 'guest', name: 'Bob', connected: true },
]

describe('isGameAction', () => {
  it('accepts every action shape', () => {
    expect(isGameAction({ type: 'playBird', cardId: 'osprey', habitat: 'wetland', payment: ['fish'], eggPayment: [] })).toBe(true)
    expect(isGameAction({ type: 'gainFood', foods: ['seed', 'fish'] })).toBe(true)
    expect(isGameAction({ type: 'layEggs', placements: [{ slot: { habitat: 'forest', index: 0 }, count: 2 }] })).toBe(true)
    expect(isGameAction({ type: 'drawCards', picks: [{ from: 'deck' }, { from: 'tray', index: 2 }] })).toBe(true)
  })

  it('rejects malformed actions', () => {
    expect(isGameAction(null)).toBe(false)
    expect(isGameAction({ type: 'cheat' })).toBe(false)
    expect(isGameAction({ type: 'gainFood', foods: ['gold'] })).toBe(false)
    expect(isGameAction({ type: 'gainFood', foods: 'fish' })).toBe(false)
    expect(isGameAction({ type: 'playBird', cardId: 'osprey', habitat: 'sky', payment: [], eggPayment: [] })).toBe(false)
    expect(isGameAction({ type: 'layEggs', placements: [{ slot: { habitat: 'forest', index: -1 }, count: 1 }] })).toBe(false)
    expect(isGameAction({ type: 'drawCards', picks: [{ from: 'tray' }] })).toBe(false)
    expect(isGameAction({ type: 'gainFood', foods: Array(101).fill('fish') })).toBe(false)
  })
})

describe('parseGuestMessage', () => {
  it('parses valid messages', () => {
    expect(parseGuestMessage({ t: 'hello', ...HELLO, name: 'Bob' })).toEqual({ t: 'hello', ...HELLO, name: 'Bob' })
    expect(parseGuestMessage({ t: 'action', action: { type: 'gainFood', foods: ['fish'] }, move: 3 })).toMatchObject({ t: 'action', move: 3 })
    expect(parseGuestMessage({ t: 'bye' })).toEqual({ t: 'bye' })
  })

  it('rejects malformed messages', () => {
    expect(parseGuestMessage('hello')).toBeNull()
    expect(parseGuestMessage({ t: 'state' })).toBeNull() // a host message
    expect(parseGuestMessage({ t: 'hello', name: 'Bob' })).toBeNull()
    expect(parseGuestMessage({ t: 'action', action: { type: 'gainFood', foods: ['fish'] }, move: -1 })).toBeNull()
    expect(parseGuestMessage({ t: 'action', action: { type: 'nope' }, move: 1 })).toBeNull()
  })

  it('drops extra fields', () => {
    expect(parseGuestMessage({ t: 'bye', evil: true })).toEqual({ t: 'bye' })
  })
})

describe('parseHostMessage', () => {
  const view = viewFor(newGame(4, 2), 1)

  it('parses valid messages', () => {
    expect(parseHostMessage({ t: 'lobby', seats, you: 1 })).toEqual({ t: 'lobby', seats, you: 1 })
    expect(parseHostMessage({ t: 'state', state: view, move: 2, seats, you: 1 })).toMatchObject({ t: 'state', move: 2, you: 1 })
    expect(parseHostMessage({ t: 'seats', seats })).toEqual({ t: 'seats', seats })
    expect(parseHostMessage({ t: 'refused', reason: 'full' })).toEqual({ t: 'refused', reason: 'full' })
    expect(parseHostMessage({ t: 'rejected', error: { key: 'error.notYourTurn' } })).toMatchObject({ t: 'rejected' })
    expect(parseHostMessage({ t: 'closed' })).toEqual({ t: 'closed' })
  })

  it('rejects malformed messages', () => {
    expect(parseHostMessage({ t: 'lobby', seats, you: 2 })).toBeNull() // no such seat
    expect(parseHostMessage({ t: 'lobby', seats: [], you: 0 })).toBeNull()
    expect(parseHostMessage({ t: 'lobby', seats: [{ kind: 'alien', name: 'x', connected: true }], you: 0 })).toBeNull()
    expect(parseHostMessage({ t: 'state', state: { ...view, round: 9 }, move: 2, seats, you: 1 })).toBeNull()
    expect(parseHostMessage({ t: 'state', state: view, move: 2, seats: seats.slice(0, 1), you: 0 })).toBeNull() // player count ≠ seats
    expect(parseHostMessage({ t: 'refused', reason: 'bored' })).toBeNull()
    expect(parseHostMessage({ t: 'hello', ...HELLO, name: 'x' })).toBeNull() // a guest message
  })
})

describe('cleanName', () => {
  it('trims, collapses spaces and caps the length', () => {
    expect(cleanName('  Bob   the  Builder ', 'x')).toBe('Bob the Builder')
    expect(cleanName('a'.repeat(50), 'x')).toHaveLength(MAX_NAME_LENGTH)
  })

  it('falls back when empty', () => {
    expect(cleanName('   ', 'Player 2')).toBe('Player 2')
  })
})
