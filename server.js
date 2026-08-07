// Minimal signaling server.
//
// IMPORTANT: This server never sees your messages, calls, or encryption keys.
// Its only job is to help two browsers exchange WebRTC connection metadata
// (SDP offers/answers + ICE candidates), coordinate room creation/joining
// (including optional host approval), and help a dropped peer find their
// way back into the same room. Once the peer-to-peer connection is open,
// everything (chat, audio, video, screen share) flows directly between the
// two browsers, encrypted, and this server is no longer involved.

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const crypto = require('crypto');

const app = express();
// index.html itself must never be cached (by the browser or by Cloudflare) —
// it's the one file that references client.js/style.css by name, so if it
// goes stale everyone keeps loading old assets no matter how the ?v= query
// string on those assets is bumped. The versioned assets themselves are
// fine to cache normally since their URL changes on every real update.
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, filePath) => {
    if (path.basename(filePath) === 'index.html') {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
  },
}));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// --- Optional self-hosted TURN (coturn) support ----------------------------
// STUN alone can only establish a direct P2P connection when at least one
// peer is easily reachable (a public IP, or a "friendly" cone NAT). It fails
// when BOTH peers are behind carrier-grade NAT (CGNAT) — very common on
// mobile networks and many modern ISPs that have run out of IPv4 addresses —
// because CGNAT boxes are usually "symmetric" NATs, and two symmetric NATs
// can't hole-punch each other no matter how many times ICE retries.
//
// A TURN server fixes this as a fallback: both browsers just make an
// ordinary outbound connection to it (always possible), and it relays the
// (still end-to-end encrypted) traffic between them when a direct route
// isn't possible. This whole block is optional — leave TURN_SECRET unset
// and the app runs exactly as before, STUN-only.
//
// Credentials use coturn's time-limited "shared secret" scheme (the same
// convention coturn's `use-auth-secret` / REST API expects) instead of a
// fixed username/password baked into the client, so nothing permanent is
// ever exposed in the browser. See README for how to configure coturn to
// match.
const TURN_URLS = (process.env.TURN_URLS || '') // comma-separated, e.g. "turn:turn.example.com:3478,turns:turn.example.com:5349"
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const TURN_SECRET = process.env.TURN_SECRET || '';
const TURN_CRED_TTL_SECONDS = Number(process.env.TURN_CRED_TTL_SECONDS) || 6 * 60 * 60; // 6h

function buildIceServers() {
  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  if (TURN_URLS.length && TURN_SECRET) {
    // username = an expiry timestamp; credential = HMAC-SHA1(secret, username).
    // coturn validates this itself, no shared database/session needed, and
    // the credential naturally stops working after TURN_CRED_TTL_SECONDS.
    const username = `${Math.floor(Date.now() / 1000) + TURN_CRED_TTL_SECONDS}`;
    const credential = crypto.createHmac('sha1', TURN_SECRET).update(username).digest('base64');
    iceServers.push({ urls: TURN_URLS, username, credential });
  }
  return iceServers;
}

// Client fetches this once at startup to build its RTCPeerConnection config.
app.get('/api/ice-servers', (req, res) => {
  res.json({ iceServers: buildIceServers() });
});

// How long we hold a disconnected peer's seat before giving it up for good.
// This is what lets someone with a flaky connection drop and come back
// without losing their spot in the room. There's an inherent tradeoff here:
// the server can't tell a page reload (or a brief network drop) apart from
// someone closing the tab for good — both just look like the socket
// dropping. A short window keeps genuine closes from feeling laggy to the
// other person, while still comfortably covering a reload or a real
// reconnect, both of which land back in a couple of seconds in practice.
// Overridable via env for testing or deployment tuning.
const RECONNECT_GRACE_MS = Number(process.env.RECONNECT_GRACE_MS) || 10 * 1000;

// The host used to get a shorter grace period than a regular peer; both are
// now the same 10s window (see above) since that's already short enough
// that a separate, even-shorter host timer isn't needed.
const HOST_RECONNECT_GRACE_MS = Number(process.env.HOST_RECONNECT_GRACE_MS) || 10 * 1000;

// roomId -> {
//   creatorId: string,
//   joinMode: 'anyone' | 'approval',
//   peers: Map(peerId -> { ws, name, disconnectTimer }),
//   pending: Map(peerId -> { ws, name }),   // awaiting host approval
// }
const rooms = new Map();

function send(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

function otherPeer(roomObj, exceptId) {
  for (const [pid, p] of roomObj.peers) {
    if (pid !== exceptId) return { id: pid, ...p };
  }
  return null;
}

function cleanupRoomIfEmpty(roomId, roomObj) {
  if (roomObj.peers.size === 0 && roomObj.pending.size === 0) {
    rooms.delete(roomId);
  }
}

wss.on('connection', (ws) => {
  ws.roomId = null;
  ws.peerId = null;
  ws.pendingJoin = false;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'create-room': return handleCreateRoom(ws, msg);
      case 'join-room': return handleJoinRoom(ws, msg);
      case 'rejoin': return handleRejoin(ws, msg);
      case 'approve-join': return handleApproveJoin(ws, msg);
      case 'decline-join': return handleDeclineJoin(ws, msg);
      case 'end-room': return handleEndRoom(ws);
      case 'leave': return handleLeave(ws);
      case 'signal': return handleSignalMsg(ws, msg);
      default: return;
    }
  });

  ws.on('close', () => handleSocketClose(ws));
});

