# Multiplayer — online play by link

> Status: **all six steps done** on the `multiplayer` branch. Still open: playing on real
> devices across different networks (see "Acceptance criteria").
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

1. **Host:** the start screen has a **🌐 Play online** section. **Host an online game** opens a
   room and shows the lobby, with the host (named after the line-up's first player).
2. **Invite:** the lobby shows the **code** large (`k3j9x-2m7qa`, **Copy code**) and the
   **link** (**Copy link**, plus **Share** where the Web Share API exists; the shared text
   includes the code too).
3. **Guest, by link:** opening `https://<site>/#join=<code>` shows the **Join** screen: name
   (prefilled with the last name used, `birdhouse.onlineName`), **Join**.
4. **Guest, by code:** the installed app (PWA) has no address bar, and a link opens in the
   browser rather than the app, so the start screen's **Play online** section has a code box.
   It accepts the code in any case, with or without the dash or spaces, or a whole pasted
   link (`parseRoomCode`); a **Paste** button reads the clipboard where the browser allows
   it. **Join** goes to the same Join screen.
5. **Lobby:** every friend who joins gets a seat of their own, added as they arrive, up to 4
   players in all (bots and local players count). Only a fifth is refused as `full`. Guests
   see "Looking for the host…" → "Waiting for the host to start…". The host can rename its own
   seats, add a bot or another player on this device (hot-seat), remove those, and remove
   (kick) a guest. **Start** needs at least one guest; a seat still waiting is dropped
   (`removeOpenSeats`), and guests behind it learn their new seat from the lobby message.
6. **Game:** everyone sees the normal game screen, each with their own hand. While a bot or a
   player on another device moves, the "*name* is thinking…" cover shows (the bot overlay).
   The sidebar's status card shows hosting/online, "Sending your move…", a rejected move's
   reason, a lost host, and (host) disconnected guests with **Free the seat**.
7. **End:** the score screen shows on every device. Only the host has **Play again**, which
   keeps the room and the seats; guests follow into the new game.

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
  open seat; in the lobby, if none is open and there are fewer than 4 seats, a new seat is
  added for it. Otherwise it is refused (`full` in the lobby, `started` during the game).
- In the lobby, a guest who leaves (`bye`) or is kicked loses the seat (it is removed, not
  opened); during the game the seat stays, disconnected or open for someone else.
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

- **`gameStore.online: OnlineGame | null`**: `{ role, localSeats, send?, leave }`, set by the
  net store. `localSeats` are the seats this device plays (host: its `host` and `local`
  seats; guest: its own).
- **`isLocalHuman` / `viewedPlayer` / `needsHandoff`** (`draft.ts`) take `localSeats`
  (`null` = every human, a local game). Other devices' humans count like bots: no handoff
  cover for them, the "is thinking" cover while they move, and `interactive` only on this
  device's turns.
- **`dispatch`**: offline or host → as before. Guest → `online.send(action)`; the draft stays
  until the host's next `state` arrives (`showOnlineGame` resets it), a `rejected` keeps it
  and the status card shows why.
- **`showOnlineGame(game, online)`** (guest) puts the host's view on screen and records the
  winners when it turns to game over; **`endOnline()`** clears an online game without the
  Quit hook (the host ended it). **`quit`** calls `online.leave()`.
- **Saving:** online games are never written to `birdhouse.savedGame` (and
  `saveWhenLeaving` skips them), so Continue never offers one as a local game. The net store
  saves them separately instead (see "Disconnects and resuming").
- **Bot turns** (`App.tsx`) run only offline or on the host, for bot players and for
  `online.botSeats` (missing guests the host's bot covers; `updateOnline` changes them).
- **Leaderboard:** every device records the human winners at game over.
- **Tutorial:** off for online games for now.
- **`netStore`** (`src/store/netStore.ts`): `role`, `roomCode`, `pendingJoin` (from a
  `#join=` link or a typed code), `connecting` / `failed`, `hostSeats` (host), `guest`
  (`GuestState`); actions `host`, `join`, `openJoin`, lobby edits, `start`, `leave`.
  The host session subscribes to the game store and `sync()`s on every game change; a
  guest's moves arrive through `validateAction` + the store's `dispatch`, like the host's own.
  `setConnector` lets tests use the memory network instead of Trystero.

## Disconnects and resuming

| Situation | What happens |
| --- | --- |
| Guest drops (tab closed, network) | Their seat shows "Disconnected" and the game waits on their turn. The host's status card offers **Let the bot play** (the host's bot plays that seat's turns until someone is back in it, then stops by itself) and **Free the seat** (anyone with the link or code can take it over, keeping the player's name and cards). They come back with the link, the code, or **Rejoin** and get their seat back (`userId`). |
| Guest reloads | The start screen's **Online game you joined** card (`birdhouse.joinedGame`: room + name) → **Rejoin**. With a `#join=` link still in the address bar, the join screen opens directly. |
| Host drops or reloads | Guests see "The host disconnected. Waiting…". The host's game is saved after every change (`birdhouse.hostedGame`: room, seats, bot seats, full game; `src/net/onlineSave.ts`); the start screen's **Online game you host** card → **Continue** reopens the same room, and guests find it again by themselves (they greet every new peer). Checked over real Trystero: guest back within ~1 s. |
| Host quits on purpose | Guests get `closed` (and forget the room). The host keeps the save and can still **Continue**; guests then join again with the code and get their seats back. |
| Phone sleeps / app switched | After ≥ 10 s in the background (`WAKE_RECONNECT_MS`), or if the host was lost, coming back drops the connection and opens a new one (`reconnectOnWake`, from `main.tsx`). The game stays on screen meanwhile. A **Reconnect** button in the status card does the same by hand. |
| Can't connect at all | After 20 s without the host the join screen explains that some networks block direct connections. |
| Different app versions | `hello` carries the protocol and save versions; a mismatch is refused with "Reload the page to update". The online saves carry both versions too and are dropped when either changes. |

## UI and text

- Components: `OnlinePlay` (start screen section: host, code box, Paste), `OnlineLobby`
  (host), `JoinScreen` (guest: name, searching, lobby, refused / closed), `OnlineScreen`
  (their shared card layout), `OnlineSeatRow`, `OnlineStatus` (game sidebar). `App` picks
  the lobby when hosting without a game, the Join screen for a guest or a pending invite.
- All text under `online.*` in both dictionaries, including every status and refusal
  reason, plus `error.notYourTurn` / `error.staleMove`. Still to do: a "Playing online"
  section in the Rules dialog.
- Debug logging: hosting, joining and leaving go through `gameLog` with an `Online:` prefix.

### Message inspector (dev only)

`DevMultiplayerDebug.tsx` shows every message of the session, for debugging. Like the card
gallery (`DevCardGallery`) it is mounted from `main.tsx` and lazy-loaded, behind the
`VITE_MULTIPLAYER_DEBUG` env flag (set it in `.env.development.local`, not `.env` or `.env.local`,
which also applies to `npm run build`).

- An "📡 Net · *n*" button (top-left, next to "🃏 Cards") opens a panel. It shows while
  hosting or joined (or while a record is left). It only watches: hosting and joining are on
  the start screen. (The proof of concept's Host / Ping / test-message controls are gone.)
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
3. ✅ **Lobby:** Play online section, invite link and code, Join screen, seats, Start.
4. ✅ **In game:** guest `dispatch`, `turnView` / handoff / bot changes, waiting and sending
   states. Checked end to end over real Trystero (two Chromium contexts, 2026-12-03): host,
   join by typed code, start, a move each way.
5. ✅ **Resilience:** host resume, guest rejoin, reconnect on wake and by hand, bot covers a
   missing guest, version refusal. Host reload + guest reload checked over real Trystero.
6. ✅ **Polish:** "Playing online" section in the Rules dialog (`rules.online.*`), the tutorial
   online (each device's own switch: the host's when starting, a guest's when the game first
   shows; resumed games skip it), debug log lines (guest status changes, rejected moves, host
   seat changes, bot seats), `AGENTS.md`, bundle check (below).

## Acceptance criteria

- [ ] A game with the host and two guests on separate devices plays to the score screen.
      Covered by the full simulated online game (host, two guests, a bot; memory transport) and
      by host + 1–3 guests over real Trystero in separate browser contexts on one machine.
      **Still to do by hand:** real phones on different networks (Wi-Fi ↔ mobile data), and a
      phone that sleeps mid-game.
- [x] Guests never receive another player's hand or the deck order: `viewFor` tests, and a
      `state` payload read in the guest's message inspector (other hand `?`, deck all `?`,
      `rngState` 0).
- [x] A guest who reloads mid-game rejoins their seat; a host who reloads resumes the room
      (over real Trystero; the guest is back within ~1 s of the host's Continue).
- [x] Solo, vs-computer and hot-seat games behave as before (all earlier tests unchanged) and
      never load Trystero (a solo game in the browser: 0 Trystero requests). Bundle: Trystero
      is the lazy `transport-*.js` (54 kB gzipped); `vendor-*.js` is the same size as before
      multiplayer.
- [x] `npm run test`, `npm run build` and `npm run lint` pass.

## Open questions

- Is the public Nostr signaling fast and reliable enough? Fine so far (handshake ~1 s); needs
  the real-network test above. If it isn't, try Trystero's torrent or MQTT strategy (one import).
- Should a guest be allowed to leave a running game for good, turning their seat into a bot
  automatically? (Today the host decides: Let the bot play / Free the seat.)
- Should the host get a turn timer for absent players, or is "Let the bot play" enough?
- Should Quit as host keep the guests waiting (like a crash) instead of ending the session, so
  they come back without the code when the host continues?
- Users without TURN-capable networks can't play together; a TURN server would fix that but is
  a server of our own.
