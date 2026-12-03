import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chooseAction } from '../game/bot'
import { HIDDEN_CARD } from '../game/view'
import { createGuestSession, type GuestSession } from '../net/guest'
import { createMemoryNetwork, type MemoryNetwork } from '../net/memoryTransport'
import { useGameStore } from '../store/gameStore'
import { loadHostedGame, loadJoinedGame } from '../persistence'
import { setConnector, useNetStore } from '../store/netStore'

/** A minimal in-memory Storage. */
function memoryStorage() {
  const data = new Map<string, string>()
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
}

const games = () => useGameStore.getState()
const net = () => useNetStore.getState()
const initialGames = useGameStore.getState()
const initialNet = useNetStore.getState()
const fallback = (i: number) => `Player ${i + 1}`

let network: MemoryNetwork
let storage: ReturnType<typeof memoryStorage>
beforeEach(() => {
  storage = memoryStorage()
  vi.stubGlobal('localStorage', storage)
  network = createMemoryNetwork()
  // This device connects through the memory network as 'this-device'.
  setConnector(async () => network.join('this-device'))
  useGameStore.setState(initialGames, true)
  useNetStore.setState(initialNet, true)
})
afterEach(() => {
  net().leave()
  setConnector(null)
  vi.unstubAllGlobals()
})

/** Another device in the room, as a guest. */
function remoteGuest(userId: string, name: string): GuestSession {
  const session = createGuestSession({ transport: network.join(userId), name })
  network.flush()
  return session
}

describe('net store: hosting', () => {
  it('opens a lobby that a guest joins, then starts the game for both', async () => {
    await net().host('Ann', 'abcdefghjk', fallback)
    expect(net()).toMatchObject({ role: 'host', roomCode: 'abcdefghjk' })
    expect(net().hostSeats.map((s) => s.kind)).toEqual(['host'])
    expect(storage.data.get('birdhouse.onlineName')).toBe('Ann')

    const bob = remoteGuest('dev-bob', 'Bob')
    expect(net().hostSeats[1]).toMatchObject({ kind: 'guest', name: 'Bob' })
    expect(bob.state()).toMatchObject({ status: 'lobby', you: 1 })

    net().start()
    network.flush()
    const game = games().game!
    expect(game.players.map((p) => [p.name, p.kind])).toEqual([
      ['Ann', 'human'],
      ['Bob', 'human'],
    ])
    expect(games().online).toMatchObject({ role: 'host', localSeats: [0] })
    // Online games aren't saved on this device.
    expect(storage.data.has('birdhouse.savedGame')).toBe(false)
    // Bob got his own view.
    expect(bob.state().status).toBe('playing')
    expect(bob.state().game!.players[0].hand.every((c) => c === HIDDEN_CARD)).toBe(true)
  })

  it('takes turns: the host plays through the store, the guest through the network', async () => {
    await net().host('Ann', 'abcdefghjk', fallback)
    const bob = remoteGuest('dev-bob', 'Bob')
    net().start()
    network.flush()

    games().dispatch(chooseAction(games().game!, 0)) // Ann (seat 0) starts
    network.flush()
    expect(bob.state().game!.currentPlayer).toBe(1)

    expect(bob.sendAction(chooseAction(bob.state().game!, 1))).toBe(true)
    network.flush()
    expect(games().game!.currentPlayer).toBe(0)
    expect(bob.state()).toMatchObject({ pending: false, error: null })
  })

  it('Quit ends the session for everyone', async () => {
    await net().host('Ann', 'abcdefghjk', fallback)
    const bob = remoteGuest('dev-bob', 'Bob')
    net().start()
    network.flush()
    games().quit()
    network.flush()
    expect(games().game).toBeNull()
    expect(net().role).toBeNull()
    expect(bob.state().status).toBe('closed')
  })
})

describe('net store: joining', () => {
  /** A host on another device, driven directly. */
  async function remoteHost() {
    const { createHostSession } = await import('../net/host')
    const { createGame } = await import('../game/setup')
    const { reduce, validateAction } = await import('../game/engine')
    let game: ReturnType<typeof createGame> | null = null
    const host = createHostSession({
      transport: network.join('dev-host'),
      seats: [
        { kind: 'host', name: 'Hana' },
        { kind: 'open', name: '' },
      ],
      getGame: () => game,
      apply: (action) => {
        const error = validateAction(game!, action)
        if (error) return error
        game = reduce(game!, action)
        return null
      },
    })
    return {
      host,
      start: () => {
        game = createGame(1, host.playerConfigs()!)
        host.sync()
        network.flush()
      },
      play: () => {
        game = reduce(game!, chooseAction(game!, game!.currentPlayer))
        host.sync()
        network.flush()
      },
      game: () => game,
    }
  }

  it('joins a lobby, follows the game and sends its moves to the host', async () => {
    const h = await remoteHost()
    await net().join('abcdefghjk', 'Bob')
    network.flush()
    expect(net().guest).toMatchObject({ status: 'lobby', you: 1 })
    expect(games().game).toBeNull()

    h.start()
    expect(games().game).not.toBeNull()
    expect(games().online).toMatchObject({ role: 'guest', localSeats: [1] })

    h.play() // Hana's turn
    expect(games().game!.currentPlayer).toBe(1)
    const before = h.game()
    games().dispatch(chooseAction(games().game!, 1))
    network.flush()
    expect(h.game()).not.toBe(before) // the host applied it
    expect(games().game!.currentPlayer).toBe(0)
    expect(storage.data.has('birdhouse.savedGame')).toBe(false)
  })

  it('goes back to the join screen when the host ends a running game', async () => {
    const h = await remoteHost()
    await net().join('abcdefghjk', 'Bob')
    network.flush()
    h.start()
    h.host.close()
    network.flush()
    expect(games().game).toBeNull()
    expect(net().guest?.status).toBe('closed')
  })
})

