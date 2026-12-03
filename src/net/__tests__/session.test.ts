import { describe, expect, it } from 'vitest'
import { chooseAction } from '../../game/bot'
import { reduce, validateAction } from '../../game/engine'
import { createGame } from '../../game/setup'
import type { GameAction, GameState } from '../../game/types'
import { HIDDEN_CARD } from '../../game/view'
import { createGuestSession, type GuestSession } from '../guest'
import { createHostSession, type HostSeat } from '../host'
import { createMemoryNetwork } from '../memoryTransport'
import { HELLO } from '../protocol'

const OPEN: HostSeat = { kind: 'open', name: '' }
const HOST: HostSeat = { kind: 'host', name: 'Host' }

/** A host with the given seats, plus helpers to add guests and start the game. */
function setup(seats: HostSeat[] = [HOST, OPEN, OPEN]) {
  const net = createMemoryNetwork()
  let game: GameState | null = null
  const host = createHostSession({
    transport: net.join('host-device'),
    seats,
    getGame: () => game,
    apply: (action) => {
      const error = validateAction(game!, action)
      if (error) return error
      game = reduce(game!, action)
      return null
    },
  })
  const guest = (userId: string, name = userId) => {
    const transport = net.join(userId)
    const session = createGuestSession({ transport, name })
    net.flush()
    return { session, transport }
  }
  const start = (seed = 1) => {
    const players = host.playerConfigs()
    if (!players) throw new Error('seats still open')
    game = createGame(seed, players)
    host.sync()
    net.flush()
  }
  /** The host plays its own turn (like the store's dispatch, then sync). */
  const hostPlays = (action: GameAction) => {
    expect(validateAction(game!, action)).toBeNull()
    game = reduce(game!, action)
    host.sync()
    net.flush()
  }
  return { net, host, guest, start, hostPlays, game: () => game }
}

/** Plays a guest's turn with the bot's choice, built from the guest's own view. */
function guestPlays(session: GuestSession) {
  const { game, you } = session.state()
  expect(session.sendAction(chooseAction(game!, you!))).toBe(true)
}

