/* ============================================================
   P2P Messenger client
   - Uses the signaling server ONLY to exchange WebRTC SDP/ICE
     metadata, coordinate room creation/joining (incl. optional
     host approval), and help a dropped peer reconnect.
   - Chat messages are encrypted with AES-GCM using a key derived
     from an ephemeral ECDH exchange done directly between the two
     browsers over the WebRTC data channel. The signaling server
     never sees the key or the plaintext.
   - Audio/video/screen share (including system audio while
     screen sharing) ride the same RTCPeerConnection as WebRTC
     media tracks (already DTLS-SRTP encrypted end-to-end).
   ============================================================ */

const $ = (id) => document.getElementById(id);

// ---- DOM: screens ----
const homeScreen = $('home-screen');
const createScreen = $('create-screen');
const joinScreen = $('join-screen');
const lobbyScreen = $('lobby-screen');
const mainScreen = $('main-screen');
const allScreens = [homeScreen, createScreen, joinScreen, lobbyScreen, mainScreen];

// ---- DOM: home ----
const showCreateBtn = $('show-create-btn');
const showJoinBtn = $('show-join-btn');

// ---- DOM: create ----
const createBackBtn = $('create-back-btn');
const createNameInput = $('create-name-input');
const createRoomInput = $('create-room-input');
const createGenerateRoomBtn = $('create-generate-room-btn');
const approvalToggle = $('approval-toggle');
const createSubmitBtn = $('create-submit-btn');
const createStatus = $('create-status');

// ---- DOM: join ----
const joinBackBtn = $('join-back-btn');
const joinNameInput = $('join-name-input');
const joinRoomInput = $('join-room-input');
const joinSubmitBtn = $('join-submit-btn');
const joinStatus = $('join-status');

// ---- DOM: lobby ----
const lobbyIcon = $('lobby-icon');
const lobbyTitle = $('lobby-title');
const lobbyMessage = $('lobby-message');
const lobbyRoomInfo = $('lobby-room-info');
const lobbyRoomCode = $('lobby-room-code');
const lobbyCopyCodeBtn = $('lobby-copy-code-btn');
const lobbyCopyLinkBtn = $('lobby-copy-link-btn');
const joinRequestsEl = $('join-requests');
const lobbyActions = $('lobby-actions');

// ---- DOM: main screen ----
const mainJoinRequestsEl = $('main-join-requests');
const statusDot = $('status-dot');
const statusText = $('status-text');
const messagesEl = $('messages');
const messageInput = $('message-input');
const sendBtn = $('send-btn');
const backupBtn = $('backup-btn');
const leaveRoomBtn = $('leave-room-btn');
const endRoomBtn = $('end-room-btn');
const reconnectBanner = $('reconnect-banner');
const reconnectText = $('reconnect-text');
const reconnectRetryBtn = $('reconnect-retry-btn');

const composerContext = $('composer-context');
const contextLabel = $('context-label');
const contextSnippet = $('context-snippet');
const contextCancelBtn = $('context-cancel-btn');

const audioCallBtn = $('audio-call-btn');
const videoCallBtn = $('video-call-btn');
const panelScreenBtn = $('panel-screen-btn');
const fullscreenBtn = $('fullscreen-btn');
const endCallBtn = $('end-call-btn');
const videoArea = $('video-area');
const localVideo = $('local-video');
const remoteVideo = $('remote-video');

const inviteOverlay = $('call-invite-overlay');
const inviteIcon = $('invite-icon');
const invitePeerName = $('invite-peer-name');
const inviteStatusText = $('invite-status-text');
const inviteCancelBtn = $('invite-cancel-btn');
const inviteDeclineBtn = $('invite-decline-btn');
const inviteAcceptBtn = $('invite-accept-btn');

const audioCallBar = $('audio-call-bar');
const audioCallTimerEl = $('audio-call-timer');
const audioCallEndBtn = $('audio-call-end-btn');
const bubbleCloseBtn = $('bubble-close-btn');
const toggleMicBtn = $('toggle-mic-btn');
const toggleCamBtn = $('toggle-cam-btn');
const switchCameraBtn = $('switch-camera-btn');
const audioToggleMicBtn = $('audio-toggle-mic-btn');

const attachBtn = $('attach-btn');
const fileInput = $('file-input');
const voiceBtn = $('voice-btn');
const recordingBanner = $('recording-banner');
const stopRecordingBtn = $('stop-recording-btn');
const cancelRecordingBtn = $('cancel-recording-btn');

// Screen sharing is not exposed by most mobile browsers (no getDisplayMedia).
const supportsScreenShare = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
if (!supportsScreenShare) {
  panelScreenBtn.disabled = true;
  panelScreenBtn.title = "Screen sharing isn't supported by this browser (most mobile browsers don't expose it — try a desktop browser).";
}

// ---------------------------------------------------------------
// State
// ---------------------------------------------------------------
let ws = null;
let session = null; // { room, id, name, isInitiator, joinMode } — persisted across reloads
let pendingRoom = null;
let pendingAction = null; // 'create' | 'join'
let manualDisconnect = true; // true whenever we shouldn't auto-reconnect (idle, or user left/ended)
let wsReconnectTimer = null;
let wsReconnectAttempts = 0;
const pendingRequests = new Map(); // id -> {id, name} — creator-side join requests awaiting approval

let myId = null;
let myName = 'Me';
let peerId = null;
let peerName = 'Peer';
let isInitiator = false;
let polite = false; // "perfect negotiation" role

let pc = null;
let dataChannel = null;
let makingOffer = false;
let ignoreOffer = false;

let localStream = null;   // camera/mic
let screenStream = null;  // screen share (video + system audio)
let screenAudioSender = null; // RTCRtpSender for the system-audio track, if the OS/browser provided one
let sharingScreen = false;
let remoteSharingScreen = false; // true when the peer is sharing their screen
let remoteMainStreamId = null;   // stream id of the peer's camera/mic — lets us tell screen-share audio apart
let remoteScreenAudioEl = null;  // hidden <audio> element playing the peer's shared system audio
let inCall = false;
let isAudioOnlyCall = false;
let currentFacingMode = 'user'; // 'user' (front) | 'environment' (rear) — phone camera in a video call
let switchingCamera = false;
let callStartTime = null;
let callPhase = 'idle'; // 'idle' | 'outgoing' | 'incoming' | 'active'
let pendingCallType = null; // 'audio' | 'video' — the type being negotiated/rung
let isOnline = false;
let callTimerInterval = null;

let myKeyPair = null;     // ECDH keypair
let sharedKey = null;     // derived AES-GCM CryptoKey
let peerKeySent = false;

let mediaRecorder = null;
let recordedChunks = [];
let recordingStream = null;

const incomingTransfers = new Map(); // transferId -> { meta, chunks: [], received }
const CHUNK_SIZE = 16 * 1024; // raw bytes per chunk, before base64
const BUFFERED_AMOUNT_LOW_THRESHOLD = 256 * 1024;

// Every message (text, file, voice, system) is keyed by a shared id so
// reply/edit/delete can reference it consistently on both sides.
const messagesById = new Map();
const chatLog = []; // flat ordered list of the same entry objects, for backup export
let msgCounter = 0;
let replyContext = null; // { id, name, snippet }
let editContext = null;  // { id, snippet }

// Default STUN-only config, used immediately and while /api/ice-servers is
// in flight. If the server has a self-hosted coturn TURN server configured
// (see server.js / README), refreshIceServers() below replaces this with a
// list that includes it — needed for two peers who are both behind
// carrier-grade NAT (CGNAT), where STUN-only hole-punching can't succeed.
let ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];
async function refreshIceServers() {
  try {
    const res = await fetch('/api/ice-servers');
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.iceServers) && data.iceServers.length) {
      ICE_SERVERS = data.iceServers;
    }
  } catch {
    // Offline briefly, or server predates this endpoint — keep STUN-only.
  }
}
// Kick this off immediately at page load; by the time either peer actually
// creates/joins a room and a connection is set up, this has long since
// resolved (it's a same-origin fetch, far faster than the room handshake).
refreshIceServers();

// ---------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------
function genPeerId() {
  return 'p' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

function genMsgId() {
  return `${myId}-${Date.now().toString(36)}-${++msgCounter}`;
}

function generateRoomCode() {
  const words = ['falcon', 'ember', 'quartz', 'nova', 'raven', 'cobalt', 'delta', 'lynx', 'pixel', 'onyx'];
  const w = words[Math.floor(Math.random() * words.length)];
  return `${w}-${Math.floor(1000 + Math.random() * 9000)}`;
}

function inviteLinkFor(room) {
  return `${location.origin}${location.pathname}?room=${encodeURIComponent(room)}`;
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      return true;
    } catch {
      return false;
    }
  }
}

