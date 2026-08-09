// Minimal signaling server.
//
// IMPORTANT: This server never sees your messages, calls, or encryption keys.
// Its only job is to help browsers in the same room exchange WebRTC
// connection metadata (SDP offers/answers + ICE candidates), coordinate
// room creation/joining (including optional host approval), and help a
// dropped peer find their way back into the same room. A room is a mesh —
// every participant ends up with a direct connection to every other
// participant (up to MAX_ROOM_SIZE below) — so for a room of N people this
// server just helps each of the N*(N-1)/2 pairs find each other; once those
// direct connections are open, everything (chat, files, calls, screen
// share) flows peer-to-peer, encrypted, and this server is no longer
// involved.

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const crypto = require('crypto');

const app = express();

// A few standard, low-risk hardening headers — no new dependency needed for
// just this. Room codes act as the access control for this app (anyone
// with the link/code can join), so the two things worth guarding against
// from the server side are: this page being framed by another site
// (clickjacking someone into joining/approving a room they didn't mean to)
// and the room code leaking via the Referer header if a link is ever
// followed from inside the app.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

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
// This socket only ever carries small JSON control messages — room codes,
// names, SDP offers/answers, ICE candidates. Actual chat/file/call content
// never touches it (that's the whole point of the P2P design). Capping the
// payload size here means a hostile or malfunctioning client can't send an
// oversized frame to burn server memory/bandwidth; legitimate SDP/ICE
// traffic is comfortably under this even in complex multi-candidate cases.
const wss = new WebSocket.Server({ server, maxPayload: 128 * 1024 });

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
// This is what lets someone with a flaky connection — or a backgrounded/
// minimized tab, which looks identical to the server — drop and come back
// without losing their spot in the room. There's an inherent tradeoff here:
// the server can't tell a page reload, a backgrounded tab, or a real
// network drop apart from someone closing the tab for good — all of them
// just look like the socket going quiet. Too short and normal mobile
// background throttling (switching apps, the screen locking) gets
// misread as "they left"; too long and a genuine close takes that much
// longer to show up as "left" for the other person. 30s is chosen to
// comfortably survive brief backgrounding while still resolving a real
// close in a reasonable time. Overridable via env for testing or
// deployment tuning.
const RECONNECT_GRACE_MS = Number(process.env.RECONNECT_GRACE_MS) || 30 * 1000;

// The host used to get a shorter grace period than a regular peer; both are
// now the same window (see above) since a separate, shorter host timer
// isn't needed.
const HOST_RECONNECT_GRACE_MS = Number(process.env.HOST_RECONNECT_GRACE_MS) || 30 * 1000;

// roomId -> {
//   creatorId: string,
//   joinMode: 'anyone' | 'approval',
//   peers: Map(peerId -> { ws, name, disconnectTimer }),
//   pending: Map(peerId -> { ws, name }),   // awaiting host approval
// }
const rooms = new Map();

// Mesh P2P means every participant holds a direct connection (and encrypts
// a call/media stream) to every OTHER participant — cost grows with the
// square of room size, not linearly. 5 is a realistic ceiling for that on
// average hardware/bandwidth before video calls in particular start to
// suffer; text chat/files/the shared pad have much more headroom, but the
// cap is kept uniform for simplicity rather than being feature-specific.
const MAX_ROOM_SIZE = 5;

function send(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

// Coerces an incoming JSON field into a safe, length-capped string. Every
// field from a client message is attacker-controlled — a malformed or
// hostile client can send any JSON value it wants (an object, a number, a
// huge string...) for a field we expect to be a short string. Without this,
// something like `.trim()` on a non-string value throws, and an uncaught
// exception inside a WebSocket 'message' handler crashes the entire
// process — taking down every other room and call currently in progress,
// not just the offending connection.
function safeString(val, maxLen) {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

// Names are letters-only — the client already restricts what can be typed,
// but the server never trusts that (a modified/hostile client could send
// anything), so this strips down to the same rule independently. Anything
// that isn't A-Z/a-z is simply dropped rather than rejecting the whole
// request, since a legitimate client's input should already be clean and
// this is just defense-in-depth.
function sanitizeName(val, maxLen) {
  return typeof val === 'string' ? val.replace(/[^A-Za-z]/g, '').slice(0, maxLen) : '';
}

// No two people in the same room may share a display name (case-
// insensitive — "Alex" and "alex" are the same name for this purpose).
// Checks both admitted peers and anyone still waiting on host approval, so
// two pending join requests can't collide with each other either.
function nameTakenInRoom(roomObj, name, excludeId) {
  const lower = name.toLowerCase();
  for (const [pid, p] of roomObj.peers) {
    if (pid !== excludeId && p.name.toLowerCase() === lower) return true;
  }
  for (const [pid, p] of roomObj.pending) {
    if (pid !== excludeId && p.name.toLowerCase() === lower) return true;
  }
  return false;
}

// Every other current member of the room (mesh means "the peer" is now
// potentially several people) — used any time we need to introduce a
// (re)joining client to everyone already there, or notify everyone else
// about one member's connection state changing.
function otherPeers(roomObj, exceptId) {
  const out = [];
  for (const [pid, p] of roomObj.peers) {
    if (pid !== exceptId) out.push({ id: pid, ...p });
  }
  return out;
}

function cleanupRoomIfEmpty(roomId, roomObj) {
  if (roomObj.peers.size === 0 && roomObj.pending.size === 0) {
    rooms.delete(roomId);
  }
}

// Keeps long-lived connections genuinely alive rather than just quiet.
// Without traffic, some routers/NATs/proxies along the path will silently
// drop an "idle" connection well before either endpoint notices — which
// compounds the exact problem a backgrounded/minimized tab already has.
// Periodic pings also let the server notice a truly dead socket (phone
// lost signal, wifi died outright) faster and more reliably than waiting
// on the OS-level TCP timeout, which can otherwise take a very long time.
// The browser's WebSocket implementation answers pings automatically —
// nothing extra is needed on the client side.
const HEARTBEAT_INTERVAL_MS = 25 * 1000;
const heartbeatInterval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) { ws.terminate(); return; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  });
}, HEARTBEAT_INTERVAL_MS);
wss.on('close', () => clearInterval(heartbeatInterval));