describe('lobby', () => {
  it('guests take open seats in order and learn their index', () => {
    const t = setup()
    const a = t.guest('dev-a', 'Anna')
    const b = t.guest('dev-b', 'Ben')
    expect(t.host.seats().map((s) => s.kind)).toEqual(['host', 'guest', 'guest'])
    expect(a.session.state()).toMatchObject({ status: 'lobby', you: 1 })
    expect(b.session.state()).toMatchObject({ status: 'lobby', you: 2 })
    expect(a.session.state().seats.map((s) => s.name)).toEqual(['Host', 'Anna', 'Ben'])
  })

  it('adds a seat for each friend who joins, up to 4 players', () => {
    const t = setup([HOST])
    const guests = ['dev-a', 'dev-b', 'dev-c'].map((id) => t.guest(id))
    expect(t.host.seats().map((s) => s.kind)).toEqual(['host', 'guest', 'guest', 'guest'])
    expect(guests.map((g) => g.session.state().you)).toEqual([1, 2, 3])
    const fifth = t.guest('dev-d')
    expect(fifth.session.state()).toMatchObject({ status: 'refused', refused: 'full' })
  })

  it('fills open seats before adding new ones, and counts bots towards the 4', () => {
    const t = setup([HOST, { kind: 'bot', name: 'Robin' }, OPEN])
    t.guest('dev-a')
    expect(t.host.seats().map((s) => s.kind)).toEqual(['host', 'bot', 'guest'])
    t.guest('dev-b')
    expect(t.host.seats().map((s) => s.kind)).toEqual(['host', 'bot', 'guest', 'guest'])
    expect(t.guest('dev-c').session.state().refused).toBe('full')
  })

  it('Start drops seats nobody took; guests behind them move up', () => {
    const t = setup([HOST, OPEN, OPEN])
    t.host.setSeat(2, { kind: 'bot', name: 'Robin' }) // host, open, bot
    t.host.addSeat({ kind: 'open', name: '' }) // host, open, bot, open
    const a = t.guest('dev-a') // takes seat 1
    t.host.removeOpenSeats()
    t.net.flush()
    expect(t.host.seats().map((s) => s.kind)).toEqual(['host', 'guest', 'bot'])
    expect(a.session.state().you).toBe(1)
    t.start()
    expect(t.game()!.players.map((p) => p.kind)).toEqual(['human', 'human', 'bot'])
  })

  it('refuses a different protocol or save version', () => {
    const t = setup()
    const raw = t.net.join('dev-old')
    const received: unknown[] = []
    raw.onMessage((data) => received.push(data))
    t.net.flush()
    raw.send({ t: 'hello', protocol: HELLO.protocol + 1, saveVersion: HELLO.saveVersion, name: 'Old' })
    t.net.flush()
    expect(received).toEqual([{ t: 'refused', reason: 'version' }])
    expect(t.host.seats().filter((s) => s.kind === 'guest')).toHaveLength(0)
  })

  it('a guest leaving the lobby takes their seat away; the others move up', () => {
    const t = setup([HOST])
    const a = t.guest('dev-a')
    const b = t.guest('dev-b')
    a.session.leave()
    t.net.flush()
    expect(t.host.seats().map((s) => s.kind)).toEqual(['host', 'guest'])
    expect(b.session.state().you).toBe(1)
  })

  it('a kicked device is refused from then on', () => {
    const t = setup()
    const a = t.guest('dev-a')
    expect(t.host.kick(1)).toBe(true)
    t.net.flush()
    expect(a.session.state().refused).toBe('kicked')
    expect(t.host.seats().map((s) => s.kind)).toEqual(['host', 'open']) // setup's second open seat
    const again = t.guest('dev-a')
    expect(again.session.state().refused).toBe('kicked')
  })

  it('host edits are lobby-only and keep guests informed of their new index', () => {
    const t = setup([HOST, OPEN, OPEN])
    const b = t.guest('dev-b') // takes seat 1
    expect(t.host.setSeat(2, { kind: 'bot', name: 'Robin' })).toBe(true)
    expect(t.host.setSeat(1, { kind: 'bot', name: 'x' })).toBe(false) // a guest's seat
    expect(t.host.setSeat(0, { kind: 'bot', name: 'x' })).toBe(false) // the host's seat
    expect(t.host.addSeat({ kind: 'local', name: 'Cy' })).toBe(true)
    expect(t.host.removeSeat(2)).toBe(true)
    t.net.flush()
    expect(b.session.state().seats.map((s) => s.kind)).toEqual(['host', 'guest', 'local'])
    expect(t.host.playerConfigs()).toEqual([
      { name: 'Host', kind: 'human' },
      { name: 'dev-b', kind: 'human' },
      { name: 'Cy', kind: 'human' },
    ])
    t.start()
    expect(t.host.addSeat({ kind: 'bot', name: 'Late' })).toBe(false)
  })

  it('cannot start while a seat is open', () => {
    expect(setup().host.playerConfigs()).toBeNull()
  })
})