function flashButton(btn, tempText) {
  const original = btn.textContent;
  btn.textContent = tempText;
  setTimeout(() => { btn.textContent = original; }, 1500);
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function bufToBase64(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf)));
}
function base64ToBuf(b64) {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
}

// ---------------------------------------------------------------
// Session persistence (survives a page reload so a dropped
// connection can be recovered automatically)
// ---------------------------------------------------------------
function saveSession() {
  if (!session) return;
  try { sessionStorage.setItem('p2p-session', JSON.stringify(session)); } catch {}
}
function clearSession() {
  session = null;
  try { sessionStorage.removeItem('p2p-session'); } catch {}
}
function loadSession() {
  try {
    const raw = sessionStorage.getItem('p2p-session');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------
// Screen navigation
// ---------------------------------------------------------------
function showScreen(id) {
  allScreens.forEach((s) => s.classList.toggle('hidden', s.id !== id));
}

function enterCreateScreen() {
  createStatus.textContent = '';
  createStatus.classList.remove('error');
  createSubmitBtn.disabled = false;
  if (!createRoomInput.value) createRoomInput.value = generateRoomCode();
  showScreen('create-screen');
  createNameInput.focus();
}

function enterJoinScreen(prefillRoom) {
  joinStatus.textContent = '';
  joinStatus.classList.remove('error');
  joinSubmitBtn.disabled = false;
  if (prefillRoom) joinRoomInput.value = prefillRoom;
  showScreen('join-screen');
  joinNameInput.focus();
}

showCreateBtn.onclick = () => enterCreateScreen();
showJoinBtn.onclick = () => enterJoinScreen();
createBackBtn.onclick = () => showScreen('home-screen');
joinBackBtn.onclick = () => showScreen('home-screen');
createGenerateRoomBtn.onclick = () => { createRoomInput.value = generateRoomCode(); };

function goHome() {
  manualDisconnect = true;
  if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
  if (ws) { try { ws.close(); } catch {} }
  teardownPeerConnection();
  clearSession();
  resetChatState();
  showScreen('home-screen');
}

function resetChatState() {
  messagesEl.innerHTML = '';
  messagesById.clear();
  chatLog.length = 0;
  peerId = null;
  peerName = 'Peer';
  setComposerContext(null);
  setOnlineStatus(false);
  setReconnecting(false);
  pendingRequests.clear();
}

// ---------------------------------------------------------------
// Create room
// ---------------------------------------------------------------
createSubmitBtn.onclick = () => {
  const room = createRoomInput.value.trim();
  const name = createNameInput.value.trim();
  if (!room) { createStatus.textContent = 'Please enter or generate a room code.'; return; }
  myName = name || 'Host';
  myId = genPeerId();
  const joinMode = approvalToggle.checked ? 'approval' : 'anyone';
  createSubmitBtn.disabled = true;
  createStatus.textContent = 'Creating room…';
  manualDisconnect = false;
  pendingRoom = room;
  pendingAction = 'create';
  openSocket(() => {
    ws.send(JSON.stringify({ type: 'create-room', room, id: myId, name: myName, joinMode }));
  });
};

// ---------------------------------------------------------------
// Join room
// ---------------------------------------------------------------
joinSubmitBtn.onclick = () => {
  const room = joinRoomInput.value.trim();
  const name = joinNameInput.value.trim();
  if (!room) { joinStatus.textContent = 'Please enter a room code.'; return; }
  myName = name || 'Guest';
  myId = genPeerId();
  joinSubmitBtn.disabled = true;
  joinStatus.textContent = 'Connecting…';
  manualDisconnect = false;
  pendingRoom = room;
  pendingAction = 'join';
  openSocket(() => {
    ws.send(JSON.stringify({ type: 'join-room', room, id: myId, name: myName }));
  });
};

function cancelCreateAttempt() {
  manualDisconnect = true;
  if (ws && ws.readyState === WebSocket.OPEN) { try { ws.send(JSON.stringify({ type: 'leave' })); } catch {} }
  if (ws) { try { ws.close(); } catch {} }
  clearSession();
  enterCreateScreen();
}

function cancelJoinAttempt() {
  manualDisconnect = true;
  if (ws) { try { ws.close(); } catch {} }
  clearSession();
  enterJoinScreen();
}

// ---------------------------------------------------------------
// WebSocket signaling layer
// ---------------------------------------------------------------
function openSocket(onOpen) {
  if (ws) { try { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; ws.close(); } catch {} }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new WebSocket(`${proto}://${location.host}`);
  ws = socket;

  socket.onopen = () => {
    if (ws !== socket) return;
    updateRoomControlsEnabled();
    onOpen();
  };

  socket.onmessage = (event) => {
    if (ws !== socket) return;
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    handleServerMessage(data);
  };

  socket.onclose = () => {
    if (ws !== socket) return;
    setOnlineStatus(false);
    updateRoomControlsEnabled();
    if (!manualDisconnect && session) scheduleReconnect();
  };

  socket.onerror = () => {
    if (ws !== socket) return;
    if (pendingAction === 'create' && !createScreen.classList.contains('hidden')) {
      createStatus.textContent = 'Could not reach the signaling server.';
      createSubmitBtn.disabled = false;
    }
    if (pendingAction === 'join' && !joinScreen.classList.contains('hidden')) {
      joinStatus.textContent = 'Could not reach the signaling server.';
      joinSubmitBtn.disabled = false;
    }
  };
}

function updateRoomControlsEnabled() {
  const ready = !!(ws && ws.readyState === WebSocket.OPEN);
  leaveRoomBtn.disabled = !ready;
  endRoomBtn.disabled = !ready;
}

function scheduleReconnect() {
  if (manualDisconnect || !session) return;
  if (wsReconnectTimer) return;
  wsReconnectAttempts++;
  const delay = Math.min(20000, 1000 * Math.pow(1.6, wsReconnectAttempts - 1));
  setReconnecting(true, wsReconnectAttempts);
  wsReconnectTimer = setTimeout(() => {
    wsReconnectTimer = null;
    doRejoin();
  }, delay);
}

function doRejoin() {
  if (manualDisconnect || !session) return;
  openSocket(() => {
    ws.send(JSON.stringify({ type: 'rejoin', room: session.room, id: session.id, name: session.name }));
  });
}

reconnectRetryBtn.onclick = () => {
  if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
  wsReconnectAttempts = 0;
  doRejoin();
};

function setReconnecting(on, attempt) {
  reconnectBanner.classList.toggle('hidden', !on);
  if (on) reconnectText.textContent = attempt > 1 ? `Reconnecting… (attempt ${attempt})` : 'Reconnecting…';
  statusDot.classList.toggle('reconnecting', !!on);
}

// ---------------------------------------------------------------
// Server message dispatch
// ---------------------------------------------------------------
function handleServerMessage(data) {
  switch (data.type) {
    case 'joined': return onJoined(data);
    case 'peer-joined': return onPeerJoined(data);
    case 'peer-left': return onPeerLeft(data);
    case 'peer-reconnecting': return onPeerReconnecting();
    case 'peer-reconnected': return onPeerReconnected();
    case 'rejoin-failed': return onRejoinFailed();
    case 'room-exists': return onRoomExists();
    case 'room-not-found': return onRoomNotFound();
    case 'room-full': return onRoomFull();
    case 'room-ended': return onRoomEnded();
    case 'join-pending': return onJoinPending();
    case 'join-request': return onJoinRequest(data);
    case 'join-declined': return onJoinDeclined();
    case 'signal': return handleSignal(data.data);
    default: return;
  }
}

function onJoined(data) {
  isInitiator = data.initiator;
  polite = !isInitiator;
  session = { room: pendingRoom || (session && session.room), id: myId, name: myName, isInitiator, joinMode: data.joinMode };
  saveSession();
  wsReconnectAttempts = 0;
  setReconnecting(false);
  updateRoomControlsEnabled();
  updateEndRoomVisibility();

  if (data.rejoined) {
    // Mid-session recovery. If a peer is already connected (we're just
    // recovering a flaky drop while chatting), leave the screen alone —
    // a 'peer-joined'/'peer-reconnected' message follows right behind this
    // one and drives the WebRTC side back to the main screen. But if this
    // is a full page reload (all in-memory state, including `peerId`, was
    // wiped) and nobody else happens to be in the room right now, nothing
    // else will ever arrive to move us off the "Reconnecting…" screen we
    // showed at startup — so explicitly restore the right waiting screen.
    if (!peerId) {
      if (isInitiator) {
        showLobbyWaitingForPeer();
      } else {
        showLobbyConnecting();
      }
    }
    return;
  }

  if (isInitiator) {
    showLobbyWaitingForPeer();
  } else {
    showLobbyConnecting();
  }
}

function onPeerJoined(data) {
  peerId = data.id;
  peerName = data.name || 'Peer';
  showMainScreen();
  // Defensive: always start from a clean slate. In every normal flow `pc`
  // is already null here, but tearing down first (a harmless no-op when
  // there's nothing to tear down) guarantees we never build a second,
  // parallel RTCPeerConnection on top of a stale one that's still wired up
  // to send signals under someone else's peer id.
  teardownPeerConnection();
  setupPeerConnection();
}

function onPeerLeft(data) {
  addSystemMessage(`${peerName} left the room.`);
  teardownPeerConnection();
  setOnlineStatus(false);
  peerId = null;
}

function onPeerReconnecting() {
  addSystemMessage(`${peerName}'s connection dropped — waiting for them to reconnect…`);
}

function onPeerReconnected() {
  addSystemMessage(`${peerName} is back — restoring the secure connection…`);
  teardownPeerConnection();
  setupPeerConnection();
}

function onRejoinFailed() {
  setReconnecting(false);
  if (!lobbyScreen.classList.contains('hidden') || !mainScreen.classList.contains('hidden')) {
    showLobbyRejoinFailed();
  }
}

function onRoomExists() {
  createStatus.textContent = 'That room code is already in use — try the 🎲 button for a new one.';
  createStatus.classList.add('error');
  createSubmitBtn.disabled = false;
}

function onRoomNotFound() {
  joinStatus.textContent = "That room code doesn't exist. Double-check it with whoever shared it.";
  joinStatus.classList.add('error');
  joinSubmitBtn.disabled = false;
}

function onRoomFull() {
  joinStatus.textContent = 'That room already has two people in it.';
  joinStatus.classList.add('error');
  joinSubmitBtn.disabled = false;
  showScreen('join-screen');
}

function onRoomEnded() {
  manualDisconnect = true;
  if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
  teardownPeerConnection();
  clearSession();
  showLobbyEnded();
}

function onJoinPending() {
  showLobbyPendingApproval();
}

function onJoinRequest(data) {
  pendingRequests.set(data.id, { id: data.id, name: data.name });
  renderJoinRequests();
  // The host might already be mid-chat with someone else (who left, say),
  // not sitting on the lobby screen — make sure a request like this doesn't
  // go unnoticed just because it's a small banner above the chat.
  if (!mainScreen.classList.contains('hidden')) {
    addSystemMessage(`${data.name} wants to join the room.`);
  }
}

function onJoinDeclined() {
  manualDisconnect = true;
  clearSession();
  showLobbyDeclined();
}

// ---------------------------------------------------------------
// Lobby screen states
// ---------------------------------------------------------------
function clearLobbyActions() { lobbyActions.innerHTML = ''; }
function addLobbyActionButton(label, onClick, primary) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = label;
  if (primary) btn.classList.add('primary-btn');
  btn.onclick = onClick;
  lobbyActions.appendChild(btn);
  return btn;
}

// Requests to join are shown in two places: the lobby (while waiting for
// the first person) and a banner on the main screen (if the host is
// already mid-chat, e.g. an earlier guest left and someone new is asking
// to join). Both stay in sync with the same pendingRequests map.
const joinRequestContainers = [joinRequestsEl, mainJoinRequestsEl].filter(Boolean);

function renderJoinRequests() {
  const html = [...pendingRequests.entries()].map(([id, req]) => `
    <div class="request-card">
      <span><span class="request-name">${escapeHtml(req.name)}</span><span class="request-sub">wants to join</span></span>
      <span class="request-actions">
        <button type="button" class="accept-btn" data-id="${escapeHtml(id)}">Accept</button>
        <button type="button" class="decline-btn" data-id="${escapeHtml(id)}">Decline</button>
      </span>
    </div>
  `).join('');

  joinRequestContainers.forEach((el) => {
    el.innerHTML = html;
    el.classList.toggle('hidden', pendingRequests.size === 0);
  });
}

function handleJoinRequestClick(e) {
  const btn = e.target.closest('button[data-id]');
  if (!btn || !ws) return;
  const id = btn.dataset.id;
  if (btn.classList.contains('accept-btn')) {
    ws.send(JSON.stringify({ type: 'approve-join', id }));
  } else {
    ws.send(JSON.stringify({ type: 'decline-join', id }));
  }
  pendingRequests.delete(id);
  renderJoinRequests();
}
joinRequestContainers.forEach((el) => el.addEventListener('click', handleJoinRequestClick));

function showLobbyWaitingForPeer() {
  lobbyIcon.textContent = '⏳';
  lobbyTitle.textContent = 'Waiting for someone to join…';
  lobbyMessage.textContent = session.joinMode === 'approval'
    ? 'Share the code or link below. Requests to join will show up here for you to accept or decline.'
    : "Share the code or link below. They can join any time you're both online — no need to be online at the same moment.";
  lobbyRoomInfo.classList.remove('hidden');
  lobbyRoomCode.value = session.room;
  renderJoinRequests();
  clearLobbyActions();
  addLobbyActionButton('Cancel & go back', cancelCreateAttempt);
  showScreen('lobby-screen');
}

function showLobbyConnecting() {
  lobbyIcon.textContent = '🔗';
  lobbyTitle.textContent = 'Connecting…';
  lobbyMessage.textContent = 'Joining the room.';
  lobbyRoomInfo.classList.add('hidden');
  joinRequestsEl.classList.add('hidden');
  clearLobbyActions();
  addLobbyActionButton('Cancel', cancelJoinAttempt);
  showScreen('lobby-screen');
}

function showLobbyPendingApproval() {
  lobbyIcon.textContent = '🙋';
  lobbyTitle.textContent = 'Waiting for the host to let you in…';
  lobbyMessage.textContent = "They'll see your name and can accept or decline your request.";
  lobbyRoomInfo.classList.add('hidden');
  joinRequestsEl.classList.add('hidden');
  clearLobbyActions();
  addLobbyActionButton('Cancel', cancelJoinAttempt);
  showScreen('lobby-screen');
}

function showLobbyDeclined() {
  lobbyIcon.textContent = '🚫';
  lobbyTitle.textContent = 'Request declined';
  lobbyMessage.textContent = 'The host declined your request to join this room.';
  lobbyRoomInfo.classList.add('hidden');
  joinRequestsEl.classList.add('hidden');
  clearLobbyActions();
  addLobbyActionButton('Try again', () => enterJoinScreen(pendingRoom));
  addLobbyActionButton('Back to home', goHome);
  showScreen('lobby-screen');
}

function showLobbyEnded() {
  lobbyIcon.textContent = '⛔';
  lobbyTitle.textContent = 'This room has ended';
  lobbyMessage.textContent = 'The host permanently ended this room. Start a new one to keep chatting.';
  lobbyRoomInfo.classList.add('hidden');
  joinRequestsEl.classList.add('hidden');
  clearLobbyActions();
  addLobbyActionButton('Create a new room', () => { resetChatState(); createRoomInput.value = ''; enterCreateScreen(); }, true);
  addLobbyActionButton('Back to home', goHome);
  showScreen('lobby-screen');
}

function showLobbyRejoinFailed() {
  lobbyIcon.textContent = '⚠️';
  lobbyTitle.textContent = "Couldn't reconnect";
  lobbyMessage.textContent = "We couldn't get you back into the room automatically — it may have ended, or too much time passed since you dropped. You can try joining again with the room code.";
  lobbyRoomInfo.classList.add('hidden');
  joinRequestsEl.classList.add('hidden');
  clearLobbyActions();
  const room = session ? session.room : pendingRoom;
  addLobbyActionButton('Try joining again', () => { clearSession(); resetChatState(); enterJoinScreen(room); }, true);
  addLobbyActionButton('Back to home', goHome);
  showScreen('lobby-screen');
}

lobbyCopyCodeBtn.onclick = async () => {
  const ok = await copyToClipboard(session.room);
  flashButton(lobbyCopyCodeBtn, ok ? '✅' : '❌');
};

lobbyCopyLinkBtn.onclick = async () => {
  const ok = await copyToClipboard(inviteLinkFor(session.room));
  flashButton(lobbyCopyLinkBtn, ok ? '🔗 Copied!' : "🔗 Couldn't copy");
};

function showMainScreen() {
  showScreen('main-screen');
  statusText.textContent = 'Peer found, connecting…';
  updateEndRoomVisibility();
  updateRoomControlsEnabled();
}

// The host's only way out is "End room" (permanent, for everyone) — there's
// no separate "Leave" for them, since the room can't meaningfully continue
// without whoever can approve joiners / end it. The guest gets the reverse:
// "Leave" only, since ending the room outright isn't theirs to do.
function updateEndRoomVisibility() {
  const isHost = !!(session && session.isInitiator);
  endRoomBtn.classList.toggle('hidden', !isHost);
  leaveRoomBtn.classList.toggle('hidden', isHost);
}

// ---------------------------------------------------------------
// End room / Leave
// ---------------------------------------------------------------
endRoomBtn.onclick = () => {
  if (!confirm("End this room for everyone? This is permanent — you'll need to create a new room to chat again.")) return;
  manualDisconnect = true;
  if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'end-room' }));
  teardownPeerConnection();
  clearSession();
  showLobbyEnded();
};

