/* ============================================================
   P2P Messenger client
   - Uses the signaling server ONLY to exchange WebRTC SDP/ICE
     metadata (needed to open a direct connection).
   - Chat messages are encrypted with AES-GCM using a key derived
     from an ephemeral ECDH exchange done directly between the two
     browsers over the WebRTC data channel. The signaling server
     never sees the key or the plaintext.
   - Audio/video/screen share ride the same RTCPeerConnection as
     WebRTC media tracks (already DTLS-SRTP encrypted end-to-end).
   - Nothing works unless the RTCPeerConnection + data channel is
     actually open, i.e. both people are online at the same time.
   ============================================================ */

const $ = (id) => document.getElementById(id);

// ---- DOM ----
const connectScreen = $('connect-screen');
const mainScreen = $('main-screen');
const roomInput = $('room-input');
const nameInput = $('name-input');
const connectBtn = $('connect-btn');
const generateRoomBtn = $('generate-room-btn');
const connectStatus = $('connect-status');

const statusDot = $('status-dot');
const statusText = $('status-text');
const messagesEl = $('messages');
const messageInput = $('message-input');
const sendBtn = $('send-btn');
const backupBtn = $('backup-btn');

const audioCallBtn = $('audio-call-btn');
const videoCallBtn = $('video-call-btn');
const screenShareBtn = $('screen-share-btn');
const screenShareMicBtn = $('screen-share-mic-btn');
const screenShareAudioBtn = $('screen-share-audio-btn');
const fullscreenBtn = $('fullscreen-btn');
const endCallBtn = $('end-call-btn');
const videoArea = $('video-area');
const localVideo = $('local-video');
const remoteVideo = $('remote-video');

const audioCallBar = $('audio-call-bar');
const audioCallTimerEl = $('audio-call-timer');
const audioCallEndBtn = $('audio-call-end-btn');
const bubbleCloseBtn = $('bubble-close-btn');
const toggleMicBtn = $('toggle-mic-btn');
const toggleCamBtn = $('toggle-cam-btn');
const audioToggleMicBtn = $('audio-toggle-mic-btn');

const attachBtn = $('attach-btn');
const fileInput = $('file-input');
const voiceBtn = $('voice-btn');
const recordingBanner = $('recording-banner');
const stopRecordingBtn = $('stop-recording-btn');
const cancelRecordingBtn = $('cancel-recording-btn');

// Screen sharing is not exposed by most mobile browsers (no getDisplayMedia).
// Detect it up front so we can disable the button with a clear reason
// instead of letting the click silently fail.
const supportsScreenShare = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
if (!supportsScreenShare) {
  screenShareBtn.disabled = true;
  screenShareBtn.title = "Screen sharing isn't supported by this browser (most mobile browsers don't expose it — try a desktop browser).";
}

// ---- State ----
let ws = null;
let myId = null;
let peerId = null;
let myName = 'Me';
let peerName = 'Peer';
let isInitiator = false;
let polite = false; // "perfect negotiation" role

let pc = null;
let dataChannel = null;
let makingOffer = false;
let ignoreOffer = false;

let localStream = null;   // camera/mic
let screenStream = null;  // screen share
let sharingScreen = false;
let remoteSharingScreen = false; // true when the peer is sharing their screen
let inCall = false;
let isAudioOnlyCall = false;
let callStartTime = null;
let callTimerInterval = null;

let myKeyPair = null;     // ECDH keypair
let sharedKey = null;     // derived AES-GCM CryptoKey
let peerKeySent = false;

let mediaRecorder = null;
let recordedChunks = [];
let recordingStream = null;

const incomingTransfers = new Map(); // transferId -> { meta, chunks: [], received, bubbleId }
const CHUNK_SIZE = 16 * 1024; // raw bytes per chunk, before base64
const BUFFERED_AMOUNT_LOW_THRESHOLD = 256 * 1024;

const chatLog = []; // { from: 'me'|'them'|'system', name, text, time }

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

// ---------------------------------------------------------------
// Connect screen
// ---------------------------------------------------------------
generateRoomBtn.onclick = () => {
  const words = ['falcon', 'ember', 'quartz', 'nova', 'raven', 'cobalt', 'delta', 'lynx', 'pixel', 'onyx'];
  const w = words[Math.floor(Math.random() * words.length)];
  roomInput.value = `${w}-${Math.floor(1000 + Math.random() * 9000)}`;
};

connectBtn.onclick = () => {
  const room = roomInput.value.trim();
  const name = nameInput.value.trim();
  if (!room) { connectStatus.textContent = 'Please enter a room code.'; return; }
  myName = name || 'Me';
  connectBtn.disabled = true;
  connectStatus.textContent = 'Connecting to signaling server…';
  startSignaling(room);
};

function startSignaling(room) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);

  ws.onopen = () => {
    myId = myName + '-' + Math.random().toString(36).slice(2, 8);
    ws.send(JSON.stringify({ type: 'join', room, id: myId }));
    connectStatus.textContent = 'Waiting for the other person to join the same room…';
  };

  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);

    if (msg.type === 'room-full') {
      connectStatus.textContent = 'That room already has two people in it. Try a different room code.';
      connectBtn.disabled = false;
      ws.close();
      return;
    }

    if (msg.type === 'joined') {
      isInitiator = msg.initiator;
      polite = !isInitiator; // the one who joined second is "polite"
      return;
    }

    if (msg.type === 'peer-joined') {
      peerId = msg.id;
      showMainScreen();
      setupPeerConnection();
      return;
    }

    if (msg.type === 'peer-left') {
      addSystemMessage('The other person disconnected.');
      teardownPeerConnection();
      setOnlineStatus(false);
      return;
    }

    if (msg.type === 'signal') {
      handleSignal(msg.data);
      return;
    }
  };

  ws.onclose = () => {
    setOnlineStatus(false);
  };

  ws.onerror = () => {
    connectStatus.textContent = 'Could not reach the signaling server.';
    connectBtn.disabled = false;
  };
}

function showMainScreen() {
  connectScreen.classList.add('hidden');
  mainScreen.classList.remove('hidden');
  statusText.textContent = 'Peer found, connecting…';
}

function sendSignal(data) {
  if (ws && ws.readyState === WebSocket.OPEN && peerId) {
    ws.send(JSON.stringify({ type: 'signal', to: peerId, data }));
  }
}