describe('playing', () => {
  /** Host (seat 0) and guests A (1) and B (2), game started; the guests act first. */
  function started() {
    const t = setup()
    const a = t.guest('dev-a')
    const b = t.guest('dev-b')
    t.start()
    // Seat 0 starts: let the host play so it is guest A's turn.
    t.hostPlays(chooseAction(t.game()!, 0))
    return { ...t, a, b }
  }

  it('each guest gets its own view: own hand, other hands and the deck hidden', () => {
    const t = started()
    const game = t.game()!
    const view = t.a.session.state().game!
    expect(view.players[1].hand).toEqual(game.players[1].hand)
    expect(view.players[0].hand.every((c) => c === HIDDEN_CARD)).toBe(true)
    expect(view.players[2].hand.every((c) => c === HIDDEN_CARD)).toBe(true)
    expect(view.deck.every((c) => c === HIDDEN_CARD)).toBe(true)
    expect(view.players[2].hand).toHaveLength(game.players[2].hand.length)
  })

  it('applies a valid action once and everyone sees the result', () => {
    const t = started()
    guestPlays(t.a.session)
    expect(t.a.session.state().pending).toBe(true)
    t.net.flush()
    expect(t.game()!.currentPlayer).toBe(2)
    expect(t.a.session.state()).toMatchObject({ pending: false, error: null })
    expect(t.b.session.state().game!.currentPlayer).toBe(2)
    expect(t.b.session.state().move).toBe(t.a.session.state().move)
  })

  it('does not send while it is not your turn or an action is pending', () => {
    const t = started()
    expect(t.b.session.sendAction({ type: 'gainFood', foods: ['fish'] })).toBe(false) // A's turn
    guestPlays(t.a.session)
    expect(t.a.session.sendAction({ type: 'gainFood', foods: ['fish'] })).toBe(false) // pending
  })

  it('rejects an action from the wrong seat, and says why', () => {
    const t = started()
    t.b.transport.send({ t: 'action', action: { type: 'gainFood', foods: ['fish'] }, move: t.b.session.state().move })
    t.net.flush()
    expect(t.game()!.currentPlayer).toBe(1)
    expect(t.b.session.state().error).toEqual({ key: 'error.notYourTurn' })
  })

  it('rejects an action built on an old move', () => {
    const t = started()
    const before = t.game()
    t.a.transport.send({ t: 'action', action: chooseAction(t.a.session.state().game!, 1), move: t.a.session.state().move - 1 })
    t.net.flush()
    expect(t.game()).toBe(before)
    expect(t.a.session.state().error).toEqual({ key: 'error.staleMove' })
  })

  it('passes on the engine’s error for an illegal action and keeps the state', () => {
    const t = started()
    const before = t.game()
    expect(t.a.session.sendAction({ type: 'gainFood', foods: [] })).toBe(true)
    t.net.flush()
    expect(t.game()).toBe(before)
    expect(t.a.session.state().pending).toBe(false)
    expect(t.a.session.state().error?.key).toBe('error.gainFoodCount')
  })

  it('ignores malformed messages', () => {
    const t = started()
    const before = t.game()
    t.a.transport.send({ t: 'action', action: { type: 'gainFood', foods: 'all of them' }, move: t.a.session.state().move })
    t.a.transport.send({ t: 'nonsense' })
    t.net.flush()
    expect(t.game()).toBe(before)
  })

  it('a dropped guest keeps its seat and gets the game back on rejoin', () => {
    const t = started()
    t.net.drop(t.a.transport.peerId)
    t.net.flush()
    expect(t.host.seats()[1]).toMatchObject({ kind: 'guest', peerId: null })
    expect(t.b.session.state().seats[1].connected).toBe(false)

    const back = t.guest('dev-a', 'Renamed')
    expect(back.session.state()).toMatchObject({ status: 'playing', you: 1 })
    expect(back.session.state().game!.players[1].hand).toEqual(t.game()!.players[1].hand)
    expect(t.host.seats()[1].name).toBe('dev-a') // names are fixed once the game started
    guestPlays(back.session)
    t.net.flush()
    expect(t.game()!.currentPlayer).toBe(2)
  })

  it('an unknown device is refused once the game started, unless the host releases a seat', () => {
    const t = started()
    expect(t.guest('dev-new').session.state().refused).toBe('started')
    expect(t.host.release(1)).toBe(false) // still connected
    t.net.drop(t.a.transport.peerId)
    t.net.flush()
    expect(t.host.release(1)).toBe(true)
    const newcomer = t.guest('dev-other')
    expect(newcomer.session.state()).toMatchObject({ status: 'playing', you: 1 })
  })

  it('guests are told when the host ends the session', () => {
    const t = started()
    t.host.close()
    t.net.flush()
    expect(t.a.session.state().status).toBe('closed')
  })

  it('a guest notices a lost host', () => {
    const t = setup()
    const a = t.guest('dev-a')
    t.net.drop('peer1') // the host joined first
    t.net.flush()
    expect(a.session.state().status).toBe('hostLost')
  })
})

describe('a full online game', () => {
  it('ends exactly like the same game played locally', () => {
    const seed = 42
    const t = setup([HOST, OPEN, OPEN, { kind: 'bot', name: 'Robin' }])
    const guests = [t.guest('dev-a').session, t.guest('dev-b').session]
    t.start(seed)

    let turns = 0
    while (t.game()!.phase === 'playing') {
      const cur = t.game()!.currentPlayer
      if (cur === 1 || cur === 2) {
        guestPlays(guests[cur - 1])
        t.net.flush()
      } else {
        t.hostPlays(chooseAction(t.game()!, cur))
      }
      if (++turns > 500) throw new Error('game did not end')
    }

    // The same choices made locally, all from the full state.
    let local = createGame(seed, t.host.playerConfigs()!)
    while (local.phase === 'playing') local = reduce(local, chooseAction(local, local.currentPlayer))

    expect(t.game()).toEqual(local)
    // At the end nothing is hidden: every guest has the full final state.
    for (const g of guests) expect(g.state().game).toEqual(local)
  })
})
