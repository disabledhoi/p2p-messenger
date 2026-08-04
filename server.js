// Minimal signaling server.
//
// IMPORTANT: This server never sees your messages, calls, or encryption keys.
// Its only job is to help two browsers exchange WebRTC connection metadata
// (SDP offers/answers + ICE candidates) so they can open a direct
// peer-to-peer connection. Once that connection is open, everything
// (chat, audio, video, screen share) flows directly between the two
// browsers, encrypted, and this server is no longer involved.

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// roomId -> Map(peerId -> ws)
const rooms = new Map();

function send(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

wss.on('connection', (ws) => {
  ws.roomId = null;
  ws.peerId = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.type === 'join') {
      const { room, id } = msg;
      if (!room || !id) return;

      let peers = rooms.get(room);
      if (!peers) {
        peers = new Map();
        rooms.set(room, peers);
      }

      if (peers.size >= 2 && !peers.has(id)) {
        send(ws, { type: 'room-full' });
        return;
      }

      const isInitiator = peers.size === 0;
      ws.roomId = room;
      ws.peerId = id;
      peers.set(id, ws);

      send(ws, { type: 'joined', initiator: isInitiator, id });

      // Tell the existing peer (if any) that we joined, and tell us about them.
      for (const [pid, pws] of peers) {
        if (pid !== id) {
          send(pws, { type: 'peer-joined', id });
          send(ws, { type: 'peer-joined', id: pid });
        }
      }
      return;
    }

    if (msg.type === 'signal') {
      const peers = rooms.get(ws.roomId);
      if (!peers) return;
      const target = peers.get(msg.to);
      if (target) {
        send(target, { type: 'signal', from: ws.peerId, data: msg.data });
      }
      return;
    }
  });

  ws.on('close', () => {
    if (!ws.roomId) return;
    const peers = rooms.get(ws.roomId);
    if (!peers) return;
    peers.delete(ws.peerId);
    for (const [, pws] of peers) {
      send(pws, { type: 'peer-left', id: ws.peerId });
    }
    if (peers.size === 0) rooms.delete(ws.roomId);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Signaling server running on http://localhost:${PORT}`);
});