// ---------------------------------------------------------------
// WebRTC: "perfect negotiation" pattern so calls/screenshare can
// renegotiate cleanly from either side.
// ---------------------------------------------------------------
function setupPeerConnection() {
  pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

  pc.onicecandidate = ({ candidate }) => {
    if (candidate) sendSignal({ candidate });
  };

  pc.onnegotiationneeded = async () => {
    try {
      makingOffer = true;
      await pc.setLocalDescription();
      sendSignal({ description: pc.localDescription });
    } catch (err) {
      console.error('negotiation error', err);
    } finally {
      makingOffer = false;
    }
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') {
      // data channel open event is the real signal for "online"
    } else if (['disconnected', 'failed', 'closed'].includes(pc.connectionState)) {
      setOnlineStatus(false);
    }
  };

  pc.ontrack = (event) => {
    remoteVideo.srcObject = event.streams[0];
    if (event.track.kind === 'video') {
      showVideoArea();
    }
    // Audio-only tracks don't open the video panel — the audio-call
    // bar is shown instead, driven by the 'call-signal' message from
    // the caller (see handleRemoteCallSignal).
  };

  pc.ondatachannel = (event) => {
    attachDataChannel(event.channel);
  };

  if (isInitiator) {
    const dc = pc.createDataChannel('chat');
    attachDataChannel(dc);
  }
}

async function handleSignal(data) {
  if (!pc) return;

  if (data.description) {
    const offerCollision =
      data.description.type === 'offer' && (makingOffer || pc.signalingState !== 'stable');

    ignoreOffer = !polite && offerCollision;
    if (ignoreOffer) return;

    await pc.setRemoteDescription(data.description);
    if (data.description.type === 'offer') {
      await pc.setLocalDescription();
      sendSignal({ description: pc.localDescription });
    }
  } else if (data.candidate) {
    try {
      await pc.addIceCandidate(data.candidate);
    } catch (err) {
      if (!ignoreOffer) console.error('ICE error', err);
    }
  }
}

function teardownPeerConnection() {
  if (dataChannel) { try { dataChannel.close(); } catch {} }
  if (pc) { try { pc.close(); } catch {} }
  pc = null;
  dataChannel = null;
  sharedKey = null;
  peerKeySent = false;
  stopLocalMedia();
}

// ---------------------------------------------------------------
// Data channel: E2E key exchange + encrypted chat
// ---------------------------------------------------------------
function attachDataChannel(channel) {
  dataChannel = channel;

  dataChannel.onopen = async () => {
    await ensureKeyPair();
    const rawPub = await crypto.subtle.exportKey('raw', myKeyPair.publicKey);
    dataChannel.send(JSON.stringify({ kind: 'key', key: bufToBase64(rawPub), name: myName }));
    peerKeySent = true;
  };

  dataChannel.onclose = () => setOnlineStatus(false);

  dataChannel.onmessage = async (event) => {
    let payload;
    try { payload = JSON.parse(event.data); } catch { return; }

    if (payload.kind === 'key') {
      peerName = payload.name || 'Peer';
      await deriveSharedKey(payload.key);
      setOnlineStatus(true);
      addSystemMessage(`Connected to ${peerName}. Messages are end-to-end encrypted.`);
      return;
    }

    if (payload.kind === 'msg' && sharedKey) {
      try {
        const plaintext = await decryptMessage(payload.iv, payload.data);
        addMessage('them', peerName, plaintext);
      } catch (err) {
        console.error('decrypt failed', err);
      }
      return;
    }

    if (payload.kind === 'file-meta') {
      const bubbleId = addIncomingTransferPlaceholder(payload.fileKind, payload.name, payload.size);
      incomingTransfers.set(payload.transferId, {
        meta: payload,
        chunks: new Array(payload.totalChunks),
        received: 0,
        bubbleId,
      });
      return;
    }

    if (payload.kind === 'file-chunk') {
      const transfer = incomingTransfers.get(payload.transferId);
      if (!transfer) return;
      transfer.chunks[payload.index] = base64ToBuf(payload.data);
      transfer.received += 1;
      updateTransferProgress(transfer.bubbleId, Math.round((transfer.received / transfer.meta.totalChunks) * 100));
      return;
    }

    if (payload.kind === 'file-end') {
      const transfer = incomingTransfers.get(payload.transferId);
      if (!transfer || !sharedKey) return;
      incomingTransfers.delete(payload.transferId);
      try {
        const totalLen = transfer.chunks.reduce((sum, c) => sum + c.byteLength, 0);
        const combined = new Uint8Array(totalLen);
        let offset = 0;
        for (const chunk of transfer.chunks) {
          combined.set(new Uint8Array(chunk), offset);
          offset += chunk.byteLength;
        }
        const iv = base64ToBuf(transfer.meta.iv);
        const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(iv) }, sharedKey, combined);
        const blob = new Blob([plainBuf], { type: transfer.meta.mime });
        const url = URL.createObjectURL(blob);
        finalizeTransferBubble(transfer.bubbleId, transfer.meta.fileKind, transfer.meta.name, transfer.meta.size, url, transfer.meta.mime);
        chatLog.push({ from: 'them', name: peerName, text: `[${transfer.meta.fileKind === 'voice' ? 'voice message' : 'file'}: ${transfer.meta.name}]`, time: new Date().toISOString() });
      } catch (err) {
        console.error('file decrypt failed', err);
      }
      return;
    }

    if (payload.kind === 'call-signal') {
      handleRemoteCallSignal(payload.action);
      return;
    }
  };
}

async function ensureKeyPair() {
  if (myKeyPair) return;
  myKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey']
  );
}

async function deriveSharedKey(peerRawKeyBase64) {
  const peerKeyBytes = base64ToBuf(peerRawKeyBase64);
  const peerPublicKey = await crypto.subtle.importKey(
    'raw',
    peerKeyBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  sharedKey = await crypto.subtle.deriveKey(
    { name: 'ECDH', public: peerPublicKey },
    myKeyPair.privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptMessage(plaintext) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sharedKey, encoded);
  return { iv: bufToBase64(iv), data: bufToBase64(ciphertext) };
}

async function decryptMessage(ivBase64, dataBase64) {
  const iv = base64ToBuf(ivBase64);
  const ciphertext = base64ToBuf(dataBase64);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, sharedKey, ciphertext);
  return new TextDecoder().decode(plainBuf);
}

function bufToBase64(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf)));
}
function base64ToBuf(b64) {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
}

