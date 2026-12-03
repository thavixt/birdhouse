# Multiplayer — online play by link

> Status: **steps 1–2 done** (proof of concept, pure core). Next: step 3, the lobby.
> `AGENTS.md` (Conventions, Players, Project structure) and mark the backlog row done.

## Goal

A player starts a game, sends a link to friends, and they join from their own devices in
the browser. Nothing runs on a server we own: the game stays a static site (and a PWA).

## Approach

- **Transport: [Trystero](https://github.com/dmotz/trystero)**, over WebRTC data channels,
  browser to browser.
- **Signaling** (the one-off handshake two browsers need before they can connect) goes
  through Trystero's **Nostr** strategy: free public relays that we don't run. If Nostr
  relays turn out flaky in practice, switch to the BitTorrent tracker or MQTT strategy;
  that's a one-line import change.
- **STUN:** Trystero's default public STUN servers. **No TURN:** with no server of our own,
  players behind strict NATs (some corporate and mobile networks, roughly 10–20% of
  connections) can't connect. We accept that and show a clear error.
- **The host is the authority.** The player who created the link holds the only full
  `GameState`, runs `reduce`, runs the bots and saves the game. Guests send actions and
  receive their **view** of the state, with hidden information removed.

### Why the engine already suits this

- **Actions are complete commands.** A turn is one small JSON `GameAction`, so the network
  carries no multi-step prompts.
- **`reduce` is pure and deterministic.** The host can validate and apply any guest action
  with the existing engine. `src/game/` needs no changes beyond one pure view function.
- **One entry point changes the game:** the store's `dispatch`. That's where the network
  layer plugs in.

## Scope

**In**

- Hosting a game from the start screen and inviting by link.
- A lobby: guests join with a name, the host fills seats (guests, own humans, bots) and starts.
- Online turns: guests act on their own device; the host applies and broadcasts.
- Hidden information: guests never receive other players' hands, the deck order or the RNG state.
- Disconnects: a dropped guest's seat waits and they can rejoin with the same link.
  The host can reload and resume the hosted game.
- Mixed tables: the host's device can still seat several local humans (hot-seat) and bots.

**Out (for now)**

- Moving the host role to another player (if the host leaves, the game pauses).
- TURN relays / a fallback for players who can't connect.
- Spectators, chat, in-game emotes.
- More than one seat per guest device.
- Public matchmaking or a room browser: you play with people you send a link to.

## User flow

1. **Host:** on the start screen, choose a new mode, **Online with friends**. The line-up shows
   the host's seat plus open seats. Press **Create invite** → a room is created and the
   invite link is shown with a **Copy** button (and the Web Share API's share sheet where
   available).
2. **Guest:** opens `https://<site>/#join=<roomCode>`. The app skips the normal start screen
   and shows a **Join game** screen: name field (prefilled with the last name used), **Join**.
   Status: "Connecting…" → "Waiting for the host to start".
3. **Lobby (host):** guests appear in open seats as they connect. The host can still switch
   any open seat to a bot or a local human, remove seats, and kick a guest. **Start** is
   enabled once every seat is filled (an empty open seat blocks Start; turn it into a bot or
   remove it).
4. **Game:** everyone sees the normal game screen. Each device can interact only on its own
   seats' turns; while someone else acts, a small "Waiting for *name*…" line replaces the
   prompt (like the bot overlay, but without the cover).
5. **End:** the score screen shows on every device. Only the host can start a rematch, which
   keeps the room and the seats.

## Architecture

```
src/game/view.ts       // viewFor(state, seat): hides what that seat may not see (pure)
src/net/
  protocol.ts     // message types, PROTOCOL_VERSION, parse/validate incoming messages (pure)
  host.ts         // host session: seats, hellos, checks + applies guest actions, sends views
  guest.ts        // guest session: hello, lobby/state from the host, sends actions
  transport.ts    // Transport interface + the Trystero adapter (the only file importing trystero)
  memoryTransport.ts // in-memory room with the same interface, for tests (queued, flush())
  roomCode.ts     // random room codes, reading/writing the #join= link
  netLog.ts       // in-memory record of every connection event, for the message inspector
src/store/netStore.ts   // zustand store for the session: role, status, seats, lobby
src/components/DevMultiplayerDebug.tsx  // dev-only message inspector (see "Message inspector")
```

- **`Transport`** is a tiny interface (`send(msg, peerId?)`, `onMessage`, `onPeerJoin`,
  `onPeerLeave`, `leave`); every handler gets a `PeerRef = { peerId, userId }`. The Trystero
  adapter implements it; tests use `createMemoryNetwork()`, which queues every delivery
  until `flush()` and JSON round-trips messages like the real wire. Nothing outside
  `transport.ts` knows Trystero exists.
- **Host and guest sessions know nothing about React or storage.** The host session gets
  `getGame()` and `apply(action) → error | null` (the store's dispatch) and must be told
  `sync()` after every game change; it sends views only when the game object changed. The
  guest session hands each new `GuestState` (`status`, `you`, `seats`, `game`, `move`,
  `pending`, `error`, `refused`) to `onChange`.
- **The game store stays the single source of truth for the game on screen.** On the host
  nothing changes: `dispatch` runs `reduce` as today, and the net layer subscribes to the
  store and sends each guest `viewFor(next, seat)`. On a guest, `dispatch` sends the action
  to the host instead of reducing, and the store's `game` is replaced by every `state`
  message from the host.
- **Session data lives outside `GameState`.** Who sits where (which device owns which seat)
  is in `netStore`, so `GameState`'s shape doesn't change and `SAVE_VERSION` doesn't need a bump.

### Trystero setup

Trystero 0.27 (`src/net/transport.ts`; the plain `trystero` package is the Nostr strategy):

```ts
import { joinRoom } from 'trystero'

const room = joinRoom({ appId: 'birdhouse', password: roomCode }, roomCode)
const channel = room.makeAction<JsonValue>('msg')
channel.send(data, { target: peerId }) // no target: everyone
channel.onMessage((data, { peerId }) => …)
room.onPeerJoin(({ peerId, userId }) => …) // every listener returns an unsubscribe function
room.onPeerLeave(({ peerId, userId }) => …)
room.onError((error) => …)
```

- `password` encrypts the handshake on the public relays, so the room code in the link is
  the only secret.
- **Lazy-load it.** Trystero is only imported when hosting or joining
  (`import('./net/transport')`), and kept out of `assets/vendor-*.js` with the same
  exclusion `vite.config.ts` uses for react-joyride. Solo games never download it.
- **New runtime dependency:** `trystero`. Reason: WebRTC signaling over public relays
  without a backend; writing that ourselves is far more code than the library.

### Room codes and links

- The room code is 10 random characters from `crypto.getRandomValues` (UI code, not game
  randomness, so outside the seeded RNG). It goes in the URL **hash** (`#join=k3j9x2m7qa`),
  which browsers never send to the web server.
- On load, `App` reads `#join=` and opens the Join screen. The hash stays in the URL, so a
  reload rejoins the same room.

### Identity and seats

- **A device is identified by Trystero's `userId`**, not an id of our own. By default it is a
  key pair kept in IndexedDB (Trystero stores it itself, outside `src/persistence.ts`) and
  proven during the handshake: it survives reloads and another peer can't claim it. Peer ids
  change on every connection. Without IndexedDB (some private windows) it only lasts for the
  page load, so such a guest can't reclaim their seat after a reload; the host can
  `release` it for them.
- Two tabs of the same browser share the `userId`, so they count as **one device**: the
  newer tab takes over the seat. To test with two guests on one machine, use a private
  window or a second browser.
- **Seats** (host side, `HostSeat`): `{ kind: 'host' | 'local' | 'bot' | 'open'; name }` or
  `{ kind: 'guest'; name; userId; peerId | null }`, one per player, in player order. Seat 0 is
  the host. `peerId: null` means the guest is disconnected.
- A device the host already knows gets its old seat back. An unknown device takes the first
  open seat; otherwise it is refused (`full` in the lobby, `started` during the game).
- Host controls: `setSeat` / `addSeat` / `removeSeat` (lobby only, never a guest's seat),
  `kick` (seat opens, the device is refused from then on), `release` (opens a disconnected
  guest's seat for another device, also mid-game; the newcomer keeps the player's name).
- Names are fixed once the game starts (they're part of `GameState`). A guest's chosen name
  is cleaned (`cleanName`: trimmed, at most 24 characters, never empty).

## Protocol

All messages go through one Trystero action (`'msg'`) and carry a `t` tag.

```ts
const PROTOCOL_VERSION = 1

type SeatInfo = { kind: SeatKind; name: string; connected: boolean }

type GuestMessage =
  | { t: 'hello'; protocol: number; saveVersion: number; name: string }
  | { t: 'action'; action: GameAction; move: number }
  | { t: 'bye' }

type HostMessage =
  | { t: 'lobby'; seats: SeatInfo[]; you: number } // before the game; `you` = your seat
  | { t: 'state'; state: GameState; move: number; seats: SeatInfo[]; you: number } // your view
  | { t: 'seats'; seats: SeatInfo[] } // during the game: someone left or came back
  | { t: 'refused'; reason: 'full' | 'started' | 'version' | 'kicked' }
  | { t: 'rejected'; error: GameMessage }
  | { t: 'closed' } // host ended the session
```

- **No device id in `hello`:** the host uses the sender's verified `userId`.
- **Finding the host:** a guest doesn't know which peer is the host, so it sends `hello` to
  every peer it meets until one answers. Other guests ignore it. From then on it only accepts
  host messages from that peer; when that peer leaves, the guest shows `hostLost` and greets
  newcomers again, so a returning host is found the same way.
- **No `welcome`:** `lobby` and `state` carry `you`. The host sends `lobby` to each guest
  separately, so after the host removes a seat every guest learns its new index.

- **`move`** counts accepted actions. A guest action carries the `move` it was built on; the
  host rejects actions for an older move, so a double-click or a late message can never
  apply twice.
- **Host checks for every `action`:** the message is well-formed (`parseGuestMessage` /
  `isGameAction`: `reduce` assumes well-formed input), the sender holds
  `state.currentPlayer`'s seat, `move` is current, then `apply` (the engine validates the
  rules). A rejected move gets `rejected` with the reason: `error.notYourTurn`,
  `error.staleMove` or the engine's own error. Malformed messages are ignored.
- **Guest checks for every host message:** `parseHostMessage`; a `state` must pass
  `isGameState(state, { hidden: true })` (the save validator, allowing `HIDDEN_CARD`).
- **Version check:** `hello` carries `PROTOCOL_VERSION` and `SAVE_VERSION`. On a mismatch the
  host replies `refused: 'version'` and the guest sees "Update the app and try again"
  (with the PWA, a reload usually fetches the new version).
- **Bump `PROTOCOL_VERSION`** whenever a message's shape changes, like `SAVE_VERSION`.

## Hidden information — `viewFor(state, seat)`

Pure, in `src/game/view.ts` (it only knows `GameState`). It returns a `GameState` with the same shape, so every component renders it unchanged:

| Field                     | Guest receives                                                    |
| ------------------------- | ----------------------------------------------------------------- |
| Own `hand`                | as is                                                             |
| Other players' `hand`     | same length, every id replaced by `HIDDEN_CARD` (`'?'`)           |
| `deck`                    | same length, all `HIDDEN_CARD` (the UI only shows `deck.length`) |
| `rngState`                | `0`                                                               |
| Everything else           | as is (boards, food, tray, discard, goals, log are public)        |

- When `phase === 'gameOver'` the host sends the full state; nothing is hidden any more.
- The UI already only uses `hand.length` for other players and `deck.length` for the deck,
  so `HIDDEN_CARD` is never looked up. `reduce` and scoring only ever run on the host's full
  state. The bot's `chooseAction` also works on a view (it only reads its own hand and the
  deck's size); the simulated-game test relies on that.
- The log is already safe: draws are logged as counts, never card ids.

## Store changes

- **`dispatch`**: offline or host → today's behaviour. Guest → send `{ t: 'action', action, move }`
  and mark the draft as **sending** (Confirm disabled, "Sending…"). The draft resets when the
  next `state` arrives; a `rejected` message restores it and shows the error.
- **`turnView`**: `interactive` additionally requires that the acting seat belongs to this
  device. Other devices' human seats are treated like bots for display (their turn shows a
  "Waiting for *name*" line).
- **Hot-seat handoff** (`needsHandoff`) only considers this device's human seats. A guest
  device never shows the handoff cover; the host's does only with 2+ local humans.
- **Bot turns** (`App.tsx`) run only when offline or on the host.
- **Saving:** only the host saves the game (`birdhouse.savedGame`, unchanged format) plus the
  session (`birdhouse.hostedGame`: room code, seats, `move`). Guests never save a game; their
  "Continue" is the link.
- **Leaderboard:** every device records the human winners at game over, as in a local game.
- **Tutorial:** per device, as today (a guest's switch on the Join screen).

## Disconnects and resuming

| Situation                   | What happens                                                                                                                                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guest drops (tab closed, network) | Their seat shows "disconnected". If it's their turn the game waits. The host can **hand the seat to a bot** (one click; reversible when they return). They rejoin by opening the link again and get their seat back. |
| Guest reloads               | Same as rejoining: the hash is still in the URL.                                                                                                                                                                        |
| Host drops or reloads       | Guests see "Host disconnected — waiting…" and keep trying. On reload the host's start screen offers **Continue hosted game**, which rejoins the same room; guests reconnect automatically.                              |
| Host quits on purpose       | Guests get `closed` and return to the start screen. The game stays saved on the host as a hosted game.                                                                                                                  |
| Phone sleeps / app switched | WebRTC connections usually die in the background. Treated as a drop; reconnect on `visibilitychange` → visible.                                                                                                          |
| Can't connect at all        | After ~20 s without a host: "Couldn't reach the host. Some networks block direct connections." with Retry.                                                                                                              |

## UI and text

- New components: `OnlineLobby` (host: seats, invite link, Start), `JoinScreen` (guest:
  name, status), `ConnectionBadge` (in the game header: connected / reconnecting / waiting).
- A fourth mode on the start screen, **Online with friends**, next to Solo / Against the
  computer / In person with friends.
- All text in `src/i18n/*.json` under `online.*` (both languages), including every status and
  refusal reason. The Rules dialog gets a short "Playing online" section.
- Debug logging: every message sent and received, peer joins/leaves and reconnects go
  through `gameLog` with an `online ·` prefix.

### Message inspector (dev only)

`DevMultiplayerDebug.tsx` shows every message of the session, for debugging. Like the card
gallery (`DevCardGallery`) it is mounted from `main.tsx` and lazy-loaded, behind the
`VITE_MULTIPLAYER_DEBUG` env flag (set it in `.env.development` or `.env.local`, not `.env`,
which also applies to `npm run build`).

- An "📡 Net" button (top-left, next to "🃏 Cards") opens a panel. During the proof of
  concept the panel also hosts and joins rooms (Host, invite link, Ping, test message), so
  the button always shows; once the real lobby exists it should only show while hosting
  or joined, and the PoC controls go.
- An invite link (`#join=`) opened with the flag on joins straight away and opens the panel.
- One row per message, newest first: time, direction (sent / received), the other device
  (peer and user id), the message tag (`t`), the size in bytes, and the `move` number when
  there is one. Peer joins, leaves and reconnects are rows too.
- A row expands to its whole payload as formatted JSON, with a Copy button.
- One filter box (matches the summary: direction, peer, tag), plus Clear.
- On the host, the `state` rows show exactly what each guest received, so you can check
  `viewFor` there (other hands and the deck must be `'?'`).
- The record comes from the `Transport` wrapper: a dev-only hook sees every message sent
  and received (`connect(code, onEvent)`), so `host.ts` and `guest.ts` don't change. It is
  kept in `src/net/netLog.ts` (a small zustand store), in memory only, never saved, and holds
  at most the last 500 events.
- Its labels are translated under `dev.net.*`, like `DevCardGallery`'s `dev.cards.*`; the
  one-line row summaries are developer text and stay untranslated.

## Tests

- **`viewFor`:** other hands and the deck are hidden with lengths kept; own hand and all
  public fields untouched; `rngState` zeroed; full state at game over; input not mutated.
- **Protocol parsing:** valid messages pass; malformed, unknown `t`, bad actions and wrong
  versions are rejected.
- **Host session** (in-memory `Transport`): seat assignment, rejoin by `userId`, full room,
  kicked device refused; actions from the wrong device, for the wrong turn or with an old
  `move` are rejected; a valid action is applied once and every guest gets its own view.
- **Guest session:** applies `state`, restores the draft on `rejected`, ignores malformed
  messages.
- **A full simulated game** between one host and two guests over the fake transport, driven
  by the bot's `chooseAction`, ends with the same final state as the same game played locally.
- **Manual:** two browsers on one machine; two devices on the same Wi-Fi; one device on mobile
  data; reload host and guest mid-game; phone sleep and wake.

## Proof of concept results

Built: `src/net/roomCode.ts` (codes and links, tested), `src/net/transport.ts` (Trystero
adapter), `src/net/netLog.ts` and the PoC panel in `DevMultiplayerDebug.tsx`.

Tested 2026-12-03 with two separate Chromium contexts (separate storage, like two devices)
on one Windows machine, through the public Nostr relays: **6 of 6** connected, the guest
**1.0–1.6 s** after opening the link (0.7 s after it started joining). Ping round trip
4–6 ms, the test note arrived. The Trystero chunk is lazy (`transport-*.js`, 54 kB gzipped)
and not in `vendor-*.js`.

Not yet tested: two real devices, different networks (home Wi-Fi ↔ mobile data), where NAT
traversal actually matters. Do that by hand before step 3. Dev server note: after installing
a new dependency, a running `npm run dev` may answer its dynamic imports with 504
(outdated optimized deps); restart it.

## Pure core results (step 2)

Built: `src/game/view.ts`, `src/net/protocol.ts`, `host.ts`, `guest.ts`,
`memoryTransport.ts`, with tests in `src/game/__tests__/view.test.ts` and
`src/net/__tests__/` (protocol parsing, lobby, turns, rejections, rejoin, kick and release,
and a full 4-player online game: host, two guests and a bot, which ends with exactly the
state of the same game played locally). Nothing is wired into the store or the UI yet;
the debug panel still runs only the proof-of-concept messages, but it logs and summarises
protocol messages too (tag, action type, `#move`).

## Plan

1. ✅ **Proof of concept.** Install Trystero; two tabs connect through a `#join=` link and
   exchange a message. Measure how long the Nostr handshake takes and how often it fails. If
   it's poor, try the torrent and MQTT strategies before going further.
2. ✅ **Pure core:** `protocol.ts`, `viewFor`, host and guest session logic with the fake
   transport, and their tests. Point `DevMultiplayerDebug` at the real messages (it already
   lists everything the transport sends and receives).
3. **Lobby:** start-screen mode, invite link, Join screen, seats, Start.
4. **In game:** guest `dispatch`, `turnView` / handoff / bot changes, waiting and sending states.
5. **Resilience:** disconnect handling, host resume, reconnect on wake, version refusal.
6. **Polish:** texts in both languages, Rules section, debug logs, `AGENTS.md` update, bundle
   check (Trystero stays out of the main chunks).

## Acceptance criteria

- [ ] A game with the host and two guests on separate devices plays to the score screen.
- [ ] Guests never receive another player's hand or the deck order (checked by test and
      in the browser's devtools).
- [ ] A guest who reloads mid-game rejoins their seat; a host who reloads resumes the room.
- [ ] Solo, vs-computer and hot-seat games behave exactly as before and never load Trystero.
- [ ] `npm run test`, `npm run build` and `npm run lint` pass.

## Open questions

- Is the public Nostr signaling fast and reliable enough? (Answered by step 1.)
- Should a guest be allowed to leave a running game for good, turning their seat into a bot
  automatically?
- Should the host get a turn timer for absent players, or is "hand to a bot" enough?
