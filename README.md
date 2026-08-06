# P2P Messenger

A minimal, self-hosted peer-to-peer messenger with:

- 💬 Text messaging (end-to-end encrypted with ECDH + AES-GCM) — reply, edit, and delete (for you or for everyone), like WhatsApp/Signal
- 🎙️ Audio calls
- 🎥 Video calls
- 🖥️ Screen sharing, with your system/tab audio always included automatically
- 🚪 Create a room (host) or join one any time — you don't need to be online at the same moment
- 🔒 Optional host approval: require the host to accept each person before they join, or let anyone with the link in
- 🔗 One-click "copy invite link" so joining is a single click (name entry only)
- 🔁 Automatic reconnect: a dropped connection (bad wifi, etc.) tries to rejoin the same room instead of kicking anyone out
- ⛔ "End room" closes a room for everyone — the code is immediately free again for anyone to start a new room with
- ⬇️ One-click chat backup as a downloadable `.zip` (upload it wherever you like — Drive, Dropbox, a USB stick)

## How it works

A small signaling server (Node + WebSocket) helps two browsers find each
other, coordinate room creation/joining (including optional host
approval), and help a dropped peer find their way back into the same
room. It swaps WebRTC connection details (SDP/ICE) between the two
browsers. Once the peer-to-peer connection is up, **all chat, audio,
video, and screen share data flows directly between the two browsers**
— the server never sees any of it and stores nothing.

Chat messages get an extra layer of encryption on top of WebRTC's own
transport encryption: each browser generates a fresh ECDH keypair,
they exchange public keys directly over the data channel, derive a
shared AES-256-GCM key, and encrypt every message (including replies
and edits) with it before sending. The signaling server never sees
this key.

## Run it

```bash
npm install
npm start
```

This starts the server on `http://localhost:3000`.

## Creating and joining a room

- **Create a room**: pick (or generate) a room code, choose whether
  anyone with the code/link can join instantly or whether you want to
  approve each person first, and click Create. You'll land in a
  waiting screen with the room code and a "copy invite link" button.
- **Join a room**: enter the room code (or open an invite link, which
  fills it in for you), pick a name, and click Join. If the host
  requires approval, you'll wait until they accept you.
- Unlike a plain video-call link, you don't both need to click at the
  same moment — the host's room stays open waiting for someone to
  join, whenever that happens to be.
- Only 2 people per room. A room only exists in server memory while
  it's active — there's no account system or room directory.

## Reconnecting after a dropped connection

If someone's connection drops (bad wifi, phone lock, etc.), they are
**not** removed from the room. The app automatically tries to
reconnect them — including recovering automatically after a page
reload — before giving up. The other person sees a "waiting to
reconnect" notice instead of being kicked back to the home screen.

- A **guest's** dropped connection is held for about 90 seconds.
- The **host's** dropped connection is held for about 60 seconds —
  see "Ending a room" below for why theirs is shorter and handled
  differently.

If reconnecting fails (grace period expired, or the room was ended),
you're guided back to try joining again.

## Ending a room

Only the host can end a room, and it's their only way to leave —
there's no separate "Leave" button for the host, just "End room" in
the chat screen. This notifies everyone still connected and closes
the room for good — but the room code itself isn't reserved or
blocked afterward. As soon as it ends, that code is immediately free
again for anyone (including the same host) to create a brand new room
with — it just starts a fresh, empty room rather than reopening the
old conversation.

This also happens automatically if the host disappears without
clicking anything — closes the tab, loses power, whatever. The server
can't tell the difference between "the host's tab is gone" and "the
host's internet is just slow" (both look identical: the connection
just drops), so it treats both the same way: it waits about a minute
for the host to reconnect, and if the room is still working normally
by then, nothing happens. If a full minute passes with no host, the
room ends automatically for whoever's left — since only the host can
approve joiners or end the room, there's no good reason to leave it
open indefinitely with no host.

The guest, on the other hand, has a plain **Leave** button — leaving
just disconnects them; the room stays open for the host.

## TURN server (optional — fixes calls that won't connect on some networks)

By default this app only uses public STUN servers, which is enough for most
connections. It fails in one specific situation: **both people are behind
carrier-grade NAT (CGNAT)** — common on mobile data and a growing number of
home ISPs that have run out of IPv4 addresses — with no public IPv6 either.
CGNAT boxes are usually "symmetric" NATs, and two symmetric NATs can't
hole-punch each other no matter how many times it retries. If that's your
situation, connections (including chat, since it rides the same WebRTC
data channel) will simply never establish.