// ---------------------------------------------------------------
// Online/offline status + chat UI
// ---------------------------------------------------------------
function setOnlineStatus(online) {
  statusDot.classList.toggle('online', online);
  statusDot.classList.toggle('offline', !online);
  statusText.textContent = online ? `Online with ${peerName}` : 'Offline — waiting for peer';
  messageInput.disabled = !online;
  sendBtn.disabled = !online;
  attachBtn.disabled = !online;
  voiceBtn.disabled = !online;
  [audioCallBtn, videoCallBtn].forEach((b) => (b.disabled = !online));
  screenShareBtn.disabled = !online || !supportsScreenShare;
  if (!online) {
    endCall();
    if (mediaRecorder && mediaRecorder.state !== 'inactive') cancelRecording();
  }
}

function addMessage(from, name, text) {
  const time = new Date();
  chatLog.push({ from, name, text, time: time.toISOString() });
  const div = document.createElement('div');
  div.className = `msg ${from}`;
  div.innerHTML = `${escapeHtml(text)}<span class="meta">${from === 'system' ? '' : name + ' · '}${time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>`;
  messagesEl.appendChild(div);
  messagesEl.parentElement.scrollTop = messagesEl.parentElement.scrollHeight;
}

function addSystemMessage(text) {
  addMessage('system', 'System', text);
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

sendBtn.onclick = sendChatMessage;
messageInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendChatMessage();
});

async function sendChatMessage() {
  const text = messageInput.value.trim();
  if (!text || !dataChannel || dataChannel.readyState !== 'open' || !sharedKey) return;
  const enc = await encryptMessage(text);
  dataChannel.send(JSON.stringify({ kind: 'msg', iv: enc.iv, data: enc.data }));
  addMessage('me', myName, text);
  messageInput.value = '';
}

// ---------------------------------------------------------------
// File & voice message transfer (chunked, AES-GCM encrypted)
// ---------------------------------------------------------------
attachBtn.onclick = () => fileInput.click();

fileInput.onchange = async () => {
  const file = fileInput.files[0];
  fileInput.value = '';
  if (!file) return;
  await sendFileOverDataChannel(file, 'file');
};

voiceBtn.onclick = async () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') return;
  try {
    recordingStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    addSystemMessage('Could not access microphone: ' + err.message);
    return;
  }
  recordedChunks = [];

  // Pick a MIME type this browser actually supports & will correctly
  // recognize on playback. Forcing a mismatched label (e.g. always
  // 'audio/webm' when the browser really recorded Ogg/Opus) is what
  // caused voice messages to fail to play.
  const mimeCandidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/ogg',
    'audio/mp4',
  ];
  const chosenMime = mimeCandidates.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';

  mediaRecorder = chosenMime ? new MediaRecorder(recordingStream, { mimeType: chosenMime }) : new MediaRecorder(recordingStream);
  mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) recordedChunks.push(e.data); };
  mediaRecorder.onstop = async () => {
    recordingStream.getTracks().forEach((t) => t.stop());
    recordingBanner.classList.add('hidden');
    voiceBtn.classList.remove('recording');
    if (recordedChunks.length === 0) return;
    // Use the recorder's own reported mimeType — it's the ground truth for
    // what was actually encoded, and may differ slightly from what we asked for.
    const actualMime = (mediaRecorder.mimeType || chosenMime || 'audio/webm').split(';')[0];
    const ext = actualMime.includes('ogg') ? 'ogg' : actualMime.includes('mp4') ? 'm4a' : 'webm';
    const blob = new Blob(recordedChunks, { type: actualMime });
    const file = new File([blob], `voice-message-${Date.now()}.${ext}`, { type: actualMime });
    await sendFileOverDataChannel(file, 'voice');
  };
  mediaRecorder.start();
  voiceBtn.classList.add('recording');
  recordingBanner.classList.remove('hidden');
};

stopRecordingBtn.onclick = () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop();
};

cancelRecordingBtn.onclick = () => cancelRecording();

function cancelRecording() {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    recordedChunks = [];
    mediaRecorder.onstop = () => {
      recordingStream.getTracks().forEach((t) => t.stop());
      recordingBanner.classList.add('hidden');
      voiceBtn.classList.remove('recording');
    };
    mediaRecorder.stop();
  }
}

async function sendFileOverDataChannel(file, fileKind) {
  if (!dataChannel || dataChannel.readyState !== 'open' || !sharedKey) {
    addSystemMessage('Cannot send — not connected.');
    return;
  }

  const transferId = Math.random().toString(36).slice(2, 10);
  const arrayBuffer = await file.arrayBuffer();

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sharedKey, arrayBuffer);
  const cipherBytes = new Uint8Array(ciphertext);
  const totalChunks = Math.max(1, Math.ceil(cipherBytes.length / CHUNK_SIZE));

  dataChannel.send(JSON.stringify({
    kind: 'file-meta',
    transferId,
    fileKind,
    name: file.name,
    mime: file.type || (fileKind === 'voice' ? 'audio/webm' : 'application/octet-stream'),
    size: file.size,
    iv: bufToBase64(iv),
    totalChunks,
  }));

  const bubbleId = addIncomingTransferPlaceholder(fileKind, file.name, file.size, true);

  dataChannel.bufferedAmountLowThreshold = BUFFERED_AMOUNT_LOW_THRESHOLD;

  for (let i = 0; i < totalChunks; i++) {
    const chunk = cipherBytes.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    if (dataChannel.bufferedAmount > BUFFERED_AMOUNT_LOW_THRESHOLD) {
      await new Promise((resolve) => dataChannel.addEventListener('bufferedamountlow', resolve, { once: true }));
    }
    dataChannel.send(JSON.stringify({ kind: 'file-chunk', transferId, index: i, data: bufToBase64(chunk) }));
    updateTransferProgress(bubbleId, Math.round(((i + 1) / totalChunks) * 100));
  }

  dataChannel.send(JSON.stringify({ kind: 'file-end', transferId }));

  const localBlob = new Blob([arrayBuffer], { type: file.type });
  const localUrl = URL.createObjectURL(localBlob);
  finalizeTransferBubble(bubbleId, fileKind, file.name, file.size, localUrl, file.type);
  chatLog.push({ from: 'me', name: myName, text: `[${fileKind === 'voice' ? 'voice message' : 'file'}: ${file.name}]`, time: new Date().toISOString() });
}

let bubbleCounter = 0;