function handleCreateRoom(ws, msg) {
  const room = (msg.room || '').trim();
  const id = msg.id;
  const name = (msg.name || 'Host').trim().slice(0, 60);
  if (!room || !id) return;

  if (rooms.has(room)) { send(ws, { type: 'room-exists' }); return; }

  const joinMode = msg.joinMode === 'approval' ? 'approval' : 'anyone';
  const roomObj = {
    creatorId: id,
    joinMode,
    peers: new Map(),
    pending: new Map(),
  };
  rooms.set(room, roomObj);

  ws.roomId = room;
  ws.peerId = id;
  roomObj.peers.set(id, { ws, name, disconnectTimer: null });

  send(ws, { type: 'joined', initiator: true, id, joinMode });
}

function handleJoinRoom(ws, msg) {
  const room = (msg.room || '').trim();
  const id = msg.id;
  const name = (msg.name || 'Guest').trim().slice(0, 60);
  if (!room || !id) return;

  const roomObj = rooms.get(room);
  if (!roomObj) { send(ws, { type: 'room-not-found' }); return; }

  if (roomObj.peers.has(id)) {
    // Same id trying to join again (e.g. a stray retry) — treat as rejoin.
    handleRejoin(ws, msg);
    return;
  }

  if (roomObj.peers.size >= 2) {
    // The room looks full, but the "other" seat might just be someone whose
    // connection dropped and hasn't reconnected yet (still held during their
    // reconnect grace period). Don't force a brand-new join attempt to wait
    // out that whole grace period — bump the stale seat and let them in.
    // Never bump the host's own seat this way, only a non-creator guest.
    let bumped = false;
    for (const [pid, p] of roomObj.peers) {
      if (pid !== roomObj.creatorId && p.disconnectTimer) {
        clearTimeout(p.disconnectTimer);
        roomObj.peers.delete(pid);
        bumped = true;
        break;
      }
    }
    if (!bumped) { send(ws, { type: 'room-full' }); return; }
  }

  if (roomObj.joinMode === 'approval') {
    roomObj.pending.set(id, { ws, name });
    ws.roomId = room;
    ws.peerId = id;
    ws.pendingJoin = true;
    send(ws, { type: 'join-pending' });
    const creator = roomObj.peers.get(roomObj.creatorId);
    if (creator) send(creator.ws, { type: 'join-request', id, name });
    return;
  }

  admitPeer(roomObj, room, id, name, ws);
}

function admitPeer(roomObj, room, id, name, ws) {
  ws.roomId = room;
  ws.peerId = id;
  ws.pendingJoin = false;
  roomObj.peers.set(id, { ws, name, disconnectTimer: null });

  const isInitiator = id === roomObj.creatorId;
  send(ws, { type: 'joined', initiator: isInitiator, id, joinMode: roomObj.joinMode });

  for (const [pid, p] of roomObj.peers) {
    if (pid !== id) {
      send(p.ws, { type: 'peer-joined', id, name });
      send(ws, { type: 'peer-joined', id: pid, name: p.name });
    }
  }
}

function handleApproveJoin(ws, msg) {
  const roomObj = rooms.get(ws.roomId);
  if (!roomObj || ws.peerId !== roomObj.creatorId) return;
  const pending = roomObj.pending.get(msg.id);
  if (!pending) return;
  roomObj.pending.delete(msg.id);

  if (roomObj.peers.size >= 2) {
    send(pending.ws, { type: 'room-full' });
    return;
  }

  admitPeer(roomObj, ws.roomId, msg.id, pending.name, pending.ws);

  // Room is now full — anyone else still waiting on approval can't get in.
  if (roomObj.peers.size >= 2 && roomObj.pending.size > 0) {
    for (const [pid, p] of roomObj.pending) {
      send(p.ws, { type: 'room-full' });
    }
    roomObj.pending.clear();
  }
}

function handleDeclineJoin(ws, msg) {
  const roomObj = rooms.get(ws.roomId);
  if (!roomObj || ws.peerId !== roomObj.creatorId) return;
  const pending = roomObj.pending.get(msg.id);
  if (!pending) return;
  roomObj.pending.delete(msg.id);
  send(pending.ws, { type: 'join-declined' });
}

