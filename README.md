# P2P Messenger

A minimal, self-hosted peer-to-peer messenger with:

- 💬 Text messaging (end-to-end encrypted with ECDH + AES-GCM)
- 🎙️ Audio calls
- 🎥 Video calls
- 🖥️ Screen sharing
- ⬇️ One-click chat backup as a downloadable `.zip` (upload it wherever you like — Drive, Dropbox, a USB stick)
- 🟢 Works only when both people are online at the same time — there is no server storage or message queue

## How it works

A tiny signaling server (Node + WebSocket) only helps two browsers find
each other and swap WebRTC connection details (SDP/ICE). Once the
peer-to-peer connection is up, **all chat, audio, video, and screen
share data flows directly between the two browsers** — the server
never sees any of it and stores nothing.

Chat messages get an extra layer of encryption on top of WebRTC's own
transport encryption: each browser generates a fresh ECDH keypair,
they exchange public keys directly over the data channel, derive a
shared AES-256-GCM key, and encrypt every message with it before
sending. The signaling server never sees this key.

Because it's pure peer-to-peer, if either person closes the tab or
loses their connection, the session ends — messages aren't stored or
relayed while someone is offline.

## Run it

```bash
npm install
npm start
```

This starts the server on `http://localhost:3000`.

Both people need to open that URL in a browser (on the same machine
for testing, or you'll need to deploy the server somewhere reachable
by both — see below — for two different machines/networks), enter the
**same room code**, and click Connect.

## Using it across two different networks

`localhost:3000` only works for testing on one machine. To actually
use this between two different people:

1. Deploy this project (as-is) to any small Node hosting service —
   e.g. Render, Railway, Fly.io, a $5 VPS, etc. It's a plain
   Express + `ws` app, so most Node hosts work out of the box.
2. Both people open the deployed URL and use the same room code.
3. Note: WebRTC needs to punch through NAT. The public Google STUN
   servers (already configured) handle most home networks fine. If
   one of you is behind a strict corporate/hotel firewall, the P2P
   connection may fail to establish — that's a general WebRTC
   limitation, not specific to this app. Adding a TURN server (e.g.
   from a provider like Twilio or Metered) would fix that, but isn't
   included here to keep things simple and free.

## Calls

- Either person can end a call (audio, video, or screen share) at any
  time — hanging up notifies the other side and closes their call UI
  too.
- On phones, a call opens as a small draggable popup (like WhatsApp/
  Signal) instead of taking over the whole screen. Tap it to go
  full-screen; tap the ⛶/⬆️ button again to shrink it back down so
  you can keep chatting while the call continues.
- Screen sharing requires a desktop browser — most mobile browsers
  don't expose the API a webpage needs to capture the screen. The
  button is disabled automatically on unsupported browsers.

## Notes & limitations (by design, per your spec)

- Only 2 people per room.
- No offline message delivery — this is intentionally pure P2P.
- No server-side chat storage — backups are local `.zip` downloads only.
- No TURN server included — works great on most home networks, may
  fail on very restrictive corporate networks (add your own TURN
  server to `ICE_SERVERS` in `public/client.js` if needed).
# p2p-messenger
# p2p-messenger