function addIncomingTransferPlaceholder(fileKind, name, size, outgoing) {
  const id = `xfer-${++bubbleCounter}`;
  const div = document.createElement('div');
  div.id = id;
  div.className = `msg ${outgoing ? 'me' : 'them'} ${fileKind === 'voice' ? 'voice-bubble' : 'file-bubble'}`;
  div.innerHTML = `
    <div class="file-row">
      <span class="file-icon">${fileKind === 'voice' ? '🎤' : '📎'}</span>
      <div class="file-info">
        <span class="file-name">${escapeHtml(name)}</span>
        <span class="file-size">${formatBytes(size)} · ${outgoing ? 'sending…' : 'receiving…'}</span>
      </div>
    </div>
    <div class="progress-track"><div class="progress-fill" style="width:0%"></div></div>
  `;
  messagesEl.appendChild(div);
  messagesEl.parentElement.scrollTop = messagesEl.parentElement.scrollHeight;
  return id;
}

function updateTransferProgress(bubbleId, pct) {
  const div = document.getElementById(bubbleId);
  if (!div) return;
  const fill = div.querySelector('.progress-fill');
  if (fill) fill.style.width = pct + '%';
}

function finalizeTransferBubble(bubbleId, fileKind, name, size, url, mime) {
  const div = document.getElementById(bubbleId);
  if (!div) return;
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  if (fileKind === 'voice') {
    div.innerHTML = `
      <audio controls src="${url}"></audio>
      <span class="file-error hidden">⚠️ Couldn't play this voice message in your browser.</span>
      <span class="meta">${time}</span>
    `;
    const audioEl = div.querySelector('audio');
    const errEl = div.querySelector('.file-error');
    audioEl.addEventListener('error', () => errEl.classList.remove('hidden'));
    return;
  }

  const isImage = mime && mime.startsWith('image/');
  div.innerHTML = `
    ${isImage ? `<img class="file-thumb" src="${url}" alt="${escapeHtml(name)}" />` : ''}
    <div class="file-row">
      <span class="file-icon">📎</span>
      <div class="file-info">
        <span class="file-name">${escapeHtml(name)}</span>
        <span class="file-size">${formatBytes(size)}</span>
      </div>
    </div>
    <a class="file-download" href="${url}" download="${escapeHtml(name)}">Download</a>
    <span class="meta">${time}</span>
  `;
}

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------------------------------------------------------------
// Calls: audio / video / screen share
// ---------------------------------------------------------------
audioCallBtn.onclick = async () => {
  if (!inCall) {
    startCall({ audio: true, video: false });
    return;
  }
  if (!localStream) {
    await enableLocalMedia({ audio: true, video: false });
  }
};
videoCallBtn.onclick = async () => {
  if (!inCall) {
    startCall({ audio: true, video: true });
    return;
  }
  if (!localStream) {
    await enableLocalMedia({ audio: true, video: true });
  }
};
screenShareBtn.onclick = toggleScreenShare;
endCallBtn.onclick = endCall;
audioCallEndBtn.onclick = endCall;

// New controls: mute/unmute and toggle camera during call
if (toggleMicBtn) toggleMicBtn.onclick = () => toggleMic();
if (toggleCamBtn) toggleCamBtn.onclick = () => toggleCamera();
if (audioToggleMicBtn) audioToggleMicBtn.onclick = () => toggleMic();

fullscreenBtn.onclick = async () => {
  if (pipWindow) return; // fullscreen doesn't apply while popped out
  if (mobileCallMQ.matches) {
    // Try to enter the browser's fullscreen mode and hide the UI bar
    // when possible (navigationUI: 'hide' is supported in modern Chrome on Android).
    try {
      if (!document.fullscreenElement) {
        if (videoArea.requestFullscreen) {
          await videoArea.requestFullscreen({ navigationUI: 'hide' });
        } else {
          await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        }
      } else {
        await document.exitFullscreen();
      }
      return;
    } catch (err) {
      // If requestFullscreen with options failed (or not supported),
      // fall back to the previous mobile behavior (minimized bubble toggle).
      setMobileMinimized(!videoArea.classList.contains('mobile-minimized'));
      return;
    }
  }
  if (!document.fullscreenElement) {
    videoArea.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen();
  }
};

document.addEventListener('fullscreenchange', () => {
  fullscreenBtn.textContent = document.fullscreenElement ? '⛶ Exit' : '⛶';
});

function showVideoArea(opts = {}) {
  const wasHidden = videoArea.classList.contains('hidden');
  isAudioOnlyCall = false;
  audioCallBar.classList.add('hidden');
  stopCallTimer();
  videoArea.classList.remove('hidden');
  if (!wasHidden) {
    // ensure layout is correct if already visible
    updateVideoLayout();
    return; // already open (e.g. a second track arrived) — leave the current view/minimize state alone
  }
  resetMainPipRoles();
  // On mobile: if I just started this myself, show it full-screen right
  // away. If it's arriving because the other person started it, open as
  // a small popup bubble first (like WhatsApp/Signal's in-call notice)
  // so I can choose when to expand.
  const shouldMinimize = mobileCallMQ.matches && opts.startMinimized !== false;
  setMobileMinimized(shouldMinimize);
  // ensure local pip visibility matches whether a screenshare is active
  updateVideoLayout();
}
function hideVideoArea() {
  videoArea.classList.add('hidden');
  videoArea.classList.remove('mobile-minimized');
  if (document.fullscreenElement) document.exitFullscreen();
  closePip();
}

function setMobileMinimized(minimized) {
  videoArea.classList.toggle('mobile-minimized', minimized);
  videoArea.style.left = videoArea.style.top = videoArea.style.right = videoArea.style.bottom = '';
  if (mobileCallMQ.matches) {
    fullscreenBtn.textContent = minimized ? '⬆️' : '🔽';
    fullscreenBtn.title = minimized ? 'Expand call' : 'Minimize call';
  } else {
    fullscreenBtn.textContent = '⛶';
    fullscreenBtn.title = 'Fullscreen';
  }
}

// --- Mobile: the minimized call bubble is draggable, and tapping it
// (without dragging) expands it back to the full-screen call view. ---
const bubbleDragThreshold = 8; // px of movement before a tap counts as a drag
let bubbleDragging = false, bubbleMoved = false, bubbleOffsetX = 0, bubbleOffsetY = 0;

videoArea.addEventListener('pointerdown', (e) => {
  if (!mobileCallMQ.matches || !videoArea.classList.contains('mobile-minimized')) return;
  if (e.target.closest('.bubble-close')) return;
  bubbleDragging = true;
  bubbleMoved = false;
  const rect = videoArea.getBoundingClientRect();
  bubbleOffsetX = e.clientX - rect.left;
  bubbleOffsetY = e.clientY - rect.top;
  videoArea.style.right = 'auto';
  videoArea.style.bottom = 'auto';
  videoArea.style.left = rect.left + 'px';
  videoArea.style.top = rect.top + 'px';
  videoArea.setPointerCapture(e.pointerId);
});