leaveRoomBtn.onclick = () => {
  if (session && session.isInitiator) return; // host has no "leave" — only "end room"
  manualDisconnect = true;
  if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
  // Send 'leave' and give it a beat to actually reach the server before we
  // close the socket — closing in the very same tick occasionally raced
  // the send on some browsers, which made the server treat it as a dropped
  // connection (holding the seat for the reconnect grace period) instead of
  // an intentional leave, blocking an immediate rejoin with the same code.
  const socket = ws;
  if (socket && socket.readyState === WebSocket.OPEN) {
    try { socket.send(JSON.stringify({ type: 'leave' })); } catch {}
    setTimeout(() => { try { socket.close(); } catch {} }, 250);
  } else if (socket) {
    try { socket.close(); } catch {}
  }
  teardownPeerConnection();
  clearSession();
  resetChatState();
  showScreen('home-screen');
};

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
  remoteMainStreamId = null;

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
    const track = event.track;
    const stream = event.streams[0];

    if (track.kind === 'video') {
      remoteVideo.srcObject = stream;
      if (!remoteMainStreamId && stream) remoteMainStreamId = stream.id;
      showVideoArea();
      return;
    }

    // Audio track: the first one (or any sharing the same stream as the
    // camera/mic) is the peer's normal call audio. A LATER audio track
    // arriving on a *different* stream is their shared screen's system
    // audio — play it through its own hidden element instead of
    // clobbering the main call audio.
    if (!remoteMainStreamId || !stream || stream.id === remoteMainStreamId) {
      if (!remoteMainStreamId && stream) remoteMainStreamId = stream.id;
      remoteVideo.srcObject = stream;
      return;
    }

    if (!remoteScreenAudioEl) {
      remoteScreenAudioEl = document.createElement('audio');
      remoteScreenAudioEl.autoplay = true;
      remoteScreenAudioEl.id = 'remote-screen-audio';
      remoteScreenAudioEl.style.display = 'none';
      document.body.appendChild(remoteScreenAudioEl);
    }
    remoteScreenAudioEl.srcObject = stream;
    remoteScreenAudioEl.play().catch(() => {});
    track.addEventListener('ended', () => {
      if (remoteScreenAudioEl) remoteScreenAudioEl.srcObject = null;
    });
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
  remoteMainStreamId = null;
  if (remoteScreenAudioEl) { try { remoteScreenAudioEl.srcObject = null; } catch {} }
  stopLocalMedia();

  // Any in-progress call is inherently over once the underlying connection
  // is gone (peer left, a reconnect is rebuilding it, room ended, etc).
  // Without this, a call's "active"/"busy" flags could survive a teardown
  // and linger into the next connection — blocking new calls, or leaving
  // stale video/audio UI showing — for whoever connects next.
  if (screenStream) { screenStream.getTracks().forEach((t) => t.stop()); screenStream = null; }
  screenAudioSender = null;
  sharingScreen = false;
  remoteSharingScreen = false;
  inCall = false;
  isAudioOnlyCall = false;
  callPhase = 'idle';
  pendingCallType = null;
  hideInviteOverlay();
  stopCallTimer();
  audioCallBtn.classList.remove('active');
  videoCallBtn.classList.remove('active');
  panelScreenBtn.classList.remove('active');
  audioCallBar.classList.add('hidden');
  hideVideoArea();
  localVideo.srcObject = null;
  remoteVideo.srcObject = null;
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
        const obj = JSON.parse(plaintext);
        addMessage({ id: payload.id, from: 'them', name: peerName, text: obj.text, replyTo: obj.replyTo || null });
      } catch (err) {
        console.error('decrypt failed', err);
      }
      return;
    }

    if (payload.kind === 'edit' && sharedKey) {
      try {
        const plaintext = await decryptMessage(payload.iv, payload.data);
        const obj = JSON.parse(plaintext);
        applyEdit(payload.id, obj.text);
      } catch (err) {
        console.error('edit decrypt failed', err);
      }
      return;
    }

    if (payload.kind === 'delete') {
      applyDelete(payload.id);
      return;
    }

    if (payload.kind === 'file-meta') {
      addTransferMessage({ id: payload.transferId, kind: payload.fileKind, name: payload.name, size: payload.size, outgoing: false, replyTo: payload.replyTo || null });
      incomingTransfers.set(payload.transferId, {
        meta: payload,
        chunks: new Array(payload.totalChunks),
        received: 0,
      });
      return;
    }

    if (payload.kind === 'file-chunk') {
      const transfer = incomingTransfers.get(payload.transferId);
      if (!transfer) return;
      transfer.chunks[payload.index] = base64ToBuf(payload.data);
      transfer.received += 1;
      updateTransferProgress(payload.transferId, Math.round((transfer.received / transfer.meta.totalChunks) * 100));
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
        finalizeTransfer(transfer.meta.transferId, url, transfer.meta.mime);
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

// ---------------------------------------------------------------
// Online/offline status
// ---------------------------------------------------------------
function setOnlineStatus(online) {
  statusDot.classList.toggle('online', online);
  statusDot.classList.toggle('offline', !online);
  statusText.textContent = online ? `Online with ${peerName}` : 'Offline — waiting for peer';
  messageInput.disabled = !online;
  sendBtn.disabled = !online;
  attachBtn.disabled = !online;
  voiceBtn.disabled = !online;
  isOnline = online;
  updateTopButtonsDisabled();
  if (!online) {
    endCall();
    if (mediaRecorder && mediaRecorder.state !== 'inactive') cancelRecording();
  }
}

function updateTopButtonsDisabled() {
  const busy = callPhase !== 'idle';
  audioCallBtn.disabled = !isOnline || busy;
  videoCallBtn.disabled = !isOnline || busy;
}

// ---------------------------------------------------------------
// Chat: message model (text / file / voice / system) with
// reply, edit, and delete (for me / for everyone)
// ---------------------------------------------------------------
function scrollChatToBottom() {
  messagesEl.parentElement.scrollTop = messagesEl.parentElement.scrollHeight;
}

function addMessage({ id, from, name, text, replyTo }) {
  const entry = {
    id, kind: 'text', from, name, text,
    time: new Date().toISOString(),
    replyTo: replyTo || null,
    edited: false,
    deleted: false,
  };
  messagesById.set(id, entry);
  chatLog.push(entry);
  renderMessageEntry(entry);
  scrollChatToBottom();
}

function addSystemMessage(text) {
  const id = 'sys-' + Date.now().toString(36) + '-' + (++msgCounter);
  const entry = { id, kind: 'system', from: 'system', name: 'System', text, time: new Date().toISOString() };
  messagesById.set(id, entry);
  chatLog.push(entry);
  renderMessageEntry(entry);
  scrollChatToBottom();
}

function metaLineHtml(entry, timeLabel) {
  const namePart = entry.from === 'system' ? '' : `${escapeHtml(entry.name)} · `;
  const editedPart = entry.edited && !entry.deleted ? '<span class="edited-tag">edited</span> ' : '';
  return `<span class="meta">${namePart}${editedPart}${timeLabel}</span>`;
}

function replyQuoteHtml(replyTo) {
  return `<div class="reply-quote" data-jump="${escapeHtml(replyTo.id)}"><span class="rq-name">${escapeHtml(replyTo.name)}</span><span class="rq-text">${escapeHtml(replyTo.snippet)}</span></div>`;
}

function renderMsgActions(entry) {
  const canEdit = entry.from === 'me' && entry.kind === 'text';
  return `
    <span class="msg-actions">
      <button type="button" class="msg-action" data-action="reply" data-id="${escapeHtml(entry.id)}" title="Reply">↩️</button>
      ${canEdit ? `<button type="button" class="msg-action" data-action="edit" data-id="${escapeHtml(entry.id)}" title="Edit">✏️</button>` : ''}
      <button type="button" class="msg-action" data-action="delete" data-id="${escapeHtml(entry.id)}" title="Delete">🗑️</button>
    </span>
  `;
}

function renderMessageEntry(entry) {
  let div = document.getElementById('msg-' + entry.id);
  const isNew = !div;
  if (!div) {
    div = document.createElement('div');
    div.id = 'msg-' + entry.id;
    div.dataset.id = entry.id;
  }

  if (entry.kind === 'system') {
    div.className = 'msg system';
    div.textContent = entry.text;
    if (isNew) messagesEl.appendChild(div);
    return;
  }

  const timeLabel = new Date(entry.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const isFileKind = entry.kind === 'file' || entry.kind === 'voice';

  let className = `msg ${entry.from}`;
  if (isFileKind) className += entry.kind === 'voice' ? ' voice-bubble' : ' file-bubble';
  if (entry.deleted) className += ' deleted';
  div.className = className;

  let html = '';
  if (entry.replyTo && !entry.deleted) html += replyQuoteHtml(entry.replyTo);

  if (entry.deleted) {
    html += `<span class="deleted-text">🚫 ${entry.from === 'me' ? 'You deleted this message' : 'This message was deleted'}</span>`;
    html += metaLineHtml(entry, timeLabel);
  } else if (entry.kind === 'text') {
    html += escapeHtml(entry.text);
    html += metaLineHtml(entry, timeLabel);
    html += renderMsgActions(entry);
  } else if (isFileKind) {
    const fm = entry.fileMeta;
    if (fm.status !== 'done') {
      html += `
        <div class="file-row">
          <span class="file-icon">${entry.kind === 'voice' ? '🎤' : '📎'}</span>
          <div class="file-info">
            <span class="file-name">${escapeHtml(fm.name)}</span>
            <span class="file-size">${formatBytes(fm.size)} · ${entry.from === 'me' ? 'sending…' : 'receiving…'}</span>
          </div>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${fm.pct || 0}%"></div></div>
      `;
    } else if (entry.kind === 'voice') {
      html += `
        <audio controls src="${fm.url}"></audio>
        <span class="file-error hidden">⚠️ Couldn't play this voice message in your browser.</span>
      `;
    } else {
      const isImage = fm.mime && fm.mime.startsWith('image/');
      html += `
        ${isImage ? `<img class="file-thumb" src="${fm.url}" alt="${escapeHtml(fm.name)}" />` : ''}
        <div class="file-row">
          <span class="file-icon">📎</span>
          <div class="file-info">
            <span class="file-name">${escapeHtml(fm.name)}</span>
            <span class="file-size">${formatBytes(fm.size)}</span>
          </div>
        </div>
        <a class="file-download" href="${fm.url}" download="${escapeHtml(fm.name)}">Download</a>
      `;
    }
    html += metaLineHtml(entry, timeLabel);
    html += renderMsgActions(entry);
  }

  div.innerHTML = html;

  if (entry.kind === 'voice' && !entry.deleted && entry.fileMeta.status === 'done') {
    const audioEl = div.querySelector('audio');
    const errEl = div.querySelector('.file-error');
    if (audioEl && errEl) audioEl.addEventListener('error', () => errEl.classList.remove('hidden'));
  }

  if (isNew) messagesEl.appendChild(div);
}

function snippetFor(entry) {
  if (entry.kind === 'file') return `📎 ${entry.fileMeta.name}`;
  if (entry.kind === 'voice') return '🎤 Voice message';
  if (entry.deleted) return 'This message was deleted';
  const text = entry.text || '';
  return text.length > 80 ? text.slice(0, 80) + '…' : text;
}

function jumpToMessage(id) {
  const el = document.getElementById('msg-' + id);
  if (!el) { addSystemMessage("That message isn't visible anymore."); return; }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1200);
}

// ---- Reply / edit composer context ----
function setComposerContext(mode, data) {
  if (mode === 'reply') {
    replyContext = data;
    editContext = null;
    contextLabel.textContent = `Replying to ${data.name}`;
    contextSnippet.textContent = data.snippet;
    composerContext.classList.remove('hidden');
    sendBtn.textContent = 'Send';
    messageInput.value = '';
  } else if (mode === 'edit') {
    editContext = data;
    replyContext = null;
    contextLabel.textContent = 'Editing message';
    contextSnippet.textContent = data.snippet;
    composerContext.classList.remove('hidden');
    sendBtn.textContent = 'Save';
    messageInput.value = data.currentText;
  } else {
    replyContext = null;
    editContext = null;
    composerContext.classList.add('hidden');
    sendBtn.textContent = 'Send';
  }
  if (!messageInput.disabled) messageInput.focus();
}

contextCancelBtn.onclick = () => setComposerContext(null);

messageInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendChatMessage();
  if (e.key === 'Escape' && (replyContext || editContext)) setComposerContext(null);
});
sendBtn.onclick = sendChatMessage;

