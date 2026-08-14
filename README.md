# Troxengy

An all-in-one collaboration room — chat, calls, screen share, file
transfer, voice messages, a shared whiteboard, and more, all in the same
place. No signup, no login, no workspace to configure: open the app,
create a room, share the link, and start. Not every conversation needs a
permanent account behind it — the room exists only while it's open, and
when it ends there's nothing left to manage.

It's also peer-to-peer and end-to-end encrypted. One link gets everyone
in — up to 5 people, talking directly to each other over an encrypted
mesh, on the same Wi-Fi or across the world. Once the connection is up,
the server never sees a single message, file, call, or keystroke; its only
job is helping browsers find each other.

<!--
  Screenshots go here. Suggested set (drop images into docs/screenshots/
  and update the paths below):
    docs/screenshots/home.png        — landing screen
    docs/screenshots/chat-roster.png — main chat with the roster panel open
    docs/screenshots/call.png        — a video call or the group audio call bar
    docs/screenshots/pad.png         — the collaborative code pad / whiteboard
    docs/screenshots/qr-invite.png   — the lobby's QR code invite

  ![Home screen](docs/screenshots/home.png)
  ![Chat with roster](docs/screenshots/chat-roster.png)
  ![Call in progress](docs/screenshots/call.png)
  ![Collaborative pad](docs/screenshots/pad.png)
-->

## Contents