videoArea.addEventListener('pointermove', (e) => {
  if (!bubbleDragging) return;
  const dx = Math.abs(e.clientX - (parseFloat(videoArea.style.left) + bubbleOffsetX));
  const dy = Math.abs(e.clientY - (parseFloat(videoArea.style.top) + bubbleOffsetY));
  if (dx > bubbleDragThreshold || dy > bubbleDragThreshold) bubbleMoved = true;
  const maxX = window.innerWidth - videoArea.offsetWidth;
  const maxY = window.innerHeight - videoArea.offsetHeight;
  const x = Math.min(Math.max(0, e.clientX - bubbleOffsetX), Math.max(0, maxX));
  const y = Math.min(Math.max(0, e.clientY - bubbleOffsetY), Math.max(0, maxY));
  videoArea.style.left = x + 'px';
  videoArea.style.top = y + 'px';
});

videoArea.addEventListener('pointerup', (e) => {
  if (!bubbleDragging) return;
  bubbleDragging = false;
  if (!bubbleMoved && !e.target.closest('.bubble-close')) {
    setMobileMinimized(false); // treat as a tap: expand to full screen
  }
});
videoArea.addEventListener('pointercancel', () => { bubbleDragging = false; });

bubbleCloseBtn.onclick = (e) => {
  e.stopPropagation();
  endCall();
};

// --- Drag the floating call panel anywhere on screen (desktop only —
// on mobile the panel is full-screen, so the local thumbnail is
// draggable instead; see below). ---
const callPanelHeader = $('call-panel-header');
const mobileCallMQ = window.matchMedia('(max-width: 768px)');
let dragOffsetX = 0, dragOffsetY = 0, dragging = false;

callPanelHeader.addEventListener('pointerdown', (e) => {
  if (mobileCallMQ.matches) return;
  if (e.target.closest('button')) return; // don't drag when clicking a control
  if (videoArea.classList.contains('in-pip') || document.fullscreenElement) return;
  dragging = true;
  const rect = videoArea.getBoundingClientRect();
  dragOffsetX = e.clientX - rect.left;
  dragOffsetY = e.clientY - rect.top;
  videoArea.style.right = 'auto';
  videoArea.style.left = rect.left + 'px';
  videoArea.style.top = rect.top + 'px';
  callPanelHeader.setPointerCapture(e.pointerId);
});

callPanelHeader.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const maxX = window.innerWidth - videoArea.offsetWidth;
  const maxY = window.innerHeight - videoArea.offsetHeight;
  const x = Math.min(Math.max(0, e.clientX - dragOffsetX), Math.max(0, maxX));
  const y = Math.min(Math.max(0, e.clientY - dragOffsetY), Math.max(0, maxY));
  videoArea.style.left = x + 'px';
  videoArea.style.top = y + 'px';
});

['pointerup', 'pointercancel'].forEach((evt) => {
  callPanelHeader.addEventListener(evt, () => { dragging = false; });
});

// --- Mobile only: drag the small self-view thumbnail anywhere within
// the full-screen call view, WhatsApp-style. ---
const videoStageEl = $('video-stage');
let pipDragging = false, pipOffsetX = 0, pipOffsetY = 0;

function pipTileEl() {
  return videoStageEl.querySelector('.video-tile.is-pip');
}

videoStageEl.addEventListener('pointerdown', (e) => {
  if (!mobileCallMQ.matches) return;
  const tile = e.target.closest('.video-tile.is-pip');
  if (!tile) return;
  pipDragging = true;
  const stageRect = videoStageEl.getBoundingClientRect();
  const tileRect = tile.getBoundingClientRect();
  pipOffsetX = e.clientX - tileRect.left;
  pipOffsetY = e.clientY - tileRect.top;
  tile.style.right = 'auto';
  tile.style.bottom = 'auto';
  tile.style.left = (tileRect.left - stageRect.left) + 'px';
  tile.style.top = (tileRect.top - stageRect.top) + 'px';
  tile.setPointerCapture(e.pointerId);
});

videoStageEl.addEventListener('pointermove', (e) => {
  if (!pipDragging) return;
  const tile = pipTileEl();
  if (!tile) return;
  const stageRect = videoStageEl.getBoundingClientRect();
  const maxX = stageRect.width - tile.offsetWidth;
  const maxY = stageRect.height - tile.offsetHeight;
  const x = Math.min(Math.max(0, e.clientX - stageRect.left - pipOffsetX), Math.max(0, maxX));
  const y = Math.min(Math.max(0, e.clientY - stageRect.top - pipOffsetY), Math.max(0, maxY));
  tile.style.left = x + 'px';
  tile.style.top = y + 'px';
});

['pointerup', 'pointercancel'].forEach((evt) => {
  videoStageEl.addEventListener(evt, () => { pipDragging = false; });
});

// --- Swap which video (yours or your peer's) is shown large ---
const swapBtn = $('swap-btn');
const remoteTileEl = document.querySelector('.video-tile.remote');
const localTileEl = document.querySelector('.video-tile.local');
let mainView = 'remote';

function applyMainPipRoles() {
  const mainTile = mainView === 'remote' ? remoteTileEl : localTileEl;
  const pipTile = mainView === 'remote' ? localTileEl : remoteTileEl;
  mainTile.classList.add('is-main');
  mainTile.classList.remove('is-pip');
  pipTile.classList.add('is-pip');
  pipTile.classList.remove('is-main');
  // Dragged position only makes sense for whichever tile is currently
  // the small one — clear any leftover custom position on swap.
  pipTile.style.left = pipTile.style.top = pipTile.style.right = pipTile.style.bottom = '';
}

swapBtn.onclick = () => {
  mainView = mainView === 'remote' ? 'local' : 'remote';
  applyMainPipRoles();
};

function resetMainPipRoles() {
  mainView = 'remote';
  applyMainPipRoles();
}

// --- Pop the call out into its own always-on-top window ---
const popoutBtn = $('popout-btn');
let pipWindow = null;
let pipHomeParent = null;
let pipHomeNextSibling = null;

