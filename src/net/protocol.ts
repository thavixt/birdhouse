// Messages between host and guests (docs/MULTIPLAYER.md, "Protocol"). Pure.
// Everything that arrives over the network is untrusted: parse it here before use.
import { isGameState, SAVE_VERSION } from '../game/save'
import { FOODS, HABITATS, type GameAction, type GameMessage, type GameState } from '../game/types'

/** Bump whenever a message's shape changes, like SAVE_VERSION for saves. */
export const PROTOCOL_VERSION = 1

/** Longest player name a guest can choose. */
export const MAX_NAME_LENGTH = 24

/**
 * Who plays a seat (= a player, in player order). `host` and `local` are humans on the host's
 * device, `guest` a human on another device, `open` a seat waiting for a guest.
 */
export type SeatKind = 'host' | 'local' | 'bot' | 'guest' | 'open'

/** A seat as everyone sees it. */
export type SeatInfo = { kind: SeatKind; name: string; connected: boolean }

export type RefuseReason = 'full' | 'started' | 'version' | 'kicked'

export type GuestMessage =
  | { t: 'hello'; protocol: number; saveVersion: number; name: string }
  | { t: 'action'; action: GameAction; move: number }
  | { t: 'bye' }

export type HostMessage =
  /** Before the game: the line-up, and which seat is yours. */
  | { t: 'lobby'; seats: SeatInfo[]; you: number }
  /** The game as you see it (`viewFor`), after `move` accepted actions. */
  | { t: 'state'; state: GameState; move: number; seats: SeatInfo[]; you: number }
  /** Seats changed during the game (someone left or came back). */
  | { t: 'seats'; seats: SeatInfo[] }
  | { t: 'refused'; reason: RefuseReason }
  | { t: 'rejected'; error: GameMessage }
  /** The host ended the session. */
  | { t: 'closed' }

/** What every hello carries: guests and host must run the same protocol and game data. */
export const HELLO = { protocol: PROTOCOL_VERSION, saveVersion: SAVE_VERSION } as const

// ---- validation

type Obj = Record<string, unknown>
const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0
const isArrayOf = (v: unknown, check: (x: unknown) => boolean): boolean => Array.isArray(v) && v.length <= 100 && v.every(check)
const isFood = (v: unknown) => (FOODS as readonly unknown[]).includes(v)
const isHabitat = (v: unknown) => (HABITATS as readonly unknown[]).includes(v)
const isSlot = (v: unknown) => isObject(v) && isHabitat(v.habitat) && isCount(v.index)
const isEggPlacement = (v: unknown) => isObject(v) && isSlot(v.slot) && isCount(v.count)
const isCardPick = (v: unknown) => isObject(v) && (v.from === 'deck' || (v.from === 'tray' && isCount(v.index)))

/**
 * Structural check of a GameAction: right shape and value types. Whether it is legal is
 * `validateAction`'s job; this only makes sure the engine gets the shape it expects.
 */
export function isGameAction(v: unknown): v is GameAction {
  if (!isObject(v)) return false
  switch (v.type) {
    case 'playBird':
      return typeof v.cardId === 'string' && isHabitat(v.habitat) && isArrayOf(v.payment, isFood) && isArrayOf(v.eggPayment, isEggPlacement)
    case 'gainFood':
      return isArrayOf(v.foods, isFood)
    case 'layEggs':
      return isArrayOf(v.placements, isEggPlacement)
    case 'drawCards':
      return isArrayOf(v.picks, isCardPick)
    default:
      return false
  }
}

const SEAT_KINDS: readonly unknown[] = ['host', 'local', 'bot', 'guest', 'open'] satisfies SeatKind[]
const REFUSE_REASONS: readonly unknown[] = ['full', 'started', 'version', 'kicked'] satisfies RefuseReason[]

const isSeatInfo = (v: unknown) => isObject(v) && SEAT_KINDS.includes(v.kind) && typeof v.name === 'string' && typeof v.connected === 'boolean'
const isSeats = (v: unknown): v is SeatInfo[] => Array.isArray(v) && v.length >= 1 && v.length <= 4 && v.every(isSeatInfo)
const isGameMessage = (v: unknown): v is GameMessage => isObject(v) && typeof v.key === 'string' && (v.params === undefined || isObject(v.params))

/** Cleans a chosen player name: trimmed, at most MAX_NAME_LENGTH characters, never empty. */
export function cleanName(name: string, fallback: string): string {
  const trimmed = name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH).trim()
  return trimmed || fallback
}

/** A message a guest sent to the host, or null if it is malformed. Version checks are the host's job. */
export function parseGuestMessage(v: unknown): GuestMessage | null {
  if (!isObject(v)) return null
  switch (v.t) {
    case 'hello':
      return Number.isInteger(v.protocol) && Number.isInteger(v.saveVersion) && typeof v.name === 'string'
        ? { t: 'hello', protocol: v.protocol as number, saveVersion: v.saveVersion as number, name: v.name.slice(0, 200) }
        : null
    case 'action':
      return isGameAction(v.action) && isCount(v.move) ? { t: 'action', action: v.action, move: v.move } : null
    case 'bye':
      return { t: 'bye' }
    default:
      return null
  }
}

/** A message the host sent to a guest, or null if it is malformed. */
export function parseHostMessage(v: unknown): HostMessage | null {
  if (!isObject(v)) return null
  switch (v.t) {
    case 'lobby':
      return isSeats(v.seats) && isCount(v.you) && v.you < v.seats.length ? { t: 'lobby', seats: v.seats, you: v.you } : null
    case 'state':
      return isSeats(v.seats) &&
        isCount(v.you) &&
        v.you < v.seats.length &&
        isCount(v.move) &&
        isGameState(v.state, { hidden: true }) &&
        v.state.players.length === v.seats.length
        ? { t: 'state', state: v.state, move: v.move, seats: v.seats, you: v.you }
        : null
    case 'seats':
      return isSeats(v.seats) ? { t: 'seats', seats: v.seats } : null
    case 'refused':
      return REFUSE_REASONS.includes(v.reason) ? { t: 'refused', reason: v.reason as RefuseReason } : null
    case 'rejected':
      return isGameMessage(v.error) ? { t: 'rejected', error: v.error } : null
    case 'closed':
      return { t: 'closed' }
    default:
      return null
  }
}