- [Features](#features)
- [Room modes](#room-modes)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [Creating and joining a room](#creating-and-joining-a-room)
- [Calls and screen sharing](#calls-and-screen-sharing)
- [Collaborative pad and whiteboard](#collaborative-pad-and-whiteboard)
- [File transfer](#file-transfer)
- [Connection method and the mesh](#connection-method-and-the-mesh)
- [Reconnecting and ending a room](#reconnecting-and-ending-a-room)
- [TURN server (optional)](#turn-server-optional)
- [Configuration reference](#configuration-reference)
- [Deploying](#deploying)
- [Limitations](#limitations)

## Features

**Messaging**
- End-to-end encrypted text chat (ECDH key exchange + AES-256-GCM), on top
  of WebRTC's own transport encryption
- A short numeric safety code, derived from both sides' keys, lets you
  verify out-of-band (voice, in person, another app) that no one — not
  even a compromised signaling server — is sitting in the middle
- Reply, edit, and delete (for yourself, or for everyone)
- Emoji reactions, with a desktop hover toolbar and a mobile long-press menu
- Typing, recording, and screen-sharing indicators, peer-to-peer
- Voice notes, with automatic codec fallback across browsers
- Local `.zip` chat backup — nothing is ever stored server-side

**Rooms, up to 5 people**
- Full mesh: everyone holds a direct encrypted connection to everyone else
  — no relay-through-host, no single point of failure
- High-entropy, cryptographically-generated room codes, plus rate limiting
  on room creation, joins, and connections to resist guessing/abuse
- One-click invite link, or a QR code for scanning it in directly
- Optional host approval, or let anyone with the link join instantly
- Display names are letters-only and must be unique within a room
- A live roster panel shows who's in the room and their connection state

**Calls and sharing**
- 1:1 audio and video calls
- Group audio and video calls (up to 5 people): ring everyone currently in
  the room, each person accepts or declines individually, full mesh
  audio/video between everyone who joins
- Screen sharing with system/tab audio included automatically
- Draw or point directly on a shared screen, live, for both sides to see

**Collaboration**
- A shared code/text pad with live, conflict-free co-editing (CRDT), plus a
  whiteboard tab for freehand drawing — both fully sync to anyone who joins
  late or reconnects, not just from that point forward

**Reliability**
- Automatic reconnect after a dropped connection or a page reload
- Optional self-hosted TURN relay fallback, with visible consent from
  both sides before switching over — never silent
- Clear connection-method indicator: local network, direct internet, mesh,
  or backup relay

## Room modes

A room isn't locked into being just a chat window. Switch its mode at any
point and the conversation, connections, and shared pad all carry over —
nothing resets:

- **Chat** — a fast, private thread with reliable file transfer and voice
  messages built in.
- **Meet** — face-to-face group video, with direct screen sharing,
  active-speaker focus, hand-raise, reactions, polls/Q&A, and breakout
  rooms.
- **Work** — a shared whiteboard and live code pad that sync instantly,
  a task list, chat, and a voice huddle, all in one place.
- **Gaming** — low-friction voice with quick controls, built for a group
  that just wants to play.
- **Study** — quizzes, a timer, and raised hands — a quiet room built for
  focus, together.
- **Watch** — load a video (a direct file URL, or a locally shared file)
  and stay in sync — play, pause, and seek move together in real time.
- **Custom** — start plain and add exactly what the moment needs.

Unread badges on chat, tasks, polls, and Q&A make it easy to tell what
changed while you were looking at something else in the room.

## How it works

A small signaling server (Node + Express + `ws`) helps browsers find each
other and exchange WebRTC connection details — room creation/joining,
optional host approval, and reconnect handling. It never sees chat
content, files, or media. Once connections are established, everyone in
the room is directly peer-to-peer with everyone else:

```
   Alice ─────────────── Bob
     \                   /
      \                 /
       \               /
         \           /
            Carol
```

Every pairwise link is its own independent, encrypted WebRTC connection.
Chat, files, the pad, and calls each ride their own logic on top of that,
but none of it ever touches the server.

On top of WebRTC's built-in transport encryption, chat messages get a
second layer: each browser generates a fresh ECDH keypair per session,
exchanges public keys directly over the data channel with every other
participant, derives a separate AES-256-GCM key per pair, and encrypts
every message, reply, and edit with it before sending. The signaling
server never sees any of these keys.

## Quick start

Requires Node.js 18+.

```bash
npm install
npm start
```

This starts the server on `http://localhost:3000`. Open it in two or more
browser tabs (or share your machine's IP with someone on the same network)
to try it out.

## Creating and joining a room

- **Create a room**: pick or generate a room code, choose whether anyone
  with the code/link can join instantly or whether you want to approve
  each person first, and click Create. You'll land on a screen with the
  room code, an invite link, and a QR code to share.
- **Join a room**: enter the room code (or open an invite link, which
  fills it in for you), pick a display name, and click Join. Names are
  letters only and must be unique in that room — you'll be asked to pick
  a different one if it's already taken.
- Unlike a plain video-call link, you don't both need to be online at the
  same moment — the room stays open waiting for people to join.
- Up to 5 people per room. Rooms only exist in server memory while
  active — there's no account system, database, or room directory.

## Calls and screen sharing

- **1:1 calls**: either person can start an audio or video call at any
  time; either side can end it, notifying the other and closing their
  call UI too.
- **Group audio and video calls** (3+ people in the room): starting either
  type of call rings everyone currently connected. Each person
  independently accepts or declines — there's no "host" of the call, and
  audio/video flows directly between every pair of people who've joined,
  mesh-style, up to the 5-person room limit. A responsive grid shows
  everyone's video; mic-mute and camera-off are shown live on each
  person's tile.
- Screen sharing always includes your system/tab audio alongside the
  video, automatically. Requires a desktop browser (most mobile browsers
  don't expose a screen-capture API to the page).
- While someone is sharing their screen, either side can draw or point on
  it live — a lightweight way to give directions or highlight something
  without any remote-control risk.
- On phones, a call opens as a small draggable bubble; tap it to go
  fullscreen. A camera-switch button toggles between front and rear
  cameras mid-call.

## Collaborative pad and whiteboard

A shared panel (the code pad button in the topbar) with two tabs:

- **Code** — a live, shared text area. Everyone's edits merge
  conflict-free using a CRDT (Yjs), so simultaneous typing — even from
  someone who was briefly disconnected — always converges correctly.
- **Draw** — a shared freehand whiteboard, synced the same CRDT way.

Both tabs fully replay their history to anyone who joins the room late or
reconnects, not just new changes going forward — so nobody ever sees a
half-empty pad just because they weren't there when it started.

## File transfer

- Files are streamed in encrypted chunks with backpressure-aware sending —
  memory usage stays flat regardless of file size, and chunk size adapts
  automatically to what each specific connection can handle.
- Small files (≤25MB) sent to the whole room appear as one shared bubble
  with combined progress.
- Larger files are offered individually to each recipient, who can accept
  or decline — no one is forced to receive something they didn't agree to.
- Add files by picking them, dragging them in, or pasting an image
  straight into the chat; anything you send gets a preview first, so
  nothing goes out until you confirm it.
- Transfer progress shows live speed and an ETA, not just a percentage.
- If a large transfer's connection drops mid-flight, it pauses instead of
  failing — resuming automatically (or via a Resume button) from wherever
  it left off once the connection is back, rather than restarting from zero.
- On desktop Chrome/Edge, accepted files can be written straight to disk
  as they arrive, with no practical size limit. Elsewhere, incoming files
  are capped at 500MB (held in memory); in-session media is auto-trimmed
  if the chat's memory footprint passes 500MB, with a warning shown at
  400MB.

## Connection method and the mesh

A badge in the topbar shows how you're currently connected to the room:

| Badge | Meaning |
|---|---|
| **Local network** | Directly connected over the same Wi-Fi/LAN — no internet used |
| **Direct** | Directly connected peer-to-peer over the internet |
| **Backup relay** | A direct route couldn't be established; traffic is relayed (still end-to-end encrypted) |
| **Mesh P2P** | 3+ people in the room, and every connection is local or direct |

Once a 3rd person joins, no single badge can honestly describe every
pairwise connection at once — if even one of them needs the backup relay,
the badge switches to **Backup relay** to flag that, and a system message
tells the room which two people it involves.

## Reconnecting and ending a room

If someone's connection drops (bad Wi-Fi, phone lock, tab reload), they
are **not** removed from the room — the app tries to reconnect them
automatically, including recovering after a full page reload, within a
short grace period before giving up. Everyone else sees a brief
"reconnecting" notice instead of a "peer left" message.

- The host's only way to leave is **End room**, which closes it for
  everyone (also triggered automatically if the host disappears without
  clicking anything and doesn't come back within the grace period).
- Everyone else has a plain **Leave** button — the room stays open for
  whoever's left.
- Ending a room doesn't reserve its code — it's immediately free for
  anyone (including the same host) to start a fresh room with.

## TURN server (optional)

By default this app only uses public STUN servers, which is enough for
most connections. It falls short in one specific situation: **two people
both behind carrier-grade NAT (CGNAT)** — common on mobile data and some
home ISPs — with no public IPv6 either. A TURN server fixes this by
relaying the still end-to-end-encrypted traffic when a direct route isn't
possible. This is entirely optional.

### 1. Run coturn

```bash
docker run -d --name coturn --network host \
  -e TURNSERVER_ENABLED=1 \
  coturn/coturn \
  --listening-port=3478 --tls-listening-port=5349 \
  --min-port=49152 --max-port=65535 \
  --fingerprint \
  --use-auth-secret \
  --static-auth-secret=CHANGE_ME_TO_A_LONG_RANDOM_STRING \
  --realm=your-server-ip-or-domain
```

Open these ports in your firewall/security group: `3478` (UDP+TCP),
`5349` (UDP+TCP, only if using TLS), and the **whole relay range**
`49152-65535/UDP` — coturn can't relay any media without it.

### 2. Point this app at it

```bash
TURN_URLS="turn:your-server-ip:3478,turns:your-server-ip:5349"
TURN_SECRET="CHANGE_ME_TO_A_LONG_RANDOM_STRING"   # same value as static-auth-secret above
```

The server mints a fresh, short-lived TURN credential every time a
browser loads the page. Leave `TURN_SECRET` unset and the app behaves
exactly as before (STUN-only, no relay fallback offered).

## Configuration reference

Environment variables, all optional:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP/WebSocket listen port |
| `TURN_URLS` | *(unset)* | Comma-separated TURN server URLs |
| `TURN_SECRET` | *(unset)* | Shared secret for minting TURN credentials (must match coturn's `static-auth-secret`) |
| `TURN_CRED_TTL_SECONDS` | `21600` (6h) | How long each minted TURN credential stays valid |
| `RECONNECT_GRACE_MS` | `30000` | How long a guest's dropped connection is held open for reconnect |
| `HOST_RECONNECT_GRACE_MS` | `30000` | Same, for the host — the room auto-ends if they don't return in time |

## Deploying

This is a plain Express + `ws` app — most Node hosts work out of the box
(a small VPS, Render, Railway, Fly.io, etc.).

1. Copy `server.js` and everything in `public/` to your server.
2. `npm install` (only needed the first time, or after a dependency
   change — check `package.json`).
3. Start/restart the process (however you manage it — `pm2`, `systemd`,
   plain `node server.js`, etc.).

`index.html` is served with `Cache-Control: no-cache`, and every other
asset it loads carries a version query string that changes on every
deploy — so a normal page refresh always picks up the latest version,
with no hard-refresh or cache-clearing needed for anyone already using
the site.

## Limitations

- Up to 5 people per room — a genuine full mesh gets expensive fast
  beyond that (every person holds a direct connection to every other
  person).
- Screen sharing stays 1:1 only; audio and video calls both support the
  full mesh (up to 5 people).
- No offline message delivery and no message history across a full page
  reload — this is intentionally pure P2P with nothing stored server-side.
  (A dropped *connection* auto-reconnects; a closed tab starts a fresh
  chat view when you come back, even though the room itself is still
  there to rejoin.)
- Screen sharing requires a desktop browser.
- No TURN server is required by default — only needed if both people are
  behind restrictive/CGNAT networks; see [TURN server](#turn-server-optional) above.