popoutBtn.onclick = async () => {
  if (pipWindow) { pipWindow.focus(); return; }

  if (!('documentPictureInPicture' in window)) {
    openFallbackPopout();
    return;
  }

  if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});

  pipWindow = await window.documentPictureInPicture.requestWindow({ width: 420, height: 340 });

  // Bring the app's styling into the pop-out window.
  [...document.styleSheets].forEach((sheet) => {
    try {
      const css = [...sheet.cssRules].map((r) => r.cssText).join('\n');
      const style = document.createElement('style');
      style.textContent = css;
      pipWindow.document.head.appendChild(style);
    } catch {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = sheet.href;
      pipWindow.document.head.appendChild(link);
    }
  });
  pipWindow.document.body.style.margin = '0';
  pipWindow.document.body.style.background = '#000';

  pipHomeParent = videoArea.parentNode;
  pipHomeNextSibling = videoArea.nextSibling;
  videoArea.classList.add('in-pip');
  videoArea.style.left = videoArea.style.top = videoArea.style.right = '';
  pipWindow.document.body.appendChild(videoArea);
  popoutBtn.textContent = '↩️';
  popoutBtn.title = 'Bring back into the page';

  pipWindow.addEventListener('pagehide', () => closePip());
};

function closePip() {
  if (!pipWindow) return;
  try { pipWindow.close(); } catch {}
  pipWindow = null;
  videoArea.classList.remove('in-pip');
  if (pipHomeParent) pipHomeParent.insertBefore(videoArea, pipHomeNextSibling);
  popoutBtn.textContent = '🗔';
  popoutBtn.title = 'Open in a separate window';
}

function openFallbackPopout() {
  // Fallback for browsers without the Document Picture-in-Picture API
  // (e.g. Firefox): a plain popup window the user can drag/resize themselves.
  const w = window.open('', 'p2p-call', 'width=420,height=340,popup=1');
  if (!w) {
    addSystemMessage('Your browser blocked the pop-out window, or does not support it. You can still drag the call panel around this page, or use fullscreen.');
    return;
  }
  w.document.title = 'Call';
  w.document.body.style.margin = '0';
  w.document.body.style.background = '#000';
  pipHomeParent = videoArea.parentNode;
  pipHomeNextSibling = videoArea.nextSibling;
  videoArea.classList.add('in-pip');
  videoArea.style.left = videoArea.style.top = videoArea.style.right = '';
  w.document.body.appendChild(videoArea);
  pipWindow = w;
  popoutBtn.textContent = '↩️';
  popoutBtn.title = 'Bring back into the page';
  w.addEventListener('beforeunload', () => closePip());
}

async function startCall(constraints) {
  if (!pc || inCall) return; // guard against double-starting (was causing "voice call started" again with no way to stop)
  try {
    localStream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    addSystemMessage('Could not access camera/microphone: ' + err.message);
    return;
  }

  localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

  isAudioOnlyCall = !constraints.video;

  if (constraints.video) {
    localVideo.srcObject = localStream;
    showVideoArea({ startMinimized: false }); // I started this call — show it full, not as a popup
  } else {
    audioCallBar.classList.remove('hidden');
    startCallTimer();
  }

  // Update mute/camera controls to reflect current tracks
  updateLocalMediaButtons();

  sendCallSignal(constraints.video ? 'video-start' : 'audio-start');

  inCall = true;
  audioCallBtn.classList.add('active');
  if (constraints.video) videoCallBtn.classList.add('active');
  addSystemMessage(constraints.video ? 'Video call started.' : 'Audio call started.');
}

async function enableLocalMedia(constraints) {
  if (!pc) return;

  const needsAudio = constraints.audio && !(localStream && localStream.getAudioTracks().length > 0);
  const needsVideo = constraints.video && !(localStream && localStream.getVideoTracks().length > 0);
  if (!needsAudio && !needsVideo) return;

  const request = {};
  if (needsAudio) request.audio = true;
  if (needsVideo) request.video = true;

  let newStream;
  try {
    newStream = await navigator.mediaDevices.getUserMedia(request);
  } catch (err) {
    addSystemMessage('Could not access camera/microphone: ' + err.message);
    return;
  }

  if (localStream) {
    newStream.getTracks().forEach((track) => {
      localStream.addTrack(track);
      pc.addTrack(track, localStream);
    });
  } else {
    localStream = newStream;
    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
  }

  if (needsVideo) {
    localVideo.srcObject = localStream;
    showVideoArea({ startMinimized: false });
    addSystemMessage('Your camera is now active.');
  }

  // Make sure control buttons reflect the new tracks
  updateLocalMediaButtons();
}

function sendCallSignal(action) {
  if (dataChannel && dataChannel.readyState === 'open') {
    dataChannel.send(JSON.stringify({ kind: 'call-signal', action }));
  }
}

function handleRemoteCallSignal(action) {
  if (action === 'audio-start') {
    isAudioOnlyCall = true;
    inCall = true;
    audioCallBtn.classList.add('active');
    audioCallBar.classList.remove('hidden');
    startCallTimer();
    addSystemMessage(`${peerName} started an audio call.`);
  } else if (action === 'video-start') {
    isAudioOnlyCall = false;
    inCall = true;
    videoCallBtn.classList.add('active');
    addSystemMessage(`${peerName} started a video call.`);
    // The video panel itself is opened by pc.ontrack once the video
    // track actually arrives.
  } else if (action === 'screen-start') {
    addSystemMessage(`${peerName} started sharing their screen.`);
    // The video panel itself is opened by pc.ontrack once the shared
    // screen's video track actually arrives.
    remoteSharingScreen = true;
    // Hide local self-view so the screenshare uses the full panel
    updateVideoLayout();
  } else if (action === 'screen-end') {
    remoteSharingScreen = false;
    updateVideoLayout();
    if (!inCall) hideVideoArea();
  } else if (action === 'mute') {
    addSystemMessage(`${peerName} muted their microphone.`);
    const tile = document.querySelector('.video-tile.remote');
    if (tile) tile.classList.add('muted');
  } else if (action === 'unmute') {
    addSystemMessage(`${peerName} unmuted their microphone.`);
    const tile = document.querySelector('.video-tile.remote');
    if (tile) tile.classList.remove('muted');
  } else if (action === 'cam-off') {
    addSystemMessage(`${peerName} turned their camera off.`);
    const tile = document.querySelector('.video-tile.remote');
    if (tile) tile.classList.add('video-off');
  } else if (action === 'cam-on') {
    addSystemMessage(`${peerName} turned their camera on.`);
    const tile = document.querySelector('.video-tile.remote');
    if (tile) tile.classList.remove('video-off');
  } else if (action === 'end') {
    endCall(false); // don't echo the signal back — avoids a hangup ping-pong
  }
}