async function sendChatMessage() {
  const text = messageInput.value.trim();
  if (!text || !dataChannel || dataChannel.readyState !== 'open' || !sharedKey) return;

  if (editContext) {
    const id = editContext.id;
    const entry = messagesById.get(id);
    messageInput.value = '';
    if (!entry || entry.deleted) { setComposerContext(null); return; }
    const enc = await encryptMessage(JSON.stringify({ text, replyTo: entry.replyTo || null }));
    dataChannel.send(JSON.stringify({ kind: 'edit', id, iv: enc.iv, data: enc.data }));
    applyEdit(id, text);
    setComposerContext(null);
    return;
  }

  const id = genMsgId();
  const replyTo = replyContext ? { id: replyContext.id, name: replyContext.name, snippet: replyContext.snippet } : null;
  const enc = await encryptMessage(JSON.stringify({ text, replyTo }));
  dataChannel.send(JSON.stringify({ kind: 'msg', id, iv: enc.iv, data: enc.data }));
  addMessage({ id, from: 'me', name: myName, text, replyTo });
  messageInput.value = '';
  setComposerContext(null);
}

// ---- Message action buttons (reply / edit / delete), delegated ----
messagesEl.addEventListener('click', (e) => {
  const quote = e.target.closest('.reply-quote');
  if (quote) { jumpToMessage(quote.dataset.jump); return; }

  const actionBtn = e.target.closest('.msg-action');
  if (!actionBtn) return;
  const action = actionBtn.dataset.action;
  const id = actionBtn.dataset.id;
  const entry = messagesById.get(id);
  if (!entry) return;

  if (action === 'reply') {
    setComposerContext('reply', {
      id: entry.id,
      name: entry.from === 'me' ? myName : entry.name,
      snippet: snippetFor(entry),
    });
  } else if (action === 'edit') {
    if (entry.kind !== 'text') return;
    setComposerContext('edit', { id: entry.id, currentText: entry.text, snippet: snippetFor(entry) });
  } else if (action === 'delete') {
    openDeleteMenu(entry, actionBtn);
  }
});

