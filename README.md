# Archived Historia

A SpellTable-style webcam view for **Grand Archive**. Click a card on the live camera and it is identified. Its art, stats and rules text appear in the sidebar, and you can click a keyword in the text to see its definition. Capture the window in OBS and stream it to Discord.

The app opens on a menu with two modes:
- **Stream** (for Discord / OBS): your own camera, as in v1 (git tag `discord-v1`).
- **Multiplayer**: two players over the internet with both cameras, voice, text chat, a shared life counter and turns. See [Multiplayer](#multiplayer).

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
```

- Browsers allow camera access on `localhost` without HTTPS.
- To try the app without a webcam, open http://localhost:5173/?testtable. That gives a fake table with real card images. To choose the cards, add edition ids: `?testtable=gx83sfhvfi,2zw7a98f7b`.

## Desktop app (Windows / Linux)
The same app also runs as an Electron desktop app. It's a window with no browser bars, it keeps rendering while covered so OBS capture doesn't freeze, and it doesn't need a browser at all.

```sh
npm run app:dev          # Vite with hot reload, inside the desktop window
npm run app:start        # build, then run the built app
npm run dist:win         # Windows installer  → release/Archived-Historia-Setup-<version>.exe
npm run dist:linux       # AppImage + .deb     → release/Archived-Historia-<version>.AppImage / .deb  (Linux only)
```

Flags (for the dev scripts, put them after `--`, e.g. `npm run app:dev -- --testtable`; the installed exe takes them directly):
- `--1080p` sizes the window to exactly 1920×1080 and locks it, for OBS.
- `--testtable[=ids]` uses the fake table instead of a webcam.

Keys in the window: `F11` fullscreen, `Ctrl+R` reload, `Ctrl+Shift+I` dev tools.

Notes:
- The built page is served from `app://archived-historia/`. Settings and life totals are stored per origin, so the desktop app and the browser version keep separate settings.
- The only permission granted is camera/microphone; links open in your normal browser.
- **Updates:** the installed app checks this repo's GitHub releases each time it starts. A newer version downloads in the background, and the home screen and lobby offer *Restart to update* (otherwise it installs when you quit). To release one: bump `"version"` in `package.json`, write the notes in `release-notes/v<version>.md`, then run `npm run release:win`. It builds the installer and publishes it with `gh` as release `v<version>`. Publishing the release starts the **Linux release** GitHub Actions workflow (`.github/workflows/linux-release.yml`), which builds the AppImage and .deb on Ubuntu and attaches them, with `latest-linux.yml`, a few minutes later. Installed AppImages update themselves like the Windows app; the .deb updates by installing the new one.
- The installer isn't code-signed yet, so Windows SmartScreen will warn on first run ("More info → Run anyway"). There's no custom icon yet either.

### Controls
| | |
|---|---|
| Click a card | identify it and show it in the sidebar |
| Click a highlighted keyword | show its definition |
| **Search cards** button, `/` or `Ctrl+F` | look a card up by name when a scan can't identify it; type, then click a result or use `↑`/`↓` and `Enter` (`Esc` closes) |
| Camera button (sidebar, top) | choose the camera; the choice is remembered |
| `H` or the gear button | settings: camera, resolution, mirror, outline, sidebar side, players |
| `Esc` | close the keyword popup, or clear the shown card |
| `Q` / `A` | left player: +1 / −1 damage (`Shift` for 5) |
| `P` / `L` | right player: +1 / −1 damage (`Shift` for 5) |
| Click / right-click a damage number | +1 / −1 damage |

If a match isn't certain, a **"Not it? Did you mean…"** row lets you pick the right card with one click. The strip at the bottom of the sidebar reopens the last 8 cards.

### Life counter
A gold-edged band across the top of the table view counts each player's **damage up from 0**. Under the counts, each player's bar grows from the centre out toward their edge of the screen, and it reaches the edge when their damage equals their champion's life. There is one notch per point of life. **Each player's life total comes from their champion.** Click a player's name in the band (or use settings) to pick a champion from the list, or scan a champion card and press **Set as champion for Player 1 / Player 2** under it. The life value is the champion's from the GA API card data, and the band shows the champion's name and level. Damage is kept when you switch champion, so levelling up mid-game just raises the total. In settings (`H`) you can set names, override a life total by hand, swap which side is green and which is red, start a new game, or hide the band. The counts are saved, so reloading the page mid-stream doesn't lose them.

### Camera
The camera button at the top of the sidebar lists your cameras. With no camera chosen, the app takes the first *real* camera and skips virtual ones such as OBS Virtual Camera (that one shows OBS's own output, so the stream would feed back into itself). Plugging a webcam in while the app is on a virtual camera, or none, switches to it automatically. You can still pick a virtual camera by hand.

### Virtual tabletop (no camera)
No webcam? Open the camera menu and choose **Virtual tabletop**. You play on an on-screen board laid out like Grand Archive's play area: the main deck, graveyard and banishment on the left, the material deck on the right, memory along your edge, and the field in between.

- **Decks:** open the deck menu (top right) and paste a deck list: Omnidex text from shoutatyourdecks.com or ga-scanner's "Copy deck list", or any `4 Card Name` lines. You can also open a .txt file. Decks are kept on this PC.
- **Sideboard:** cards under a sideboard heading in the list (`# Sideboard`), and songs in a list without headings, are kept with the deck as its sideboard, off the table.
- **Deck check:** New game, Play and Import first show the deck: the material and main decks on top, the sideboard below. Click a card (or drag it) to move one copy across; Shift-click moves every copy, and right-click reads it. A card from the sideboard goes to the material deck if it's a champion, regalia or mastery, else to the main deck. **Start game** (or Enter) sets the table up, and the deck keeps your swaps for its next game. **Reset to list** puts every card back where the imported list had it.
- **Starting:** shuffles the main deck and puts your level 0 champion on the field face down: press `F` on it to turn it up when the game begins. Nothing is drawn: draw your hand yourself (`7`) when you're ready.
- **Drag** any card: from your hand, the field, memory, the top of a pile, or a pile you're looking through.
- **Select several** field cards: drag a box on the bare field, like on a desktop, or Ctrl+click cards to add them (Ctrl+click a selected card to take it out; Ctrl+box adds to the selection). Drag any selected card and they all move, keeping their places, or drop them together on a pile, your hand or memory. With the pointer on a selected card, `F` and `R` turn the whole selection (all one way) and `B`/`D`/`C` put a counter on each. A plain click on a card, or Escape, ends the selection. One Undo takes back the whole move.
- **Recollect:** the button on the memory box's top-right corner (shown while memory has cards) puts every card in memory back into your hand, for the Recollection phase. One Undo takes it back.
- **Turn phases:** printed along the top of the play area, as on the playmat (Wake Up → Materialize → Recollection → Draw → Main ⇄ 5b. Combat → End).
- **Keys:** `1`–`9` draw that many. With the pointer on a card, `F` flips it and `R` rests it.
- **Right-click a card** (field, hand or memory) for everything you can do to it: flip, rest, counters, reveal, point at it, or put it in your hand, graveyard, banishment, memory, or on the top or bottom of your deck.
- **Counters** on field cards: with the pointer on the card, `B` adds a buff counter, `D` damage and `C` a plain counter; hold Shift to take one off. They show on the card for you and your opponent, and go away when the card leaves the field.
  - **Your own kinds:** right-click the card and press **+ Counter**, then name it (Enlighten, Durability…). Counter kinds you've made are offered again under + Counter on other cards; × takes one off the card.
  - **Colours:** click the dot beside any counter in that menu to colour it.
- **Reveal:** `V` on a card in your hand or memory shows it to your opponent (ringed in gold, and they can click it to read it) until you press `V` again or it moves.
- **Undo:** `Ctrl+Z` undoes your last move and `Ctrl+Y` redoes it (also buttons at the top right), up to 100 moves back.
- **Zoom:** point at a card and a large picture of it appears on the other side of the table.
- **Face down:** press `F` on a card in your hand before you play it. You still see a face-down card, marked "Face down".
- **Piles:** click the material deck, graveyard or banishment to look through it. Point at the main deck for Draw, Glimpse, Shuffle and Search, or double-click it to draw (right-click it for the same menu). **Glimpse** shows the top cards of your deck, as many as you choose: drag them into a new order or to the bottom row, then press Done.
- **Card back:** the official Grand Archive back, or choose any picture as your sleeve in the deck menu.
- Click a card to read it in the sidebar.
- **Make a card:** search for any card (`/`) and press **+ Field** beside it (or Shift+Enter), or **+ Add to my field** under a card you're reading. It goes face up on a free spot of your field: for tokens, or anything an effect creates. In a match your opponent sees it like any other card.

## Streaming with OBS
1. Open the app in its own window with no browser bars: the desktop app started with `--1080p` (e.g. `npm run app:dev -- --1080p`), or
   `chrome --app=http://localhost:5173/?layout=1080p`.
   Both fix the page at 1920×1080.
2. In OBS, add a **Window Capture** source for that window. Don't use a Browser Source: an OBS Browser Source can't easily use the webcam, and you can't click inside it without the "Interact" dialog.
3. Stream through OBS's virtual camera, or share the OBS window, in Discord.

Only one app can use a webcam at a time on most systems, so **don't also add the webcam as a source in OBS**. The app's window already shows it.

## How it works
Card recognition comes from [ga-scanner](../ga-scanner) and runs entirely in the browser, with no server.

1. **Locate** (`src/recog/detect/locate.ts`, run in a Web Worker): OpenCV.js searches windows of increasing size around the click point for card-shaped outlines that contain the point. The whole frame is searched last.
2. **Flatten**: each outline is perspective-warped to a flat 500×700 card from the full-resolution frame.
3. **Match** (`src/recog/match/`): perceptual hashes of the art and the whole card are compared against the index of every printing. That takes about 1 ms. Upside-down cards are handled. The best result across the candidate outlines wins (`recognize.ts`).
4. **Show**: card details come from `public/index/cards-meta-v1.json`. Images are loaded from `api.gatcg.com`.

### Finding the clicked card
Two methods, chosen under **Settings → Card finding**. The sidebar says which one found each card, and how long it took.
- **Classic** (default): edges and outlines around the click, in growing windows (`src/recog/detect/locate.ts`).
- **Black border search** (experimental, `src/recog/detect/borderSearch.ts`):
  - Searches outward from the click in every direction for the card's black border: where the card's frame meets the black, and where the black meets the table.
  - Fits straight lines to what it finds, then keeps four that form a parallelogram around the click: opposite sides parallel, card proportions, and a black band along each side.
  - If it finds nothing, or nothing it can name (some full-art cards have no black border), Classic takes over.

`BENCH=1 npx vitest run borderBench` compares them. It uses webcam-like tables built from real card images (ga-scanner's image cache) under 12 conditions, plus the photos in ga-scanner's `test/fixtures/photos`. Add `DUMP=<folder>` to save each table with both results drawn.

### Card data
`public/index/cards-v1.json` (the match index) and `cards-meta-v1.json` (card details) are copied from ga-scanner, which rebuilds them from the Grand Archive API. To refresh them after new sets:

```sh
npm run sync-data            # copies from ../ga-scanner/public/index
```

### Keyword glossary
`src/data/keywords.json`: most definitions are the **official reminder text** printed on cards. Entries with `"verify": true` are short summaries written for this app, mostly the `On …` triggers, `Banish`/`REST` costs and `Champion Lineage`. Check those against the Comprehensive Rules. To add a keyword, add `{ "term", "text" }`. Add a `"match"` regex for variants such as `"Ranged \\d+"`.

These mechanics are known to be missing because no reminder text was found for them: Kindle, Deluge, Harmonize, Upkeep, Cardistry, Equestrian, Balance, Elysian Aura, On Premiere.

## Multiplayer
Players meet in the **lobby**. Create a **public** room (give it a name, and it's listed under *Open rooms* for anyone to join) or a **private** one (not listed; share its code, such as `K7QF-M2XD-9PRA`). Each player sees both tables and can click a card on either one to identify it. **Right-click** a spot on either table to point at it: a marker with your name shows on both screens for a few seconds. When you click your opponent's table, their app identifies the card from its own full-resolution camera, so it works even when the video arrives blurry. If no answer comes back in 4 seconds, the received video is used instead.

- **Left rail:** view modes are Focus P1, Focus P2, Both and Turn player (keys `1` to `4`). It also has mic, camera and opponent volume, the room code with the safety words, and Leave.
- **Top:** a shared life counter. Each player picks their own champion, and either player can change either total, as at a real table. The host chooses who goes first. **End turn** (`E`) passes the turn.
- **Sidebar:** the card view, the mic picker and the chat log.
- **Leaving:** if a player leaves or their app crashes, they can rejoin with the same code. The game state comes back from the host.

### Virtual tabletop in a match
A player without a camera chooses **Virtual tabletop** in the camera menu. They play on it in their own tile. Their opponent, and any spectators, receive it as that player's video, drawn the way the opponent should see it: the hand, memory, decks and face-down cards show only the card back (their sleeve). Counters show, and so do cards they reveal.
- When someone clicks a card on that video, the tabletop player's app answers from the game itself rather than reading the picture. The answer is exact, and it never names a face-down or hidden card. Revealed cards in hand or memory can be clicked too.
- Clicking the tabletop player's **graveyard or banishment** lists the whole pile in the sidebar, top card first: click any card in it to read it. A card banished face down shows only as "Face down".
- Pointing (right-click) works on the tabletop both ways.
- On the tabletop the number keys draw cards, so use the left rail to change view.
- `npm run test:tabletop` checks all of this with one player on the tabletop and the other on a fake camera.

### Spectators
When creating a room, the host can tick **Allow spectators** (on by default; up to 4). Games that allow them are listed in the lobby with a **Watch** button, also while the game is on ("Alice vs Bob"). A private room can be watched with its code: type it under *Join with a code* and press **Watch**.
- A spectator connects directly to both players. They see both tables, hear both players, and follow the life totals, turns, chat, rolls and pointers. They join with the game as it stands and the recent chat.
- They can click a card on either table to identify it (the owner's app answers, as for players) and chat. Their messages are marked *watching*.
- They can't change life or turns, roll, point, or send a camera or microphone.
- Players see "N watching" in the turn bar (names on hover, and in the Room menu) and a chat line when someone starts or stops watching.
- Each spectator adds an upload from each player (video is capped at about 1.2 Mbit/s per spectator), and can see both players' IP addresses, as in any direct call.

### Privacy and encryption
- Video, voice, chat and game data go **directly** between the two players over WebRTC. They are always encrypted (DTLS-SRTP).
- The matchmaking server (`server/signal.mjs`) only introduces the players. For a private room it sees a hash of the room code, never the code itself. A public room's code is held by the server so it can hand it to whoever joins from the lobby; the call is still encrypted end to end, and the safety words still show if anyone is in the middle. The connection details it relays are sealed with AES-GCM, using a key derived from the code (PBKDF2). So the server can't read them, and it can't swap them to listen in.
- **Safety words** (Room button): four words made from both connections' encryption fingerprints. If they match on both screens when you read them out, nobody is in the middle.
- In a direct call each player can see the other's IP address, as with any P2P call.

### Try it on one PC
```sh
npm run app:mp-test      # matchmaking server + two app windows with fake tables
npm run test:mp          # the same, driven automatically: ~75 checks (lobby, connect, video, voice, chat, scans, pointing, spectators, turns, rejoin)
```
`npm run app:mp-test -- --real-camera` gives the first window your webcam. `-- --spectator` adds a third window to watch from.

### Playing over the internet
The players need a matchmaking server they can both reach. It only introduces them (see *Privacy* above), so it's tiny. The same room rules (`server/hub.mjs`) run in either of two hosts:

**Cloudflare Workers (recommended, free plan).** One Durable Object holds the lobby and the rooms. There's no machine to look after, no cold start, and the address is `wss://`.
```sh
npx wrangler login          # once
npm run signal:deploy       # → https://archived-historia-signal.<your-subdomain>.workers.dev
```
The relay is then at `wss://archived-historia-signal.<your-subdomain>.workers.dev/ws` (`/health` answers "ok"). `npm run signal:cf-dev` runs the Worker locally on port 8790. Request logs are off (`server/wrangler.toml`).

**Any Node 20+ host.** `cd server && npm install && npm start` (port 8787, `PORT=...`; WebSocket at `/ws`, health at `/health`), or use the Dockerfile in `server/` (for example `fly launch` on Fly.io; the internal port is 8787). Serve it over HTTPS so the address is `wss://`.

Then point the app at it:
- Build with `VITE_SIGNAL_URL=wss://your-server/ws` (`.env.production` holds the hosted address), so everyone gets it by default.
- Or a player enters another address under **Advanced** in the lobby. Only an address that differs from the built-in one is remembered.
- The desktop app also takes `--signal=wss://…/ws` for one run (`npm run app:mp-test -- --signal=…` passes it to its windows).

`VITE_ICE_SERVERS` takes a JSON list of extra STUN/TURN servers, for networks that block direct calls. Google's public STUN is built in.

Limits: 64 KB per message, 60 messages a second and 32 connections per address, 200 public rooms; a room that goes 30 minutes without two players is closed. On a home network you can also run `npm run signal` on one PC and have the other player use `ws://<that PC's IP>:8787/ws` under Advanced.

### Later
- Accounts that save your name, an avatar and so on. `src/profile/profile.ts` is where they plug in; today the name is chosen per game.
- A TURN relay for strict networks. It would also hide IP addresses.

## Tests
```sh
npm test
```
- **Detection and matching unit tests**, ported from ga-scanner.
- **Click-to-locate tests** on a synthetic table.
- **An end-to-end test**: real card images on a 1280×720 table (cards 100–220 px tall, including sideways and upside-down ones). Each is clicked and must be identified. It needs ga-scanner's image cache at `C:/dev/ga-scanner/cache/images` and is skipped without it.
- **Keyword tokenizer tests.**
- **Multiplayer:** room-code crypto, the matchmaking server's room rules and the shared game state. `npm run test:mp` runs the two-window end-to-end check.

## Later
- An AI matcher (DINOv2) as a second check for hard lighting and glare. ga-scanner already has it.
- Reading the exact printing (set line). This needs close-up cards.
- Moving `src/recog` into a package shared with ga-scanner, ahead of the two-player version.