function startCallTimer() {
  callStartTime = Date.now();
  updateCallTimer();
  callTimerInterval = setInterval(updateCallTimer, 1000);
}

function stopCallTimer() {
  if (callTimerInterval) clearInterval(callTimerInterval);
  callTimerInterval = null;
  callStartTime = null;
  audioCallTimerEl.textContent = '00:00';
}

function updateCallTimer() {
  if (!callStartTime) return;
  const secs = Math.floor((Date.now() - callStartTime) / 1000);
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  audioCallTimerEl.textContent = `${mm}:${ss}`;
}

async function toggleScreenShare() {
  if (!pc) return;

  if (!supportsScreenShare) {
    addSystemMessage("Screen sharing isn't supported by this browser — most mobile browsers don't expose it. Try a desktop browser to share your screen.");
    return;
  }

  if (sharingScreen) {
    stopScreenShare();
    return;
  }

  const includeSystem = screenShareAudioBtn && screenShareAudioBtn.classList.contains('active');
  const includeMic = screenShareMicBtn && screenShareMicBtn.classList.contains('active');

  try {
    // Request system audio only if the user enabled the option; video always requested
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: includeSystem });
  } catch (err) {
    return; // user cancelled
  }

  const screenVideoTrack = screenStream.getVideoTracks()[0];
  const screenAudioTrack = screenStream.getAudioTracks()[0];

  // Replace or add video sender
  const videoSender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
  if (videoSender) {
    await videoSender.replaceTrack(screenVideoTrack);
  } else {
    pc.addTrack(screenVideoTrack, screenStream);
  }

  // Apply audio selection (mic / system / both)
  await applyAudioSelection({ includeSystem, includeMic, screenStream });

  localVideo.srcObject = screenStream;
  showVideoArea({ startMinimized: false }); // I started this myself — show it full, not as a popup
  sharingScreen = true;
  screenShareBtn.classList.add('active');
  sendCallSignal('screen-start');
  addSystemMessage('Screen sharing started.');

  // hide the small self-view to let the screenshare occupy full area
  updateVideoLayout();

  screenVideoTrack.onended = () => stopScreenShare();
  if (screenAudioTrack) {
    screenAudioTrack.onended = () => {
      // If audio ends separately, stop screenshare cleanup as well
      if (sharingScreen) stopScreenShare();
    };
  }
}

async function stopScreenShare() {
  if (!sharingScreen) return;
  if (screenStream) screenStream.getTracks().forEach((t) => t.stop());
  screenStream = null;
  sharingScreen = false;
  screenShareBtn.classList.remove('active');
  sendCallSignal('screen-end');
  addSystemMessage('Screen sharing stopped.');

  // Revert video sender to camera track if present, otherwise remove it
  const videoSender = pc && pc.getSenders().find((s) => s.track && s.track.kind === 'video');
  if (videoSender) {
    const camTrack = localStream && localStream.getVideoTracks()[0];
    if (camTrack) {
      await videoSender.replaceTrack(camTrack);
      localVideo.srcObject = localStream;
    } else {
      try { pc.removeTrack(videoSender); } catch {}
      localVideo.srcObject = null;
      if (!inCall) hideVideoArea();
    }
  }

  // Cleanup any mixing/temp mic streams and restore mic audio
  await cleanupAudioSelection();

  // restore local pip visibility now that screenshare stopped
  updateVideoLayout();
}

function endCall(notifyPeer = true) {
  const wasActive = inCall || sharingScreen;
  if (screenStream) { screenStream.getTracks().forEach((t) => t.stop()); screenStream = null; sharingScreen = false; }
  stopLocalMedia();
  if (pc) {
    pc.getSenders().forEach((s) => { if (s.track) { try { pc.removeTrack(s); } catch {} } });
  }
  inCall = false;
  isAudioOnlyCall = false;
  stopCallTimer();
  audioCallBtn.classList.remove('active');
  videoCallBtn.classList.remove('active');
  screenShareBtn.classList.remove('active');
  audioCallBar.classList.add('hidden');
  hideVideoArea();
  localVideo.srcObject = null;
  remoteVideo.srcObject = null;
  remoteSharingScreen = false;
  // reset local UI controls
  if (toggleMicBtn) { toggleMicBtn.textContent = '🔈'; toggleMicBtn.title = 'Mute/Unmute'; }
  if (toggleCamBtn) { toggleCamBtn.textContent = '📷'; toggleCamBtn.title = 'Camera on/off'; }
  if (audioToggleMicBtn) { audioToggleMicBtn.textContent = '🔈'; audioToggleMicBtn.title = 'Mute/Unmute'; }
  // restore layout
  updateVideoLayout();
  if (notifyPeer && wasActive) sendCallSignal('end');
}

function stopLocalMedia() {
  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop());
    localStream = null;
  }
}

// Toggle mute / camera controls
function updateLocalMediaButtons() {
  const hasAudio = localStream && localStream.getAudioTracks().length > 0;
  const hasVideo = localStream && localStream.getVideoTracks().length > 0;
  const audioEnabled = hasAudio ? localStream.getAudioTracks().some(t => t.enabled) : false;
  const videoEnabled = hasVideo ? localStream.getVideoTracks().some(t => t.enabled) : false;
  if (toggleMicBtn) { toggleMicBtn.textContent = audioEnabled ? '🔈' : '🔇'; toggleMicBtn.title = audioEnabled ? 'Mute' : 'Unmute'; }
  if (audioToggleMicBtn) { audioToggleMicBtn.textContent = audioEnabled ? '🔈' : '🔇'; audioToggleMicBtn.title = audioEnabled ? 'Mute' : 'Unmute'; }
  if (toggleCamBtn) { toggleCamBtn.textContent = videoEnabled ? '📷' : '🚫📷'; toggleCamBtn.title = videoEnabled ? 'Turn camera off' : 'Turn camera on'; }
}

// Update layout when a screenshare is active: hide local self-view so
// the screenshare can occupy the full video area.
function updateVideoLayout() {
  const localTile = document.querySelector('.video-tile.local');
  if (!localTile) return;
  if (sharingScreen || remoteSharingScreen) {
    // hide the local small tile entirely
    localTile.style.display = 'none';
    // ensure main occupies full stage (remove pip/main classes on local)
    const remoteTile = document.querySelector('.video-tile.remote');
    if (remoteTile) {
      remoteTile.classList.add('is-main');
      remoteTile.classList.remove('is-pip');
    }
  } else {
    // restore local tile and roles
    localTile.style.display = '';
    applyMainPipRoles();
  }
}