// --- Rate limiting ----------------------------------------------------
// Room codes are this app's actual access control (see the comment at the
// top of the file) — without this, someone could open a fast, scripted
// loop of "join-room" attempts (or just keep opening new WebSocket
// connections) trying random codes until one lands, effectively using this
// server to brute-force its own front door. None of this needs to survive
// a restart or scale across multiple processes; it only needs to make
// automated guessing meaningfully slower than a real person would ever
// need, while staying invisible to normal usage.
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ROOM_CREATES_PER_WINDOW = 20;
const MAX_JOIN_ATTEMPTS_PER_WINDOW = 30;
const MAX_FAILED_JOINS_PER_WINDOW = 15; // specifically wrong/nonexistent room codes
const CONNECTION_WINDOW_MS = 60 * 1000;
const MAX_NEW_CONNECTIONS_PER_WINDOW = 60;

// A trusted single hop of X-Forwarded-For (e.g. this app running behind
// Cloudflare or another reverse proxy) is honored; otherwise this falls
// back to the raw socket address, which is also correct if this process is
// ever exposed directly to the internet.
function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

// Simple fixed-window counter per key (IP). Good enough to blunt scripted
// abuse without pulling in a dependency or persisting anything.
function makeWindowCounter() {
  const counts = new Map(); // key -> { count, windowStart }
  return {
    hit(key, windowMs) {
      const now = Date.now();
      const entry = counts.get(key);
      if (!entry || now - entry.windowStart >= windowMs) {
        counts.set(key, { count: 1, windowStart: now });
        return 1;
      }
      entry.count += 1;
      return entry.count;
    },
    sweep(windowMs) {
      const now = Date.now();
      for (const [key, entry] of counts) {
        if (now - entry.windowStart >= windowMs) counts.delete(key);
      }
    },
  };
}

const roomCreateLimiter = makeWindowCounter();
const joinAttemptLimiter = makeWindowCounter();
const failedJoinLimiter = makeWindowCounter();
const connectionLimiter = makeWindowCounter();

// Keeps these maps from growing forever across many distinct IPs over a
// long-running process — doesn't need to be frequent or precise.
const rateLimitSweepInterval = setInterval(() => {
  roomCreateLimiter.sweep(RATE_LIMIT_WINDOW_MS);
  joinAttemptLimiter.sweep(RATE_LIMIT_WINDOW_MS);
  failedJoinLimiter.sweep(RATE_LIMIT_WINDOW_MS);
  connectionLimiter.sweep(CONNECTION_WINDOW_MS);
}, 5 * 60 * 1000);
rateLimitSweepInterval.unref();

wss.on('connection', (ws, req) => {
  ws.ip = clientIp(req);
  if (connectionLimiter.hit(ws.ip, CONNECTION_WINDOW_MS) > MAX_NEW_CONNECTIONS_PER_WINDOW) {
    ws.close(1008, 'Too many connections — please slow down.');
    return;
  }
  ws.roomId = null;
  ws.peerId = null;
  ws.pendingJoin = false;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    // One malformed/hostile message should only ever affect the connection
    // that sent it — never the process. Every handler already validates its
    // own inputs, but this is the backstop: an unexpected exception here
    // gets logged and the offending message dropped, instead of taking down
    // every other room and call currently in progress.
    try {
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
    } catch (err) {
      console.error(`Error handling '${msg.type}' message:`, err);
    }
  });

  ws.on('close', () => handleSocketClose(ws));
});

