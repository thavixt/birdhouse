// What one player may see of the game (online play, see docs/MULTIPLAYER.md). Pure.
import type { GameState } from './types'

/** Stands in for a card the viewer may not see. Never a key of BIRDS_BY_ID. */
export const HIDDEN_CARD = '?'

/**
 * The game as player `seat` sees it: other players' hands and the deck keep their length but
 * every card becomes HIDDEN_CARD, and the RNG state (which would predict every shuffle) is 0.
 * Everything else is public. Once the game is over nothing is hidden.
 *
 * Only for display and for building actions: `reduce`, scoring and bots must run on the full state.
 */
export function viewFor(state: GameState, seat: number): GameState {
  if (state.phase === 'gameOver') return state
  return {
    ...state,
    players: state.players.map((p, i) => (i === seat ? p : { ...p, hand: p.hand.map(() => HIDDEN_CARD) })),
    deck: state.deck.map(() => HIDDEN_CARD),
    rngState: 0,
  }
}