// ---- Delete menu (delete for me / delete for everyone) ----
let openMenuEl = null;
function closeDeleteMenu() { if (openMenuEl) { openMenuEl.remove(); openMenuEl = null; } }
document.addEventListener('click', (e) => {
  if (openMenuEl && !e.target.closest('.delete-menu') && !e.target.closest('[data-action="delete"]')) closeDeleteMenu();
});

function openDeleteMenu(entry, btn) {
  closeDeleteMenu();
  const menu = document.createElement('div');
  menu.className = 'delete-menu';
  const opts = [];
  if (entry.from === 'me') opts.push({ label: 'Delete for everyone', action: 'everyone' });
  opts.push({ label: 'Delete for me', action: 'me' });
  menu.innerHTML = opts.map((o) => `<button type="button" data-del="${o.action}">${o.label}</button>`).join('');
  document.body.appendChild(menu);
  const rect = btn.getBoundingClientRect();
  menu.style.top = (rect.bottom + window.scrollY + 4) + 'px';
  menu.style.left = Math.min(rect.left + window.scrollX, window.innerWidth - 190) + 'px';
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-del]');
    if (!b) return;
    deleteMessage(entry.id, b.dataset.del === 'everyone');
    closeDeleteMenu();
  });
  openMenuEl = menu;
}

function deleteMessage(id, forEveryone) {
  const entry = messagesById.get(id);
  if (!entry) return;
  if (forEveryone && entry.from === 'me' && dataChannel && dataChannel.readyState === 'open') {
    dataChannel.send(JSON.stringify({ kind: 'delete', id }));
  }
  applyDelete(id);
}