function handleRejoin(ws, msg) {
  const room = (msg.room || '').trim();
  const id = msg.id;
  const name = (msg.name || '').trim().slice(0, 60);
  if (!room || !id) return;

  const roomObj = rooms.get(room);
  if (!roomObj) { send(ws, { type: 'rejoin-failed' }); return; }

  const entry = roomObj.peers.get(id);
  if (!entry) { send(ws, { type: 'rejoin-failed' }); return; }

  if (entry.disconnectTimer) {
    clearTimeout(entry.disconnectTimer);
    entry.disconnectTimer = null;
  }
  entry.ws = ws;
  if (name) entry.name = name;
  ws.roomId = room;
  ws.peerId = id;
  ws.pendingJoin = false;

  const isInitiator = id === roomObj.creatorId;
  send(ws, { type: 'joined', initiator: isInitiator, id, joinMode: roomObj.joinMode, rejoined: true });

  const other = otherPeer(roomObj, id);
  if (other) {
    send(ws, { type: 'peer-joined', id: other.id, name: other.name });
    // pcAlive (set by the rejoining client) says whether ITS peer connection
    // survived this blip untouched — forwarded as-is so the other side can
    // tell a real drop/reload apart from a signaling-only hiccup. We just
    // relay it; the server has no way to verify it and doesn't need to.
    send(other.ws, { type: 'peer-reconnected', id, pcAlive: !!msg.pcAlive });
  }
}

function handleEndRoom(ws) {
  const roomObj = rooms.get(ws.roomId);
  if (!roomObj) return;
  if (ws.peerId !== roomObj.creatorId) return; // only the host can end the room

  endRoomNow(ws.roomId, roomObj);
}

// Ends a room outright: notifies everyone still connected or waiting on
// approval, then drops it from memory — the code is immediately free for
// anyone to create a fresh room with (it's not reserved or blocked).
function endRoomNow(roomId, roomObj) {
  for (const [, p] of roomObj.peers) {
    if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
    send(p.ws, { type: 'room-ended' });
  }
  for (const [, p] of roomObj.pending) {
    send(p.ws, { type: 'room-ended' });
  }
  rooms.delete(roomId);
}

function handleLeave(ws) {
  const roomObj = rooms.get(ws.roomId);
  if (!roomObj) return;
  const id = ws.peerId;

  // The host has no separate "leave" anymore (only "end room"), but handle
  // it defensively anyway: if the creator's identity ever sends 'leave',
  // treat it the same as ending the room rather than leaving it orphaned
  // with no one able to approve joiners or end it.
  if (id === roomObj.creatorId) {
    endRoomNow(ws.roomId, roomObj);
    ws.roomId = null;
    ws.peerId = null;
    return;
  }

  const entry = roomObj.peers.get(id);
  if (entry && entry.disconnectTimer) clearTimeout(entry.disconnectTimer);
  roomObj.peers.delete(id);
  for (const [, p] of roomObj.peers) {
    send(p.ws, { type: 'peer-left', id, permanent: true });
  }
  cleanupRoomIfEmpty(ws.roomId, roomObj);
  ws.roomId = null;
  ws.peerId = null;
}

function handleSignalMsg(ws, msg) {
  const roomObj = rooms.get(ws.roomId);
  if (!roomObj) return;
  const target = roomObj.peers.get(msg.to);
  if (target) send(target.ws, { type: 'signal', from: ws.peerId, data: msg.data });
}

function handleSocketClose(ws) {
  if (ws.pendingJoin && ws.roomId && ws.peerId) {
    const roomObj = rooms.get(ws.roomId);
    if (roomObj) {
      roomObj.pending.delete(ws.peerId);
      cleanupRoomIfEmpty(ws.roomId, roomObj);
    }
    return;
  }

  if (!ws.roomId || !ws.peerId) return;
  const roomObj = rooms.get(ws.roomId);
  if (!roomObj) return;

  const entry = roomObj.peers.get(ws.peerId);
  if (!entry || entry.ws !== ws) return; // stale close — a rejoin already replaced this socket

  const roomId = ws.roomId;
  const peerId = ws.peerId;
  const isHost = peerId === roomObj.creatorId;

  const other = otherPeer(roomObj, peerId);
  if (other) send(other.ws, { type: 'peer-reconnecting', id: peerId });

  entry.disconnectTimer = setTimeout(() => {
    const r = rooms.get(roomId);
    if (!r) return;
    const e = r.peers.get(peerId);
    if (!e || e.ws !== ws) return; // reconnected in the meantime

    if (isHost) {
      // The host never came back — whether their tab closed outright or
      // their connection just never recovered, the room can't meaningfully
      // continue without them, so it ends automatically instead of sitting
      // around with nobody able to approve joiners or end it.
      endRoomNow(roomId, r);
      return;
    }

    r.peers.delete(peerId);
    const remaining = otherPeer(r, peerId);
    if (remaining) send(remaining.ws, { type: 'peer-left', id: peerId, permanent: true });
    cleanupRoomIfEmpty(roomId, r);
  }, isHost ? HOST_RECONNECT_GRACE_MS : RECONNECT_GRACE_MS);
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Signaling server running on http://localhost:${PORT}`);
});