// --- Audio mixing & selection for screen share ---
let tempMicStream = null; // if we request mic separately for mixing
let audioContext = null;
let mixedAudioTrack = null;

async function applyAudioSelection({ includeSystem, includeMic, screenStream }) {
  // includeSystem: boolean (use system/tab audio from screenStream)
  // includeMic: boolean (include microphone audio)
  // screenStream: MediaStream returned by getDisplayMedia (may have audio track)

  // Determine available tracks
  const systemTrack = (includeSystem && screenStream && screenStream.getAudioTracks().length > 0) ? screenStream.getAudioTracks()[0] : null;
  let micTrack = (localStream && localStream.getAudioTracks().length > 0) ? localStream.getAudioTracks()[0] : null;

  // If we need mic and don't have one in localStream, request one (temp)
  if (includeMic && !micTrack) {
    try {
      tempMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micTrack = tempMicStream.getAudioTracks()[0];
    } catch (err) {
      addSystemMessage('Could not access microphone for screen-share mix: ' + err.message);
      micTrack = null;
    }
  }

  // Decide outgoing audio track
  let outgoingAudioTrack = null;

  // If both requested and available, mix them
  if (includeSystem && includeMic && systemTrack && micTrack) {
    // Create AudioContext and mix sources into a destination
    try {
      audioContext = new (window.AudioContext || window.webkitAudioContext)();
      const dest = audioContext.createMediaStreamDestination();
      const sysSrc = audioContext.createMediaStreamSource(new MediaStream([systemTrack]));
      const micSrc = audioContext.createMediaStreamSource(new MediaStream([micTrack]));
      sysSrc.connect(dest);
      micSrc.connect(dest);
      mixedAudioTrack = dest.stream.getAudioTracks()[0];
      outgoingAudioTrack = mixedAudioTrack;
    } catch (err) {
      console.error('Audio mixing failed', err);
      addSystemMessage('Audio mixing failed; sending system audio only.');
      outgoingAudioTrack = systemTrack;
    }
  } else if (includeSystem && systemTrack) {
    outgoingAudioTrack = systemTrack;
  } else if (includeMic && micTrack) {
    outgoingAudioTrack = micTrack;
  } else {
    // neither selected or available — remove audio sender
    outgoingAudioTrack = null;
  }

  // Apply to RTCRtpSender
  const audioSender = pc && pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
  if (audioSender) {
    if (outgoingAudioTrack) {
      try { await audioSender.replaceTrack(outgoingAudioTrack); } catch (err) { console.warn('replaceTrack failed', err); }
    } else {
      try { pc.removeTrack(audioSender); } catch (err) { console.warn('removeTrack failed', err); }
    }
  } else if (outgoingAudioTrack) {
    try { pc.addTrack(outgoingAudioTrack, outgoingAudioTrack.kind ? new MediaStream([outgoingAudioTrack]) : new MediaStream()); } catch (err) { console.warn('addTrack failed', err); }
  }
}

async function cleanupAudioSelection() {
  // Restore microphone if localStream has one
  const audioSender = pc && pc.getSenders().find((s) => s.track && s.track.kind === 'audio');
  if (audioSender) {
    const micTrack = (localStream && localStream.getAudioTracks().length > 0) ? localStream.getAudioTracks()[0] : null;
    if (micTrack) {
      try { await audioSender.replaceTrack(micTrack); } catch (err) { /* ignore */ }
    }
  }

  // Stop and clear temp mic stream
  if (tempMicStream) {
    tempMicStream.getTracks().forEach((t) => t.stop());
    tempMicStream = null;
  }

  // Stop mixed track and close audio context
  if (mixedAudioTrack) {
    try { mixedAudioTrack.stop(); } catch {}
    mixedAudioTrack = null;
  }
  if (audioContext) {
    try { audioContext.close(); } catch {}
    audioContext = null;
  }
}

async function toggleMic() {
  if (!localStream) {
    addSystemMessage('No local audio track available.');
    return;
  }
  const audioTracks = localStream.getAudioTracks();
  if (!audioTracks || audioTracks.length === 0) {
    addSystemMessage('No microphone track present.');
    return;
  }
  const willEnable = !audioTracks[0].enabled;
  audioTracks.forEach((t) => (t.enabled = willEnable));
  updateLocalMediaButtons();
  sendCallSignal(willEnable ? 'unmute' : 'mute');
  addSystemMessage(willEnable ? 'You unmuted your microphone.' : 'You muted your microphone.');
}

async function toggleCamera() {
  if (!pc) return;
  if (localStream && localStream.getVideoTracks().length > 0) {
    const camTrack = localStream.getVideoTracks()[0];
    camTrack.enabled = !camTrack.enabled;
    updateLocalMediaButtons();
    sendCallSignal(camTrack.enabled ? 'cam-on' : 'cam-off');
    addSystemMessage(camTrack.enabled ? 'You turned your camera on.' : 'You turned your camera off.');
    return;
  }
  // No camera track yet — request access and add it into the call
  try {
    await enableLocalMedia({ audio: true, video: true });
    // enableLocalMedia will call updateLocalMediaButtons
    sendCallSignal('cam-on');
    addSystemMessage('You turned your camera on.');
  } catch (err) {
    addSystemMessage('Could not enable camera: ' + (err && err.message ? err.message : err));
  }
}

// ---------------------------------------------------------------
// Chat backup: downloads a .zip you can manually upload anywhere
// ---------------------------------------------------------------
backupBtn.onclick = async () => {
  const zip = new JSZip();
  const exportObj = {
    exportedAt: new Date().toISOString(),
    me: myName,
    peer: peerName,
    messages: chatLog,
  };
  zip.file('chat_backup.json', JSON.stringify(exportObj, null, 2));

  const readableLines = chatLog
    .filter((m) => m.from !== 'system')
    .map((m) => `[${new Date(m.time).toLocaleString()}] ${m.name}: ${m.text}`)
    .join('\n');
  zip.file('chat_backup.txt', readableLines || 'No messages yet.');

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  a.href = url;
  a.download = `chat-backup-${stamp}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

window.addEventListener('beforeunload', () => {
  stopLocalMedia();
  if (screenStream) screenStream.getTracks().forEach((t) => t.stop());
});