function applyDelete(id) {
  const entry = messagesById.get(id);
  if (!entry || entry.kind === 'system') return;
  entry.deleted = true;
  if ((entry.kind === 'file' || entry.kind === 'voice') && entry.fileMeta && entry.fileMeta.url) {
    try { URL.revokeObjectURL(entry.fileMeta.url); } catch {}
  }
  renderMessageEntry(entry);
}

function applyEdit(id, newText) {
  const entry = messagesById.get(id);
  if (!entry || entry.deleted || entry.kind !== 'text') return;
  entry.text = newText;
  entry.edited = true;
  renderMessageEntry(entry);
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

function addTransferMessage({ id, kind, name, size, outgoing, replyTo }) {
  const entry = {
    id, kind, from: outgoing ? 'me' : 'them', name: outgoing ? myName : peerName,
    time: new Date().toISOString(),
    replyTo: replyTo || null,
    edited: false,
    deleted: false,
    fileMeta: { name, size, mime: null, url: null, status: outgoing ? 'sending' : 'receiving', pct: 0 },
  };
  messagesById.set(id, entry);
  chatLog.push(entry);
  renderMessageEntry(entry);
  scrollChatToBottom();
  return entry;
}

function updateTransferProgress(id, pct) {
  const entry = messagesById.get(id);
  if (entry && entry.fileMeta) entry.fileMeta.pct = pct;
  const div = document.getElementById('msg-' + id);
  if (!div) return;
  const fill = div.querySelector('.progress-fill');
  if (fill) fill.style.width = pct + '%';
}

function finalizeTransfer(id, url, mime) {
  const entry = messagesById.get(id);
  if (!entry) return;
  entry.fileMeta.url = url;
  entry.fileMeta.mime = mime;
  entry.fileMeta.status = 'done';
  renderMessageEntry(entry);
  scrollChatToBottom();
}

async function sendFileOverDataChannel(file, fileKind) {
  if (!dataChannel || dataChannel.readyState !== 'open' || !sharedKey) {
    addSystemMessage('Cannot send — not connected.');
    return;
  }

  const transferId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const replyTo = replyContext ? { id: replyContext.id, name: replyContext.name, snippet: replyContext.snippet } : null;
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
    replyTo,
  }));

  addTransferMessage({ id: transferId, kind: fileKind, name: file.name, size: file.size, outgoing: true, replyTo });
  setComposerContext(null);

  dataChannel.bufferedAmountLowThreshold = BUFFERED_AMOUNT_LOW_THRESHOLD;

  for (let i = 0; i < totalChunks; i++) {
    const chunk = cipherBytes.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    if (dataChannel.bufferedAmount > BUFFERED_AMOUNT_LOW_THRESHOLD) {
      await new Promise((resolve) => dataChannel.addEventListener('bufferedamountlow', resolve, { once: true }));
    }
    dataChannel.send(JSON.stringify({ kind: 'file-chunk', transferId, index: i, data: bufToBase64(chunk) }));
    updateTransferProgress(transferId, Math.round(((i + 1) / totalChunks) * 100));
  }

  dataChannel.send(JSON.stringify({ kind: 'file-end', transferId }));

  const localBlob = new Blob([arrayBuffer], { type: file.type });
  const localUrl = URL.createObjectURL(localBlob);
  finalizeTransfer(transferId, localUrl, file.type);
}

// ---------------------------------------------------------------
// Calls: ring → accept/decline, like a real phone call. Nothing
// touches the mic or camera until the callee actually accepts.
// ---------------------------------------------------------------
audioCallBtn.onclick = () => sendCallInvite('audio');
videoCallBtn.onclick = () => sendCallInvite('video');

function sendCallInvite(type) {
  if (!pc || callPhase !== 'idle') return;
  callPhase = 'outgoing';
  pendingCallType = type;
  showInviteOverlay('outgoing', type);
  sendCallSignal(type === 'video' ? 'invite-video' : 'invite-audio');
  updateTopButtonsDisabled();
}

function showInviteOverlay(direction, type) {
  inviteIcon.textContent = type === 'video' ? '🎥' : '🎙️';
  invitePeerName.textContent = peerName;
  inviteStatusText.textContent = direction === 'outgoing'
    ? `Calling… (${type === 'video' ? 'video' : 'audio'})`
    : `Incoming ${type === 'video' ? 'video' : 'audio'} call`;
  inviteCancelBtn.classList.toggle('hidden', direction !== 'outgoing');
  inviteDeclineBtn.classList.toggle('hidden', direction !== 'incoming');
  inviteAcceptBtn.classList.toggle('hidden', direction !== 'incoming');
  inviteOverlay.classList.remove('hidden');
}

function hideInviteOverlay() {
  inviteOverlay.classList.add('hidden');
}

inviteCancelBtn.onclick = () => {
  if (callPhase !== 'outgoing') return;
  sendCallSignal('cancel');
  callPhase = 'idle';
  pendingCallType = null;
  hideInviteOverlay();
  updateTopButtonsDisabled();
};

inviteDeclineBtn.onclick = () => {
  if (callPhase !== 'incoming') return;
  sendCallSignal('decline');
  callPhase = 'idle';
  pendingCallType = null;
  hideInviteOverlay();
  updateTopButtonsDisabled();
};

inviteAcceptBtn.onclick = async () => {
  if (callPhase !== 'incoming') return;
  const type = pendingCallType;
  hideInviteOverlay();
  // Request fullscreen synchronously within this click, before any `await` —
  // browsers revoke the "user gesture" needed for the Fullscreen API once
  // the call stack unwinds past an awaited async boundary.
  if (type === 'video') attemptMobileFullscreen();
  sendCallSignal('accept');
  const ok = await startCall({ audio: true, video: type === 'video' });
  if (!ok) {
    sendCallSignal('end');
    callPhase = 'idle';
    pendingCallType = null;
    updateTopButtonsDisabled();
  }
};

endCallBtn.onclick = endCall;
audioCallEndBtn.onclick = endCall;
panelScreenBtn.onclick = toggleScreenShare;

if (toggleMicBtn) toggleMicBtn.onclick = () => toggleMic();
if (toggleCamBtn) toggleCamBtn.onclick = () => toggleCamera();
if (audioToggleMicBtn) audioToggleMicBtn.onclick = () => toggleMic();

// True Fullscreen API request for mobile — this is what actually hides the
// browser's address bar (the CSS "full mobile view" alone just fills the
// visible viewport, chrome and all). Browsers only allow this from inside a
// direct user gesture (a click/tap), so `requestFullscreen()` must be the
// first thing called, with no `await` ahead of it in the same handler.
// Also tries to lock the screen to landscape, matching how a call/screen
// share is actually viewed — harmless if unsupported.
function requestMobileFullscreen() {
  // Requesting fullscreen on #video-area only works once it's actually
  // visible — at the moment a call is accepted it's still display:none
  // (showVideoArea() only runs later, once getUserMedia succeeds), and
  // some browsers throw SYNCHRONOUSLY for a fullscreen request on a
  // display:none element rather than just rejecting the promise. That
  // synchronous throw was escaping uncaught and killing the rest of the
  // click handler it ran inside of — including, critically, the call
  // "accept" signal that was supposed to be sent right after it, which is
  // why accepting a video call looked like it silently did nothing. Fall
  // back to fullscreening the page itself when the panel isn't visible
  // yet; once it is (e.g. re-expanding an already-active call), target it
  // directly as before for the nicer fullscreen layout.
  const targetVisible = videoArea.requestFullscreen && !videoArea.classList.contains('hidden');
  const el = targetVisible ? videoArea : document.documentElement;
  return el.requestFullscreen({ navigationUI: 'hide' }).then(() => {
    if (screen.orientation && screen.orientation.lock) {
      screen.orientation.lock('landscape').catch(() => {});
    }
  });
}

// Best-effort auto-fullscreen, called from genuine user-gesture handlers
// (accepting a call, tapping the minimized call bubble to expand it,
// toggling the camera on) so people don't have to separately hunt for and
// tap the ⛶ button just to get rid of the address bar.
function attemptMobileFullscreen() {
  if (!mobileCallMQ.matches || document.fullscreenElement) return;
  // Wrapped in try/catch on top of the .catch() below as a hard guarantee:
  // this is a pure nice-to-have, so no failure mode of the Fullscreen API —
  // sync throw or async rejection alike, on this browser or some future
  // one — should ever be able to break whatever gesture handler called us.
  try {
    requestMobileFullscreen().catch(() => {
      // Fullscreen isn't available/allowed here — the CSS full-screen call
      // view still works fine, just with the browser's address bar visible.
    });
  } catch {
    // Synchronous failure — same story, just ignore it.
  }
}