function handleCreateRoom(ws, msg) {
  if (roomCreateLimiter.hit(ws.ip, RATE_LIMIT_WINDOW_MS) > MAX_ROOM_CREATES_PER_WINDOW) {
    send(ws, { type: 'rate-limited', action: 'create-room' });
    return;
  }

  const room = safeString(msg.room, 60);
  const id = safeString(msg.id, 100);
  const name = sanitizeName(msg.name, 10) || 'Host';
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
  if (joinAttemptLimiter.hit(ws.ip, RATE_LIMIT_WINDOW_MS) > MAX_JOIN_ATTEMPTS_PER_WINDOW) {
    send(ws, { type: 'rate-limited', action: 'join-room' });
    return;
  }

  const room = safeString(msg.room, 60);
  const id = safeString(msg.id, 100);
  const name = sanitizeName(msg.name, 10) || 'Guest';
  if (!room || !id) return;

  const roomObj = rooms.get(room);
  if (!roomObj) {
    // Tracked separately and more strictly than join attempts in general —
    // this specifically is the room-code-enumeration path (guessing codes
    // until one exists), so it gets its own tighter budget.
    if (failedJoinLimiter.hit(ws.ip, RATE_LIMIT_WINDOW_MS) > MAX_FAILED_JOINS_PER_WINDOW) {
      send(ws, { type: 'rate-limited', action: 'join-room' });
      return;
    }
    send(ws, { type: 'room-not-found' });
    return;
  }

  if (roomObj.peers.has(id)) {
    // Same id trying to join again (e.g. a stray retry) — treat as rejoin.
    handleRejoin(ws, msg);
    return;
  }

  if (nameTakenInRoom(roomObj, name)) { send(ws, { type: 'name-taken' }); return; }

  if (roomObj.peers.size >= MAX_ROOM_SIZE) {
    // The room looks full, but one of those seats might just be someone
    // whose connection dropped and hasn't reconnected yet (still held during
    // their reconnect grace period). Don't force a brand-new join attempt to
    // wait out that whole grace period — bump the stale seat and let them
    // in. Never bump the host's own seat this way, only a non-creator guest.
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

  // Someone else could have taken this name while this request was still
  // sitting in the host's approval queue — re-check right before actually
  // admitting them, not just when they first asked to join.
  if (nameTakenInRoom(roomObj, pending.name, msg.id)) {
    send(pending.ws, { type: 'name-taken' });
    return;
  }

  if (roomObj.peers.size >= MAX_ROOM_SIZE) {
    send(pending.ws, { type: 'room-full' });
    return;
  }

  admitPeer(roomObj, ws.roomId, msg.id, pending.name, pending.ws);

  // Room is now full — anyone else still waiting on approval can't get in.
  if (roomObj.peers.size >= MAX_ROOM_SIZE && roomObj.pending.size > 0) {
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
  const room = safeString(msg.room, 60);
  const id = safeString(msg.id, 100);
  const name = sanitizeName(msg.name, 10);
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
  // Only actually rename them if the new name is both valid and still
  // free — if someone else picked it up in the meantime (or a stray
  // reconnect sent a blank one), just keep whatever name they already had
  // rather than failing the whole reconnect over a naming conflict.
  if (name && !nameTakenInRoom(roomObj, name, id)) entry.name = name;
  ws.roomId = room;
  ws.peerId = id;
  ws.pendingJoin = false;

  const isInitiator = id === roomObj.creatorId;
  send(ws, { type: 'joined', initiator: isInitiator, id, joinMode: roomObj.joinMode, rejoined: true });

  // Re-introduce the rejoining client to everyone else currently in the
  // room (mesh means there may be several), and let each of them know it's
  // back — same "peer-joined"/"peer-reconnected" pair as the 1:1 case, just
  // fanned out to every other member instead of a single "other".
  for (const other of otherPeers(roomObj, id)) {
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

  for (const other of otherPeers(roomObj, peerId)) {
    send(other.ws, { type: 'peer-reconnecting', id: peerId });
  }

  entry.disconnectTimer = setTimeout(() => {
    const r = rooms.get(roomId);
    if (!r) return;
    const e = r.peers.get(peerId);
    if (!e || e.ws !== ws) return; // reconnected in the meantime

    if (isHost) {
      // The host never came back — whether their tab closed outright or
      // their connection just never recovered, the room can't meaningfully
      // continue without them (only they can approve joiners or end the
      // room), so it ends automatically for everyone still in it instead of
      // sitting around orphaned.
      endRoomNow(roomId, r);
      return;
    }

    r.peers.delete(peerId);
    for (const remaining of otherPeers(r, peerId)) {
      send(remaining.ws, { type: 'peer-left', id: peerId, permanent: true });
    }
    cleanupRoomIfEmpty(roomId, r);
  }, isHost ? HOST_RECONNECT_GRACE_MS : RECONNECT_GRACE_MS);
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Signaling server running on http://localhost:${PORT}`);
});

// Final backstop, outside the per-message try/catch above (e.g. for a bug
// in a setTimeout callback like the reconnect-grace timer). Every room's
// state lives only in memory, so the only sane response to something truly
// unexpected is to log it loudly and keep serving everyone else — crashing
// the whole process over one edge case would end every other person's call
// and chat too.
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception (server staying up):', err);
});
process.on('unhandledRejection', (err) => {
  console.error('Unhandled rejection (server staying up):', err);
});
