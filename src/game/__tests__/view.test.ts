import { describe, expect, it } from 'vitest'
import { BIRDS_BY_ID } from '../birds'
import { chooseAction } from '../bot'
import { reduce } from '../engine'
import { isGameState, serializeGame } from '../save'
import type { GameState } from '../types'
import { HIDDEN_CARD, viewFor } from '../view'
import { deepFreeze, newGame } from './helpers'

/** Plays bot moves until the game is over. */
function playOut(state: GameState): GameState {
  let s = state
  while (s.phase === 'playing') s = reduce(s, chooseAction(s, s.currentPlayer))
  return s
}

describe('viewFor', () => {
  const game = newGame(7, 3)

  it('keeps the viewer’s own hand', () => {
    expect(viewFor(game, 1).players[1].hand).toEqual(game.players[1].hand)
  })

  it('hides other hands and the deck, keeping their lengths', () => {
    const view = viewFor(game, 1)
    for (const i of [0, 2]) {
      expect(view.players[i].hand).toHaveLength(game.players[i].hand.length)
      expect(view.players[i].hand.every((c) => c === HIDDEN_CARD)).toBe(true)
    }
    expect(view.deck).toHaveLength(game.deck.length)
    expect(view.deck.every((c) => c === HIDDEN_CARD)).toBe(true)
    expect(view.rngState).toBe(0)
  })

  it('leaves public information untouched', () => {
    const view = viewFor(game, 0)
    expect(view.tray).toEqual(game.tray)
    expect(view.discard).toEqual(game.discard)
    expect(view.goals).toEqual(game.goals)
    expect(view.log).toEqual(game.log)
    expect(view.players.map((p) => [p.food, p.board, p.name])).toEqual(game.players.map((p) => [p.food, p.board, p.name]))
  })

  it('never leaks a hidden card id anywhere in the serialized view', () => {
    const view = viewFor(game, 0)
    const json = JSON.stringify(view)
    for (const i of [1, 2]) {
      // A card can be in two hands (two copies), so only check ids nowhere else in the view.
      for (const id of game.players[i].hand) {
        const visible = view.players[0].hand.includes(id) || view.tray.includes(id) || view.discard.includes(id) || view.log.some((m) => JSON.stringify(m).includes(id))
        if (!visible) expect(json).not.toContain(`"${id}"`)
      }
    }
  })

  it('hides nothing once the game is over', () => {
    const over = playOut(newGame(3, 2))
    expect(viewFor(over, 0)).toBe(over)
  })

  it('does not mutate its input', () => {
    expect(() => viewFor(deepFreeze(newGame(5, 2)), 0)).not.toThrow()
  })

  it('HIDDEN_CARD is not a bird id', () => {
    expect(BIRDS_BY_ID[HIDDEN_CARD]).toBeUndefined()
  })
})

describe('isGameState with hidden cards', () => {
  const view = viewFor(newGame(7, 2), 0)

  it('accepts a view only when hidden cards are allowed', () => {
    expect(isGameState(view, { hidden: true })).toBe(true)
    expect(isGameState(view)).toBe(false)
  })

  it('still accepts a full state either way', () => {
    const game = newGame(7, 2)
    expect(isGameState(game)).toBe(true)
    expect(isGameState(game, { hidden: true })).toBe(true)
  })

  it('round-trips a view through JSON', () => {
    const parsed: unknown = JSON.parse(serializeGame(view))
    expect(isGameState((parsed as { state: unknown }).state, { hidden: true })).toBe(true)
  })
})