describe('net store: resilience', () => {
  /** This device's connections, so a test can cut one (a crash or a dead connection). */
  let mine: { peerId: string }[] = []
  beforeEach(() => {
    mine = []
    setConnector(async () => {
      const t = network.join('this-device')
      mine.push(t)
      return t
    })
  })
  const lastPeer = () => mine[mine.length - 1].peerId

  /** Ann hosts, Bob (another device) joins, the game starts and Ann plays the first turn. */
  async function hostedGame() {
    await net().host('Ann', 'abcdefghjk', fallback)
    const bob = remoteGuest('dev-bob', 'Bob')
    net().start()
    network.flush()
    games().dispatch(chooseAction(games().game!, 0))
    network.flush()
    return bob
  }

  it('the host saves the running game and reopens it after a crash; the guest finds it again', async () => {
    const bob = await hostedGame()
    const saved = loadHostedGame()
    expect(saved).toMatchObject({ roomCode: 'abcdefghjk', botSeats: [] })
    expect(saved!.game).toEqual(games().game)
    expect(saved!.seats[1]).toMatchObject({ kind: 'guest', userId: 'dev-bob', peerId: null })

    // The host's page dies: Bob loses the host.
    network.drop(lastPeer())
    network.flush()
    expect(bob.state().status).toBe('hostLost')

    // Reload: fresh stores, the start screen offers the saved game.
    useGameStore.setState(initialGames, true)
    useNetStore.setState({ ...initialNet, hostedSave: loadHostedGame() }, true)
    await net().resumeHosted(fallback)
    network.flush()
    expect(net()).toMatchObject({ role: 'host', roomCode: 'abcdefghjk', hostedSave: null })
    expect(games().game).toEqual(saved!.game)
    expect(games().online).toMatchObject({ role: 'host', localSeats: [0] })
    // Bob greeted the new host and is back in seat 1, playing on.
    expect(bob.state()).toMatchObject({ status: 'playing', you: 1 })
    expect(bob.sendAction(chooseAction(bob.state().game!, 1))).toBe(true)
    network.flush()
    expect(games().game!.currentPlayer).toBe(0)
  })

  it('a finished game leaves nothing to reopen', async () => {
    await hostedGame()
    useGameStore.getState().showOnlineGame({ ...games().game!, phase: 'gameOver' }, games().online!)
    expect(loadHostedGame()).toBeNull()
  })

  it('Quit keeps a running hosted game to reopen later', async () => {
    await hostedGame()
    games().quit()
    expect(net().hostedSave?.roomCode).toBe('abcdefghjk')
    net().discardSaved('hosted')
    expect(loadHostedGame()).toBeNull()
  })

  it('a guest remembers the room to rejoin, and forgets it when leaving on purpose', async () => {
    await net().join('abcdefghjk', 'Bob')
    expect(loadJoinedGame()).toEqual({ roomCode: 'abcdefghjk', name: 'Bob' })
    net().leave()
    expect(loadJoinedGame()).toBeNull()
  })

  it('the bot covers a missing guest until they are back', async () => {
    await hostedGame()
    const bobSeat = net().hostSeats[1]
    if (bobSeat.kind !== 'guest' || !bobSeat.peerId) throw new Error('Bob is not connected')
    network.drop(bobSeat.peerId) // Bob's connection dies
    network.flush()
    expect(net().hostSeats[1]).toMatchObject({ kind: 'guest', peerId: null })

    net().setBotSeat(1, true)
    expect(games().online?.botSeats).toEqual([1])
    expect(loadHostedGame()?.botSeats).toEqual([1])

    const back = remoteGuest('dev-bob', 'Bob') // same device, new connection
    expect(back.state()).toMatchObject({ status: 'playing', you: 1 })
    expect(net().botSeats).toEqual([])
    expect(games().online?.botSeats).toEqual([])
  })

  it('reconnecting as host keeps the game and the guests', async () => {
    const bob = await hostedGame()
    const game = games().game
    await net().reconnect()
    network.flush()
    expect(games().game).toBe(game)
    expect(net().role).toBe('host')
    expect(bob.state()).toMatchObject({ status: 'playing', you: 1 })
    expect(bob.sendAction(chooseAction(bob.state().game!, 1))).toBe(true)
    network.flush()
    expect(games().game!.currentPlayer).toBe(0)
  })

  it('reconnecting as guest keeps the game on screen and gets it back from the host', async () => {
    const { createHostSession } = await import('../net/host')
    const { createGame } = await import('../game/setup')
    let game: ReturnType<typeof createGame> | null = null
    const host = createHostSession({
      transport: network.join('dev-host'),
      seats: [{ kind: 'host', name: 'Hana' }],
      getGame: () => game,
      apply: () => null,
    })
    await net().join('abcdefghjk', 'Bob')
    network.flush()
    host.removeOpenSeats()
    game = createGame(1, host.playerConfigs()!)
    host.sync()
    network.flush()
    const before = games().game
    expect(before).not.toBeNull()

    await net().reconnect()
    expect(games().game).toBe(before) // still on screen while reconnecting
    network.flush()
    expect(net().guest).toMatchObject({ status: 'playing', you: 1 })
  })
})