fullscreenBtn.onclick = async () => {
  if (pipWindow) return;
  if (mobileCallMQ.matches) {
    try {
      if (!document.fullscreenElement) {
        await requestMobileFullscreen();
      } else {
        if (screen.orientation && screen.orientation.unlock) { try { screen.orientation.unlock(); } catch {} }
        await document.exitFullscreen();
      }
      return;
    } catch (err) {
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
  if (!document.fullscreenElement && screen.orientation && screen.orientation.unlock) {
    try { screen.orientation.unlock(); } catch {}
  }
});

function showVideoArea(opts = {}) {
  const wasHidden = videoArea.classList.contains('hidden');
  isAudioOnlyCall = false;
  audioCallBar.classList.add('hidden');
  stopCallTimer();
  videoArea.classList.remove('hidden');
  if (!wasHidden) {
    updateVideoLayout();
    return;
  }
  resetMainPipRoles();
  const shouldMinimize = mobileCallMQ.matches && opts.startMinimized !== false;
  setMobileMinimized(shouldMinimize);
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
const bubbleDragThreshold = 8;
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
    setMobileMinimized(false);
    attemptMobileFullscreen();
  }
});
videoArea.addEventListener('pointercancel', () => { bubbleDragging = false; });

bubbleCloseBtn.onclick = (e) => {
  e.stopPropagation();
  endCall();
};

// --- Drag the floating call panel anywhere on screen (desktop only) ---
const callPanelHeader = $('call-panel-header');
// Keep this identical to the CSS `@media` query in style.css that gates the
// full-screen mobile call view — matching on width OR height so a phone
// rotated to landscape (width can exceed 768px, but the short side stays
// phone-sized) still gets the full-screen treatment instead of falling back
// to the small desktop floating panel.
const mobileCallMQ = window.matchMedia('(max-width: 768px), (max-height: 500px)');
let dragOffsetX = 0, dragOffsetY = 0, dragging = false;

callPanelHeader.addEventListener('pointerdown', (e) => {
  if (mobileCallMQ.matches) return;
  if (e.target.closest('button')) return;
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

// --- Mobile only: drag the small self-view thumbnail ---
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
  if (!pc) return false;
  currentFacingMode = 'user'; // a fresh call starts on the front camera, like getUserMedia's default
  try {
    localStream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    addSystemMessage('Could not access camera/microphone: ' + err.message);
    return false;
  }

  localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

  isAudioOnlyCall = !constraints.video;
  callPhase = 'active';
  inCall = true;

  if (constraints.video) {
    localVideo.srcObject = localStream;
    showVideoArea({ startMinimized: false });
  } else {
    audioCallBar.classList.remove('hidden');
    startCallTimer();
  }

  updateLocalMediaButtons();

  audioCallBtn.classList.add('active');
  if (constraints.video) videoCallBtn.classList.add('active');
  updateTopButtonsDisabled();
  addSystemMessage(constraints.video ? 'Video call started.' : 'Audio call started.');
  return true;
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

  updateLocalMediaButtons();
}

function sendCallSignal(action) {
  if (dataChannel && dataChannel.readyState === 'open') {
    dataChannel.send(JSON.stringify({ kind: 'call-signal', action }));
  }
}

function handleRemoteCallSignal(action) {
  if (action === 'invite-audio' || action === 'invite-video') {
    const type = action === 'invite-video' ? 'video' : 'audio';
    if (callPhase !== 'idle') {
      sendCallSignal('busy');
      return;
    }
    callPhase = 'incoming';
    pendingCallType = type;
    showInviteOverlay('incoming', type);
    updateTopButtonsDisabled();
  } else if (action === 'accept') {
    if (callPhase !== 'outgoing') return;
    hideInviteOverlay();
    const type = pendingCallType;
    startCall({ audio: true, video: type === 'video' }).then((ok) => {
      if (!ok) {
        sendCallSignal('end');
        callPhase = 'idle';
        pendingCallType = null;
        updateTopButtonsDisabled();
      }
    });
  } else if (action === 'decline') {
    if (callPhase !== 'outgoing') return;
    hideInviteOverlay();
    addSystemMessage(`${peerName} declined the call.`);
    callPhase = 'idle';
    pendingCallType = null;
    updateTopButtonsDisabled();
  } else if (action === 'cancel') {
    if (callPhase !== 'incoming') return;
    hideInviteOverlay();
    addSystemMessage(`${peerName} cancelled the call.`);
    callPhase = 'idle';
    pendingCallType = null;
    updateTopButtonsDisabled();
  } else if (action === 'busy') {
    hideInviteOverlay();
    addSystemMessage(`${peerName} is already in a call.`);
    callPhase = 'idle';
    pendingCallType = null;
    updateTopButtonsDisabled();
  } else if (action === 'screen-start') {
    addSystemMessage(`${peerName} started sharing their screen.`);
    remoteSharingScreen = true;
    updateVideoLayout();
  } else if (action === 'screen-end') {
    remoteSharingScreen = false;
    updateVideoLayout();
    if (remoteScreenAudioEl) remoteScreenAudioEl.srcObject = null;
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
    endCall(false);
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

// ---------------------------------------------------------------
// Screen sharing — system/tab audio is always requested and sent
// alongside the video, riding as a second audio track on the same
// peer connection. Your microphone track is completely separate
// and untouched by any of this.
// ---------------------------------------------------------------
async function toggleScreenShare() {
  if (!pc || !inCall || isAudioOnlyCall) return;

  if (!supportsScreenShare) {
    addSystemMessage("Screen sharing isn't supported by this browser — most mobile browsers don't expose it. Try a desktop browser to share your screen.");
    return;
  }

  if (sharingScreen) {
    stopScreenShare();
    return;
  }

  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  } catch (err) {
    return; // user cancelled the picker
  }

  const screenVideoTrack = screenStream.getVideoTracks()[0];
  const screenAudioTrack = screenStream.getAudioTracks()[0] || null;

  const videoSender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
  if (videoSender) {
    await videoSender.replaceTrack(screenVideoTrack);
  } else {
    pc.addTrack(screenVideoTrack, screenStream);
  }

  if (screenAudioTrack) {
    screenAudioSender = pc.addTrack(screenAudioTrack, screenStream);
    addSystemMessage('Sharing your screen with system audio. Your microphone is unaffected — use the mute button to control it.');
  } else {
    screenAudioSender = null;
    addSystemMessage("Screen sharing started, but your browser/OS didn't provide system audio for this share (this varies by platform — sharing a Chrome tab usually includes audio; a whole screen on macOS often doesn't). Your microphone is unaffected.");
  }

  localVideo.srcObject = screenStream;
  sharingScreen = true;
  panelScreenBtn.classList.add('active');
  sendCallSignal('screen-start');
  updateVideoLayout();
  updateSwitchCameraVisibility(); // camera switch doesn't apply while sharing the screen

  screenVideoTrack.onended = () => stopScreenShare();
  if (screenAudioTrack) screenAudioTrack.onended = () => { if (sharingScreen) stopScreenShare(); };
}

async function stopScreenShare() {
  if (!sharingScreen) return;
  if (screenStream) screenStream.getTracks().forEach((t) => t.stop());
  screenStream = null;
  sharingScreen = false;
  panelScreenBtn.classList.remove('active');
  sendCallSignal('screen-end');
  addSystemMessage('Screen sharing stopped.');

  const videoSender = pc && pc.getSenders().find((s) => s.track && s.track.kind === 'video');
  if (videoSender) {
    const camTrack = localStream && localStream.getVideoTracks()[0];
    if (camTrack) {
      await videoSender.replaceTrack(camTrack);
      localVideo.srcObject = localStream;
    } else {
      try { pc.removeTrack(videoSender); } catch {}
      localVideo.srcObject = null;
    }
  }

  if (screenAudioSender && pc) {
    try { pc.removeTrack(screenAudioSender); } catch {}
    screenAudioSender = null;
  }

  updateVideoLayout();
  updateSwitchCameraVisibility(); // camera switch is available again now that the camera is back
}

function endCall(notifyPeer = true) {
  const wasActive = inCall || sharingScreen;
  if (screenStream) { screenStream.getTracks().forEach((t) => t.stop()); screenStream = null; sharingScreen = false; }
  screenAudioSender = null;
  // Each call gets a fresh local media stream (a new random stream id from
  // getUserMedia), so if a second call starts later in the same session,
  // the *next* incoming stream should be treated as the new "main" one —
  // otherwise its audio track would be mistaken for screen-share audio
  // (wrong stream id) and get routed to the hidden element instead of the
  // normal call audio.
  remoteMainStreamId = null;
  stopLocalMedia();
  if (pc) {
    pc.getSenders().forEach((s) => { if (s.track) { try { pc.removeTrack(s); } catch {} } });
  }
  inCall = false;
  isAudioOnlyCall = false;
  callPhase = 'idle';
  pendingCallType = null;
  hideInviteOverlay();
  stopCallTimer();
  audioCallBtn.classList.remove('active');
  videoCallBtn.classList.remove('active');
  panelScreenBtn.classList.remove('active');
  audioCallBar.classList.add('hidden');
  hideVideoArea();
  localVideo.srcObject = null;
  remoteVideo.srcObject = null;
  if (remoteScreenAudioEl) remoteScreenAudioEl.srcObject = null;
  remoteSharingScreen = false;
  if (toggleMicBtn) { toggleMicBtn.textContent = '🔈'; toggleMicBtn.title = 'Mute/Unmute'; }
  if (toggleCamBtn) { toggleCamBtn.textContent = '📷'; toggleCamBtn.title = 'Camera on/off'; }
  if (audioToggleMicBtn) { audioToggleMicBtn.textContent = '🔈'; audioToggleMicBtn.title = 'Mute/Unmute'; }
  updateVideoLayout();
  updateSwitchCameraVisibility();
  updateTopButtonsDisabled();
  if (notifyPeer && wasActive) sendCallSignal('end');
}

function stopLocalMedia() {
  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop());
    localStream = null;
  }
}