The fix is a TURN server: both browsers connect *outward* to it (always
possible), and it relays the still end-to-end-encrypted traffic between them
when a direct route isn't possible. This is entirely optional — nothing
changes if you skip it.

### 1. Run coturn

Easiest via Docker, on any small VPS with a public IP:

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

(Or `apt install coturn` and put the equivalent lines in
`/etc/turnserver.conf` — either way, `use-auth-secret` +
`static-auth-secret` are the important bits; this app generates short-lived
credentials against that same secret instead of a fixed username/password.)

Open these ports in your firewall/security group: `3478` (UDP+TCP),
`5349` (UDP+TCP, only if using TLS), and the **whole relay range**
`49152-65535/UDP` — this last one is the one people usually forget, and
without it coturn can't actually relay any media.

For TLS (`turns:`), point coturn at a real cert (e.g. via certbot) — not
required, but some restrictive networks only allow TURN-over-TLS on port
443/5349.

### 2. Point this app at it

Set these environment variables wherever you run `npm start`:

```bash
TURN_URLS="turn:your-server-ip:3478,turns:your-server-ip:5349"
TURN_SECRET="CHANGE_ME_TO_A_LONG_RANDOM_STRING"   # same value as static-auth-secret above
```

That's it — the server mints a fresh, time-limited TURN credential
(6-hour expiry by default, override with `TURN_CRED_TTL_SECONDS`) every
time a browser loads the page, and WebRTC automatically falls back to it
only when a direct P2P route can't be found. Leave `TURN_SECRET` unset and
the app behaves exactly as before (STUN-only).

## Using it across two different networks

`localhost:3000` only works for testing on one machine. To actually
use this between two different people:

1. Deploy this project (as-is) to any small Node hosting service —
   e.g. Render, Railway, Fly.io, a $5 VPS, etc. It's a plain
   Express + `ws` app, so most Node hosts work out of the box.
2. One person creates a room and shares the invite link or code with
   the other, who joins using the deployed URL.
3. Note: WebRTC needs to punch through NAT. The public Google STUN
   servers (already configured) handle most home networks fine. If
   one of you is behind a strict corporate/hotel firewall, the P2P
   connection may fail to establish — that's a general WebRTC
   limitation, not specific to this app. Adding a TURN server (e.g.
   from a provider like Twilio or Metered) would fix that, but isn't
   included here to keep things simple and free.

## Calls & screen sharing

- Either person can end a call (audio, video, or screen share) at any
  time — hanging up notifies the other side and closes their call UI
  too.
- Screen sharing always requests your system/tab audio alongside the
  video, so what's playing on your screen is heard by the other
  person automatically — no separate toggle needed. Your microphone
  is completely unaffected by this. Whether system audio is actually
  available depends on your OS/browser (e.g. sharing a Chrome tab
  usually includes its audio; sharing an entire screen on macOS often
  doesn't provide system audio at the OS level — that's a platform
  limitation, not something this app can work around).
- On phones, a call opens as a small draggable popup (like WhatsApp/
  Signal) instead of taking over the whole screen. Tap it to go
  full-screen; tap the ⛶/⬆️ button again to shrink it back down.
- On phones, a 🔄 button in the call controls switches between the front
  and rear camera mid-call — the other person's view updates in place,
  and your microphone isn't affected. It's hidden while screen sharing
  (there's no camera feed to switch then) and on desktop, where it
  doesn't apply.
- Screen sharing requires a desktop browser — most mobile browsers
  don't expose the API a webpage needs to capture the screen.

## Messages: reply, edit, delete

Hover a message (or tap it on touch devices) to see reply/edit/delete
icons. Replies show a quoted preview you can tap to jump to the
original. Edits show an "edited" tag. Deleting your own message offers
"delete for everyone" (removes it from both screens) or "delete for
me" (only your view); deleting a message you received only removes it
from your own view.

## Notes & limitations (by design, per your spec)

- Only 2 people per room.
- No offline message delivery, and no message history across a full
  page reload — this is intentionally pure P2P with nothing stored on
  a server. (A dropped *connection* does auto-reconnect; a closed tab
  starts a fresh chat view when you come back, even though the room
  itself is still there to rejoin.)
- No server-side chat storage — backups are local `.zip` downloads only.
- No TURN server *required* — works great on most home networks. If
  both people are behind CGNAT (common on mobile data) or a very
  restrictive corporate network, see "TURN server" above to add your
  own self-hosted coturn as a fallback.