function updateLocalMediaButtons() {
  const hasAudio = localStream && localStream.getAudioTracks().length > 0;
  const hasVideo = localStream && localStream.getVideoTracks().length > 0;
  const audioEnabled = hasAudio ? localStream.getAudioTracks().some((t) => t.enabled) : false;
  const videoEnabled = hasVideo ? localStream.getVideoTracks().some((t) => t.enabled) : false;
  if (toggleMicBtn) { toggleMicBtn.textContent = audioEnabled ? '🔈' : '🔇'; toggleMicBtn.title = audioEnabled ? 'Mute' : 'Unmute'; }
  if (audioToggleMicBtn) { audioToggleMicBtn.textContent = audioEnabled ? '🔈' : '🔇'; audioToggleMicBtn.title = audioEnabled ? 'Mute' : 'Unmute'; }
  if (toggleCamBtn) { toggleCamBtn.textContent = videoEnabled ? '📷' : '🚫📷'; toggleCamBtn.title = videoEnabled ? 'Turn camera off' : 'Turn camera on'; }
  updateSwitchCameraVisibility();
}

// Switching between front/rear camera only makes sense on a phone, with an
// actual camera track active (not screen sharing, which replaces the
// outgoing video with the shared screen instead).
function updateSwitchCameraVisibility() {
  if (!switchCameraBtn) return;
  const hasVideo = localStream && localStream.getVideoTracks().length > 0;
  const show = mobileCallMQ.matches && hasVideo && !sharingScreen;
  switchCameraBtn.classList.toggle('hidden', !show);
}

function updateVideoLayout() {
  const localTile = document.querySelector('.video-tile.local');
  if (!localTile) return;
  if (sharingScreen || remoteSharingScreen) {
    localTile.style.display = 'none';
    const remoteTile = document.querySelector('.video-tile.remote');
    if (remoteTile) {
      remoteTile.classList.add('is-main');
      remoteTile.classList.remove('is-pip');
    }
  } else {
    localTile.style.display = '';
    applyMainPipRoles();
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
  attemptMobileFullscreen(); // must happen before any `await` below to keep the user-gesture window
  if (localStream && localStream.getVideoTracks().length > 0) {
    const camTrack = localStream.getVideoTracks()[0];
    camTrack.enabled = !camTrack.enabled;
    updateLocalMediaButtons();
    sendCallSignal(camTrack.enabled ? 'cam-on' : 'cam-off');
    addSystemMessage(camTrack.enabled ? 'You turned your camera on.' : 'You turned your camera off.');
    return;
  }
  try {
    await enableLocalMedia({ audio: true, video: true });
    sendCallSignal('cam-on');
    addSystemMessage('You turned your camera on.');
  } catch (err) {
    addSystemMessage('Could not enable camera: ' + (err && err.message ? err.message : err));
  }
}

// Switch between a phone's front and rear camera mid-call. Grabs a fresh
// track with the opposite facingMode and swaps it into the existing video
// sender via replaceTrack — this is the same technique screen sharing uses
// to change what's being sent without renegotiating the whole connection,
// so the peer's view updates in place and the microphone is untouched.
if (switchCameraBtn) switchCameraBtn.onclick = () => switchCamera();

async function switchCamera() {
  if (!pc || !localStream || sharingScreen || switchingCamera) return;
  const oldTrack = localStream.getVideoTracks()[0];
  if (!oldTrack) return;

  const wantedFacingMode = currentFacingMode === 'user' ? 'environment' : 'user';
  switchingCamera = true;
  switchCameraBtn.disabled = true;

  try {
    let newStream;
    try {
      newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { exact: wantedFacingMode } },
        audio: false,
      });
    } catch (err) {
      // Some devices/browsers reject an `exact` facingMode they don't have
      // a matching camera for — fall back to a non-exact request, which
      // just asks for a *preferred* facing mode instead of demanding it.
      newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: wantedFacingMode },
        audio: false,
      });
    }

    const newTrack = newStream.getVideoTracks()[0];
    newTrack.enabled = oldTrack.enabled;

    const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender) await sender.replaceTrack(newTrack);

    localStream.removeTrack(oldTrack);
    oldTrack.stop();
    localStream.addTrack(newTrack);
    localVideo.srcObject = localStream;

    currentFacingMode = wantedFacingMode;
    addSystemMessage(`Switched to the ${wantedFacingMode === 'environment' ? 'rear' : 'front'} camera.`);
  } catch (err) {
    addSystemMessage("Couldn't switch camera: " + (err && err.message ? err.message : err));
  } finally {
    switchingCamera = false;
    switchCameraBtn.disabled = false;
  }
}

// ---------------------------------------------------------------
// Chat backup: downloads a .zip you can manually upload anywhere
// ---------------------------------------------------------------
backupBtn.onclick = async () => {
  try {
    if (typeof JSZip === 'undefined') {
      addSystemMessage("Backup failed: the zip library didn't load (check your internet connection and try again).");
      return;
    }

    const zip = new JSZip();
    const exportObj = {
      exportedAt: new Date().toISOString(),
      me: myName,
      peer: peerName,
      messages: chatLog,
    };
    zip.file('chat_backup.json', JSON.stringify(exportObj, null, 2));

    const readableLines = chatLog
      .filter((m) => m.kind !== 'system')
      .map((m) => {
        let body;
        if (m.deleted) body = '[deleted]';
        else if (m.kind === 'text') body = m.text;
        else if (m.fileMeta) body = `[${m.kind === 'voice' ? 'voice message' : 'file'}: ${m.fileMeta.name}]`;
        else body = '';
        return `[${new Date(m.time).toLocaleString()}] ${m.name}: ${body}`;
      })
      .join('\n');
    zip.file('chat_backup.txt', readableLines || 'No messages yet.');

    const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');

    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = url;
    a.download = `chat-backup-${stamp}.zip`;
    document.body.appendChild(a);
    a.click();

    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 2000);
  } catch (err) {
    console.error('Backup failed', err);
    addSystemMessage('Backup failed: ' + (err && err.message ? err.message : err));
  }
};

window.addEventListener('beforeunload', () => {
  stopLocalMedia();
  if (screenStream) screenStream.getTracks().forEach((t) => t.stop());
});

// ---------------------------------------------------------------
// Startup: resume a saved session (page reload while connected),
// or follow an invite link (?room=...), or show the home screen.
// ---------------------------------------------------------------
function bootstrap() {
  const urlRoom = new URLSearchParams(location.search).get('room');
  if (urlRoom) history.replaceState(null, '', location.pathname);

  const saved = loadSession();
  if (saved && saved.room && saved.id) {
    session = saved;
    myId = saved.id;
    myName = saved.name;
    isInitiator = saved.isInitiator;
    polite = !isInitiator;
    pendingRoom = saved.room;
    pendingAction = isInitiator ? 'create' : 'join';
    manualDisconnect = false;
    showLobbyConnecting();
    lobbyTitle.textContent = 'Reconnecting…';
    lobbyMessage.textContent = 'Picking up where you left off.';
    doRejoin();
    return;
  }

  if (urlRoom) {
    enterJoinScreen(urlRoom);
    return;
  }

  showScreen('home-screen');
}

bootstrap();
