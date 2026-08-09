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

// ---- Icon set: self-contained inline SVGs (no external font/CDN), clean
// minimal line-icon style. Referenced by name from <span data-icon="..">
// placeholders in index.html and swapped dynamically for toggle states. ----
const ICONS = {
  lock: '<path d="M7 11V7a5 5 0 0 1 10 0v4"/><rect x="3" y="11" width="18" height="11" rx="2"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="M21 2 11.4 11.6"/><path d="M15.5 7.5l3 3L22 7l-3-3"/>',
  dice: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.1"/><circle cx="16" cy="8" r="1.1"/><circle cx="8" cy="16" r="1.1"/><circle cx="16" cy="16" r="1.1"/><circle cx="12" cy="12" r="1.1"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  hourglass: '<path d="M6 3h12"/><path d="M6 21h12"/><path d="M6 3c0 5 6 6.5 6 9s-6 4-6 9"/><path d="M18 3c0 5-6 6.5-6 9s6 4 6 9"/>',
  ban: '<circle cx="12" cy="12" r="10"/><line x1="4.9" y1="4.9" x2="19.1" y2="19.1"/>',
  alertTriangle: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  power: '<path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  phoneOff: '<path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45c.86.33 1.75.56 2.66.7A2 2 0 0 1 22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="1" y1="1" x2="23" y2="23"/>',
  video: '<polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/>',
  videoOff: '<path d="M16 16v1a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2m5.66 0H14a2 2 0 0 1 2 2v3.34l1 1L23 7v10"/><line x1="1" y1="1" x2="23" y2="23"/>',
  mic: '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>',
  micOff: '<path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/><line x1="1" y1="1" x2="23" y2="23"/>',
  refreshCw: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  screenShare: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/><polyline points="9 10 12 7 15 10"/><line x1="12" y1="7" x2="12" y2="13"/>',
  pip: '<rect x="2" y="4" width="20" height="14" rx="2"/><rect x="12" y="12" width="8" height="6" rx="1"/>',
  maximize: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
  minimize: '<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/>',
  chevronDown: '<polyline points="6 9 12 15 18 9"/>',
  chevronUp: '<polyline points="18 15 12 9 6 15"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  paperclip: '<path d="M21.44 11.05 12.25 20.24a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
  pencil: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/>',
  reply: '<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>',
  doorExit: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  server: '<rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/>',
  home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
  qrCode: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><line x1="14" y1="14" x2="14" y2="14.01"/><line x1="18" y1="14" x2="18" y2="14.01"/><line x1="14" y1="18" x2="14" y2="18.01"/><line x1="18" y1="18" x2="18" y2="18.01"/><line x1="21" y1="14" x2="21" y2="21"/><line x1="14" y1="21" x2="18" y2="21"/>',
  cursorPointer: '<path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51z"/>',
  eraser: '<path d="M20 20H8.6a2 2 0 0 1-1.41-.59l-4.6-4.6a2 2 0 0 1 0-2.82l10-10a2 2 0 0 1 2.82 0l5.6 5.6a2 2 0 0 1 0 2.82L13.4 18"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  network: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.5 8.5-.16.05-.34.05-.5 0C8 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  film: '<rect x="2" y="3" width="20" height="18" rx="2" ry="2"/><line x1="7" y1="3" x2="7" y2="21"/><line x1="17" y1="3" x2="17" y2="21"/><line x1="2" y1="9" x2="22" y2="9"/><line x1="2" y1="15" x2="22" y2="15"/>',
  fileText: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>',
  shieldCheck: '<path d="M20 13c0 5-3.5 7.5-7.5 8.5-.16.05-.34.05-.5 0C8 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  moreVertical: '<circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/>',
  // ---- Whiteboard tool icons ----
  highlighter: '<path d="m9 11-6 6v3h3l6-6"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
  typeTool: '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>',
  stickyNote: '<path d="M3 3h12l6 6v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M15 3v6h6"/>',
  square: '<rect x="3" y="3" width="18" height="18" rx="2"/>',
  circle: '<circle cx="12" cy="12" r="9"/>',
  minus: '<line x1="5" y1="12" x2="19" y2="12"/>',
  arrowRight: '<line x1="4" y1="12" x2="17" y2="12"/><polyline points="11 5 18 12 11 19"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  undo: '<path d="M3 7v6h6"/><path d="M3 13a9 9 0 1 0 3-7.7L3 7"/>',
  redo: '<path d="M21 7v6h-6"/><path d="M21 13a9 9 0 1 1-3-7.7L21 7"/>',
  sparkles: '<path d="M9.5 2 11 6.5 15.5 8 11 9.5 9.5 14 8 9.5 3.5 8 8 6.5 9.5 2z"/><path d="M18.5 13 19.5 16 22.5 17 19.5 18 18.5 21 17.5 18 14.5 17 17.5 16z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
};

function svgIcon(name) {
  // class="icon-svg" makes sizing self-contained on the <svg> itself (see
  // style.css) instead of depending on a wrapping .icon element — several
  // call sites (setIcon() on a <button> directly, or svgIcon() spliced
  // straight into a template string) don't have that wrapper, and an
  // unsized inline SVG falls back to the browser's 300x150 default box,
  // which then gets clipped by a small button/overflow:hidden into
  // looking blank instead of just "the wrong size".
  return `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

function setIcon(el, name) {
  if (el) el.innerHTML = svgIcon(name);
}

// For a button that carries a text label alongside its icon (the "more"
// menu items) — setIcon() would otherwise nuke the whole button's
// innerHTML, label included. This targets just the inner [data-icon] span
// instead, leaving any sibling label text alone.
function setBtnIcon(btn, name) {
  setIcon((btn && btn.querySelector('[data-icon]')) || btn, name);
}

function paintIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => setIcon(el, el.dataset.icon));
}
paintIcons();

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
const lobbyToggleQrBtn = $('lobby-toggle-qr-btn');
const lobbyQrWrap = $('lobby-qr-wrap');
const lobbyQrCanvas = $('lobby-qr-canvas');
const joinRequestsEl = $('join-requests');
const lobbyActions = $('lobby-actions');

// ---- DOM: main screen ----
const mainJoinRequestsEl = $('main-join-requests');
const statusDot = $('status-dot');
const statusText = $('status-text');
const connectionMethodEl = $('connection-method');
const connectionMethodIconEl = $('connection-method-icon');
const connectionMethodLabelEl = $('connection-method-label');
const rosterToggleBtn = $('roster-toggle-btn');
const rosterCountEl = $('roster-count');
const rosterPanel = $('roster-panel');
const rosterListEl = $('roster-list');

// Safety-number-style E2EE verification overlay (see computeSafetyCode()).
const safetyCodeOverlay = $('safety-code-overlay');
const safetyCodePeerNameEl = $('safety-code-peer-name');
const safetyCodeValueEl = $('safety-code-value');
const safetyCodeVerifyBtn = $('safety-code-verify-btn');
const safetyCodeCloseBtn = $('safety-code-close-btn');
const messagesEl = $('messages');
const messageInput = $('message-input');
const sendBtn = $('send-btn');
const backupBtn = $('backup-btn');
const padBtn = $('pad-btn');
const codePadPanel = $('code-pad-panel');
const codePadTextarea = $('code-pad-textarea');
const padTabCodeBtn = $('pad-tab-code');
const padTabBoardBtn = $('pad-tab-board');
const padCopyBtn = $('pad-copy-btn');
const padClearBtn = $('pad-clear-btn');
const padCloseBtn = $('pad-close-btn');
const boardMaximizeBtn = $('board-maximize-btn');
// ---- Whiteboard ("Board" tab) DOM refs ----
const boardPanel = $('board-panel');
const boardToolbar = $('board-toolbar');
const boardCanvas = $('board-canvas');
const boardCanvasWrap = $('board-canvas-wrap');
const boardCursorsLayer = $('board-cursors-layer');
const boardTextEditor = $('board-text-editor');
const boardImageBtn = $('board-image-btn');
const boardImageInput = $('board-image-input');
const boardColorInput = $('board-color-input');
const boardWidthInput = $('board-width-input');
const boardUndoBtn = $('board-undo-btn');
const boardRedoBtn = $('board-redo-btn');
const boardDeleteBtn = $('board-delete-btn');
const boardMoreBtn = $('board-more-btn');
const boardMoreMenu = $('board-more-menu');
const boardGridToggle = $('board-grid-toggle');
const boardGridCheck = $('board-grid-check');
const boardBgSwatches = $('board-bg-swatches');
const boardPresentBtn = $('board-present-btn');
const boardAiBtn = $('board-ai-btn');
const boardAiMenu = $('board-ai-menu');
const boardPresentBanner = $('board-present-banner');
const boardPresentText = $('board-present-text');
const boardStopFollowBtn = $('board-stop-follow-btn');
const boardZoomOutBtn = $('board-zoom-out-btn');
const boardZoomInBtn = $('board-zoom-in-btn');
const boardZoomLevel = $('board-zoom-level');
const boardFitBtn = $('board-fit-btn');
const memoryWarningBanner = $('memory-warning-banner');
const memoryWarningText = $('memory-warning-text');
const memoryWarningBackupBtn = $('memory-warning-backup-btn');
const memoryWarningDismissBtn = $('memory-warning-dismiss-btn');
const leaveRoomBtn = $('leave-room-btn');
const endRoomBtn = $('end-room-btn');
const reconnectBanner = $('reconnect-banner');
const reconnectText = $('reconnect-text');
const reconnectRetryBtn = $('reconnect-retry-btn');

const p2pFallbackBanner = $('p2p-fallback-banner');
const p2pFallbackWhyBtn = $('p2p-fallback-why-btn');
const p2pFallbackDetail = $('p2p-fallback-detail');
const p2pFallbackProceedBtn = $('p2p-fallback-proceed-btn');
const p2pFallbackPeerReadyHint = $('p2p-fallback-peer-ready-hint');
const P2P_FALLBACK_PROCEED_LABEL = p2pFallbackProceedBtn ? p2pFallbackProceedBtn.textContent : 'Proceed with backup relay';

const composerContext = $('composer-context');
const contextLabel = $('context-label');
const contextSnippet = $('context-snippet');
const contextCancelBtn = $('context-cancel-btn');
const typingIndicatorEl = $('typing-indicator');

const audioCallBtn = $('audio-call-btn');
const videoCallBtn = $('video-call-btn');
const panelScreenBtn = $('panel-screen-btn');
const annotateBtn = $('annotate-btn');
const annotateClearBtn = $('annotate-clear-btn');
const annotationCanvas = $('annotation-canvas');
const fullscreenBtn = $('fullscreen-btn');
const desktopMinimizeBtn = $('desktop-minimize-btn');
const endCallBtn = $('end-call-btn');
const videoArea = $('video-area');
const localVideo = $('local-video');
const remoteVideo = $('remote-video');
const videoStage = $('video-stage');
const callPanelTimerEl = $('call-panel-timer');
const callMoreBtn = $('call-more-btn');
const callMoreMenu = $('call-more-menu');

const inviteOverlay = $('call-invite-overlay');
const inviteIcon = $('invite-icon');
const invitePeerName = $('invite-peer-name');
const inviteStatusText = $('invite-status-text');
const inviteCancelBtn = $('invite-cancel-btn');
const inviteDeclineBtn = $('invite-decline-btn');
const inviteAcceptBtn = $('invite-accept-btn');

const audioCallBar = $('audio-call-bar');
const audioCallLabelEl = audioCallBar ? audioCallBar.querySelector('.acb-label') : null;
const audioCallTimerEl = $('audio-call-timer');
const audioCallEndBtn = $('audio-call-end-btn');
const bubbleCloseBtn = $('bubble-close-btn');
const toggleMicBtn = $('toggle-mic-btn');
const toggleCamBtn = $('toggle-cam-btn');
const switchCameraBtn = $('switch-camera-btn');
const audioToggleMicBtn = $('audio-toggle-mic-btn');

// Group (3+ person) audio calls — a separate, simpler flow from the 1:1
// call UI above; see the big comment near groupCallState below for why.
const groupCallInviteOverlay = $('group-call-invite-overlay');
const groupInvitePeerName = $('group-invite-peer-name');
const groupInviteDeclineBtn = $('group-invite-decline-btn');
const groupInviteAcceptBtn = $('group-invite-accept-btn');
const groupCallBar = $('group-call-bar');
const groupCallLabelEl = groupCallBar ? groupCallBar.querySelector('.acb-label') : null;
const groupCallTimerEl = $('group-call-timer');
const groupCallRosterEl = $('group-call-roster');
const groupCallMuteBtn = $('group-call-mute-btn');
const groupCallLeaveBtn = $('group-call-leave-btn');
const groupCallJoinableBar = $('group-call-joinable-bar');
const groupJoinableLabel = $('group-joinable-label');
const groupCallJoinBtn = $('group-call-join-btn');
const groupInviteIcon = $('group-invite-icon');
const groupInviteStatusText = $('group-invite-status-text');

// Group video calls — same ringing/accept/decline/leave flow as group
// audio above (see handleGroupCallSignal), but with a per-peer video grid
// instead of hidden <audio> elements. Kept as its own DOM/panel so the
// mature group-audio code path above is untouched when calls stay audio.
const groupVideoArea = $('group-video-area');
const groupVideoHeader = $('group-video-header');
const groupVideoTimerEl = $('group-video-timer');
const groupVideoGrid = $('group-video-grid');
const groupToggleMicBtn = $('group-toggle-mic-btn');
const groupToggleCamBtn = $('group-toggle-cam-btn');
const groupSwitchCameraBtn = $('group-switch-camera-btn');
const groupVideoFullscreenBtn = $('group-video-fullscreen-btn');
const groupDesktopMinimizeBtn = $('group-desktop-minimize-btn');
const groupVideoLeaveBtn = $('group-video-leave-btn');
const groupVideoBubbleCloseBtn = $('group-video-bubble-close-btn');
const groupCallMoreBtn = $('group-call-more-btn');
const groupCallMoreMenu = $('group-call-more-menu');

const attachBtn = $('attach-btn');
const fileInput = $('file-input');
const voiceBtn = $('voice-btn');

// Attachment preview (before-send) + drag-and-drop hint overlay.
const attachmentPreviewOverlay = $('attachment-preview-overlay');
const attachmentPreviewBody = $('attachment-preview-body');
const attachmentPreviewNameEl = $('attachment-preview-name');
const attachmentPreviewSizeEl = $('attachment-preview-size');
const attachmentPreviewCloseBtn = $('attachment-preview-close-btn');
const attachmentPreviewCancelBtn = $('attachment-preview-cancel-btn');
const attachmentPreviewSendBtn = $('attachment-preview-send-btn');
const dropZoneOverlay = $('drop-zone-overlay');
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
let isInitiator = false; // room-level: am I the one who created it (host UI/permissions only)

// Mirrors server.js's MAX_ROOM_SIZE — used only for user-facing copy here
// (the server is the actual source of truth/enforcement).
const MAX_ROOM_SIZE = 5;

// ---------------------------------------------------------------
// Mesh peer connections. A room can hold more than 2 people (see
// MAX_ROOM_SIZE-equivalent enforcement server-side) — every participant
// holds a direct, independently-negotiated, independently-encrypted
// RTCPeerConnection to every OTHER participant. `peers` is the source of
// truth for all of that: keyed by peer id, one entry per connection.
//
// Calls (audio/video), screen share, and annotation are deliberately kept
// 1:1-only for now (see updateCallAvailability/callEligiblePeer below) —
// building a full N-way video grid + group screen-share is a distinct,
// much bigger follow-up. Because of that restriction, the large block of
// existing call/screen-share/annotation code below still reads a small set
// of bare "mirror" variables (peerId, peerName, pc, dataChannel, sharedKey,
// peerIsFirefox) exactly as it did before mesh support existed — see
// syncPrimaryMirror(), which keeps those mirrors pointed at the sole other
// peer whenever calls are actually possible (and clears them otherwise, so
// calls simply can't start in a 3+ person room). Chat, file transfer, and
// the shared pad do NOT use the mirror — they operate on every entry in
// `peers` directly, since those features genuinely need to work with
// everyone in the room at once.
const peers = new Map();

// "Perfect negotiation" needs exactly one side of each pair to be the
// deterministic offerer ("impolite") — in the old 1:1 code this was just
// "the room creator". With N people, any two peers might both be guests
// (neither one the room creator), so the tie-break has to work for ANY
// pair: compare their own ids and let the lexicographically smaller one be
// the offerer. Both sides compute this the same way independently, so they
// always agree without needing to ask the server.
function isOffererFor(otherId) {
  return myId < otherId;
}

function makePeerEntry(id, name) {
  return {
    id,
    name: name || 'Peer',
    pc: null,
    dataChannel: null,
    polite: !isOffererFor(id),
    makingOffer: false,
    ignoreOffer: false,
    sharedKey: null,
    isFirefox: false,
    // Set once the ECDH key exchange completes — a short numeric code
    // derived from both raw public keys (see computeSafetyCode()) that
    // both sides can compare out-of-band to detect a signaling-server
    // MITM, plus whether this person has actually confirmed it locally.
    peerPublicKeyB64: null,
    safetyCode: null,
    verified: false,
    // Reconnect grace, relay-fallback consent, and LAN/direct/relay
    // detection are all genuinely per-connection — a route that needs a
    // relay between me and Alice says nothing about me and Bob — so each
    // lives on the entry rather than as a bare global. See the P2P-fallback
    // and connection-method sections below for how these get used.
    reconnectTimer: null,
    p2pOnlyTimer: null,
    localProceedConsent: false,
    remoteProceedConsent: false,
    relayNoticeSent: false,
    connectionMethod: null,
    debugConnLogged: false,
    rttHistory: [],
    remoteMainStreamId: null,
  };
}

function peerList() { return [...peers.values()]; }
// The one other peer, when (and only when) calls are actually possible.
// New 1:1 calls can only ever be *started* while there's exactly one other
// person in the room (see audioCallBtn/videoCallBtn — anything more and
// sendGroupCallInvite() takes over instead). But a 1:1 call already in
// progress needs to keep working even if a 3rd person joins mid-call —
// without this fallback, the moment peers.size ticks up to 2, this
// returned null, syncPrimaryMirror() nulled out `pc`/`dataChannel` for
// the ongoing call's peer, and the call got yanked out from under both
// participants purely because someone else joined the room, with no
// actual disconnection involved. So: still exactly one other person →
// that's the eligible peer as before; otherwise, if a call is actively
// running with someone (callPhase/inCall), keep pointing at THEM
// specifically as long as their connection is still up, rather than
// dropping the reference just because the room grew.
function callEligiblePeer() {
  if (peers.size === 1) return peers.values().next().value;
  if (peerId && (callPhase !== 'idle' || inCall)) {
    const entry = peers.get(peerId);
    if (entry && entry.dataChannel && entry.dataChannel.readyState === 'open') return entry;
  }
  return null;
}
function connectedPeers() { return peerList().filter((e) => e.dataChannel && e.dataChannel.readyState === 'open'); }

// Keeps the legacy bare call/screen-share/annotation code (which predates
// mesh support and only ever needs to know about ONE other person) pointed
// at the right connection. See the big comment on `peers` above.
function syncPrimaryMirror() {
  const entry = callEligiblePeer();
  if (entry) {
    peerId = entry.id;
    peerName = entry.name;
    pc = entry.pc;
    dataChannel = entry.dataChannel;
    sharedKey = entry.sharedKey;
    peerIsFirefox = entry.isFirefox;
  } else {
    // Either nobody else is here, or there are 2+ other people — either
    // way calls aren't available, so there's no single connection to mirror.
    peerId = null;
    peerName = peers.size > 1 ? 'the group' : 'Peer';
    pc = null;
    dataChannel = null;
    sharedKey = null;
    peerIsFirefox = false;
  }
  updateCallAvailability();
}

let peerId = null;
let peerName = 'Peer';
let pc = null;
let dataChannel = null;
let sharedKey = null;      // mirrors the call-eligible peer's derived AES-GCM key
let peerIsFirefox = false; // mirrors the call-eligible peer's browser (see pickFileChunkSizeFor())

// The RTCPeerConnection's own "disconnected" state is often transient —
// ICE frequently recovers from a brief network blip — or a backgrounded/
// minimized tab being throttled — on its own within a while. Instead of
// tearing down chat/calls the instant it happens, this timer gives it a
// grace window to recover before actually treating the connection as gone
// (matching the 30s reconnect window used server-side for the signaling
// socket, so the two stay in sync).
const DATA_CHANNEL_RECONNECT_GRACE_MS = 30000;

let localStream = null;   // camera/mic
let screenStream = null;  // screen share (video + system audio)
let screenAudioSender = null; // RTCRtpSender for the system-audio track, if the OS/browser provided one
let cameraStoppedForScreenShare = false; // true if we powered the camera off for the current share (see toggleScreenShare)
let wasCameraEnabledBeforeShare = true;  // remembers on/off so stopping the share restores the same state
let sharingScreen = false;
let remoteSharingScreen = false; // true when the peer is sharing their screen
let remoteMainStreamId = null;   // stream id of the peer's camera/mic — lets us tell screen-share audio apart

// ---- Screen-share annotation: a shared drawing layer over whichever tile
// is currently showing the shared screen (yours if you're sharing, the
// peer's if they are). Strokes are plain (unencrypted-at-this-layer) JSON
// over the data channel — same trust model as the other call-signal
// messages, since the data channel itself already rides on a direct
// peer-to-peer DTLS connection the server can't read. ----
let annotationCtx = null;
let annotateMode = false;   // true while THIS side is actively drawing
let annotateDrawing = false; // true while a stroke is mid-pointerdown
let annotateLast = null;    // last normalized {x,y} point, for line segments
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

let myKeyPair = null;     // ECDH keypair — one for me, shared across every pairwise connection
let myRawPubKeyB64 = null; // cached raw export of myKeyPair.publicKey, set once in ensureKeyPair()
let currentSafetyCodePeerId = null; // whichever peer's code the safety-code overlay is currently showing

// Narrow, defensive browser check used only for one specific known
// cross-browser WebRTC interop issue (see pickFileChunkSizeFor()) — not for
// general feature-gating, which should always prefer feature detection.
// Excludes Firefox for iOS, which is required by Apple to use the same
// WebKit engine as Safari under the hood, so it doesn't share Firefox's
// native (Gecko) data channel implementation or its quirks.
function isFirefoxBased() {
  const ua = navigator.userAgent || '';
  return /Firefox\//.test(ua) && !/FxiOS/.test(ua);
}

let mediaRecorder = null;
let recordedChunks = [];
let recordingStream = null;

const incomingTransfers = new Map(); // transferId -> { meta, fromId, chunks/writer, received, writeChain }
const pendingOutgoingFiles = new Map(); // transferId -> { file, fileKind, replyTo, toId } — offered but not yet accepted
const pendingDiskWriters = new Map(); // transferId -> FileSystemWritableFileStream|null, set at accept time
const cancelledTransfers = new Set(); // transferIds either side has cancelled — checked by in-flight loops
// Large (above-LARGE_FILE_THRESHOLD) transfers we're actively SENDING,
// tracked so a mid-transfer disconnect can resume from where it left off
// instead of restarting — transferId -> { file, fileKind, replyTo, toId,
// chunkSize, totalChunks, sentChunks, name, size }. See
// handleOutgoingTransferError() and attemptResumeTransfersWith().
const resumableOutgoingTransfers = new Map();
// One shared chat bubble representing a small file sent to everyone at
// once (see beginFileTransfer) — groupId -> { subs: Map(peerId -> {status, pct}) }.
// Large files skip this entirely: each recipient gets their own
// independent offer/bubble, same as the original 1:1 flow, since each
// person accepting or declining on their own schedule doesn't aggregate
// cleanly into one shared status.
const outgoingGroupTransfers = new Map();
// Raw bytes per chunk — sent as raw binary (see buildChunkFrame/parseChunkFrame
// below). Each chunk is read/encrypted/sent independently, so memory use
// during a transfer stays flat regardless of the file's total size.
//
// The safe upper bound for a single dataChannel.send() call isn't a fixed
// number — it depends on what both browsers actually negotiated for this
// specific connection, and mixed browser pairings (e.g. Firefox <-> Chromium)
// can be far more limited than same-family pairings. Rather than guess, we
// read the real negotiated ceiling off RTCSctpTransport.maxMessageSize once
// the connection is up (see pickFileChunkSizeFor()) and use as much of it as is
// sensible — this lets the common case (same browser on both ends, e.g. two
// Chrome tabs on the same LAN) send much bigger chunks and go faster, while
// still falling back to this conservative, already-proven-reliable default
// for any connection where that isn't available or doesn't report more.
const DEFAULT_CHUNK_SIZE = 64 * 1024;
const MIN_CHUNK_SIZE = 16 * 1024; // WebRTC-spec-recommended floor, safe across every browser combination
const MAX_CHUNK_SIZE = 256 * 1024; // cap even on fast connections — keeps progress/backpressure/cancel responsive
const CHUNK_FRAME_MARGIN = 512; // headroom below the connection's real limit for our frame header + protocol overhead

// Per-peer, since maxMessageSize/browser-family are properties of one
// specific connection — a fast same-browser link to Alice and a
// Firefox-limited link to Bob can easily need different chunk sizes at the
// same time.
function pickFileChunkSizeFor(entry) {
  // Real-world interop testing has found data channel messages above ~64KB
  // aren't reliably safe once different browser engines are involved, and
  // Firefox sending to a Chromium-based peer on an ordered/reliable channel
  // (what we use) drops to a 16KB ceiling even below that — regardless of
  // what either side's own maxMessageSize reports. So: if we're the one
  // sending from Firefox, stay at the universally-safe floor; if we're
  // sending TO a Firefox peer, cap at the tested-safe default instead of
  // reaching for the bigger same-engine optimization below.
  if (isFirefoxBased()) return MIN_CHUNK_SIZE;
  if (entry.isFirefox) return DEFAULT_CHUNK_SIZE;

  const conn = entry.pc;
  const reported = conn && conn.sctp && typeof conn.sctp.maxMessageSize === 'number' ? conn.sctp.maxMessageSize : 0;
  if (!reported || !isFinite(reported) || reported <= 0) return DEFAULT_CHUNK_SIZE;
  const safe = reported - CHUNK_FRAME_MARGIN;
  return Math.max(MIN_CHUNK_SIZE, Math.min(MAX_CHUNK_SIZE, safe));
}

const BUFFERED_AMOUNT_LOW_THRESHOLD = 1024 * 1024;
// Above this size, ask before sending instead of pushing it straight
// through — mirrors LocalSend's "incoming transfer" prompt, so nobody's
// connection gets tied up by a multi-GB file they didn't agree to receive.
const LARGE_FILE_THRESHOLD = 25 * 1024 * 1024;
// Only desktop Chrome/Edge/Opera support showSaveFilePicker (writing
// straight to disk as chunks arrive). Everywhere else — every phone, plus
// desktop Firefox/Safari — has to hold the whole file in RAM while
// receiving, so we cap how big a file those devices will accept rather
// than risk the tab crashing partway through a multi-hundred-MB transfer.
const NO_DISK_WRITE_RECEIVE_CAP = 500 * 1024 * 1024;

// ---------------------------------------------------------------
// Memory budget for RAM-held media. There's no server-side history —
// everything (images, voice notes, files that weren't written straight to
// disk) lives in this tab's memory for as long as the chat is open. That's
// fine normally, but a long conversation with several attachments can add
// up enough to strain the browser. We track total bytes for finalized
// transfers that ended up in RAM (i.e. NOT saved via showSaveFilePicker),
// warn well before it's a problem, and — if the user doesn't back up —
// automatically drop the oldest attachments to keep memory bounded rather
// than letting the tab crash.
// ---------------------------------------------------------------
const MEMORY_WARNING_BYTES = 400 * 1024 * 1024;
const MEMORY_LIMIT_BYTES = 500 * 1024 * 1024;
const MEMORY_KEEP_BYTES = 100 * 1024 * 1024; // floor left after auto-cleanup
let sessionMediaBytes = 0;
let memoryWarningDismissed = false;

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

// Out of respect for people's bandwidth/privacy preferences, a fresh
// connection always tries a genuinely direct peer-to-peer route FIRST —
// by only offering STUN servers, so the browser can't reach for the relay
// even if it wanted to. TURN is only added afterward, and only once the
// person on each end has explicitly agreed to it (see the P2P-fallback
// banner below). If no TURN server is configured on the backend at all,
// this list is identical to ICE_SERVERS and the fallback flow never
// triggers, since it wouldn't offer anything new.
function stunOnlyIceServers() {
  return ICE_SERVERS.filter((s) => {
    const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
    return urls.every((u) => typeof u === 'string' && u.startsWith('stun:'));
  });
}
function hasTurnConfigured() {
  return ICE_SERVERS.some((s) => {
    const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
    return urls.some((u) => typeof u === 'string' && (u.startsWith('turn:') || u.startsWith('turns:')));
  });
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

// Room codes are the actual access control for this app (see server.js) —
// a code that's easy to enumerate is a real vulnerability, not just a
// cosmetic weakness. The old `word-1234` format had only 10 * 9000 = 90,000
// possible codes; this format (word + two 4-character crypto-random
// groups from a 32-symbol alphabet) has roughly 10 * 32^8 ≈ 1.1 * 10^13,
// while staying just as easy to read aloud or type — visually-ambiguous
// characters (0/O, 1/I) are excluded from the alphabet on purpose.
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 symbols, no 0/O or 1/I

function secureRandomInt(maxExclusive) {
  // Rejection sampling avoids modulo bias. Not that it matters for a
  // 32-symbol (power-of-two) alphabet specifically, but this stays correct
  // if the alphabet ever changes to a length that isn't a power of two.
  const arr = new Uint8Array(1);
  const limit = 256 - (256 % maxExclusive);
  let x;
  do {
    crypto.getRandomValues(arr);
    x = arr[0];
  } while (x >= limit);
  return x % maxExclusive;
}

function randomCodeSegment(len) {
  let out = '';
  for (let i = 0; i < len; i++) out += ROOM_CODE_ALPHABET[secureRandomInt(ROOM_CODE_ALPHABET.length)];
  return out;
}

function generateRoomCode() {
  const words = ['falcon', 'ember', 'quartz', 'nova', 'raven', 'cobalt', 'delta', 'lynx', 'pixel', 'onyx'];
  const w = words[secureRandomInt(words.length)];
  return `${w}-${randomCodeSegment(4)}-${randomCodeSegment(4)}`;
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

function flashButton(btn, tempHtml) {
  const original = btn.innerHTML;
  btn.innerHTML = tempHtml;
  setTimeout(() => { btn.innerHTML = original; }, 1500);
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
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function genTransferId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

function bufToBase64(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf)));
}
function base64ToBuf(b64) {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
}

// ---------------------------------------------------------------
// Binary wire format for file-chunk messages. Text/JSON control messages
// (file-meta, file-offer, etc.) stay as JSON — they're tiny and infrequent.
// The actual file bytes used to be base64-encoded and wrapped in JSON too,
// which added ~33% size bloat plus real CPU cost to encode/decode on every
// single chunk — for a 120MB file that's the dominant cost, not the
// network. Sending raw bytes directly removes both.
//
// Frame layout (one ArrayBuffer per chunk, sent via dataChannel.send()):
//   [1 byte]  transferId length (N)
//   [N bytes] transferId, UTF-8
//   [4 bytes] chunk index, uint32 little-endian
//   [12 bytes] AES-GCM IV for this chunk
//   [...]     ciphertext (includes the GCM auth tag)
// ---------------------------------------------------------------
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function buildChunkFrame(transferId, index, iv, cipherBuf) {
  const idBytes = textEncoder.encode(transferId);
  const headerLen = 1 + idBytes.length + 4 + 12;
  const frame = new Uint8Array(headerLen + cipherBuf.byteLength);
  frame[0] = idBytes.length;
  frame.set(idBytes, 1);
  new DataView(frame.buffer).setUint32(1 + idBytes.length, index, true);
  frame.set(iv, 1 + idBytes.length + 4);
  frame.set(new Uint8Array(cipherBuf), headerLen);
  return frame.buffer;
}

function parseChunkFrame(buf) {
  const view = new Uint8Array(buf);
  const idLen = view[0];
  const transferId = textDecoder.decode(view.subarray(1, 1 + idLen));
  const index = new DataView(buf, 1 + idLen, 4).getUint32(0, true);
  const ivOffset = 1 + idLen + 4;
  const iv = view.subarray(ivOffset, ivOffset + 12);
  const cipher = view.subarray(ivOffset + 12);
  return { transferId, index, iv, cipher };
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
  clearChatLog();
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
// Chat log persistence (text/metadata only). Keeps the visible
// conversation across a page reload — a dropped connection or accidental
// refresh no longer wipes it. Attachment bytes (images/files/voice) live
// only as in-page blob URLs, which are invalidated the instant the page
// unloads, so there's no way to bring those back after a reload; restored
// attachments show an "expired" placeholder asking for a resend instead.
// Cleared whenever clearSession() runs so it never leaks into a new room.
// ---------------------------------------------------------------
function saveChatLog() {
  if (!session) return;
  try {
    const serializable = chatLog.map((entry) => {
      if (!entry.fileMeta) return entry;
      const fm = { ...entry.fileMeta, url: null };
      if (['done', 'sending', 'receiving', 'offered', 'incoming-offer'].includes(fm.status)) {
        fm.status = 'expired';
      }
      return { ...entry, fileMeta: fm };
    });
    sessionStorage.setItem('p2p-chatlog', JSON.stringify(serializable));
  } catch {}
}

// renderMessageEntry() runs on every single message add/edit/status change,
// so calling saveChatLog() straight from there — a full JSON.stringify of
// the whole log plus a sessionStorage write — every time would mean O(n)
// work per message and O(n²) for a whole restore (see restoreChatLog()
// below, which re-renders the entire saved log in one go on rejoin).
// Debouncing collapses a burst of renders into a single write.
let chatLogSaveTimer = null;
let restoringChatLog = false; // true while re-populating from storage — no need to save what we just read
function scheduleChatLogSave() {
  if (restoringChatLog) return;
  if (chatLogSaveTimer) return;
  chatLogSaveTimer = setTimeout(() => {
    chatLogSaveTimer = null;
    saveChatLog();
  }, 250);
}
// Make sure the very last message before a reload/close isn't lost to the
// debounce window above.
window.addEventListener('pagehide', () => {
  if (chatLogSaveTimer) { clearTimeout(chatLogSaveTimer); chatLogSaveTimer = null; }
  saveChatLog();
});

function clearChatLog() {
  if (chatLogSaveTimer) { clearTimeout(chatLogSaveTimer); chatLogSaveTimer = null; }
  try { sessionStorage.removeItem('p2p-chatlog'); } catch {}
}
function loadChatLog() {
  try {
    const raw = sessionStorage.getItem('p2p-chatlog');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
// Repopulates the chat from a previous session, before we attempt to
// rejoin — so the conversation is already showing by the time the room
// reconnects instead of starting from a blank screen. Saving is suppressed
// while this runs since we're just re-rendering what's already in storage.
function restoreChatLog() {
  const saved = loadChatLog();
  if (!saved || !saved.length) return;
  restoringChatLog = true;
  for (const entry of saved) {
    messagesById.set(entry.id, entry);
    chatLog.push(entry);
    renderMessageEntry(entry);
  }
  restoringChatLog = false;
  scrollChatToBottom();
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

// Names are letters-only (also enforced server-side, since the server
// never trusts client input) — strip anything else out as it's typed
// rather than letting it appear and then rejecting on submit, so there's
// never a moment where an invalid character is visibly sitting in the box.
function stripToLetters(value) {
  return value.replace(/[^A-Za-z]/g, '');
}
function wireNameInputFilter(input) {
  input.addEventListener('input', () => {
    const clean = stripToLetters(input.value);
    if (clean !== input.value) {
      const pos = input.selectionStart - (input.value.length - clean.length);
      input.value = clean;
      try { input.selectionStart = input.selectionEnd = Math.max(0, pos); } catch {}
    }
  });
}
wireNameInputFilter(createNameInput);
wireNameInputFilter(joinNameInput);

showCreateBtn.onclick = () => enterCreateScreen();
showJoinBtn.onclick = () => enterJoinScreen();
createBackBtn.onclick = () => showScreen('home-screen');
joinBackBtn.onclick = () => showScreen('home-screen');
createGenerateRoomBtn.onclick = () => { createRoomInput.value = generateRoomCode(); };

function goHome() {
  manualDisconnect = true;
  if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
  if (ws) { try { ws.close(); } catch {} }
  teardownAllPeerConnections();
  clearSession();
  resetChatState();
  showScreen('home-screen');
}

function resetChatState() {
  messagesEl.innerHTML = '';
  messagesById.clear();
  chatLog.length = 0;
  lastRenderedDateKey = null;
  syncPrimaryMirror(); // peers should already be empty by the time this runs
  updateRoster();
  setComposerContext(null);
  updateGlobalOnlineState();
  setReconnecting(false);
  pendingRequests.clear();
  sessionMediaBytes = 0;
  memoryWarningDismissed = false;
  hideMemoryWarning();
  clearChatLog();
}

// ---------------------------------------------------------------
// Create room
// ---------------------------------------------------------------
createSubmitBtn.onclick = () => {
  const room = createRoomInput.value.trim();
  const name = stripToLetters(createNameInput.value.trim()).slice(0, 10);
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
  const name = stripToLetters(joinNameInput.value.trim()).slice(0, 10);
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
    // This socket is only used for room coordination (rejoin, SDP/ICE
    // exchange) — once a peer connection itself is up, chat/calls/files
    // flow directly between the two browsers and don't depend on it at all.
    // A brief WiFi blip is often enough to drop this (TCP) connection to
    // the server while leaving the actual (UDP-based) peer connections
    // completely unaffected, so this deliberately does NOT touch online
    // status itself — each peer connection's own state change (see
    // handlePeerConnectionStateChange) is what decides that, independently
    // of this socket, so a signaling-only hiccup never drops a perfectly
    // healthy chat/call the other person(s) wouldn't have even noticed.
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
    // pcAlive tells the other side whether ALL of OUR peer connections are
    // still up — a brief blip that only knocked out the *signaling* socket
    // (this one) doesn't mean the actual direct links broke too. The other
    // side uses this to decide whether it actually needs to rebuild ITS
    // connection to us (a real reload/drop) or can just leave a perfectly
    // healthy call/chat alone (see onPeerJoined/onPeerReconnected). Only
    // true if we actually have peers AND every single one survived —
    // nobody being connected, or any one of several being down, both mean
    // "no, don't assume things are fine."
    const pcAlive = peers.size > 0 && peerList().every((e) => e.pc && e.pc.connectionState === 'connected');
    ws.send(JSON.stringify({ type: 'rejoin', room: session.room, id: session.id, name: session.name, pcAlive }));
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

// Shows a "Reconnecting…" state directly inside an active call, instead of
// the call just abruptly ending the moment the connection blips — mirrors
// what other call apps do for a brief network drop. Only actually relevant
// while a call is live; harmless no-op otherwise.
function setCallReconnecting(on) {
  if (videoStage) videoStage.classList.toggle('reconnecting', !!on && inCall && !isAudioOnlyCall);
  if (audioCallBar) {
    const showOnAudioBar = !!on && inCall && isAudioOnlyCall;
    audioCallBar.classList.toggle('reconnecting', showOnAudioBar);
    if (audioCallLabelEl) audioCallLabelEl.textContent = showOnAudioBar ? 'Reconnecting…' : 'Audio call';
  }
}

// ---------------------------------------------------------------
// Server message dispatch
// ---------------------------------------------------------------
function handleServerMessage(data) {
  switch (data.type) {
    case 'joined': return onJoined(data);
    case 'peer-joined': return onPeerJoined(data);
    case 'peer-left': return onPeerLeft(data);
    case 'peer-reconnecting': return onPeerReconnecting(data);
    case 'peer-reconnected': return onPeerReconnected(data);
    case 'rejoin-failed': return onRejoinFailed();
    case 'room-exists': return onRoomExists();
    case 'room-not-found': return onRoomNotFound();
    case 'room-full': return onRoomFull();
    case 'rate-limited': return onRateLimited(data);
    case 'name-taken': return onNameTaken();
    case 'room-ended': return onRoomEnded();
    case 'join-pending': return onJoinPending();
    case 'join-request': return onJoinRequest(data);
    case 'join-declined': return onJoinDeclined();
    case 'signal': return handleSignal(data.from, data.data);
    default: return;
  }
}

function onJoined(data) {
  isInitiator = data.initiator;
  session = { room: pendingRoom || (session && session.room), id: myId, name: myName, isInitiator, joinMode: data.joinMode };
  saveSession();
  wsReconnectAttempts = 0;
  setReconnecting(false);
  updateRoomControlsEnabled();
  updateEndRoomVisibility();

  if (data.rejoined) {
    // Mid-session recovery. If at least one peer connection is already up
    // (we're just recovering a flaky drop while chatting), leave the screen
    // alone — a 'peer-joined'/'peer-reconnected' message follows right
    // behind this one and drives the WebRTC side back to the main screen.
    // But if this is a full page reload (all in-memory state, including
    // every entry in `peers`, was wiped) and nobody else happens to be in
    // the room right now, nothing else will ever arrive to move us off the
    // "Reconnecting…" screen we showed at startup — so explicitly restore
    // the right waiting screen.
    if (peers.size === 0) {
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
  const id = data.id;
  const name = data.name || 'Peer';
  const existing = peers.get(id);
  showMainScreen();
  updateRoster();
  // If this specific connection is still up and healthy, this was just a
  // brief blip on the *signaling* socket (this is the rejoin path) — the
  // direct link to this person never actually broke, so leave it alone
  // rather than tearing down and renegotiating an active call/chat from
  // scratch over a hiccup they might not have even noticed.
  if (existing) {
    existing.name = name;
    if (existing.pc && existing.pc.connectionState === 'connected') {
      updateRoster();
      return;
    }
  }
  // Otherwise, always start from a clean slate. Tearing down first (a
  // harmless no-op when there's nothing to tear down) guarantees we never
  // build a second, parallel RTCPeerConnection on top of a stale one
  // that's still wired up to send signals under someone else's peer id.
  teardownPeerConnection(id);
  setupPeerConnection(id, name);
  updateRoster();
  // Someone new just showed up — if the two of us already in the room are
  // mid-call, that call needs to survive this (see callEligiblePeer()) and
  // ideally become joinable by them too, rather than just quietly staying
  // a private 1:1 conversation they can never get into.
  maybeUpgradeActiveCallToGroup();
}

function onPeerLeft(data) {
  const id = data.id;
  const entry = peers.get(id);
  addSystemMessage(`${entry ? entry.name : 'Someone'} left the room.`);
  teardownPeerConnection(id, { permanent: true });
  peers.delete(id);
  updateRoster();
  syncPrimaryMirror();
  updateGlobalOnlineState();
}

function onPeerReconnecting(data) {
  const entry = data && peers.get(data.id);
  addSystemMessage(`${entry ? entry.name : 'Someone'}'s connection dropped — waiting for them to reconnect…`);
  updateRoster();
}

function onPeerReconnected(data) {
  const id = data && data.id;
  const entry = id && peers.get(id);
  if (!entry) return; // shouldn't happen, but nothing to reconnect if we don't know them
  // pcAlive means THEIR side reported every one of ITS connections survived
  // untouched. If THIS SPECIFIC connection is also still healthy on our
  // end, nothing actually broke between us — the signaling socket
  // hiccuped, not the direct link — so there's nothing to restore and an
  // active call/chat with them shouldn't be disrupted over it.
  if (data.pcAlive && entry.pc && entry.pc.connectionState === 'connected') {
    addSystemMessage(`${entry.name} is back.`);
    updateRoster();
    return;
  }
  addSystemMessage(`${entry.name} is back — restoring the secure connection…`);
  teardownPeerConnection(id);
  setupPeerConnection(id, entry.name);
  updateRoster();
}

function onRejoinFailed() {
  setReconnecting(false);
  if (!lobbyScreen.classList.contains('hidden') || !mainScreen.classList.contains('hidden')) {
    showLobbyRejoinFailed();
  }
}

function onRoomExists() {
  createStatus.textContent = 'That room code is already in use — try the dice button for a new one.';
  createStatus.classList.add('error');
  createSubmitBtn.disabled = false;
}

function onRoomNotFound() {
  joinStatus.textContent = "That room code doesn't exist. Double-check it with whoever shared it.";
  joinStatus.classList.add('error');
  joinSubmitBtn.disabled = false;
}

function onRoomFull() {
  joinStatus.textContent = `That room already has ${MAX_ROOM_SIZE} people in it — the most this app supports at once.`;
  joinStatus.classList.add('error');
  joinSubmitBtn.disabled = false;
  showScreen('join-screen');
}

// The server throttles room creation and join attempts per IP — mainly to
// make automated room-code guessing impractical, not to get in a real
// person's way. Whichever screen triggered it gets a plain "slow down"
// message rather than the specific create/join error, since this isn't
// about the room code itself being wrong.
function onRateLimited(data) {
  const message = 'Too many attempts too quickly — please wait a bit and try again.';
  if (data.action === 'create-room') {
    createStatus.textContent = message;
    createStatus.classList.add('error');
    createSubmitBtn.disabled = false;
  } else {
    joinStatus.textContent = message;
    joinStatus.classList.add('error');
    joinSubmitBtn.disabled = false;
  }
}

// Two people in the same room can't share a display name. This normally
// arrives right after clicking "Join Room" (still on the join screen,
// same treatment as onRoomFull above) — but in an approval-gated room it
// can also arrive later, after we've already moved on to the "waiting for
// approval" lobby, if someone else claims the name while we're still
// waiting on the host.
function onNameTaken() {
  if (!joinScreen.classList.contains('hidden')) {
    joinStatus.textContent = 'Someone in that room already has that name — try a different one.';
    joinStatus.classList.add('error');
    joinSubmitBtn.disabled = false;
    return;
  }
  manualDisconnect = true;
  clearSession();
  showLobbyNameTaken();
}

function onRoomEnded() {
  manualDisconnect = true;
  if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
  teardownAllPeerConnections();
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
  setIcon(lobbyIcon, 'clock');
  lobbyTitle.textContent = 'Waiting for someone to join…';
  lobbyMessage.textContent = session.joinMode === 'approval'
    ? 'Share the code or link below. Requests to join will show up here for you to accept or decline.'
    : "Share the code or link below. They can join any time you're both online — no need to be online at the same moment.";
  lobbyRoomInfo.classList.remove('hidden');
  lobbyRoomCode.value = session.room;
  if (qrRenderedForRoom !== session.room) hideLobbyQr();
  renderJoinRequests();
  clearLobbyActions();
  addLobbyActionButton('Cancel & go back', cancelCreateAttempt);
  showScreen('lobby-screen');
}

function showLobbyConnecting() {
  setIcon(lobbyIcon, 'link');
  lobbyTitle.textContent = 'Connecting…';
  lobbyMessage.textContent = 'Joining the room.';
  lobbyRoomInfo.classList.add('hidden');
  joinRequestsEl.classList.add('hidden');
  clearLobbyActions();
  addLobbyActionButton('Cancel', cancelJoinAttempt);
  showScreen('lobby-screen');
}

function showLobbyPendingApproval() {
  setIcon(lobbyIcon, 'hourglass');
  lobbyTitle.textContent = 'Waiting for the host to let you in…';
  lobbyMessage.textContent = "They'll see your name and can accept or decline your request.";
  lobbyRoomInfo.classList.add('hidden');
  joinRequestsEl.classList.add('hidden');
  clearLobbyActions();
  addLobbyActionButton('Cancel', cancelJoinAttempt);
  showScreen('lobby-screen');
}

function showLobbyDeclined() {
  setIcon(lobbyIcon, 'ban');
  lobbyTitle.textContent = 'Request declined';
  lobbyMessage.textContent = 'The host declined your request to join this room.';
  lobbyRoomInfo.classList.add('hidden');
  joinRequestsEl.classList.add('hidden');
  clearLobbyActions();
  addLobbyActionButton('Try again', () => enterJoinScreen(pendingRoom));
  addLobbyActionButton('Back to home', goHome);
  showScreen('lobby-screen');
}

function showLobbyNameTaken() {
  setIcon(lobbyIcon, 'alertTriangle');
  lobbyTitle.textContent = 'Name already taken';
  lobbyMessage.textContent = 'Someone else in that room already has that name. Try again with a different one.';
  lobbyRoomInfo.classList.add('hidden');
  joinRequestsEl.classList.add('hidden');
  clearLobbyActions();
  addLobbyActionButton('Try again', () => enterJoinScreen(pendingRoom), true);
  addLobbyActionButton('Back to home', goHome);
  showScreen('lobby-screen');
}

function showLobbyEnded() {
  setIcon(lobbyIcon, 'power');
  lobbyTitle.textContent = 'This room has ended';
  lobbyMessage.textContent = 'The host ended this room. Start a new one to keep chatting.';
  lobbyRoomInfo.classList.add('hidden');
  joinRequestsEl.classList.add('hidden');
  clearLobbyActions();
  addLobbyActionButton('Create a new room', () => { resetChatState(); createRoomInput.value = ''; enterCreateScreen(); }, true);
  addLobbyActionButton('Back to home', goHome);
  showScreen('lobby-screen');
}

function showLobbyRejoinFailed() {
  setIcon(lobbyIcon, 'alertTriangle');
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
  flashButton(lobbyCopyCodeBtn, svgIcon(ok ? 'check' : 'x'));
};

lobbyCopyLinkBtn.onclick = async () => {
  const ok = await copyToClipboard(inviteLinkFor(session.room));
  flashButton(lobbyCopyLinkBtn, `<span class="icon icon-inline" data-icon="${ok ? 'check' : 'alertTriangle'}"></span> ${ok ? 'Copied!' : "Couldn't copy"}`);
  paintIcons(lobbyCopyLinkBtn);
};

// ---------------------------------------------------------------
// QR code for the invite link — rendered on demand (not eagerly) since
// most joins still happen by pasting the link/code; the canvas is only
// drawn the first time someone opens the panel for a given room.
// ---------------------------------------------------------------
let qrRenderedForRoom = null;
function renderLobbyQr() {
  if (!session || typeof QRCode === 'undefined') return;
  if (qrRenderedForRoom === session.room) return;
  QRCode.toCanvas(lobbyQrCanvas, inviteLinkFor(session.room), {
    width: 200,
    margin: 1,
    color: { dark: '#111111', light: '#ffffff' },
  }, (err) => {
    if (!err) qrRenderedForRoom = session.room;
  });
}
function hideLobbyQr() {
  lobbyQrWrap.classList.add('hidden');
  lobbyToggleQrBtn.innerHTML = '<span class="icon icon-inline" data-icon="qrCode" aria-hidden="true"></span> Show QR code';
  paintIcons(lobbyToggleQrBtn);
}
lobbyToggleQrBtn.onclick = () => {
  const showing = !lobbyQrWrap.classList.contains('hidden');
  if (showing) {
    hideLobbyQr();
  } else {
    renderLobbyQr();
    lobbyQrWrap.classList.remove('hidden');
    lobbyToggleQrBtn.innerHTML = '<span class="icon icon-inline" data-icon="chevronUp" aria-hidden="true"></span> Hide QR code';
    paintIcons(lobbyToggleQrBtn);
  }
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
  teardownAllPeerConnections();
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
  teardownAllPeerConnections();
  clearSession();
  resetChatState();
  showScreen('home-screen');
};

function sendSignal(toId, data) {
  if (ws && ws.readyState === WebSocket.OPEN && toId) {
    ws.send(JSON.stringify({ type: 'signal', to: toId, data }));
  }
}

// ---------------------------------------------------------------
// WebRTC: "perfect negotiation" pattern so calls/screenshare can
// renegotiate cleanly from either side.
// ---------------------------------------------------------------
function setupPeerConnection(id, name) {
  let entry = peers.get(id);
  if (!entry) {
    entry = makePeerEntry(id, name);
  } else {
    entry.name = name || entry.name;
    entry.polite = !isOffererFor(id);
  }
  entry.makingOffer = false;
  entry.ignoreOffer = false;
  entry.sharedKey = null;
  entry.isFirefox = false;
  entry.peerPublicKeyB64 = null;
  entry.safetyCode = null;
  entry.verified = false;
  peers.set(id, entry);

  // Genuinely direct-only on the first attempt (see stunOnlyIceServers) —
  // relay is added later, only once both sides consent — see
  // requestProceedWithRelay()/performRelayUpgrade() below.
  const config = { iceServers: stunOnlyIceServers() };
  // Only honor the debug flag if a TURN server is actually configured —
  // otherwise "relay-only" means zero usable candidates and the connection
  // hangs forever with no way to explain why (see hasTurnConfigured note
  // on startP2pOnlyTimeout below). This matters for local dev, which has
  // no TURN server at all.
  if (FORCE_RELAY_TEST && hasTurnConfigured()) config.iceTransportPolicy = 'relay';
  else if (FORCE_RELAY_TEST) console.warn('[forcerelay] ignored — no TURN server is configured, so relay-only would just hang.');
  const conn = new RTCPeerConnection(config);
  entry.pc = conn;
  remoteMainStreamId = null;
  debugConnLogged = false;
  rttHistoryMs = [];
  startP2pOnlyTimeout(id);

  conn.onicecandidate = ({ candidate }) => {
    if (candidate) sendSignal(id, { candidate });
  };

  conn.onnegotiationneeded = async () => {
    try {
      entry.makingOffer = true;
      await conn.setLocalDescription();
      sendSignal(id, { description: conn.localDescription });
    } catch (err) {
      console.error('negotiation error', err);
    } finally {
      entry.makingOffer = false;
    }
  };

  conn.onconnectionstatechange = () => handlePeerConnectionStateChange(id);

  // Media (calls/screen-share) is deliberately restricted to exactly one
  // other person in the room — see the big comment on `peers` near the top
  // of the file — so this still reads/writes the same bare call mirrors
  // (remoteVideo, remoteMainStreamId, remoteScreenAudioEl) it always has,
  // rather than per-peer state. It simply never fires in a meaningful way
  // for anyone but the sole call-eligible peer, because nobody's client
  // ever adds a media track to any other connection.
  conn.ontrack = (event) => {
    const track = event.track;
    const stream = event.streams[0];

    // Group audio calls route each peer's track to their own hidden
    // <audio> element instead of the 1:1 mirror below — see
    // routeGroupCallTrack() in the group-call section. This only ever
    // fires when peers.size > 1, since video/screen-share stay 1:1-only
    // and never add a track to any connection in that case.
    if (peers.size > 1) {
      routeGroupCallTrack(id, track, stream);
      return;
    }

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

  conn.ondatachannel = (event) => {
    attachDataChannel(id, event.channel);
  };

  if (!entry.polite) {
    const dc = conn.createDataChannel('chat');
    attachDataChannel(id, dc);
  }

  syncPrimaryMirror();
}

function anyPeerReconnecting() {
  return peerList().some((e) => e.pc && e.pc.connectionState === 'disconnected');
}

function handlePeerConnectionStateChange(id) {
  const entry = peers.get(id);
  if (!entry || !entry.pc) return;
  const conn = entry.pc;
  const isCallPeer = !!(callEligiblePeer() && callEligiblePeer().id === id);

  if (conn.connectionState === 'connected') {
    // data channel open event is the real signal for "online"
    clearP2pOnlyTimeout(id);
    hideP2pFailureNotice(id);
    announceRelayStatusToRoom(id, false); // no-op unless the room was actually told this pair was struggling
    if (entry.reconnectTimer) { clearTimeout(entry.reconnectTimer); entry.reconnectTimer = null; }
    setReconnecting(anyPeerReconnecting());
    if (isCallPeer) setCallReconnecting(false);
  } else if (conn.connectionState === 'disconnected') {
    // Don't panic yet — show a reconnecting state and give ICE a chance to
    // recover on its own before actually treating this connection as gone.
    setReconnecting(true);
    if (isCallPeer) setCallReconnecting(true);
    if (!entry.reconnectTimer) {
      entry.reconnectTimer = setTimeout(() => {
        entry.reconnectTimer = null;
        if (entry.pc && entry.pc.connectionState !== 'connected') {
          setReconnecting(anyPeerReconnecting());
          if (callEligiblePeer() && callEligiblePeer().id === id) setCallReconnecting(false);
          updateGlobalOnlineState();
        }
      }, DATA_CHANNEL_RECONNECT_GRACE_MS);
    }
  } else if (['failed', 'closed'].includes(conn.connectionState)) {
    if (entry.reconnectTimer) { clearTimeout(entry.reconnectTimer); entry.reconnectTimer = null; }
    setReconnecting(anyPeerReconnecting());
    if (isCallPeer) setCallReconnecting(false);
    updateGlobalOnlineState();
  }
  updateRoster();
}

async function handleSignal(fromId, data) {
  const entry = peers.get(fromId);
  if (!entry || !entry.pc) return;
  const conn = entry.pc;

  // Out-of-band markers for the P2P-fallback flow — not SDP/ICE data, just
  // small signals so both sides' banners and relay-consent stay in sync.
  if (data.p2pTimeout) { showP2pFailureNotice(fromId); return; }
  if (data.p2pProceedRequest) { onPeerProceedRequest(fromId); return; }

  if (data.description) {
    const offerCollision =
      data.description.type === 'offer' && (entry.makingOffer || conn.signalingState !== 'stable');

    entry.ignoreOffer = !entry.polite && offerCollision;
    if (entry.ignoreOffer) return;

    await conn.setRemoteDescription(data.description);
    if (data.description.type === 'offer') {
      await conn.setLocalDescription();
      sendSignal(fromId, { description: conn.localDescription });
    }
  } else if (data.candidate) {
    try {
      await conn.addIceCandidate(data.candidate);
    } catch (err) {
      if (!entry.ignoreOffer) console.error('ICE error', err);
    }
  }
}

function teardownPeerConnection(id, { permanent = false } = {}) {
  const entry = peers.get(id);
  if (!entry) return;
  if (entry.dataChannel) { try { entry.dataChannel.close(); } catch {} }
  if (entry.pc) { try { entry.pc.close(); } catch {} }
  entry.pc = null;
  entry.dataChannel = null;
  entry.sharedKey = null;
  // A reconnect re-runs the ECDH exchange from scratch — don't leave a
  // stale "Verified" checkmark showing for a code that no longer reflects
  // the (new) connection being evaluated.
  entry.peerPublicKeyB64 = null;
  entry.safetyCode = null;
  entry.verified = false;
  entry.connectionMethod = null;
  entry.rttHistory = [];
  entry.debugConnLogged = false;
  entry.relayNoticeSent = false;
  if (entry.reconnectTimer) { clearTimeout(entry.reconnectTimer); entry.reconnectTimer = null; }
  clearP2pOnlyTimeout(id);
  hideP2pFailureNotice(id);
  resetP2pProceedConsent(id);

  // A permanent departure (they left the room / it ended) has no way to
  // recover — surface that clearly. A transient teardown (they're mid-
  // reconnect and this connection is about to be rebuilt) instead keeps
  // any in-progress transfer's partial data intact and marks it
  // "connection lost" rather than failed outright, so it can resume
  // exactly where it left off once the new connection's key exchange
  // completes — see attemptResumeTransfersWith().
  failTransfersForPeer(id, 'Connection was lost before this finished.', { permanent });

  // Clean up their board presence (cursor, selection, any in-progress
  // stroke, Present-mode following) — all of this is ephemeral and local,
  // so there's nothing to sync, just state to drop instead of leaving a
  // stale cursor or dangling in-progress stroke on-screen forever.
  if (typeof boardHandlePeerGone !== 'undefined') boardHandlePeerGone(id);

  // Whatever they were doing in a group audio/video call has no way to
  // continue once their connection is gone — clean up their slot instead of
  // leaving a stale "ringing"/"in" entry and a dangling audio element or
  // video tile behind.
  if (typeof groupCallState !== 'undefined' && groupCallState !== 'idle' && groupCallParticipants.has(id)) {
    const wasIn = groupCallParticipants.get(id) === 'in';
    const wasHost = id === groupCallInviterId;
    groupCallParticipants.delete(id);
    groupCallTracksAdded.delete(id);
    teardownGroupCallAudioWith(id);
    if (wasHost) {
      // The host dropping is the same as them explicitly ending the call —
      // there's no one left with the authority to keep it "joinable", so
      // don't leave a stale banner around for a call that's really over.
      addSystemMessage(`${entry.name} ended the call for everyone.`);
      if (groupCallState === 'ringing-in') { hideGroupCallInviteUI(); stopRingtone(); }
      if (groupCallState === 'active') teardownMyGroupCallMedia();
      resetGroupCallState();
    } else {
      if (wasIn) addSystemMessage(`${entry.name} left the call.`);
      updateGroupCallBarUI();
      maybeAutoLeaveIfAlone();
      if (groupCallState === 'available') {
        const anyoneIn = [...groupCallParticipants.values()].some((s) => s === 'in');
        if (!anyoneIn) resetGroupCallState();
        else updateJoinableBannerUI();
      }
    }
  }

  syncPrimaryMirror();
  updateGlobalOnlineState();

  // Any in-progress call is inherently over once its underlying connection
  // is gone (peer left, a reconnect is rebuilding it, room ended, etc).
  // This block only ever does anything meaningful if a call was actually
  // active — which, since calls are 1:1-only, can only be true if `id` was
  // the sole other person in the room. Running it unconditionally is a
  // harmless no-op otherwise, and avoids a whole separate "was this the
  // call peer" branch.
  if (screenStream) { screenStream.getTracks().forEach((t) => t.stop()); screenStream = null; }
  screenAudioSender = null;
  sharingScreen = false;
  cameraStoppedForScreenShare = false;
  if (toggleCamBtn) toggleCamBtn.disabled = false;
  remoteSharingScreen = false;
  peerPresence.delete(id);
  updatePresenceIndicator();
  updateAnnotationAvailability();
  inCall = false;
  isAudioOnlyCall = false;
  callPhase = 'idle';
  pendingCallType = null;
  hideInviteOverlay();
  stopRingtone();
  stopCallTimer();
  audioCallBtn.classList.remove('active');
  videoCallBtn.classList.remove('active');
  panelScreenBtn.classList.remove('active');
  audioCallBar.classList.add('hidden');
  hideVideoArea();
  localVideo.srcObject = null;
  remoteVideo.srcObject = null;
  stopLocalMedia();
  if (remoteScreenAudioEl) { try { remoteScreenAudioEl.srcObject = null; } catch {} }
  updateRoster();
}

function teardownAllPeerConnections() {
  for (const id of [...peers.keys()]) {
    teardownPeerConnection(id, { permanent: true });
    peers.delete(id);
  }
  syncPrimaryMirror();
  updateGlobalOnlineState();
  updateRoster();
}

// ---------------------------------------------------------------
// Data channel: E2E key exchange + encrypted chat
// ---------------------------------------------------------------
function attachDataChannel(id, channel) {
  const entry = peers.get(id);
  if (!entry) return;
  entry.dataChannel = channel;
  channel.binaryType = 'arraybuffer'; // file chunks arrive as raw binary, not Blob/text

  channel.onopen = async () => {
    await ensureKeyPair();
    channel.send(JSON.stringify({ kind: 'key', key: myRawPubKeyB64, name: myName, firefox: isFirefoxBased() }));
    syncPrimaryMirror();
    updateGlobalOnlineState();
    updateRoster();
  };

  channel.onclose = () => {
    syncPrimaryMirror();
    updateGlobalOnlineState();
    updateRoster();
  };

  channel.onmessage = async (event) => {
    if (event.data instanceof ArrayBuffer) {
      await handleChunkFrame(id, event.data);
      return;
    }

    let payload;
    try { payload = JSON.parse(event.data); } catch { return; }

    if (payload.kind === 'key') {
      entry.name = payload.name || entry.name || 'Peer';
      entry.isFirefox = !!payload.firefox;
      entry.peerPublicKeyB64 = payload.key;
      entry.sharedKey = await deriveSharedKeyFor(payload.key);
      // A short numeric code both sides can compare out-of-band (voice,
      // another app, in person) — see computeSafetyCode() below for why
      // this specifically defends against a MITM signaling server, which
      // plain "it's encrypted" claims don't.
      entry.safetyCode = await computeSafetyCode(myRawPubKeyB64, payload.key);
      entry.verified = false;
      syncPrimaryMirror();
      updateGlobalOnlineState();
      updateRoster();
      addSystemMessage(`Connected to ${entry.name}. Messages are end-to-end encrypted.`);
      sendPadFullSync(id);
      sendBoardFullSync(id);
      attemptResumeTransfersWith(id);
      // Someone joining mid-call has no way to have seen the original
      // 'invite' broadcast — it went out before they were even connected.
      // Bring them up to speed on whatever call I know about (in progress
      // or just watching the join banner myself) so they immediately get
      // the "Join call" option instead of being stuck outside it until
      // someone starts a brand new call.
      if (groupCallState === 'active' || groupCallState === 'available') {
        sendGroupCallSignalTo(id, 'call-status', groupCallId, {
          callType: groupCallType,
          hostId: groupCallInviterId,
          participants: [...groupCallParticipants.entries()].filter(([, s]) => s === 'in'),
        });
      }
      return;
    }

    if (payload.kind === 'msg' && entry.sharedKey) {
      try {
        const plaintext = await decryptMessage(payload.iv, payload.data, entry.sharedKey);
        const obj = JSON.parse(plaintext);
        addMessage({ id: payload.id, from: 'them', name: entry.name, text: obj.text, replyTo: obj.replyTo || null });
      } catch (err) {
        console.error('decrypt failed', err);
      }
      return;
    }

    if (payload.kind === 'edit' && entry.sharedKey) {
      try {
        const plaintext = await decryptMessage(payload.iv, payload.data, entry.sharedKey);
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

    if (payload.kind === 'reaction') {
      applyRemoteReaction(id, payload.id, payload.emoji, payload.action);
      return;
    }

    if (payload.kind === 'presence') {
      setPeerPresence(id, payload.activity || null);
      return;
    }

    if (payload.kind === 'file-offer') {
      // Without showSaveFilePicker we'd have to hold the whole file in RAM
      // to receive it — past a certain size that's not safe on this
      // device, so decline automatically rather than let the user accept
      // something that's likely to fail partway through.
      const canWriteToDisk = typeof window.showSaveFilePicker === 'function';
      if (!canWriteToDisk && payload.size > NO_DISK_WRITE_RECEIVE_CAP) {
        addTransferMessage({
          id: payload.transferId, kind: payload.fileKind, name: payload.name, size: payload.size,
          outgoing: false, fromId: id, fromName: entry.name, replyTo: payload.replyTo || null, status: 'blocked-cap',
        });
        if (entry.dataChannel && entry.dataChannel.readyState === 'open') {
          entry.dataChannel.send(JSON.stringify({ kind: 'file-offer-response', transferId: payload.transferId, accepted: false, reason: 'device-cap' }));
        }
        return;
      }
      // Large file (see LARGE_FILE_THRESHOLD) — don't start receiving
      // anything yet, just show an accept/decline prompt like LocalSend.
      addTransferMessage({
        id: payload.transferId, kind: payload.fileKind, name: payload.name, size: payload.size,
        outgoing: false, fromId: id, fromName: entry.name, replyTo: payload.replyTo || null, status: 'incoming-offer',
      });
      return;
    }

    if (payload.kind === 'file-offer-response') {
      const pending = pendingOutgoingFiles.get(payload.transferId);
      if (!pending) return;
      pendingOutgoingFiles.delete(payload.transferId);
      if (payload.accepted) {
        sendFileDirectToPeer(payload.transferId, id, pending.file, pending.fileKind, pending.replyTo);
      } else {
        setTransferStatus(payload.transferId, payload.reason === 'device-cap' ? 'declined-cap' : 'declined');
      }
      return;
    }

    if (payload.kind === 'file-meta') {
      // Might already have a bubble from an offer we just accepted — reuse
      // it instead of creating a duplicate.
      if (!messagesById.has(payload.transferId)) {
        addTransferMessage({ id: payload.transferId, kind: payload.fileKind, name: payload.name, size: payload.size, outgoing: false, fromId: id, fromName: entry.name, replyTo: payload.replyTo || null });
      } else {
        setTransferStatus(payload.transferId, 'receiving');
      }
      const writer = pendingDiskWriters.get(payload.transferId) || null;
      pendingDiskWriters.delete(payload.transferId);
      incomingTransfers.set(payload.transferId, {
        meta: payload,
        fromId: id,
        chunks: writer ? null : new Array(payload.totalChunks), // no array needed when writing straight to disk
        writer,
        writeChain: Promise.resolve(),
        received: 0,
      });
      return;
    }

    if (payload.kind === 'file-cancel') {
      cancelTransfer(payload.transferId, false);
      return;
    }

    if (payload.kind === 'file-end') {
      const transfer = incomingTransfers.get(payload.transferId);
      if (!transfer) return;
      incomingTransfers.delete(payload.transferId);
      try {
        await transfer.writeChain; // make sure every queued disk write has actually landed
        if (transfer.writer) {
          await transfer.writer.close();
          finalizeTransfer(transfer.meta.transferId, null, transfer.meta.mime, { savedToDisk: true });
        } else {
          // Blob accepts an array of separate buffers directly — no need to
          // copy them into one contiguous allocation first, which is
          // exactly the step that made large files fail before.
          const blob = new Blob(transfer.chunks, { type: transfer.meta.mime });
          const url = URL.createObjectURL(blob);
          finalizeTransfer(transfer.meta.transferId, url, transfer.meta.mime);
        }
      } catch (err) {
        console.error('file finalize failed', err);
        setTransferFailed(transfer.meta.transferId, "Couldn't finish receiving this file.");
      }
      return;
    }

    // Resume handshake for a large transfer that survived a transient
    // reconnect (see failTransfersForPeer/setTransferConnectionLost and
    // transmitFileToPeer's resumableOutgoingTransfers bookkeeping). The
    // SENDER always initiates — only it holds the actual File to push more
    // bytes from — and the RECEIVER just reports how much of this transfer
    // it already has, since chunks are always written in order.
    if (payload.kind === 'file-resume-query') {
      const incoming = incomingTransfers.get(payload.transferId);
      if (incoming) {
        entry.dataChannel.send(JSON.stringify({
          kind: 'file-resume-ack', transferId: payload.transferId, found: true, receivedChunks: incoming.received,
        }));
      } else {
        // We have no record of this transfer at all (e.g. it never got far
        // enough to create one, or something else cleared it) — tell the
        // sender to just restart it from scratch rather than resume.
        entry.dataChannel.send(JSON.stringify({ kind: 'file-resume-ack', transferId: payload.transferId, found: false }));
      }
      return;
    }

    if (payload.kind === 'file-resume-ack') {
      const record = resumableOutgoingTransfers.get(payload.transferId);
      if (!record) return; // already cancelled/finished/failed in the meantime
      const startIndex = payload.found ? Math.min(payload.receivedChunks, record.totalChunks) : 0;
      sendFileDirectToPeer(payload.transferId, id, record.file, record.fileKind, record.replyTo, startIndex);
      return;
    }

    // Calls/screen-share/annotation only ever exist with the sole
    // call-eligible peer (see the big comment on `peers` up top) —
    // defensively ignore these from anyone else. Shouldn't happen if both
    // sides' UIs correctly hide call controls in a 3+ person room, but
    // cheap insurance against a stale or misbehaving peer.
    const isCallEligibleSender = !!(callEligiblePeer() && callEligiblePeer().id === id);

    if (payload.kind === 'call-signal') {
      if (isCallEligibleSender) handleRemoteCallSignal(payload.action);
      return;
    }

    if (payload.kind === 'group-call') {
      // Unlike call-signal above, this is legitimately N-way — anyone in
      // the room can invite/accept/decline/leave, not just the sole
      // call-eligible peer.
      handleGroupCallSignal(id, payload);
      return;
    }

    if (payload.kind === 'annotate') {
      if (isCallEligibleSender) handleRemoteAnnotation(payload);
      return;
    }

    if (payload.kind === 'pad-update') {
      handleRemotePadUpdate(payload);
      return;
    }

    if (payload.kind === 'board-update') {
      handleRemoteBoardUpdate(payload);
      return;
    }

    if (payload.kind === 'board-presence') {
      boardHandlePresence(id, payload);
      return;
    }

    if (payload.kind === 'room-note') {
      // A heads-up about someone ELSE's connection in the room (e.g. a
      // relay fallback between two other people) — see
      // announceRelayStatusToRoom(). Just a plain system message, not
      // something that needs a reply or consent from us.
      addSystemMessage(payload.text);
      return;
    }
  };
}

// Handles one raw binary file-chunk frame (see buildChunkFrame above).
// Decrypts it immediately and either drops it straight to disk (in strict
// order — see the writeChain comment below) or keeps it as its own small
// buffer for later Blob assembly, depending on how this transfer was
// accepted.
async function handleChunkFrame(id, buf) {
  const entry = peers.get(id);
  const { transferId, index, iv, cipher } = parseChunkFrame(buf);
  const transfer = incomingTransfers.get(transferId);
  if (!transfer || !entry || !entry.sharedKey) return;
  if (cancelledTransfers.has(transferId)) return; // we or the sender already cancelled this one

  // Bytes are flowing again after a connection-lost pause — swap the
  // Resume/Cancel prompt back for a normal progress bar.
  const msgEntry = messagesById.get(transferId);
  if (msgEntry && msgEntry.fileMeta && msgEntry.fileMeta.status === 'connection-lost') {
    setTransferStatus(transferId, 'receiving');
  }

  try {
    const plainChunk = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, entry.sharedKey, cipher);
    if (transfer.writer) {
      // FileSystemWritableFileStream.write() calls are queued in the order
      // they're issued, but decrypt() calls for different chunks can
      // resolve out of order if they overlap — chaining through
      // writeChain guarantees each write only starts after the previous
      // one has actually landed, in the correct chunk order.
      transfer.writeChain = transfer.writeChain.then(() => transfer.writer.write(plainChunk));
      await transfer.writeChain;
    } else {
      transfer.chunks[index] = plainChunk;
    }
    transfer.received += 1;
    updateTransferProgress(transferId, Math.round((transfer.received / transfer.meta.totalChunks) * 100));
  } catch (err) {
    console.error('chunk decrypt/write failed', err);
    incomingTransfers.delete(transferId);
    setTransferFailed(transferId, "Couldn't receive this file.");
  }
}

async function ensureKeyPair() {
  if (myKeyPair) return;
  myKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey']
  );
  // Per the WebCrypto spec, an ECDH key pair's public half is always
  // extractable regardless of the `extractable` flag passed to
  // generateKey() above (which only restricts the private half) — this
  // export is safe even though the pair itself was generated non-extractable.
  const rawPub = await crypto.subtle.exportKey('raw', myKeyPair.publicKey);
  myRawPubKeyB64 = bufToBase64(rawPub);
}

async function deriveSharedKeyFor(peerRawKeyBase64) {
  const peerKeyBytes = base64ToBuf(peerRawKeyBase64);
  const peerPublicKey = await crypto.subtle.importKey(
    'raw',
    peerKeyBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  return crypto.subtle.deriveKey(
    { name: 'ECDH', public: peerPublicKey },
    myKeyPair.privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// ---------------------------------------------------------------
// Safety-number-style verification: the ECDH exchange above gives you
// encryption, but on its own it can't tell you WHO you actually derived a
// key with — a malicious signaling server could sit in the middle, swap
// both sides' public keys for its own, and relay/decrypt everything
// without either browser ever knowing (the classic MITM gap in "we use
// encryption" claims that never verify identity). This derives a short
// numeric code, deterministically and order-independently, from both raw
// public keys — comparing it over a channel the attacker doesn't also
// control (voice call, in person, a different app) exposes a MITM
// immediately, because an attacker relaying two SEPARATE key exchanges
// (attacker↔you and attacker↔them) can't make both sides land on the same
// code without already knowing it in advance.
// ---------------------------------------------------------------
async function computeSafetyCode(myPubB64, peerPubB64) {
  const [a, b] = [myPubB64, peerPubB64].sort();
  const bytes = new TextEncoder().encode(`${a}|${b}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const num = new DataView(digest).getUint32(0) % 1000000;
  const str = String(num).padStart(6, '0');
  return `${str.slice(0, 3)} ${str.slice(3)}`;
}

async function encryptMessage(plaintext, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  return { iv: bufToBase64(iv), data: bufToBase64(ciphertext) };
}

async function decryptMessage(ivBase64, dataBase64, key) {
  const iv = base64ToBuf(ivBase64);
  const ciphertext = base64ToBuf(dataBase64);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return new TextDecoder().decode(plainBuf);
}

// ---------------------------------------------------------------
// Online/offline status — recomputed from `peers` as a whole any time a
// connection opens, closes, or changes state. In a group, "online" means
// "at least one person is reachable" (enables the composer); calls have
// their own, stricter, 1:1-only gate — see updateTopButtonsDisabled().
// ---------------------------------------------------------------
function updateGlobalOnlineState() {
  const anyReady = connectedPeers().length > 0;
  statusDot.classList.toggle('online', anyReady);
  statusDot.classList.toggle('offline', !anyReady);
  messageInput.disabled = !anyReady;
  sendBtn.disabled = !anyReady;
  attachBtn.disabled = !anyReady;
  voiceBtn.disabled = !anyReady;
  isOnline = anyReady;
  updateRoster();
  updateTopButtonsDisabled();
  if (anyReady) {
    updateConnectionMethod();
    startConnectionMethodPolling();
  } else {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') cancelRecording();
    stopConnectionMethodPolling();
    setConnectionMethod(null);
  }
  // A call can only ever exist with the sole call-eligible peer — if
  // that specific connection isn't there/open anymore, the call is over.
  // endCall() is a safe no-op when nothing was active (see its own
  // wasActive guard around notifying the peer).
  const entry = callEligiblePeer();
  const callPeerConnected = !!(entry && entry.dataChannel && entry.dataChannel.readyState === 'open');
  if (!callPeerConnected) endCall();
}

// ---------------------------------------------------------------
// Roster: who else is currently in the room, and their connection state.
// Kept intentionally simple — a name list with a status dot each — rather
// than a full presence UI, since the room only ever holds a handful of
// people (see MAX_ROOM_SIZE).
// ---------------------------------------------------------------
function updateRoster() {
  const all = peerList();
  const connected = connectedPeers();
  if (connected.length === 0) {
    statusText.textContent = 'Offline — waiting for peer';
  } else if (connected.length === 1) {
    statusText.textContent = `Online with ${connected[0].name}`;
  } else {
    // Count the room, not just "everyone but me" — seeing "2 people" while
    // sitting in a 3-person room (self + 2 others) reads as a mismatch/bug
    // even though it was technically counting correctly.
    statusText.textContent = `Online — ${connected.length + 1} people in this room`;
  }
  if (rosterToggleBtn) rosterToggleBtn.classList.toggle('hidden', all.length === 0);
  // Count the room, not just "everyone but me" — showing "1" next to the
  // people icon while you're one of two people in the room reads as a
  // miscount even though it was technically counting correctly.
  if (rosterCountEl) rosterCountEl.textContent = String(all.length === 0 ? 0 : all.length + 1);
  renderRosterList(all);
}

function peerStatusLabel(entry) {
  if (!entry.pc) return 'connecting…';
  if (entry.dataChannel && entry.dataChannel.readyState === 'open') return 'connected';
  if (entry.pc.connectionState === 'disconnected') return 'reconnecting…';
  if (['failed', 'closed'].includes(entry.pc.connectionState)) return 'disconnected';
  return 'connecting…';
}

function renderRosterList(all) {
  if (!rosterListEl) return;
  if (all.length === 0) {
    rosterListEl.innerHTML = '<div class="roster-empty">Nobody else has joined yet.</div>';
    return;
  }
  rosterListEl.innerHTML = all.map((entry) => `
    <div class="roster-row">
      <span class="roster-dot ${entry.dataChannel && entry.dataChannel.readyState === 'open' ? 'online' : 'offline'}"></span>
      <span class="roster-name">${escapeHtml(entry.name)}</span>
      <span class="roster-state">${escapeHtml(peerStatusLabel(entry))}</span>
      ${entry.safetyCode ? `<button type="button" class="roster-verify-btn ${entry.verified ? 'verified' : ''}" data-peer-id="${escapeHtml(entry.id)}" title="${entry.verified ? 'Verified — view security code' : 'View security code to verify this connection'}">${svgIcon(entry.verified ? 'shieldCheck' : 'shield')}</button>` : ''}
    </div>
  `).join('');
}

if (rosterToggleBtn) {
  rosterToggleBtn.onclick = (e) => {
    e.stopPropagation();
    if (rosterPanel) rosterPanel.classList.toggle('hidden');
  };
}
document.addEventListener('click', (e) => {
  if (!rosterPanel || rosterPanel.classList.contains('hidden')) return;
  if (e.target.closest('#roster-panel') || e.target.closest('#roster-toggle-btn')) return;
  rosterPanel.classList.add('hidden');
});

// ---------------------------------------------------------------
// Safety-code overlay: shows the short numeric code computed in
// computeSafetyCode() above for a given peer, with a manual "mark as
// verified" step — this can only ever be a human judgment call (comparing
// out-of-band), never something the app can confirm on its own.
// ---------------------------------------------------------------
if (rosterListEl) {
  rosterListEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.roster-verify-btn');
    if (!btn) return;
    e.stopPropagation();
    showSafetyCodeOverlay(btn.dataset.peerId);
  });
}

function showSafetyCodeOverlay(peerId) {
  const entry = peers.get(peerId);
  if (!entry || !entry.safetyCode || !safetyCodeOverlay) return;
  currentSafetyCodePeerId = peerId;
  if (safetyCodePeerNameEl) safetyCodePeerNameEl.textContent = entry.name;
  if (safetyCodeValueEl) safetyCodeValueEl.textContent = entry.safetyCode;
  if (safetyCodeVerifyBtn) {
    safetyCodeVerifyBtn.textContent = entry.verified ? 'Verified ✓' : 'Mark as verified';
    safetyCodeVerifyBtn.disabled = entry.verified;
  }
  safetyCodeOverlay.classList.remove('hidden');
}

function hideSafetyCodeOverlay() {
  if (safetyCodeOverlay) safetyCodeOverlay.classList.add('hidden');
  currentSafetyCodePeerId = null;
}

if (safetyCodeVerifyBtn) {
  safetyCodeVerifyBtn.onclick = () => {
    const entry = currentSafetyCodePeerId && peers.get(currentSafetyCodePeerId);
    if (!entry) return;
    entry.verified = true;
    updateRoster();
    addSystemMessage(`You verified your connection with ${entry.name}.`);
    hideSafetyCodeOverlay();
  };
}
if (safetyCodeCloseBtn) safetyCodeCloseBtn.onclick = hideSafetyCodeOverlay;

// ---------------------------------------------------------------
// Connection method indicator: shows whether the active connection
// (chat + calls both ride the same RTCPeerConnection/transport) is a
// direct peer-to-peer path, or being relayed through the self-hosted
// backup TURN server because a direct route couldn't be established.
// Traffic is still end-to-end encrypted either way — this is purely
// informational. Checked on connect and re-checked periodically since
// ICE can occasionally renegotiate onto a different path mid-session.
// ---------------------------------------------------------------
let connectionMethodInterval = null;

function setConnectionMethod(mode) {
  if (!connectionMethodEl) return;
  if (!mode) {
    connectionMethodEl.classList.add('hidden');
    connectionMethodEl.classList.remove('via-direct', 'via-relay', 'via-lan', 'via-mesh');
    connectionMethodEl.title = '';
    closeConnectionMethodExplainer();
    return;
  }
  connectionMethodEl.classList.remove('hidden');
  if (mode === 'mesh') {
    connectionMethodEl.classList.add('via-mesh');
    connectionMethodEl.classList.remove('via-direct', 'via-relay', 'via-lan');
    setIcon(connectionMethodIconEl, 'network');
    connectionMethodLabelEl.textContent = 'Mesh P2P';
    connectionMethodEl.title = "More than one other person is here, so everyone is connected directly to everyone else (mesh) — every individual connection is local or direct peer-to-peer, no relay server involved for anyone.";
  } else if (mode === 'mesh-relay') {
    connectionMethodEl.classList.add('via-relay');
    connectionMethodEl.classList.remove('via-direct', 'via-lan', 'via-mesh');
    setIcon(connectionMethodIconEl, 'server');
    connectionMethodLabelEl.textContent = 'Backup relay';
    connectionMethodEl.title = "More than one other person is here (mesh) — at least one of those connections couldn't establish a direct path and is using the backup relay server instead. Still fully end-to-end encrypted either way.";
  } else if (mode === 'relay') {
    connectionMethodEl.classList.add('via-relay');
    connectionMethodEl.classList.remove('via-direct', 'via-lan', 'via-mesh');
    setIcon(connectionMethodIconEl, 'server');
    connectionMethodLabelEl.textContent = 'Backup relay';
    connectionMethodEl.title = "Connected via the backup relay server — a direct connection couldn't be established (usually a strict network/NAT on one side), so traffic is being relayed instead. Still fully end-to-end encrypted.";
  } else if (mode === 'lan') {
    connectionMethodEl.classList.add('via-lan');
    connectionMethodEl.classList.remove('via-direct', 'via-relay', 'via-mesh');
    setIcon(connectionMethodIconEl, 'home');
    connectionMethodLabelEl.textContent = 'Local network';
    connectionMethodEl.title = "Connected directly over your local network — you and the other person are on the same Wi-Fi/LAN, so no internet connection is used for chat, calls, or files.";
  } else {
    connectionMethodEl.classList.add('via-direct');
    connectionMethodEl.classList.remove('via-relay', 'via-lan', 'via-mesh');
    setIcon(connectionMethodIconEl, 'zap');
    connectionMethodLabelEl.textContent = 'Direct';
    connectionMethodEl.title = 'Connected directly, peer-to-peer over the internet — no relay server involved.';
  }
}

// Finds whichever candidate pair ICE actually settled on for a connection,
// and looks up the local/remote candidate reports it points to. Shared by
// computeConnectionMode() (full LAN/Direct/Relay classification, for the
// 1:1 mirror) and isConnectionRelayed() (the cheaper relay-only check used
// across the whole mesh once there's more than one connection) so both
// agree on what "the connection's path" even means.
async function getSelectedCandidatePair(conn) {
  const stats = await conn.getStats();
  let pair = null;
  stats.forEach((report) => {
    if (report.type === 'transport' && report.selectedCandidatePairId) {
      pair = stats.get(report.selectedCandidatePairId) || pair;
    }
  });
  if (!pair) {
    stats.forEach((report) => {
      if (report.type === 'candidate-pair' && (report.selected || report.state === 'succeeded')) {
        pair = report;
      }
    });
  }
  if (!pair) return null;
  return { pair, local: stats.get(pair.localCandidateId), remote: stats.get(pair.remoteCandidateId) };
}

// Cheap relay check for one connection — used across the whole mesh (see
// anyMeshConnectionRelayed()) where we only need a yes/no, not the full
// LAN-vs-Direct distinction.
async function isConnectionRelayed(conn) {
  if (!conn) return false;
  try {
    const found = await getSelectedCandidatePair(conn);
    if (!found) return false;
    const { local, remote } = found;
    return !!((local && local.candidateType === 'relay') || (remote && remote.candidateType === 'relay'));
  } catch {
    return false;
  }
}

// Across every currently-connected peer, is at least one of them falling
// back to the backup relay server? That's the one thing worth surfacing at
// a glance for a 3+ person mesh — see updateConnectionMethod() — since it
// means at least one person's traffic isn't purely peer-to-peer, even if
// everyone else's is.
async function anyMeshConnectionRelayed() {
  const results = await Promise.all(connectedPeers().map((entry) => isConnectionRelayed(entry.pc)));
  return results.some(Boolean);
}

// Decision logic behind the LAN/Direct/Relay classification — only ever
// called for the mirror (the sole other peer, 1:1 rooms); see
// updateConnectionMethod() for why 3+ person rooms show "Mesh P2P"/"Backup
// relay" instead of trying to run this per connection. `rttHistory` is the
// small rolling-window array (`rttHistoryMs`) the caller owns.
async function computeConnectionMode(conn, rttHistory, debugTag) {
  if (!conn) return null;
  try {
    const found = await getSelectedCandidatePair(conn);
    if (!found) return null;
    const { local, remote } = found;
    const isRelay = (local && local.candidateType === 'relay') || (remote && remote.candidateType === 'relay');
    if (isRelay) return 'relay';

    // candidateType alone isn't a reliable LAN signal — verified wrong twice
    // now. It was first assumed "host on both ends" (wrong: mDNS/privacy
    // obfuscation makes a genuinely local peer show as "prflx", not "host").
    // Then assumed "no srflx anywhere" (wrong too: confirmed via real Safari
    // + Firefox same-WiFi data — "srflx" specifically means "a STUN server
    // told us this address", which is true for IPv4 NAT traversal, but IPv6
    // very often doesn't use NAT at all, so a STUN-learned IPv6 address can
    // be the exact same address a "host" candidate would have reported —
    // Safari's stats showed exactly this: an IPv6 "srflx" remote candidate
    // on a connection that was, in fact, fully local).
    //
    // What actually reflects "local" regardless of address family or how
    // any given browser classifies the candidate: round-trip time. A
    // same-room WiFi hop is on the order of 1-5ms; anything actually
    // routed over the internet — even a direct, unrelayed P2P path — is
    // reliably much higher. This doesn't depend on interpreting
    // browser-specific ICE metadata at all.
    const rttSeconds = typeof found.pair.currentRoundTripTime === 'number' ? found.pair.currentRoundTripTime : null;
    const LAN_RTT_THRESHOLD_MS = 20; // comfortably above real LAN, comfortably below real internet hops
    let decided;
    let bestRttMs = null;
    if (rttSeconds !== null) {
      // A single RTT sample is noisy in the real world — a phone's WiFi
      // radio cycling into a power-saving state for a moment is enough to
      // spike one reading well above the threshold on an otherwise
      // perfectly local connection (confirmed live: LAN correctly for the
      // first ~8s, then one high sample flipped it to "direct"). Genuine
      // internet routing keeps RTT consistently elevated across every
      // sample; a transient spike doesn't. Tracking the rolling *minimum*
      // over the last few polls filters out the spikes while still
      // reacting correctly to an actual path change once enough samples
      // (covering ~24s) confirm it.
      rttHistory.push(rttSeconds * 1000);
      if (rttHistory.length > RTT_HISTORY_SIZE) rttHistory.shift();
      bestRttMs = Math.min(...rttHistory);
      decided = bestRttMs <= LAN_RTT_THRESHOLD_MS ? 'lan' : 'direct';
    } else {
      // RTT isn't populated yet (can take a beat after connecting) — fall
      // back to the old heuristic for this one poll rather than showing
      // nothing; the next 8s poll will very likely have a real RTT.
      decided = (local && remote && local.candidateType !== 'srflx' && remote.candidateType !== 'srflx') ? 'lan' : 'direct';
    }

    if (DEBUG_CONN_STATS && local && remote) {
      const describe = (c) => `type=${c.candidateType} proto=${c.protocol || '?'} addr=${c.address || '(hidden)'} port=${c.port ?? '?'}`;
      const rttMs = rttSeconds !== null ? Math.round(rttSeconds * 1000) + 'ms' : 'n/a';
      const bestMs = bestRttMs !== null ? Math.round(bestRttMs) + 'ms' : 'n/a';
      console.log(`[debugconn]${debugTag ? ' ' + debugTag : ''} decided "${decided}" rtt=${rttMs} best=${bestMs}`, { pair: found.pair, local, remote, rttSeconds, rttHistory });
    }
    return decided;
  } catch {
    // getStats() failing isn't worth surfacing — this indicator is a nice-to-have.
    return null;
  }
}

// Full LAN/Direct/Relay classification only ever describes ONE connection,
// so it only makes sense while there's exactly one other person in the
// room (the mirror). The moment a 3rd person joins there's no single "the"
// connection left to describe that way — you might be on the same LAN as
// one person and direct-over-internet with another at the same time — but
// whether the backup relay is involved ANYWHERE in the mesh is still worth
// a single yes/no glance: if even one connection needs it, that's the more
// important thing to surface than "everything else is fine." So: Mesh P2P
// when every connection is LAN or direct, Backup relay if any single one
// of them had to fall back. See setConnectionMethod() for how these render.
async function updateConnectionMethod() {
  if (peers.size > 1) {
    const relayed = await anyMeshConnectionRelayed();
    setConnectionMethod(relayed ? 'mesh-relay' : 'mesh');
    return;
  }
  const mode = await computeConnectionMode(pc, rttHistoryMs, DEBUG_CONN_STATS && !debugConnLogged ? '[topbar]' : null);
  setConnectionMethod(mode);
  if (DEBUG_CONN_STATS && mode && !debugConnLogged) {
    debugConnLogged = true;
    addSystemMessage(`[debugconn] topbar decided "${mode}"`);
  }
}

// On desktop the "Direct"/"Backup relay" label is always visible next to
// the icon, so hovering (or just glancing at it) already explains itself.
// On phones that label is hidden to save space in the topbar (see
// .btn-label in the mobile breakpoint), leaving just an icon with no
// obvious way to learn what it means — so make the badge itself tappable
// everywhere, showing the same explanation as a small popup. This mirrors
// the long-press-for-more pattern already used for messages elsewhere in
// the app, rather than introducing a whole separate explainer screen.
let connectionMethodPopupEl = null;
let connectionMethodPopupTimer = null;

function closeConnectionMethodExplainer() {
  if (connectionMethodPopupEl) { connectionMethodPopupEl.remove(); connectionMethodPopupEl = null; }
  if (connectionMethodPopupTimer) { clearTimeout(connectionMethodPopupTimer); connectionMethodPopupTimer = null; }
}

function showConnectionMethodExplainer() {
  closeConnectionMethodExplainer();
  const text = connectionMethodEl && connectionMethodEl.title;
  if (!text) return;
  const popup = document.createElement('div');
  popup.className = 'connection-method-popup';
  popup.textContent = text;
  document.body.appendChild(popup);
  const rect = connectionMethodEl.getBoundingClientRect();
  const left = Math.min(rect.left + window.scrollX, window.innerWidth - popup.offsetWidth - 12);
  popup.style.top = (rect.bottom + window.scrollY + 8) + 'px';
  popup.style.left = Math.max(8, left) + 'px';
  connectionMethodPopupEl = popup;
  connectionMethodPopupTimer = setTimeout(closeConnectionMethodExplainer, 6000);
}

if (connectionMethodEl) {
  connectionMethodEl.addEventListener('click', (e) => {
    e.stopPropagation();
    showConnectionMethodExplainer();
  });
}
document.addEventListener('click', (e) => {
  if (!connectionMethodPopupEl) return;
  if (e.target.closest('.connection-method-popup') || e.target.closest('#connection-method')) return;
  closeConnectionMethodExplainer();
});

function startConnectionMethodPolling() {
  stopConnectionMethodPolling();
  connectionMethodInterval = setInterval(updateConnectionMethod, 8000);
}

function stopConnectionMethodPolling() {
  if (connectionMethodInterval) { clearInterval(connectionMethodInterval); connectionMethodInterval = null; }
}

// ---------------------------------------------------------------
// P2P-fallback consent flow: a fresh connection is attempted with
// STUN only (see stunOnlyIceServers/setupPeerConnection above), so it's
// never silently relayed. If that hasn't connected within a few seconds,
// both sides are shown a banner explaining why and asking whether to
// proceed with the backup relay server, rather than switching over
// without saying anything.
// ---------------------------------------------------------------
const P2P_ONLY_TIMEOUT_MS = 4000;

// Mutual consent state for the relay hand-off: neither side actually
// switches over until BOTH have clicked "Proceed with backup relay". This
// lives per-peer on each entry (p2pOnlyTimer/localProceedConsent/
// remoteProceedConsent — see makePeerEntry()) since it's genuinely a
// per-connection concern; see requestProceedWithRelay()/handleSignal() below.

// Debug helper: add ?forcerelay to the URL (on either side — one is
// enough) to test the relay banner/badge/proceed flow on demand, without
// needing a genuinely restrictive network to reproduce it. Forces this
// side's ICE to relay-only candidates and shortens the timeout so the
// banner shows up almost immediately instead of after the real 4 seconds.
const FORCE_RELAY_TEST = new URLSearchParams(location.search).has('forcerelay');

// Debug helper: add ?debugconn to the URL on a device where the LAN/Direct/
// Relay badge looks wrong to post one system message showing exactly what
// that device's own ICE stats say about the winning candidate pair. The
// badge logic (see updateConnectionMethod()) has already needed real
// captured data to get right once before — different browsers' WebRTC
// stacks don't always report candidate types the same way for what's
// otherwise the same physical network path — so this exists to get that
// data again without needing devtools on a phone.
const DEBUG_CONN_STATS = new URLSearchParams(location.search).has('debugconn');
let debugConnLogged = false; // reset per connection — see setupPeerConnection()
let rttHistoryMs = []; // rolling recent RTT samples for the LAN/direct badge — see updateConnectionMethod()
const RTT_HISTORY_SIZE = 3;

// The timeout/consent state below is genuinely per-peer (a route that
// needs a relay between me and Alice says nothing about me and Bob — see
// the fields on makePeerEntry()), but the banner itself is a single shared
// piece of UI, so only one peer's situation can be displayed at a time.
// `p2pBannerPeerId` tracks whose situation that currently is; it's cleared
// whenever the banner is hidden.
let p2pBannerPeerId = null;

function startP2pOnlyTimeout(id) {
  clearP2pOnlyTimeout(id);
  if (!hasTurnConfigured()) return; // nothing to fall back to — don't bother
  const entry = peers.get(id);
  if (!entry) return;
  const timeoutMs = FORCE_RELAY_TEST ? 2000 : P2P_ONLY_TIMEOUT_MS;
  entry.p2pOnlyTimer = setTimeout(() => {
    entry.p2pOnlyTimer = null;
    if (!entry.pc || entry.pc.connectionState === 'connected') return;
    showP2pFailureNotice(id);
    sendSignal(id, { p2pTimeout: true });
  }, timeoutMs);
}

function clearP2pOnlyTimeout(id) {
  const entry = peers.get(id);
  if (entry && entry.p2pOnlyTimer) { clearTimeout(entry.p2pOnlyTimer); entry.p2pOnlyTimer = null; }
}

function showP2pFailureNotice(id) {
  announceRelayStatusToRoom(id, true);
  if (!p2pFallbackBanner) return;
  p2pBannerPeerId = id;
  p2pFallbackBanner.classList.remove('hidden');
}

// In a mesh room, only the two people whose direct connection is actually
// struggling see the real proceed/consent banner and can act on it — a
// third person clicking "proceed" for a connection that isn't theirs
// wouldn't do anything. Everyone else in the room still gets a plain
// heads-up as a system message instead, so nobody's left wondering why
// things felt slower for a moment. Only fires in 3+ person rooms — the
// banner itself is plenty of warning in a 1:1 room. Exactly one side of
// each pair reports (the deterministic offerer — see isOffererFor()) so
// the rest of the room doesn't get the same note twice.
function announceRelayStatusToRoom(id, needsRelay) {
  if (peers.size <= 1) return;
  if (!isOffererFor(id)) return;
  const entry = peers.get(id);
  if (!entry || entry.relayNoticeSent === needsRelay) return; // nothing changed
  entry.relayNoticeSent = needsRelay;
  const text = needsRelay
    ? `${myName} and ${entry.name}'s direct connection is having trouble — they may need to use the backup relay server.`
    : `${myName} and ${entry.name} are connected now.`;
  const msg = JSON.stringify({ kind: 'room-note', text });
  for (const other of connectedPeers()) {
    if (other.id === id) continue; // they're one of the two affected — they already see the real banner
    try { other.dataChannel.send(msg); } catch {}
  }
}

function hideP2pFailureNotice(id) {
  // If this call is about a peer that isn't the one the banner is
  // currently showing, leave the banner alone — e.g. a second peer's
  // connection recovering shouldn't dismiss a banner that's actually about
  // a still-struggling first peer.
  if (id && p2pBannerPeerId && id !== p2pBannerPeerId) return;
  if (!p2pFallbackBanner) return;
  p2pFallbackBanner.classList.add('hidden');
  if (p2pFallbackDetail) p2pFallbackDetail.classList.add('hidden');
  if (p2pFallbackWhyBtn) setIcon(p2pFallbackWhyBtn.querySelector('[data-icon]') || p2pFallbackWhyBtn, 'chevronDown');
  resetP2pProceedConsent(p2pBannerPeerId);
  p2pBannerPeerId = null;
}

// Restores the banner's proceed button/hint to their default state and
// clears both sides' consent flags for this peer — called whenever the
// banner is hidden (connected, torn down, or a fresh attempt starting) so
// stale consent from a previous failed attempt never carries over into the
// next one.
function resetP2pProceedConsent(id) {
  const entry = id && peers.get(id);
  if (entry) {
    entry.localProceedConsent = false;
    entry.remoteProceedConsent = false;
  }
  if (p2pFallbackProceedBtn) {
    p2pFallbackProceedBtn.disabled = false;
    p2pFallbackProceedBtn.textContent = P2P_FALLBACK_PROCEED_LABEL;
  }
  if (p2pFallbackPeerReadyHint) p2pFallbackPeerReadyHint.classList.add('hidden');
}

if (p2pFallbackWhyBtn) {
  p2pFallbackWhyBtn.onclick = () => {
    const nowHidden = p2pFallbackDetail.classList.toggle('hidden');
    const icon = p2pFallbackWhyBtn.querySelector('[data-icon]');
    if (icon) setIcon(icon, nowHidden ? 'chevronDown' : 'chevronUp');
  };
}

if (p2pFallbackProceedBtn) {
  p2pFallbackProceedBtn.onclick = () => requestProceedWithRelay();
}

// Called when THIS side clicks "Proceed with backup relay" — always about
// whichever peer the banner is currently showing. Doesn't switch over by
// itself — it registers this side's consent, tells that peer, and only
// actually upgrades once both sides have agreed. That way one person
// clicking can't silently drag the other onto the relay without them
// having a chance to say yes too.
function requestProceedWithRelay() {
  const id = p2pBannerPeerId;
  const entry = id && peers.get(id);
  if (!entry || entry.localProceedConsent || !entry.pc) return;
  entry.localProceedConsent = true;
  sendSignal(id, { p2pProceedRequest: true });
  if (entry.remoteProceedConsent) {
    // Peer already clicked first and was waiting on us — both have now
    // agreed, so upgrade immediately instead of waiting on anything else.
    performRelayUpgrade(id);
  } else {
    if (p2pFallbackProceedBtn) {
      p2pFallbackProceedBtn.disabled = true;
      p2pFallbackProceedBtn.textContent = `Waiting for ${entry.name || 'them'} to agree…`;
    }
    if (p2pFallbackPeerReadyHint) p2pFallbackPeerReadyHint.classList.add('hidden');
  }
}

// Called when the PEER's proceed click arrives over the signaling channel.
function onPeerProceedRequest(fromId) {
  const entry = peers.get(fromId);
  if (!entry) return;
  entry.remoteProceedConsent = true;
  if (entry.localProceedConsent) {
    // We'd already clicked and were waiting on them — both agreed now.
    performRelayUpgrade(fromId);
  } else if (p2pBannerPeerId === fromId && p2pFallbackPeerReadyHint) {
    p2pFallbackPeerReadyHint.textContent = `${entry.name || 'They'} already agreed to use the backup relay — click Proceed to confirm.`;
    p2pFallbackPeerReadyHint.classList.remove('hidden');
  }
}

// The actual upgrade: allows the backup relay server and restarts ICE so
// it gets used, for one specific peer connection. Only ever called once
// both sides have consented.
function performRelayUpgrade(id) {
  hideP2pFailureNotice(id);
  const entry = peers.get(id);
  if (!entry || !entry.pc) return;
  try {
    const config = { iceServers: ICE_SERVERS };
    // Keep forcing relay-only through the upgrade too, when testing — on
    // localhost/same-network a direct pair would otherwise still win once
    // TURN is added back in, defeating the point of the test. Only if TURN
    // is actually configured, though — see setupPeerConnection note.
    if (FORCE_RELAY_TEST && hasTurnConfigured()) config.iceTransportPolicy = 'relay';
    entry.pc.setConfiguration(config);
    entry.pc.restartIce();
  } catch (err) {
    console.error('Could not upgrade to the backup relay server', err);
  }
}

// Screen-share/annotation stay 1:1-only (see the big comment on `peers`
// near the top of the file) — but both audio and video calls now work
// across the whole mesh via the group-call flow below, up to MAX_ROOM_SIZE.
// The buttons stay visible either way so it's clear the feature exists,
// disabling with an explanatory tooltip only when there's genuinely no one
// to call.
function updateTopButtonsDisabled() {
  const busy = callPhase !== 'idle';
  const groupBusy = groupCallState !== 'idle';
  const entry = callEligiblePeer();
  const oneOnOneCallsAvailable = !!(entry && entry.dataChannel && entry.dataChannel.readyState === 'open');
  const inMesh = peers.size > 1;
  const meshCallAvailable = connectedPeers().length > 0;

  const callsAvailable = inMesh ? meshCallAvailable : oneOnOneCallsAvailable;
  videoCallBtn.disabled = busy || groupBusy || !callsAvailable;
  audioCallBtn.disabled = busy || groupBusy || !callsAvailable;

  if (inMesh) {
    videoCallBtn.title = groupBusy ? 'Already in a call' : 'Start a video call with everyone currently in the room';
    audioCallBtn.title = groupBusy ? 'Already in a call' : 'Start an audio call with everyone currently in the room';
  } else {
    audioCallBtn.title = groupBusy ? 'Already in a call' : 'Audio call';
    videoCallBtn.title = busy ? 'Already in a call' : 'Video call';
  }
}

function updateCallAvailability() {
  updateTopButtonsDisabled();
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

// The three shown inline on hover (desktop) — like most chat apps, just a
// taste of the full set, with the chevron opening the complete menu (which
// includes the full QUICK_REACTIONS row at the top) for anything else.
const HOVER_QUICK_REACTIONS = ['👍', '❤️', '😂'];

function renderMsgActions(entry) {
  const quickReacts = HOVER_QUICK_REACTIONS.map((emoji) =>
    `<button type="button" class="quick-react-btn" data-id="${escapeHtml(entry.id)}" data-emoji="${escapeHtml(emoji)}" title="React with ${emoji}">${emoji}</button>`
  ).join('');
  return `
    <span class="msg-actions">
      ${quickReacts}
      <button type="button" class="msg-menu-btn" data-id="${escapeHtml(entry.id)}" title="Message options">${svgIcon('chevronDown')}</button>
    </span>
  `;
}

// ---- WhatsApp/Signal-style date dividers ----
let lastRenderedDateKey = null;

function dateDividerLabel(d) {
  const now = new Date();
  const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return d.toLocaleDateString([], {
    day: 'numeric',
    month: 'long',
    year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}

function maybeInsertDateDivider(entry) {
  const d = new Date(entry.time);
  const key = d.toDateString();
  if (key === lastRenderedDateKey) return;
  lastRenderedDateKey = key;
  const divider = document.createElement('div');
  divider.className = 'date-divider';
  divider.textContent = dateDividerLabel(d);
  messagesEl.appendChild(divider);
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
    if (isNew) { maybeInsertDateDivider(entry); messagesEl.appendChild(div); }
    scheduleChatLogSave();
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
    html += entry.autoDeleted
      ? `<span class="deleted-text"><span class="icon icon-inline" data-icon="alertTriangle"></span> Removed automatically to save memory — ask ${entry.from === 'me' ? 'to resend' : escapeHtml(entry.name) + ' to resend'} if you need it</span>`
      : `<span class="deleted-text"><span class="icon icon-inline" data-icon="ban"></span> ${entry.from === 'me' ? 'You deleted this message' : 'This message was deleted'}</span>`;
    html += metaLineHtml(entry, timeLabel);
  } else if (entry.kind === 'text') {
    html += escapeHtml(entry.text);
    html += metaLineHtml(entry, timeLabel);
    html += renderMsgActions(entry);
  } else if (isFileKind) {
    const fm = entry.fileMeta;
    if (fm.status === 'offered') {
      html += `
        <div class="file-row">
          <span class="file-icon">${svgIcon(entry.kind === 'voice' ? 'mic' : 'paperclip')}</span>
          <div class="file-info">
            <span class="file-name">${escapeHtml(fm.name)}</span>
            <span class="file-size">${formatBytes(fm.size)} · large file</span>
          </div>
        </div>
        <div class="file-offer-status">Waiting for ${escapeHtml(entry.toName || 'them')} to accept…</div>
        <div class="file-offer-actions">
          <button type="button" class="secondary-btn file-cancel-btn" data-transfer-id="${entry.id}">Cancel</button>
        </div>
      `;
    } else if (fm.status === 'incoming-offer') {
      html += `
        <div class="file-row">
          <span class="file-icon">${svgIcon(entry.kind === 'voice' ? 'mic' : 'paperclip')}</span>
          <div class="file-info">
            <span class="file-name">${escapeHtml(fm.name)}</span>
            <span class="file-size">${formatBytes(fm.size)} · large file</span>
          </div>
        </div>
        <div class="file-offer-actions">
          <button type="button" class="secondary-btn file-decline-btn" data-transfer-id="${entry.id}">Decline</button>
          <button type="button" class="primary-btn file-accept-btn" data-transfer-id="${entry.id}">Accept</button>
        </div>
      `;
    } else if (fm.status === 'declined') {
      html += `<span class="deleted-text"><span class="icon icon-inline" data-icon="ban"></span> ${entry.from === 'me' ? `${escapeHtml(entry.toName || 'They')} declined this file.` : 'You declined this file.'}</span>`;
    } else if (fm.status === 'declined-cap') {
      html += `<span class="deleted-text"><span class="icon icon-inline" data-icon="alertTriangle"></span> ${escapeHtml(entry.toName || 'Their')}'s device can't receive this file — ask them to receive it from a desktop Chrome or Edge browser instead.</span>`;
    } else if (fm.status === 'blocked-cap') {
      html += `<span class="deleted-text"><span class="icon icon-inline" data-icon="alertTriangle"></span> This file is too large for this device to receive (over ${formatBytes(NO_DISK_WRITE_RECEIVE_CAP)}). Open this chat in desktop Chrome or Edge to receive it there instead.</span>`;
    } else if (fm.status === 'expired') {
      html += `<span class="deleted-text"><span class="icon icon-inline" data-icon="alertTriangle"></span> ${entry.from === 'me' ? "No longer available after reload — you'll need to resend it." : `No longer available after reload — ask ${escapeHtml(entry.name)} to resend it.`}</span>`;
    } else if (fm.status === 'cancelled') {
      html += `<span class="deleted-text"><span class="icon icon-inline" data-icon="ban"></span> ${fm.cancelledByMe ? 'You cancelled this file.' : `${escapeHtml(entry.from === 'me' ? (entry.toName || 'They') : entry.name)} cancelled this file.`}</span>`;
    } else if (fm.status === 'failed') {
      html += `
        <div class="file-row">
          <span class="file-icon">${svgIcon(entry.kind === 'voice' ? 'mic' : 'paperclip')}</span>
          <div class="file-info">
            <span class="file-name">${escapeHtml(fm.name)}</span>
            <span class="file-size">${formatBytes(fm.size)}</span>
          </div>
        </div>
        <span class="file-error">${svgIcon('alertTriangle')} ${escapeHtml(fm.error || 'Transfer failed.')}</span>
      `;
    } else if (fm.status === 'connection-lost') {
      html += `
        <div class="file-row">
          <span class="file-icon">${svgIcon(entry.kind === 'voice' ? 'mic' : 'paperclip')}</span>
          <div class="file-info">
            <span class="file-name">${escapeHtml(fm.name)}</span>
            <span class="file-size">${formatBytes(fm.size)} · ${fm.pct || 0}% transferred</span>
          </div>
        </div>
        <span class="file-error">${svgIcon('alertTriangle')} ${escapeHtml(fm.error || 'Connection lost.')}</span>
        <div class="file-offer-actions">
          <button type="button" class="secondary-btn file-cancel-btn" data-transfer-id="${entry.id}">Cancel</button>
          ${entry.from === 'me' ? `<button type="button" class="primary-btn file-resume-btn" data-transfer-id="${entry.id}">Resume</button>` : ''}
        </div>
      `;
    } else if (fm.status !== 'done') {
      html += `
        <div class="file-row">
          <span class="file-icon">${svgIcon(entry.kind === 'voice' ? 'mic' : 'paperclip')}</span>
          <div class="file-info">
            <span class="file-name">${escapeHtml(fm.name)}</span>
            <span class="file-size">${formatBytes(fm.size)} · ${entry.from === 'me' ? 'sending…' : 'receiving…'}</span>
          </div>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${fm.pct || 0}%"></div></div>
        <div class="transfer-speed">${escapeHtml(fm.speedText || '')}</div>
        <div class="file-offer-actions">
          <button type="button" class="secondary-btn file-cancel-btn" data-transfer-id="${entry.id}">Cancel</button>
        </div>
      `;
    } else if (entry.kind === 'voice') {
      html += `
        <audio controls src="${fm.url}"></audio>
        <span class="file-error hidden">${svgIcon('alertTriangle')} Couldn't play this voice message in your browser.</span>
      `;
    } else if (fm.savedToDisk) {
      html += `
        <div class="file-row">
          <span class="file-icon">${svgIcon('paperclip')}</span>
          <div class="file-info">
            <span class="file-name">${escapeHtml(fm.name)}</span>
            <span class="file-size">${formatBytes(fm.size)} · saved to your device</span>
          </div>
        </div>
      `;
    } else {
      const isImage = fm.mime && fm.mime.startsWith('image/');
      html += `
        ${isImage ? `<img class="file-thumb" src="${fm.url}" alt="${escapeHtml(fm.name)}" />` : ''}
        <div class="file-row">
          <span class="file-icon">${svgIcon('paperclip')}</span>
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

  if (!entry.deleted) html += reactionsRowHtml(entry);

  div.innerHTML = html;
  scheduleChatLogSave();

  if (entry.kind === 'voice' && !entry.deleted && entry.fileMeta.status === 'done') {
    const audioEl = div.querySelector('audio');
    const errEl = div.querySelector('.file-error');
    if (audioEl && errEl) audioEl.addEventListener('error', () => errEl.classList.remove('hidden'));
  }

  if (isNew) { maybeInsertDateDivider(entry); messagesEl.appendChild(div); }
}

function snippetFor(entry) {
  if (entry.kind === 'file') return `Attachment: ${entry.fileMeta.name}`;
  if (entry.kind === 'voice') return 'Voice message';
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

// Broadcasts an already-JSON-serializable control message to every
// currently connected peer's data channel (used for things like message
// deletion that don't need per-peer encryption beyond the DTLS transport
// itself — see the note on the annotation/pad messages above).
function broadcastRaw(obj) {
  const json = JSON.stringify(obj);
  for (const entry of connectedPeers()) {
    try { entry.dataChannel.send(json); } catch {}
  }
}

// Encrypts `plaintext` separately for each connected peer — every pairwise
// connection has its own independently-derived AES-GCM key, so there's no
// single "the" ciphertext that works for everyone — and sends the given
// message kind to each of them.
async function broadcastEncrypted(kind, extra, plaintext) {
  for (const entry of connectedPeers()) {
    if (!entry.sharedKey) continue;
    try {
      const enc = await encryptMessage(plaintext, entry.sharedKey);
      entry.dataChannel.send(JSON.stringify({ kind, iv: enc.iv, data: enc.data, ...extra }));
    } catch (err) {
      console.error(`failed to send '${kind}' to ${entry.name}`, err);
    }
  }
}

async function sendChatMessage() {
  const text = messageInput.value.trim();
  if (!text || connectedPeers().length === 0) return;
  stopTypingBroadcast(); // don't leave "typing…" showing after the message already arrived

  if (editContext) {
    const id = editContext.id;
    const entry = messagesById.get(id);
    messageInput.value = '';
    if (!entry || entry.deleted) { setComposerContext(null); return; }
    await broadcastEncrypted('edit', { id }, JSON.stringify({ text, replyTo: entry.replyTo || null }));
    applyEdit(id, text);
    setComposerContext(null);
    return;
  }

  const id = genMsgId();
  const replyTo = replyContext ? { id: replyContext.id, name: replyContext.name, snippet: replyContext.snippet } : null;
  await broadcastEncrypted('msg', { id }, JSON.stringify({ text, replyTo }));
  addMessage({ id, from: 'me', name: myName, text, replyTo });
  messageInput.value = '';
  setComposerContext(null);
}

// ---- Message actions: WhatsApp-style unified menu ----
// Desktop: hover a bubble, click the small chevron that appears. Touch
// devices have no hover, so a long-press on the bubble opens the same
// menu instead (the chevron itself is also still tappable either way).
messagesEl.addEventListener('click', async (e) => {
  const quote = e.target.closest('.reply-quote');
  if (quote) { jumpToMessage(quote.dataset.jump); return; }

  const acceptBtn = e.target.closest('.file-accept-btn');
  if (acceptBtn) {
    const id = acceptBtn.dataset.transferId;
    const msgEntry = messagesById.get(id);
    const peerEntry = msgEntry && msgEntry.fromId ? peers.get(msgEntry.fromId) : null;
    const dc = peerEntry ? peerEntry.dataChannel : null;
    if (dc && dc.readyState === 'open') {
      // Try to get a direct-to-disk writable handle right now, while we
      // still have the user gesture from this click. Desktop Chrome/Edge
      // only (see explanation given to the user) — every other browser
      // just falls back to the existing in-memory approach with no extra
      // prompt, since there's nothing to ask.
      let writer = null;
      if (window.showSaveFilePicker) {
        try {
          const handle = await window.showSaveFilePicker({ suggestedName: msgEntry.fileMeta.name });
          writer = await handle.createWritable();
        } catch (err) {
          // Cancelling the picker (AbortError) is a deliberate choice, not
          // a failure — it used to fall straight through to receiving into
          // RAM anyway, silently ignoring that choice. Instead, back out
          // to the accept/decline prompt exactly as it was before this
          // click, so they can try Accept again (and pick a location that
          // time) or Decline outright. Any other, genuinely unexpected
          // error still falls back to the in-memory approach rather than
          // leaving them with no way to receive the file at all.
          if (err && err.name === 'AbortError') {
            addSystemMessage('Save location wasn’t chosen — accept again to pick one, or decline.');
            return;
          }
          writer = null;
        }
      }
      pendingDiskWriters.set(id, writer);
      dc.send(JSON.stringify({ kind: 'file-offer-response', transferId: id, accepted: true }));
      setTransferStatus(id, 'receiving');
    }
    return;
  }

  const declineBtn = e.target.closest('.file-decline-btn');
  if (declineBtn) {
    const id = declineBtn.dataset.transferId;
    const msgEntry = messagesById.get(id);
    const peerEntry = msgEntry && msgEntry.fromId ? peers.get(msgEntry.fromId) : null;
    const dc = peerEntry ? peerEntry.dataChannel : null;
    if (dc && dc.readyState === 'open') {
      dc.send(JSON.stringify({ kind: 'file-offer-response', transferId: id, accepted: false }));
    }
    setTransferStatus(id, 'declined');
    return;
  }

  const cancelBtn = e.target.closest('.file-cancel-btn');
  if (cancelBtn) {
    cancelTransfer(cancelBtn.dataset.transferId, true);
    return;
  }

  const resumeBtn = e.target.closest('.file-resume-btn');
  if (resumeBtn) {
    manuallyResumeTransfer(resumeBtn.dataset.transferId);
    return;
  }

  const quickReactBtn = e.target.closest('.quick-react-btn');
  if (quickReactBtn) {
    toggleReaction(quickReactBtn.dataset.id, quickReactBtn.dataset.emoji);
    return;
  }

  const reactionPill = e.target.closest('.reaction-pill');
  if (reactionPill) {
    toggleReaction(reactionPill.dataset.id, reactionPill.dataset.emoji);
    return;
  }

  const menuBtn = e.target.closest('.msg-menu-btn');
  if (!menuBtn) return;
  const entry = messagesById.get(menuBtn.dataset.id);
  if (!entry) return;
  openMsgMenu(entry, menuBtn, { withBackdrop: false });
});

// Long-press detection for touch devices (no hover to reveal the chevron).
const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_TOLERANCE = 10;
let longPressTimer = null;
let longPressStart = null;

messagesEl.addEventListener('touchstart', (e) => {
  const bubble = e.target.closest('.msg');
  if (!bubble || !bubble.dataset.id) return;
  const touch = e.touches[0];
  longPressStart = { x: touch.clientX, y: touch.clientY };
  longPressTimer = setTimeout(() => {
    longPressTimer = null;
    const entry = messagesById.get(bubble.dataset.id);
    if (!entry) return;
    const menuBtn = bubble.querySelector('.msg-menu-btn');
    if (!menuBtn) return;
    if (navigator.vibrate) { try { navigator.vibrate(15); } catch {} }
    openMsgMenu(entry, menuBtn, { withBackdrop: true });
  }, LONG_PRESS_MS);
}, { passive: true });

function cancelLongPress(e) {
  if (!longPressTimer) return;
  if (e && e.type === 'touchmove' && longPressStart) {
    const touch = e.touches[0];
    const dx = touch.clientX - longPressStart.x;
    const dy = touch.clientY - longPressStart.y;
    if (Math.hypot(dx, dy) < LONG_PRESS_MOVE_TOLERANCE) return;
  }
  clearTimeout(longPressTimer);
  longPressTimer = null;
}
messagesEl.addEventListener('touchmove', cancelLongPress, { passive: true });
messagesEl.addEventListener('touchend', cancelLongPress);
messagesEl.addEventListener('touchcancel', cancelLongPress);

let openMenuEl = null;
let openMenuBackdropEl = null;
let openMenuBubbleEl = null;

function closeDeleteMenu() {
  if (openMenuEl) { openMenuEl.remove(); openMenuEl = null; }
  if (openMenuBackdropEl) { openMenuBackdropEl.remove(); openMenuBackdropEl = null; }
  if (openMenuBubbleEl) { openMenuBubbleEl.classList.remove('menu-open'); openMenuBubbleEl = null; }
}
document.addEventListener('click', (e) => {
  if (!openMenuEl) return;
  if (e.target.closest('.delete-menu') || e.target.closest('.msg-menu-btn')) return;
  closeDeleteMenu();
});

function openMsgMenu(entry, anchorEl, { withBackdrop = false } = {}) {
  closeDeleteMenu();
  const canEdit = entry.from === 'me' && entry.kind === 'text';
  const opts = [{ label: 'Reply', action: 'reply', icon: 'reply' }];
  opts.push({ label: 'Copy', action: 'copy', icon: 'copy' });
  if (canEdit) opts.push({ label: 'Edit', action: 'edit', icon: 'pencil' });
  if (entry.from === 'me') opts.push({ label: 'Delete for everyone', action: 'delete-everyone', icon: 'trash' });
  opts.push({ label: 'Delete for me', action: 'delete-me', icon: 'trash' });

  // WhatsApp-style long-press treatment: dim/blur the chat behind it and
  // lift the pressed bubble above the backdrop. Desktop's chevron-click
  // stays a plain lightweight dropdown, no backdrop.
  let bubble = null;
  if (withBackdrop) {
    bubble = document.getElementById('msg-' + entry.id);
    // Bring the pressed message to the middle of the screen first (like
    // Signal/WhatsApp), so the menu always opens in a predictable, reachable
    // spot instead of wherever the bubble happened to be scrolled to.
    if (bubble) bubble.scrollIntoView({ block: 'center', behavior: 'auto' });

    const backdrop = document.createElement('div');
    backdrop.className = 'msg-menu-backdrop';
    backdrop.addEventListener('click', closeDeleteMenu);
    document.body.appendChild(backdrop);
    openMenuBackdropEl = backdrop;

    if (bubble) { bubble.classList.add('menu-open'); openMenuBubbleEl = bubble; }
  }

  const reactionBarHtml = !entry.deleted ? `
    <div class="menu-reaction-bar">
      ${QUICK_REACTIONS.map((emoji) => `<button type="button" class="menu-reaction-btn" data-reaction-emoji="${escapeHtml(emoji)}" title="React with ${emoji}">${emoji}</button>`).join('')}
    </div>
  ` : '';

  const menu = document.createElement('div');
  menu.className = 'delete-menu';
  menu.innerHTML = reactionBarHtml + opts.map((o) =>
    `<button type="button" data-menu-action="${o.action}">${svgIcon(o.icon)}${escapeHtml(o.label)}</button>`
  ).join('');
  document.body.appendChild(menu);

  if (withBackdrop && bubble) {
    // Centered directly under the (now-centered) message, clamped so it
    // never runs off either edge of the screen; flips above the bubble
    // instead if there isn't enough room below it.
    const rect = bubble.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    let left = rect.left + rect.width / 2 - menuRect.width / 2;
    left = Math.min(Math.max(8, left), window.innerWidth - menuRect.width - 8);
    let top = rect.bottom + window.scrollY + 12;
    if (rect.bottom + menuRect.height + 20 > window.innerHeight) {
      top = rect.top + window.scrollY - menuRect.height - 12;
    }
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  } else {
    const rect = anchorEl.getBoundingClientRect();
    menu.style.top = (rect.bottom + window.scrollY + 4) + 'px';
    menu.style.left = Math.min(rect.left + window.scrollX, window.innerWidth - 190) + 'px';
  }

  menu.addEventListener('click', (e) => {
    const reactionBtn = e.target.closest('.menu-reaction-btn');
    if (reactionBtn) {
      toggleReaction(entry.id, reactionBtn.dataset.reactionEmoji);
      closeDeleteMenu();
      return;
    }
    const b = e.target.closest('button[data-menu-action]');
    if (!b) return;
    const action = b.dataset.menuAction;
    if (action === 'reply') {
      setComposerContext('reply', {
        id: entry.id,
        name: entry.from === 'me' ? myName : entry.name,
        snippet: snippetFor(entry),
      });
    } else if (action === 'copy') {
      copyToClipboard(entry.kind === 'text' ? entry.text : snippetFor(entry));
    } else if (action === 'edit') {
      setComposerContext('edit', { id: entry.id, currentText: entry.text, snippet: snippetFor(entry) });
    } else if (action === 'delete-everyone') {
      deleteMessage(entry.id, true);
    } else if (action === 'delete-me') {
      deleteMessage(entry.id, false);
    }
    closeDeleteMenu();
  });
  openMenuEl = menu;
}

function deleteMessage(id, forEveryone) {
  const entry = messagesById.get(id);
  if (!entry) return;
  if (forEveryone && entry.from === 'me') {
    broadcastRaw({ kind: 'delete', id });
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
// Emoji reactions — a small, low-sensitivity control signal broadcast the
// same way message deletion already is (plain broadcastRaw, not the
// per-pair-encrypted channel text/edits use — see broadcastRaw above).
// Each reaction entry tracks WHO reacted (by peer id, or the string 'me'
// for myself) rather than just a count, so toggling your own reaction off
// again and re-rendering correctly reflects everyone's current state.
// ---------------------------------------------------------------
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '🎉', '👎'];

function ensureReactions(entry) {
  if (!entry.reactions) entry.reactions = {};
  return entry.reactions;
}

function reactorLabelFor(peerId) {
  if (peerId === 'me') return myName;
  const entry = peers.get(peerId);
  return entry ? entry.name : 'Someone';
}

function reactionsRowHtml(entry) {
  const reactions = entry.reactions;
  if (!reactions) return '';
  const emojis = Object.keys(reactions).filter((e) => reactions[e] && reactions[e].size > 0);
  if (emojis.length === 0) return '';
  return `<div class="reactions-row">${emojis.map((emoji) => {
    const reactors = [...reactions[emoji]];
    const mine = reactors.includes('me');
    const title = reactors.map(reactorLabelFor).join(', ');
    return `<button type="button" class="reaction-pill ${mine ? 'mine' : ''}" data-id="${escapeHtml(entry.id)}" data-emoji="${escapeHtml(emoji)}" title="${escapeHtml(title)}">${emoji}<span class="reaction-count">${reactors.length}</span></button>`;
  }).join('')}</div>`;
}

// Toggles MY OWN reaction on a message (adding it if I hadn't reacted with
// this emoji yet, removing it if I had — same "tap again to undo" gesture
// every chat app uses) and tells the room about the change.
function toggleReaction(id, emoji) {
  const entry = messagesById.get(id);
  if (!entry || entry.deleted || entry.kind === 'system') return;
  const reactions = ensureReactions(entry);
  const set = reactions[emoji] || (reactions[emoji] = new Set());
  const adding = !set.has('me');
  if (adding) set.add('me'); else set.delete('me');
  if (set.size === 0) delete reactions[emoji];
  renderMessageEntry(entry);
  broadcastRaw({ kind: 'reaction', id, emoji, action: adding ? 'add' : 'remove' });
}

// Applies someone ELSE's reaction, arriving over the data channel.
function applyRemoteReaction(fromPeerId, id, emoji, action) {
  const entry = messagesById.get(id);
  if (!entry || entry.deleted || entry.kind === 'system' || typeof emoji !== 'string') return;
  const reactions = ensureReactions(entry);
  const set = reactions[emoji] || (reactions[emoji] = new Set());
  if (action === 'remove') {
    set.delete(fromPeerId);
    if (set.size === 0) delete reactions[emoji];
  } else {
    set.add(fromPeerId);
  }
  renderMessageEntry(entry);
}

// ---------------------------------------------------------------
// Live presence: typing / recording a voice note / sharing a screen. A
// small, low-frequency control signal broadcast the same plain way
// reactions and deletes already are — this is genuinely free to have in a
// P2P app (no server, no infrastructure cost) and each person's current
// activity is just a single string, so tracking it per-peer is trivial.
// ---------------------------------------------------------------
const peerPresence = new Map(); // peerId -> 'typing' | 'recording' | null
let myTypingActive = false;
let typingStopTimer = null;
const TYPING_IDLE_MS = 3000; // stop announcing "typing…" after this long with no further input

function broadcastPresence(activity) {
  broadcastRaw({ kind: 'presence', activity });
}

function setPeerPresence(peerId, activity) {
  if (activity) peerPresence.set(peerId, activity);
  else peerPresence.delete(peerId);
  updatePresenceIndicator();
}

function updatePresenceIndicator() {
  if (!typingIndicatorEl) return;
  const typers = [];
  const recorders = [];
  for (const [pid, activity] of peerPresence) {
    const entry = peers.get(pid);
    const name = entry ? entry.name : null;
    if (!name) continue;
    if (activity === 'typing') typers.push(name);
    else if (activity === 'recording') recorders.push(name);
  }

  let text = '';
  if (recorders.length === 1) {
    text = `${recorders[0]} is recording a voice message…`;
  } else if (recorders.length > 1) {
    text = `${recorders.join(', ')} are recording voice messages…`;
  } else if (typers.length === 1) {
    text = `${typers[0]} is typing…`;
  } else if (typers.length === 2) {
    text = `${typers.join(' and ')} are typing…`;
  } else if (typers.length > 2) {
    text = `${typers.length} people are typing…`;
  } else if (remoteSharingScreen && peers.size === 1) {
    // Screen sharing is 1:1-only (see the big comment on `peers` near the
    // top of the file) — reuse the same call-signal it already sends
    // rather than a new presence broadcast, since there's only ever one
    // possible peer for this to be true about.
    text = `${peerName} is sharing their screen…`;
  }

  typingIndicatorEl.textContent = text;
  typingIndicatorEl.classList.toggle('hidden', !text);
}

function stopTypingBroadcast() {
  clearTimeout(typingStopTimer);
  typingStopTimer = null;
  if (myTypingActive) {
    myTypingActive = false;
    broadcastPresence(null);
  }
}

messageInput.addEventListener('input', () => {
  if (messageInput.value.trim().length === 0) {
    stopTypingBroadcast();
    return;
  }
  if (!myTypingActive) {
    myTypingActive = true;
    broadcastPresence('typing');
  }
  clearTimeout(typingStopTimer);
  typingStopTimer = setTimeout(stopTypingBroadcast, TYPING_IDLE_MS);
});

// ---------------------------------------------------------------
// File & voice message transfer (chunked, AES-GCM encrypted)
// ---------------------------------------------------------------
attachBtn.onclick = () => fileInput.click();

fileInput.onchange = () => {
  queueAttachmentFiles(fileInput.files);
  fileInput.value = '';
};

// ---------------------------------------------------------------
// Attachment preview: selecting, dropping, or pasting a file shows what
// you're about to send first (image/video/audio preview, or a file card
// for anything else) instead of it going straight out. Multiple files
// (a multi-select or a multi-file drop) are previewed and sent one at a
// time, in order, rather than all landing on the recipient at once.
// ---------------------------------------------------------------
let pendingAttachmentFile = null;
let pendingAttachmentPreviewUrl = null;
const attachmentQueue = [];

function queueAttachmentFiles(fileList) {
  const files = [...fileList].filter(Boolean);
  if (files.length === 0) return;
  if (connectedPeers().length === 0) {
    addSystemMessage('Cannot send — not connected.');
    return;
  }
  attachmentQueue.push(...files);
  if (!pendingAttachmentFile) advanceAttachmentQueue();
}

function advanceAttachmentQueue() {
  const next = attachmentQueue.shift();
  if (next) showAttachmentPreview(next);
}

function showAttachmentPreview(file) {
  pendingAttachmentFile = file;
  pendingAttachmentPreviewUrl = URL.createObjectURL(file);
  const mime = file.type || '';

  let bodyHtml;
  if (mime.startsWith('image/')) {
    bodyHtml = `<img src="${pendingAttachmentPreviewUrl}" alt="${escapeHtml(file.name)}" />`;
  } else if (mime.startsWith('video/')) {
    bodyHtml = `<video src="${pendingAttachmentPreviewUrl}" controls></video>`;
  } else if (mime.startsWith('audio/')) {
    bodyHtml = `<audio src="${pendingAttachmentPreviewUrl}" controls></audio>`;
  } else {
    const icon = mime === 'application/pdf' ? 'fileText' : (mime.startsWith('video/') ? 'film' : 'paperclip');
    bodyHtml = `<div class="attachment-preview-filecard">${svgIcon(icon)}<div class="file-info"><span class="file-name">${escapeHtml(file.name)}</span></div></div>`;
  }
  attachmentPreviewBody.innerHTML = bodyHtml;
  attachmentPreviewNameEl.textContent = file.name;
  attachmentPreviewSizeEl.textContent = formatBytes(file.size);
  attachmentPreviewOverlay.classList.remove('hidden');
}

function hideAttachmentPreview() {
  attachmentPreviewOverlay.classList.add('hidden');
  attachmentPreviewBody.innerHTML = '';
  if (pendingAttachmentPreviewUrl) { URL.revokeObjectURL(pendingAttachmentPreviewUrl); pendingAttachmentPreviewUrl = null; }
  pendingAttachmentFile = null;
  advanceAttachmentQueue();
}

// Cancelling/closing skips just THIS file and moves on to the next queued
// one, if any — dropping 5 photos and backing out of one shouldn't also
// silently discard the other 4.
if (attachmentPreviewCloseBtn) attachmentPreviewCloseBtn.onclick = () => hideAttachmentPreview();
if (attachmentPreviewCancelBtn) attachmentPreviewCancelBtn.onclick = () => hideAttachmentPreview();
if (attachmentPreviewSendBtn) attachmentPreviewSendBtn.onclick = async () => {
  const file = pendingAttachmentFile;
  hideAttachmentPreview();
  if (file) await beginFileTransfer(file, 'file');
};

// --- Desktop drag-and-drop: drop a file anywhere on the page to send it,
// same preview flow as picking one with the attach button. ---
let dragDepth = 0; // dragenter/dragleave fire on every child element too — a
                    // depth counter (rather than a boolean) is what keeps
                    // the overlay from flickering closed while dragging
                    // over a child element inside the drop target.

function dragEventHasFiles(e) {
  return e.dataTransfer && [...e.dataTransfer.types].includes('Files');
}

document.addEventListener('dragenter', (e) => {
  if (!isOnline || mainScreen.classList.contains('hidden') || !dragEventHasFiles(e)) return;
  dragDepth++;
  dropZoneOverlay.classList.remove('hidden');
});
document.addEventListener('dragover', (e) => {
  if (!isOnline || mainScreen.classList.contains('hidden') || !dragEventHasFiles(e)) return;
  e.preventDefault(); // required for 'drop' to fire at all
});
document.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropZoneOverlay.classList.add('hidden');
});
document.addEventListener('drop', (e) => {
  dragDepth = 0;
  dropZoneOverlay.classList.add('hidden');
  if (!isOnline || mainScreen.classList.contains('hidden') || !dragEventHasFiles(e)) return;
  e.preventDefault();
  queueAttachmentFiles(e.dataTransfer.files);
});

// --- Paste an image (or any file) directly into the chat ---
document.addEventListener('paste', (e) => {
  if (!isOnline || mainScreen.classList.contains('hidden')) return;
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  const files = [...items].filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter(Boolean);
  if (files.length === 0) return;
  e.preventDefault();
  queueAttachmentFiles(files);
});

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
    broadcastPresence(null);
    recordingStream.getTracks().forEach((t) => t.stop());
    recordingBanner.classList.add('hidden');
    voiceBtn.classList.remove('recording');
    if (recordedChunks.length === 0) return;
    const actualMime = (mediaRecorder.mimeType || chosenMime || 'audio/webm').split(';')[0];
    const ext = actualMime.includes('ogg') ? 'ogg' : actualMime.includes('mp4') ? 'm4a' : 'webm';
    const blob = new Blob(recordedChunks, { type: actualMime });
    const file = new File([blob], `voice-message-${Date.now()}.${ext}`, { type: actualMime });
    await beginFileTransfer(file, 'voice');
  };
  mediaRecorder.start();
  broadcastPresence('recording');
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
      broadcastPresence(null);
      recordingStream.getTracks().forEach((t) => t.stop());
      recordingBanner.classList.add('hidden');
      voiceBtn.classList.remove('recording');
    };
    mediaRecorder.stop();
  }
}

function addTransferMessage({ id, kind, name, size, outgoing, fromId, fromName, toId, toName, replyTo, status }) {
  const entry = {
    id, kind, from: outgoing ? 'me' : 'them',
    name: outgoing ? myName : (fromName || 'Peer'),
    fromId: outgoing ? null : (fromId || null),
    toId: outgoing ? (toId || null) : null,     // set only for a single-recipient outgoing transfer (large-file offers)
    toName: outgoing ? (toName || null) : null, // set only for a single-recipient outgoing transfer (large-file offers)
    time: new Date().toISOString(),
    replyTo: replyTo || null,
    edited: false,
    deleted: false,
    fileMeta: {
      name, size, mime: null, url: null, status: status || (outgoing ? 'sending' : 'receiving'), pct: 0, error: null,
      // Set lazily on the first real progress update (see
      // updateTransferProgress) — bytes/sec and ETA are computed as a
      // since-start average, which self-smooths the usual per-chunk noise
      // without needing a rolling window.
      speedStartTime: null, speedStartPct: 0, speedText: '',
    },
  };
  messagesById.set(id, entry);
  chatLog.push(entry);
  renderMessageEntry(entry);
  scrollChatToBottom();
  return entry;
}

function setTransferStatus(id, status) {
  const entry = messagesById.get(id);
  if (!entry || !entry.fileMeta) return;
  entry.fileMeta.status = status;
  renderMessageEntry(entry);
}

function setTransferFailed(id, message) {
  const entry = messagesById.get(id);
  if (!entry || !entry.fileMeta) return;
  entry.fileMeta.status = 'failed';
  entry.fileMeta.error = message;
  renderMessageEntry(entry);
}

// Mid-transfer network blip, not a real failure — the file/partial data is
// still held onto (see failTransfersForPeer's transient branch and
// transmitFileToPeer's resumableOutgoingTransfers bookkeeping), so this is
// shown as "paused", not "failed", with a way to pick back up. See
// attemptResumeTransfersWith() for how the automatic resume actually fires.
function setTransferConnectionLost(id, message) {
  const entry = messagesById.get(id);
  if (!entry || !entry.fileMeta) return;
  entry.fileMeta.status = 'connection-lost';
  entry.fileMeta.error = message;
  renderMessageEntry(entry);
}

// Manual "Resume" click on a connection-lost bubble — only meaningful on
// the sending side, since only the sender holds the actual file to push
// more bytes from. Re-asks the receiver how much it already has, in case
// the automatic resume (triggered by the 'key' re-exchange on reconnect)
// missed this one for some reason, or the user just wants to retry now.
function manuallyResumeTransfer(transferId) {
  const record = resumableOutgoingTransfers.get(transferId);
  if (!record) return;
  const peerEntry = peers.get(record.toId);
  const dc = peerEntry && peerEntry.dataChannel;
  if (!dc || dc.readyState !== 'open') {
    addSystemMessage("Still disconnected — this will resume automatically once they're back.");
    return;
  }
  dc.send(JSON.stringify({ kind: 'file-resume-query', transferId }));
}

// Formats a byte count into a human "X.X MB/s"-style rate string — same
// units/rounding as formatBytes(), just labeled as a rate.
function formatByteRate(bytesPerSec) {
  return `${formatBytes(bytesPerSec)}/s`;
}

function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  if (m < 60) return `${m}m ${String(remS).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return `${h}h ${String(remM).padStart(2, '0')}m`;
}

// Bytes-so-far / total, current rate, and ETA — computed as a since-the-
// transfer-started average rather than an instant/rolling rate, which
// self-smooths the normal chunk-to-chunk noise without needing to track a
// window of recent samples.
function updateTransferSpeedText(fm, now) {
  if (fm.speedStartTime == null) return;
  const elapsedSec = (now - fm.speedStartTime) / 1000;
  const bytesSoFar = fm.size * (fm.pct / 100);
  if (elapsedSec < 0.5) {
    // Too little data yet for a stable rate — still show progress so far.
    fm.speedText = `${formatBytes(bytesSoFar)} / ${formatBytes(fm.size)} · ${fm.pct}%`;
    return;
  }
  const bytesSinceStart = fm.size * ((fm.pct - fm.speedStartPct) / 100);
  const bytesPerSec = bytesSinceStart / elapsedSec;
  if (!isFinite(bytesPerSec) || bytesPerSec <= 0) {
    fm.speedText = `${formatBytes(bytesSoFar)} / ${formatBytes(fm.size)} · ${fm.pct}%`;
    return;
  }
  const etaSec = (fm.size - bytesSoFar) / bytesPerSec;
  fm.speedText = `${formatBytes(bytesSoFar)} / ${formatBytes(fm.size)} · ${fm.pct}%  ·  ${formatByteRate(bytesPerSec)}  ·  ETA ${formatDuration(etaSec)}`;
}

function updateTransferProgress(id, pct) {
  const entry = messagesById.get(id);
  let speedText = '';
  if (entry && entry.fileMeta) {
    if (entry.fileMeta.pct === pct) return; // skip redundant DOM writes — a
    // 2GB file at 16KB/chunk is ~131k chunks, but the percentage only has
    // 101 possible values, so this cuts DOM updates by ~1000x.
    const fm = entry.fileMeta;
    const now = Date.now();
    if (fm.speedStartTime == null) { fm.speedStartTime = now; fm.speedStartPct = pct; }
    fm.pct = pct;
    updateTransferSpeedText(fm, now);
    speedText = fm.speedText;
  }
  const div = document.getElementById('msg-' + id);
  if (!div) return;
  const fill = div.querySelector('.progress-fill');
  if (fill) fill.style.width = pct + '%';
  const speedEl = div.querySelector('.transfer-speed');
  if (speedEl) speedEl.textContent = speedText;
}

function finalizeTransfer(id, url, mime, opts) {
  const entry = messagesById.get(id);
  if (!entry) return;
  entry.fileMeta.url = url;
  entry.fileMeta.mime = mime;
  entry.fileMeta.status = 'done';
  entry.fileMeta.savedToDisk = !!(opts && opts.savedToDisk);
  renderMessageEntry(entry);
  scrollChatToBottom();

  if (!entry.fileMeta.savedToDisk) {
    sessionMediaBytes += entry.fileMeta.size || 0;
    checkMemoryBudget();
  }
}

function checkMemoryBudget() {
  if (sessionMediaBytes >= MEMORY_LIMIT_BYTES) autoTrimOldMedia();

  if (sessionMediaBytes >= MEMORY_WARNING_BYTES) {
    showMemoryWarning();
  } else {
    memoryWarningDismissed = false;
    hideMemoryWarning();
  }
}

function showMemoryWarning() {
  if (!memoryWarningBanner || memoryWarningDismissed) return;
  if (memoryWarningText) {
    memoryWarningText.textContent = `Images, files, and voice notes in this chat are using about ${formatBytes(sessionMediaBytes)} of memory. Back up now, or the oldest ones will be removed automatically once this reaches ${formatBytes(MEMORY_LIMIT_BYTES)}.`;
  }
  memoryWarningBanner.classList.remove('hidden');
}

function hideMemoryWarning() {
  if (memoryWarningBanner) memoryWarningBanner.classList.add('hidden');
}

// Drops the oldest RAM-held attachments (oldest first) until we're back
// down to the keep-floor. Runs automatically once the 500MB cap is hit;
// each side manages its own memory independently, so this is local-only —
// nothing is sent to the peer.
function autoTrimOldMedia() {
  let freedBytes = 0;
  let freedCount = 0;
  for (const entry of chatLog) {
    if (sessionMediaBytes <= MEMORY_KEEP_BYTES) break;
    if (entry.deleted) continue;
    if (entry.kind !== 'file' && entry.kind !== 'voice') continue;
    const fm = entry.fileMeta;
    if (!fm || fm.status !== 'done' || fm.savedToDisk) continue;

    const freed = fm.size || 0;
    if (fm.url) { try { URL.revokeObjectURL(fm.url); } catch {} }
    fm.url = null;
    entry.deleted = true;
    entry.autoDeleted = true;
    sessionMediaBytes = Math.max(0, sessionMediaBytes - freed);
    freedBytes += freed;
    freedCount += 1;
    renderMessageEntry(entry);
  }
  if (freedCount > 0) {
    addSystemMessage(`Freed up ${formatBytes(freedBytes)} of memory by removing ${freedCount} older attachment${freedCount === 1 ? '' : 's'} you hadn't backed up.`);
  }
}

// Stops a transfer that's offered/sending/receiving, from either end.
// `initiatedByMe` controls both the message shown ("You cancelled" vs
// "{peer} cancelled") and whether we notify the other side — set to false
// when this is being called *because* a file-cancel arrived from them, so
// we don't echo it back. `transferId` here is always the WIRE id — for a
// group send's sub-transfer that's `${groupId}:${peerId}`, not the shared
// bubble's own id (see sendFileToOnePeerAggregate).
function cancelTransfer(transferId, initiatedByMe) {
  cancelledTransfers.add(transferId);

  const incoming = incomingTransfers.get(transferId);
  if (incoming && incoming.writer) {
    incoming.writer.abort().catch(() => {});
  }
  incomingTransfers.delete(transferId);
  const pending = pendingOutgoingFiles.get(transferId);
  pendingOutgoingFiles.delete(transferId);
  pendingDiskWriters.delete(transferId);
  // Also drop any resumable-send bookkeeping — otherwise a cancel on a
  // connection-lost outgoing transfer (which isn't actively looping in
  // transmitFileToPeer right now, so cancelledTransfers alone wouldn't stop
  // anything) would leave a stale record that a later reconnect could try
  // to resume anyway.
  const resumable = resumableOutgoingTransfers.get(transferId);
  resumableOutgoingTransfers.delete(transferId);

  if (initiatedByMe) {
    // Who do we even tell? Either the specific peer who sent us this
    // (incoming), or the specific peer we offered it to (outgoing
    // large-file, whether still pending or mid-send/connection-lost) — a
    // group (small-file) send doesn't offer per-peer cancellation once
    // it's started.
    const toId = incoming ? incoming.fromId : (pending ? pending.toId : (resumable ? resumable.toId : null));
    const target = toId && peers.get(toId);
    if (target && target.dataChannel && target.dataChannel.readyState === 'open') {
      target.dataChannel.send(JSON.stringify({ kind: 'file-cancel', transferId }));
    }
  }

  const entry = messagesById.get(transferId);
  if (entry && entry.fileMeta) {
    entry.fileMeta.status = 'cancelled';
    entry.fileMeta.cancelledByMe = initiatedByMe;
    renderMessageEntry(entry);
  }
}

// Entry point for both the paperclip attach button and voice notes. Small
// files go straight to everyone currently connected, one shared bubble;
// anything over LARGE_FILE_THRESHOLD is offered to each recipient
// independently and only actually sent to whoever accepts — see the
// file-offer/file-offer-response handling in attachDataChannel().
async function beginFileTransfer(file, fileKind) {
  const targets = connectedPeers();
  if (targets.length === 0) {
    addSystemMessage('Cannot send — not connected.');
    return;
  }

  const replyTo = replyContext ? { id: replyContext.id, name: replyContext.name, snippet: replyContext.snippet } : null;
  setComposerContext(null);

  if (file.size > LARGE_FILE_THRESHOLD) {
    for (const target of targets) {
      const transferId = `${genTransferId()}-${target.id}`;
      pendingOutgoingFiles.set(transferId, { file, fileKind, replyTo, toId: target.id });
      addTransferMessage({
        id: transferId, kind: fileKind, name: file.name, size: file.size,
        outgoing: true, toId: target.id, toName: target.name, replyTo, status: 'offered',
      });
      target.dataChannel.send(JSON.stringify({
        kind: 'file-offer', transferId, fileKind, name: file.name,
        mime: file.type || (fileKind === 'voice' ? 'audio/webm' : 'application/octet-stream'),
        size: file.size, replyTo,
      }));
    }
    return;
  }

  const groupId = genTransferId();
  addTransferMessage({ id: groupId, kind: fileKind, name: file.name, size: file.size, outgoing: true, replyTo });
  const subs = new Map();
  targets.forEach((t) => subs.set(t.id, { status: 'sending', pct: 0 }));
  outgoingGroupTransfers.set(groupId, { subs });

  await Promise.all(targets.map((target) => sendFileToOnePeerAggregate(groupId, target.id, file, fileKind, replyTo)));

  const group = outgoingGroupTransfers.get(groupId);
  outgoingGroupTransfers.delete(groupId);
  const anySucceeded = group && [...group.subs.values()].some((s) => s.status === 'done');
  if (anySucceeded) {
    // The File object is itself already a Blob — no need to ever hold a
    // full in-memory copy just to show the sender their own preview/link.
    finalizeTransfer(groupId, URL.createObjectURL(file), file.type);
  } else {
    setTransferFailed(groupId, targets.length > 1 ? "Couldn't send this file to anyone." : "Couldn't send this file.");
  }
}

// Reads, encrypts, and sends one file to ONE specific peer, one chunk at a
// time — nothing about the file's total size is ever held in memory at
// once. Each chunk gets its own random IV and is encrypted independently
// with THIS peer's own derived key, so a 2GB file needs roughly the same
// memory as a 2MB one, just more chunks. Chunk size is picked once per
// transfer (see pickFileChunkSizeFor()) based on what this specific
// connection can actually handle — a different, unrelated peer might get a
// different chunk size for the very same file.
async function transmitFileToPeer(toId, wireId, file, fileKind, replyTo, { onProgress, onDone, onError, startIndex = 0, resumable = false }) {
  try {
    const entry = peers.get(toId);
    if (!entry || !entry.dataChannel || entry.dataChannel.readyState !== 'open' || !entry.sharedKey) {
      throw new Error('not connected');
    }
    const dc = entry.dataChannel;
    const key = entry.sharedKey;

    const chunkSize = pickFileChunkSizeFor(entry);
    const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));

    // Keep enough state around to resume this exact transfer later if the
    // connection drops mid-send — see handleOutgoingTransferError() and
    // attemptResumeTransfersWith(). Only large (already-accepted) sends opt
    // into this; the small-file group-broadcast path stays simple, since
    // restarting one of those from scratch is cheap either way.
    let record = resumableOutgoingTransfers.get(wireId);
    if (resumable) {
      if (!record) {
        record = { file, fileKind, replyTo, toId, chunkSize, totalChunks, sentChunks: startIndex, name: file.name, size: file.size };
        resumableOutgoingTransfers.set(wireId, record);
      } else {
        record.sentChunks = startIndex;
      }
    }

    // A resume picks up mid-stream on the SAME transferId the receiver
    // already has a bubble/partial-data for — resending file-meta would
    // make the receiver reset its progress back to zero, wiping what it
    // already has (see the file-meta handler's guard for this).
    if (startIndex === 0) {
      dc.send(JSON.stringify({
        kind: 'file-meta',
        transferId: wireId,
        fileKind,
        name: file.name,
        mime: file.type || (fileKind === 'voice' ? 'audio/webm' : 'application/octet-stream'),
        size: file.size,
        totalChunks,
        replyTo,
      }));
    }

    // Keep the outgoing buffer able to hold a handful of chunks at once —
    // scaling this with the chosen chunk size means bigger chunks (fast,
    // same-browser connections) don't end up waiting on backpressure after
    // literally every single one.
    dc.bufferedAmountLowThreshold = Math.max(BUFFERED_AMOUNT_LOW_THRESHOLD, chunkSize * 4);

    for (let i = startIndex; i < totalChunks; i++) {
      if (cancelledTransfers.has(wireId)) {
        // cancelTransfer() already set the UI/state for this — just stop.
        cancelledTransfers.delete(wireId);
        resumableOutgoingTransfers.delete(wireId);
        return;
      }

      const start = i * chunkSize;
      const plainChunk = await file.slice(start, start + chunkSize).arrayBuffer();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipherChunk = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainChunk);

      if (dc.bufferedAmount > dc.bufferedAmountLowThreshold) {
        await new Promise((resolve) => dc.addEventListener('bufferedamountlow', resolve, { once: true }));
      }
      if (dc.readyState !== 'open') throw new Error('connection lost mid-transfer');

      dc.send(buildChunkFrame(wireId, i, iv, cipherChunk));
      if (record) record.sentChunks = i + 1;
      onProgress(Math.round(((i + 1) / totalChunks) * 100));
    }

    if (cancelledTransfers.has(wireId)) { cancelledTransfers.delete(wireId); resumableOutgoingTransfers.delete(wireId); return; }

    dc.send(JSON.stringify({ kind: 'file-end', transferId: wireId }));
    resumableOutgoingTransfers.delete(wireId);
    onDone();
  } catch (err) {
    console.error('file send failed', err);
    onError(err);
  }
}

// Post-accept large-file send to exactly one peer — the wire id IS the
// bubble id here (each recipient already got their own independent bubble
// back in beginFileTransfer, since large sends need per-recipient
// accept/decline anyway).
async function sendFileDirectToPeer(transferId, toId, file, fileKind, replyTo, startIndex = 0) {
  setTransferStatus(transferId, 'sending');
  await transmitFileToPeer(toId, transferId, file, fileKind, replyTo, {
    onProgress: (pct) => updateTransferProgress(transferId, pct),
    onDone: () => finalizeTransfer(transferId, URL.createObjectURL(file), file.type),
    onError: (err) => handleOutgoingTransferError(transferId, toId, err),
    startIndex,
    resumable: true,
  });
}

// A large-file send's dc.send() just threw — either genuinely gone (they
// left the room entirely) or just mid-reconnect (peers.has still true,
// just no live data channel right now). The former is a real failure; the
// latter keeps the file reference around and shows "connection lost,
// will resume" instead, since attemptResumeTransfersWith() will pick this
// back up automatically the moment they're back.
function handleOutgoingTransferError(transferId, toId, err) {
  const stillTracked = resumableOutgoingTransfers.has(transferId);
  if (peers.has(toId) && stillTracked) {
    setTransferConnectionLost(transferId, "Connection lost — will resume automatically once they're back.");
  } else {
    resumableOutgoingTransfers.delete(transferId);
    setTransferFailed(transferId, `Couldn't send this file${err && err.message ? ' — ' + err.message : '.'}`);
  }
}

// Called once a peer's data channel is back up and keys have been
// re-exchanged (see the 'key' handler in attachDataChannel) — asks that
// peer about any large transfer we were mid-send on when the connection
// dropped, so it can resume from wherever they actually got to instead of
// restarting from zero. The receiver side needs no equivalent call here:
// it just waits, since only the sender can push more bytes (see
// file-resume-query/file-resume-ack above).
function attemptResumeTransfersWith(peerId) {
  const peerEntry = peers.get(peerId);
  const dc = peerEntry && peerEntry.dataChannel;
  if (!dc || dc.readyState !== 'open') return;
  for (const [transferId, record] of resumableOutgoingTransfers) {
    if (record.toId !== peerId) continue;
    dc.send(JSON.stringify({ kind: 'file-resume-query', transferId }));
  }
}

// Small-file (no consent needed) send as part of a group broadcast — all
// recipients share ONE chat bubble (`groupId`) showing the average
// progress across everyone who's still in flight. The wire id is
// `${groupId}:${toId}` so cancel/chunk frames for this peer's copy never
// collide with anyone else's.
async function sendFileToOnePeerAggregate(groupId, toId, file, fileKind, replyTo) {
  const wireId = `${groupId}:${toId}`;
  await transmitFileToPeer(toId, wireId, file, fileKind, replyTo, {
    onProgress: (pct) => updateGroupSubProgress(groupId, toId, 'sending', pct),
    onDone: () => updateGroupSubProgress(groupId, toId, 'done', 100),
    onError: () => updateGroupSubProgress(groupId, toId, 'failed', 0),
  });
}

// Recomputes and re-renders a group bubble's aggregate progress: the
// average of every still-active recipient's percent complete (done counts
// as 100, failed recipients are excluded from the average once they've
// failed so one bad connection doesn't drag down everyone else's number).
function updateGroupSubProgress(groupId, peerId, status, pct) {
  const group = outgoingGroupTransfers.get(groupId);
  if (!group) return;
  const sub = group.subs.get(peerId);
  if (!sub) return;
  sub.status = status;
  sub.pct = pct;

  const active = [...group.subs.values()].filter((s) => s.status !== 'failed');
  const avg = active.length ? Math.round(active.reduce((sum, s) => sum + (s.status === 'done' ? 100 : s.pct), 0) / active.length) : 0;
  updateTransferProgress(groupId, avg);
}

// Called when a peer connection is torn down (deliberate leave, drop, or
// end-of-room) — marks anything mid-flight involving that peer as failed
// so the UI doesn't sit there forever showing a spinner for a connection
// that no longer exists.
function failTransfersForPeer(id, message, { permanent = false } = {}) {
  // Incoming transfers we were receiving from this peer.
  for (const [transferId, incoming] of incomingTransfers) {
    if (incoming.fromId !== id) continue;
    if (permanent) {
      if (incoming.writer) incoming.writer.abort().catch(() => {});
      incomingTransfers.delete(transferId);
      setTransferFailed(transferId, message);
    } else {
      // Just a reconnect in progress (see teardownPeerConnection) — keep
      // the partial data exactly as-is (disk writer stays open, in-memory
      // chunks stay put) so the sender can pick up from where this left
      // off once they're back, instead of losing everything already
      // received over what might be a brief blip. See
      // attemptResumeTransfersWith() for the other half of this.
      setTransferConnectionLost(transferId, "Connection lost — waiting to resume…");
    }
  }

  // Outgoing large-file offers/sends we had pending to this peer.
  for (const [transferId, pending] of pendingOutgoingFiles) {
    if (pending.toId !== id) continue;
    if (permanent) {
      pendingOutgoingFiles.delete(transferId);
      setTransferFailed(transferId, message);
    }
    // Not yet accepted — no bytes have moved either way, so there's
    // nothing to "lose" by just leaving the offer pending through a
    // transient reconnect; they can still accept/decline once they're back.
  }

  // This peer's slice of any in-flight group (small-file) sends — these
  // stay under LARGE_FILE_THRESHOLD by definition, so restarting one from
  // scratch is cheap; not worth the added complexity of making resumable.
  for (const [groupId, group] of outgoingGroupTransfers) {
    const sub = group.subs.get(id);
    if (!sub || sub.status === 'done' || sub.status === 'failed') continue;
    updateGroupSubProgress(groupId, id, 'failed', 0);
  }

  // Actively-sending large-file transfers to this peer. transmitFileToPeer's
  // own catch block normally handles a mid-send drop via
  // handleOutgoingTransferError() the moment dc.send() actually throws
  // (checking peers.has(toId) itself to decide resumable-later vs gone for
  // good) — but a permanent departure should immediately show as failed
  // rather than waiting on that to happen to fire.
  if (permanent) {
    for (const [transferId, record] of resumableOutgoingTransfers) {
      if (record.toId !== id) continue;
      resumableOutgoingTransfers.delete(transferId);
      setTransferFailed(transferId, message);
    }
  }
}

// ---------------------------------------------------------------
// Ringtone — a plain two-tone ring generated with Web Audio, not an
// external audio file, so there's nothing to fetch/bundle and it works
// offline. Same helper covers the 1:1 and group call ring/ringback cases:
// 'incoming' (someone's calling me) is a slightly lower, warmer pair of
// tones repeating like a classic phone bell; 'outgoing' (I'm calling,
// waiting for them to pick up) is a single higher, shorter ringback tone,
// same cadence as a dial tone ringing out.
// ---------------------------------------------------------------
let ringAudioCtx = null;
let ringIntervalId = null;

function ensureRingAudioCtx() {
  if (ringAudioCtx && ringAudioCtx.state !== 'closed') return ringAudioCtx;
  try {
    ringAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
  } catch {
    ringAudioCtx = null;
  }
  return ringAudioCtx;
}

function startRingtone(pattern) {
  stopRingtone();
  const ctx = ensureRingAudioCtx();
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  const playCycle = () => {
    const now = ctx.currentTime;
    const tones = pattern === 'outgoing' ? [{ t: 0, freq: 480 }] : [{ t: 0, freq: 440 }, { t: 0.42, freq: 440 }];
    tones.forEach(({ t, freq }) => {
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, now + t);
        gain.gain.linearRampToValueAtTime(0.16, now + t + 0.04);
        gain.gain.setValueAtTime(0.16, now + t + 0.3);
        gain.gain.linearRampToValueAtTime(0, now + t + 0.36);
        osc.connect(gain).connect(ctx.destination);
        osc.start(now + t);
        osc.stop(now + t + 0.4);
      } catch {
        // Ringtone is a nice-to-have — never let a synth glitch break the
        // actual call flow around it.
      }
    });
  };
  playCycle();
  ringIntervalId = setInterval(playCycle, 2200);
}

function stopRingtone() {
  if (ringIntervalId) { clearInterval(ringIntervalId); ringIntervalId = null; }
}

// ---------------------------------------------------------------
// Calls: ring → accept/decline, like a real phone call. Nothing
// touches the mic or camera until the callee actually accepts.
// ---------------------------------------------------------------
// Audio call routes to the group-call flow once there's more than one
// other person in the room; video stays 1:1-only either way (already
// enforced by updateTopButtonsDisabled() disabling it whenever peers.size > 1).
audioCallBtn.onclick = () => { if (peers.size > 1) sendGroupCallInvite('audio'); else sendCallInvite('audio'); };
videoCallBtn.onclick = () => { if (peers.size > 1) sendGroupCallInvite('video'); else sendCallInvite('video'); };

function sendCallInvite(type) {
  if (!pc || callPhase !== 'idle') return;
  callPhase = 'outgoing';
  pendingCallType = type;
  showInviteOverlay('outgoing', type);
  sendCallSignal(type === 'video' ? 'invite-video' : 'invite-audio');
  startRingtone('outgoing');
  updateTopButtonsDisabled();
}

function showInviteOverlay(direction, type) {
  setIcon(inviteIcon, type === 'video' ? 'video' : 'phone');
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
  stopRingtone();
  updateTopButtonsDisabled();
};

inviteDeclineBtn.onclick = () => {
  if (callPhase !== 'incoming') return;
  sendCallSignal('decline');
  callPhase = 'idle';
  pendingCallType = null;
  hideInviteOverlay();
  stopRingtone();
  updateTopButtonsDisabled();
};

inviteAcceptBtn.onclick = async () => {
  if (callPhase !== 'incoming') return;
  const type = pendingCallType;
  hideInviteOverlay();
  stopRingtone();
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

// Overflow "more" menu for the call control bars (1:1 and group video) —
// keeps switch-camera/annotate/pop-out out of the main button row so it
// never has to grow past a handful of always-relevant buttons. Wires up
// open/close behavior only; each item inside keeps whatever click handler
// it already had elsewhere (this just also closes the menu afterwards).
function setupCallMoreMenu(btn, menu, clipAncestor) {
  if (!btn || !menu) return;
  const close = () => {
    menu.classList.add('hidden');
    btn.classList.remove('menu-open');
    // See the open() comment below for why this exists.
    if (clipAncestor) clipAncestor.classList.remove('has-open-menu');
  };
  const open = () => {
    menu.classList.remove('hidden');
    btn.classList.add('menu-open');
    // The menu opens UPWARD from a button that now lives in the bottom
    // control bar, but the floating call panel clips overflow to keep its
    // video content's corners rounded — on a short panel (the small
    // desktop window, or a landscape phone) that clip boundary sits close
    // enough to the bar that the top of a 4-5 item menu was getting cut
    // off. Suspending the clip only while a menu is actually open avoids
    // that; the trade-off is the video's corners can look square for the
    // instant the menu is up, which is far less noticeable than losing
    // menu items.
    if (clipAncestor) clipAncestor.classList.add('has-open-menu');
  };
  btn.onclick = (e) => {
    e.stopPropagation();
    if (menu.classList.contains('hidden')) open(); else close();
  };
  // Any actual action inside the menu (switch camera, draw, pop out, ...)
  // should close it right after, same as tapping outside would.
  menu.addEventListener('click', (e) => { if (e.target.closest('button')) close(); });
  document.addEventListener('click', (e) => {
    if (!menu.classList.contains('hidden') && !menu.contains(e.target) && e.target !== btn) close();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  return close;
}
const closeCallMoreMenu = setupCallMoreMenu(callMoreBtn, callMoreMenu, videoArea);
const closeGroupCallMoreMenu = setupCallMoreMenu(groupCallMoreBtn, groupCallMoreMenu, groupVideoArea);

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
// tap the fullscreen button just to get rid of the address bar.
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
  setBtnIcon(fullscreenBtn, document.fullscreenElement ? 'minimize' : 'maximize');
  fullscreenBtn.title = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
  if (!document.fullscreenElement && screen.orientation && screen.orientation.unlock) {
    try { screen.orientation.unlock(); } catch {}
  }
  if (annotationTargetTile()) setTimeout(resizeAnnotationCanvas, 50);
  if (groupVideoFullscreenBtn) {
    const isGvFullscreen = document.fullscreenElement === groupVideoArea;
    setBtnIcon(groupVideoFullscreenBtn, isGvFullscreen ? 'minimize' : 'maximize');
    groupVideoFullscreenBtn.title = isGvFullscreen ? 'Exit fullscreen' : 'Fullscreen';
  }
});

function showVideoArea(opts = {}) {
  const wasHidden = videoArea.classList.contains('hidden');
  isAudioOnlyCall = false;
  audioCallBar.classList.add('hidden');
  // Don't reset an already-running timer — this also runs when an audio
  // call gets upgraded to video mid-call (see requestUpgradedMedia), and
  // resetting it there used to both lose the elapsed time AND leave the
  // call with no visible timer at all afterwards, since only the (now
  // hidden) audio bar's timer was ever being kept up to date.
  if (!callStartTime) startCallTimer();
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
  videoArea.classList.remove('mobile-minimized', 'desktop-minimized');
  if (document.fullscreenElement) document.exitFullscreen();
  closePip();
  if (closeCallMoreMenu) closeCallMoreMenu();
}

function setMobileMinimized(minimized) {
  videoArea.classList.toggle('mobile-minimized', minimized);
  videoArea.style.left = videoArea.style.top = videoArea.style.right = videoArea.style.bottom = '';
  if (mobileCallMQ.matches) {
    setBtnIcon(fullscreenBtn, minimized ? 'chevronUp' : 'chevronDown');
    fullscreenBtn.title = minimized ? 'Expand call' : 'Minimize call';
  } else {
    setBtnIcon(fullscreenBtn, 'maximize');
    fullscreenBtn.title = 'Fullscreen';
  }
}

// --- Desktop: "Minimize" (in the more-menu) shrinks the already-floating
// panel into a small Discord-style pop-out instead of hiding the call.
// Dragging it around reuses the existing header pointer handlers below
// unchanged (they don't care whether the panel is minimized); clicking
// the video body (not the header/close bubble) expands it back. ---
function setDesktopMinimized(minimized) {
  if (mobileCallMQ.matches) return; // mobile has its own bubble, not this
  videoArea.classList.toggle('desktop-minimized', minimized);
  videoArea.style.left = videoArea.style.top = videoArea.style.right = videoArea.style.bottom = '';
}
if (desktopMinimizeBtn) {
  desktopMinimizeBtn.onclick = () => {
    setDesktopMinimized(true);
    if (closeCallMoreMenu) closeCallMoreMenu();
  };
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
let pipDownX = 0, pipDownY = 0, pipMoved = false;
const PIP_TAP_TOLERANCE = 8;

function pipTileEl() {
  return videoStageEl.querySelector('.video-tile.is-pip');
}

videoStageEl.addEventListener('pointerdown', (e) => {
  if (!mobileCallMQ.matches) return;
  const tile = e.target.closest('.video-tile.is-pip');
  if (!tile) return;
  pipDragging = true;
  pipMoved = false;
  pipDownX = e.clientX;
  pipDownY = e.clientY;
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
  if (!pipMoved && Math.hypot(e.clientX - pipDownX, e.clientY - pipDownY) > PIP_TAP_TOLERANCE) pipMoved = true;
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

// --- Swap which video (yours or your peer's) is shown large — tap/click
// the small picture-in-picture tile itself, like Zoom/Meet/FaceTime.
// No dedicated button: on mobile this must be told apart from dragging
// the tile to reposition it (see pipMoved above); on desktop the tile
// isn't draggable at all, so a plain click always means "swap". ---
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
  // Clear leftover inline left/top/right/bottom on BOTH tiles, not just the
  // new pip. On mobile the pip thumbnail is user-draggable (see the
  // videoStageEl pointer handlers above), which sets inline positioning
  // directly on whichever element is currently .is-pip. If that same
  // element then gets promoted to .is-main on a swap, those leftover
  // inline offsets stuck around (only the *new* pip tile was ever reset)
  // and shifted/clipped the new main view instead of letting it cleanly
  // fill the stage via the .is-main CSS rule — this is why the swap
  // looked like "the small view fails to fill the bigger screen".
  [mainTile, pipTile].forEach((t) => {
    t.style.left = t.style.top = t.style.right = t.style.bottom = '';
  });
}

videoStageEl.addEventListener('click', (e) => {
  if (videoArea.classList.contains('desktop-minimized')) {
    setDesktopMinimized(false);
    return;
  }
  const tile = e.target.closest('.video-tile.is-pip');
  if (!tile) return;
  if (mobileCallMQ.matches && pipMoved) { pipMoved = false; return; }
  mainView = mainView === 'remote' ? 'local' : 'remote';
  applyMainPipRoles();
});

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
  setBtnIcon(popoutBtn, 'minimize');
  popoutBtn.title = 'Bring back into the page';

  pipWindow.addEventListener('pagehide', () => closePip());
};

function closePip() {
  if (!pipWindow) return;
  try { pipWindow.close(); } catch {}
  pipWindow = null;
  videoArea.classList.remove('in-pip');
  if (pipHomeParent) pipHomeParent.insertBefore(videoArea, pipHomeNextSibling);
  setBtnIcon(popoutBtn, 'pip');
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
  setBtnIcon(popoutBtn, 'minimize');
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
  // Edge case: a 3rd person could've joined the room in the gap between
  // ringing and actually answering — catch that here too, not just on the
  // next person to join after this.
  maybeUpgradeActiveCallToGroup();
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
    startRingtone('incoming');
    updateTopButtonsDisabled();
  } else if (action === 'accept') {
    if (callPhase !== 'outgoing') return;
    hideInviteOverlay();
    stopRingtone();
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
    stopRingtone();
    addSystemMessage(`${peerName} declined the call.`);
    callPhase = 'idle';
    pendingCallType = null;
    updateTopButtonsDisabled();
  } else if (action === 'cancel') {
    if (callPhase !== 'incoming') return;
    hideInviteOverlay();
    stopRingtone();
    addSystemMessage(`${peerName} cancelled the call.`);
    callPhase = 'idle';
    pendingCallType = null;
    updateTopButtonsDisabled();
  } else if (action === 'busy') {
    hideInviteOverlay();
    stopRingtone();
    addSystemMessage(`${peerName} is already in a call.`);
    callPhase = 'idle';
    pendingCallType = null;
    updateTopButtonsDisabled();
  } else if (action === 'screen-start') {
    addSystemMessage(`${peerName} started sharing their screen.`);
    remoteSharingScreen = true;
    updateVideoLayout();
    updatePresenceIndicator();
  } else if (action === 'screen-end') {
    remoteSharingScreen = false;
    updateVideoLayout();
    updatePresenceIndicator();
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
  if (callPanelTimerEl) callPanelTimerEl.textContent = '00:00';
}

// Both the audio-call bar and the video call panel show the same running
// duration — whichever one is actually visible depends on call type, but
// keeping both text nodes in sync means switching between them (e.g. an
// audio call upgraded to video) never has to re-derive or restart anything.
function updateCallTimer() {
  if (!callStartTime) return;
  const secs = Math.floor((Date.now() - callStartTime) / 1000);
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  const text = `${mm}:${ss}`;
  audioCallTimerEl.textContent = text;
  if (callPanelTimerEl) callPanelTimerEl.textContent = text;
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

  // The camera's video sender was just replaceTrack()'d with the screen
  // track above, but that alone leaves the camera hardware itself running
  // in the background doing nothing useful. Physically stop it here to
  // free that up — it's transparently re-acquired the moment screen
  // sharing ends (see stopScreenShare below), so nothing about the call
  // changes from the peer's point of view.
  const camTrack = localStream && localStream.getVideoTracks()[0];
  if (camTrack) {
    cameraStoppedForScreenShare = true;
    wasCameraEnabledBeforeShare = camTrack.enabled;
    localStream.removeTrack(camTrack);
    camTrack.stop();
  }
  // Camera on/off doesn't mean anything right now — the sender is carrying
  // the screen, not the camera — so avoid the confusing edge case of
  // toggling it mid-share.
  if (toggleCamBtn) toggleCamBtn.disabled = true;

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

  if (cameraStoppedForScreenShare) {
    // We physically stopped the camera when the share started (see
    // toggleScreenShare) instead of just leaving it idle in the
    // background — re-acquire a fresh track now and put it right back
    // where the old one was, restoring whatever on/off state it had
    // before the share started.
    cameraStoppedForScreenShare = false;
    try {
      const camConstraints = currentFacingMode === 'environment'
        ? { facingMode: { exact: 'environment' } }
        : true;
      const freshStream = await navigator.mediaDevices.getUserMedia({ video: camConstraints });
      const newCamTrack = freshStream.getVideoTracks()[0];
      newCamTrack.enabled = wasCameraEnabledBeforeShare;
      if (localStream) {
        localStream.addTrack(newCamTrack);
      } else {
        localStream = freshStream;
      }
      if (videoSender) {
        await videoSender.replaceTrack(newCamTrack);
      } else if (pc) {
        pc.addTrack(newCamTrack, localStream);
      }
      localVideo.srcObject = localStream;
    } catch (err) {
      addSystemMessage("Couldn't turn your camera back on: " + (err && err.message ? err.message : err));
      if (videoSender) { try { pc.removeTrack(videoSender); } catch {} }
      localVideo.srcObject = null;
    }
  } else if (videoSender) {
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

  if (toggleCamBtn) toggleCamBtn.disabled = false;
  updateLocalMediaButtons(); // reflects the freshly re-acquired camera track's on/off icon
  updateVideoLayout();
  updateSwitchCameraVisibility(); // camera switch is available again now that the camera is back
}

function endCall(notifyPeer = true) {
  const wasActive = inCall || sharingScreen;
  if (screenStream) { screenStream.getTracks().forEach((t) => t.stop()); screenStream = null; sharingScreen = false; }
  screenAudioSender = null;
  cameraStoppedForScreenShare = false;
  if (toggleCamBtn) toggleCamBtn.disabled = false;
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
  stopRingtone();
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
  updatePresenceIndicator();
  if (toggleMicBtn) { setIcon(toggleMicBtn, 'mic'); toggleMicBtn.title = 'Mute/Unmute'; }
  if (toggleCamBtn) { setIcon(toggleCamBtn, 'video'); toggleCamBtn.title = 'Camera on/off'; }
  if (audioToggleMicBtn) { setIcon(audioToggleMicBtn, 'mic'); audioToggleMicBtn.title = 'Mute/Unmute'; }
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
  if (toggleMicBtn) { setIcon(toggleMicBtn, audioEnabled ? 'mic' : 'micOff'); toggleMicBtn.title = audioEnabled ? 'Mute' : 'Unmute'; }
  if (audioToggleMicBtn) { setIcon(audioToggleMicBtn, audioEnabled ? 'mic' : 'micOff'); audioToggleMicBtn.title = audioEnabled ? 'Mute' : 'Unmute'; }
  if (toggleCamBtn) { setIcon(toggleCamBtn, videoEnabled ? 'video' : 'videoOff'); toggleCamBtn.title = videoEnabled ? 'Turn camera off' : 'Turn camera on'; }
  updateSwitchCameraVisibility();
}

// ---------------------------------------------------------------
// Group (3+ person) audio calls. The 1:1 call system above is deliberately
// tied to a single "mirror" connection and a video-capable UI, so rather
// than contort that into something that also handles a room full of
// people, this is a separate, self-contained flow: its own state, its own
// signaling ('group-call' data-channel messages broadcast to everyone
// instead of aimed at one target), its own mic capture, and its own
// lightweight UI. No video here, per the room's audio-only decision.
//
// Model: there's no "host" everyone routes through. Whoever starts the
// call is immediately "in" it — their mic goes live right away, they don't
// ring themselves — and everyone else independently accepts or declines.
// As each acceptance is broadcast to the room, every PAIR of people who are
// both "in" adds their mic track directly to their own connection with
// each other — full mesh audio, same spirit as the mesh data connections
// everywhere else in this app. Whoever isn't in the call yet just doesn't
// have tracks flowing to/from them until they join.
// ---------------------------------------------------------------
// 'idle' — no call I know about.
// 'ringing-in' — a fresh invite is up, I haven't answered yet.
// 'active' — I'm in the call right now.
// 'available' — a call is going on and I know about it (I declined it,
//   left it early, or heard about it after joining the room late), but
//   I'm not in it — the joinable banner (#group-call-joinable-bar) lets me
//   hop in at any point instead of that being a one-shot decision.
let groupCallState = 'idle';
let groupCallId = null;
// Doubles as "who's the host" for the lifetime of the call, not just while
// ringing-in — set for the person who ran sendGroupCallInvite() too (see
// there), so everyone agrees on who has the authority to end it for
// everyone rather than just leaving it running for whoever's left.
let groupCallInviterId = null;
let groupCallType = 'audio'; // 'audio' | 'video' — decided by whoever starts the call
const groupCallParticipants = new Map(); // peerId -> 'ringing' | 'in' | 'declined'
let groupCallLocalStream = null; // mic (+ camera, for video calls) — independent of the 1:1 call's `localStream`
const groupCallAudioEls = new Map(); // peerId -> hidden <audio> element playing their voice (audio calls)
const groupVideoTiles = new Map(); // peerId (or 'self') -> grid tile element (video calls)
const groupRemoteMediaState = new Map(); // peerId -> { muted, camOff } — for the tile overlays
const groupCallTracksAdded = new Set(); // peerIds we've already added our track(s) to, this call
let groupCallMuted = false;
let groupCameraOff = false;
let groupCallCurrentFacingMode = 'user';
let groupSwitchingCamera = false;
let groupCallStartTime = null;
let groupCallTimerInterval = null;

// --- Active-speaker detection (video calls only) ---
// One shared AudioContext + one AnalyserNode per participant (self included).
// A single rAF loop polls everyone's level, picks the loudest non-muted
// participant, and toggles a CSS highlight class on their tile — same idea
// as Meet's speaking-indicator, done client-side per-peer since there's no
// server mixing anything here.
let groupAudioCtx = null;
const groupSpeakerAnalysers = new Map(); // id -> { analyser, source, data }
let activeSpeakerRAF = null;
let currentActiveSpeakerId = null;
const ACTIVE_SPEAKER_THRESHOLD = 12; // 0-255 scale; below this = "silence"
let lastActiveSpeakerPoll = 0;

function broadcastGroupCallSignal(action, extra = {}) {
  broadcastRaw({ kind: 'group-call', action, callId: groupCallId, ...extra });
}

function sendGroupCallSignalTo(id, action, callId, extra = {}) {
  const entry = peers.get(id);
  if (entry && entry.dataChannel && entry.dataChannel.readyState === 'open') {
    entry.dataChannel.send(JSON.stringify({ kind: 'group-call', action, callId, ...extra }));
  }
}

// Routes one peer's incoming media track to their own hidden <audio>
// element (audio calls) or their own grid tile's <video> (video calls) —
// called from setupPeerConnection()'s ontrack handler whenever
// peers.size > 1, since 1:1 video/screen-share never add a track in that case.
function routeGroupCallTrack(id, track, stream) {
  if (groupCallType === 'video') {
    const fromEntry = peers.get(id);
    const tile = ensureGroupVideoTile(id, fromEntry ? fromEntry.name : 'Someone');
    const videoEl = tile.querySelector('video');
    if (videoEl && videoEl.srcObject !== stream) {
      videoEl.srcObject = stream;
      attachSpeakerAnalyser(id, stream);
    }
    return;
  }
  if (track.kind !== 'audio') return; // shouldn't happen — video/screen-share are 1:1-only
  let el = groupCallAudioEls.get(id);
  if (!el) {
    el = document.createElement('audio');
    el.autoplay = true;
    el.style.display = 'none';
    document.body.appendChild(el);
    groupCallAudioEls.set(id, el);
  }
  el.srcObject = stream;
  el.play().catch(() => {});
}

function teardownGroupCallAudioWith(id) {
  const el = groupCallAudioEls.get(id);
  if (el) {
    try { el.pause(); el.srcObject = null; el.remove(); } catch {}
    groupCallAudioEls.delete(id);
  }
  removeGroupVideoTile(id);
  groupRemoteMediaState.delete(id);
  detachSpeakerAnalyser(id);
}

function ensureGroupAudioCtx() {
  if (groupAudioCtx && groupAudioCtx.state !== 'closed') return groupAudioCtx;
  try {
    groupAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
  } catch {
    groupAudioCtx = null;
  }
  return groupAudioCtx;
}

// Hooks up a level-analyser for one participant's stream (self or remote).
// Safe to call more than once for the same id — it just replaces whatever
// was there, which happens naturally on camera/mic renegotiation.
function attachSpeakerAnalyser(id, stream) {
  if (!stream) return;
  const audioTracks = stream.getAudioTracks ? stream.getAudioTracks() : [];
  if (!audioTracks.length) return;
  const ctx = ensureGroupAudioCtx();
  if (!ctx) return;
  detachSpeakerAnalyser(id);
  try {
    const source = ctx.createMediaStreamSource(new MediaStream([audioTracks[0]]));
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.6;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    groupSpeakerAnalysers.set(id, { analyser, source, data });
  } catch {
    // Some browsers throw if the track is already attached elsewhere —
    // active-speaker highlighting is a nice-to-have, so just skip it.
  }
  if (!activeSpeakerRAF) activeSpeakerRAF = requestAnimationFrame(pollActiveSpeaker);
}

function detachSpeakerAnalyser(id) {
  const entry = groupSpeakerAnalysers.get(id);
  if (!entry) return;
  try { entry.source.disconnect(); } catch {}
  try { entry.analyser.disconnect(); } catch {}
  groupSpeakerAnalysers.delete(id);
  if (currentActiveSpeakerId === id) {
    const prevTile = groupVideoTiles.get(id);
    if (prevTile) prevTile.classList.remove('active-speaker');
    currentActiveSpeakerId = null;
  }
}

function detachAllSpeakerAnalysers() {
  for (const id of [...groupSpeakerAnalysers.keys()]) detachSpeakerAnalyser(id);
  if (activeSpeakerRAF) { cancelAnimationFrame(activeSpeakerRAF); activeSpeakerRAF = null; }
  if (groupAudioCtx && groupAudioCtx.state !== 'closed') { try { groupAudioCtx.close(); } catch {} }
  groupAudioCtx = null;
  currentActiveSpeakerId = null;
}

function computeLevel(entry) {
  entry.analyser.getByteFrequencyData(entry.data);
  let sum = 0;
  for (let i = 0; i < entry.data.length; i++) sum += entry.data[i];
  return sum / entry.data.length;
}

// Throttled (~140ms) loudest-speaker poll — runs continuously while any
// analyser is attached, independent of the grid render cycle.
function pollActiveSpeaker(ts) {
  activeSpeakerRAF = requestAnimationFrame(pollActiveSpeaker);
  if (groupSpeakerAnalysers.size === 0) return;
  if (ts - lastActiveSpeakerPoll < 140) return;
  lastActiveSpeakerPoll = ts;
  let loudestId = null;
  let loudestLevel = ACTIVE_SPEAKER_THRESHOLD;
  for (const [id, entry] of groupSpeakerAnalysers) {
    const isSelf = id === 'self';
    const muted = isSelf ? groupCallMuted : !!(groupRemoteMediaState.get(id) || {}).muted;
    if (muted) continue;
    const level = computeLevel(entry);
    if (level > loudestLevel) { loudestLevel = level; loudestId = id; }
  }
  if (loudestId === currentActiveSpeakerId) return;
  if (currentActiveSpeakerId) {
    const prevTile = groupVideoTiles.get(currentActiveSpeakerId);
    if (prevTile) prevTile.classList.remove('active-speaker');
  }
  currentActiveSpeakerId = loudestId;
  if (loudestId) {
    const tile = groupVideoTiles.get(loudestId);
    if (tile) tile.classList.add('active-speaker');
  }
  updateGroupBubbleRoles();
}

// --- Video grid tile management (video calls only) ---
// Keeps #group-video-grid's data-count attribute in sync with however many
// tiles actually exist right now — the Meet-style 2/3/4/5 layouts in
// style.css key entirely off this attribute (anything outside that range
// falls through to the plain auto-fit grid, which is the right fallback
// for 0/1/6+ tiles anyway).
function updateGroupGridLayout() {
  if (!groupVideoGrid) return;
  const count = groupVideoTiles.size;
  if (count >= 2 && count <= 5) groupVideoGrid.dataset.count = String(count);
  else delete groupVideoGrid.dataset.count;
}

// Picks which tile is "the main view" vs. "the self-view overlay" when the
// group call panel is minimized to a bubble/pop-out — the full grid can't
// fit there, so (Meet-style) we show one participant big and your own
// camera small, same as the 1:1 call's bubble. Whoever's currently talking
// wins; failing that, the first non-self participant; failing even that
// (you're alone / audio call), self just becomes the main view too.
function updateGroupBubbleRoles() {
  for (const tile of groupVideoTiles.values()) tile.classList.remove('bubble-main', 'bubble-self');
  let mainId = null;
  if (currentActiveSpeakerId && currentActiveSpeakerId !== 'self' && groupVideoTiles.has(currentActiveSpeakerId)) {
    mainId = currentActiveSpeakerId;
  } else {
    for (const id of groupVideoTiles.keys()) { if (id !== 'self') { mainId = id; break; } }
  }
  if (!mainId) mainId = groupVideoTiles.has('self') ? 'self' : null;
  const mainTile = mainId ? groupVideoTiles.get(mainId) : null;
  if (mainTile) mainTile.classList.add('bubble-main');
  const selfTile = groupVideoTiles.get('self');
  if (selfTile && selfTile !== mainTile) selfTile.classList.add('bubble-self');
}

function ensureGroupVideoTile(id, name) {
  if (!groupVideoGrid) return null;
  let tile = groupVideoTiles.get(id);
  if (tile) return tile;
  tile = document.createElement('div');
  tile.className = 'video-tile gv-tile tile-entering';
  tile.dataset.peerId = id;
  const video = document.createElement('video');
  video.autoplay = true;
  video.playsInline = true;
  if (id === 'self') {
    video.muted = true; // never play our own mic back to ourselves
    tile.classList.add('local');
  }
  const displayName = id === 'self' ? 'You' : (name || 'Someone');
  const label = document.createElement('span');
  label.className = 'video-label';
  const micIcon = document.createElement('span');
  micIcon.className = 'gv-tile-mic-icon';
  micIcon.innerHTML = svgIcon('micOff');
  const nameSpan = document.createElement('span');
  nameSpan.className = 'gv-tile-name';
  nameSpan.textContent = displayName;
  label.appendChild(micIcon);
  label.appendChild(nameSpan);
  // Camera-off placeholder — a Meet-style initial-letter avatar circle
  // instead of dimming the (blank) video frame with text over it.
  const avatar = document.createElement('div');
  avatar.className = 'gv-tile-avatar';
  const avatarCircle = document.createElement('span');
  avatarCircle.className = 'gv-tile-avatar-circle';
  avatarCircle.textContent = (displayName.trim()[0] || '?').toUpperCase();
  avatar.appendChild(avatarCircle);
  tile.appendChild(video);
  tile.appendChild(label);
  tile.appendChild(avatar);
  groupVideoGrid.appendChild(tile);
  groupVideoTiles.set(id, tile);
  updateGroupGridLayout();
  updateGroupBubbleRoles();
  // Let the "entering" state actually apply (opacity/scale from) before
  // removing it next frame, so the transition to the resting state has
  // something to animate from instead of both happening in one paint.
  requestAnimationFrame(() => requestAnimationFrame(() => tile.classList.remove('tile-entering')));
  return tile;
}
function removeGroupVideoTile(id) {
  const tile = groupVideoTiles.get(id);
  if (!tile) return;
  const video = tile.querySelector('video');
  if (video) { try { video.pause(); video.srcObject = null; } catch {} }
  groupVideoTiles.delete(id);
  // Fade the tile out instead of yanking it away instantly — matches the
  // fade-in on join and softens the grid reflow when someone leaves. The
  // data-count update (and the grid-area reshuffle it triggers) waits
  // until the fade actually finishes and the tile is really gone, so the
  // still-fading tile doesn't end up mismatched against a layout sized
  // for one fewer tile than is currently in the DOM.
  tile.classList.add('tile-leaving');
  setTimeout(() => { tile.remove(); updateGroupGridLayout(); updateGroupBubbleRoles(); }, 220);
}
function clearAllGroupVideoTiles() {
  for (const id of [...groupVideoTiles.keys()]) removeGroupVideoTile(id);
  groupRemoteMediaState.clear();
}
function updateGroupVideoTileState(id) {
  const tile = groupVideoTiles.get(id);
  if (!tile) return;
  const state = groupRemoteMediaState.get(id) || {};
  tile.classList.toggle('muted', !!state.muted);
  tile.classList.toggle('video-off', !!state.camOff);
}

// Adds our track(s) to one specific peer's connection, once both of us are
// actually "in" the call — safe to call speculatively any time we learn
// either fact changed; it no-ops if we're not ready or already done. Adds
// every track in our local stream (mic-only for audio calls, mic+camera
// for video calls) so this one function covers both call types.
function maybeConnectGroupCallAudioTo(id) {
  if (groupCallState !== 'active' || !groupCallLocalStream) return;
  if (groupCallTracksAdded.has(id)) return;
  const entry = peers.get(id);
  if (!entry || !entry.pc) return;
  groupCallLocalStream.getTracks().forEach((track) => entry.pc.addTrack(track, groupCallLocalStream));
  groupCallTracksAdded.add(id);
}

function removeGroupCallSendersFrom(id) {
  const entry = peers.get(id);
  if (!entry || !entry.pc || !groupCallLocalStream) return;
  const myTracks = groupCallLocalStream.getTracks();
  entry.pc.getSenders().forEach((s) => {
    if (s.track && myTracks.includes(s.track)) { try { entry.pc.removeTrack(s); } catch {} }
  });
}

function resetGroupCallButtonIcons() {
  groupCallMuted = false;
  groupCameraOff = false;
  groupCallCurrentFacingMode = 'user';
  if (groupCallMuteBtn) { setIcon(groupCallMuteBtn, 'mic'); groupCallMuteBtn.classList.remove('active'); groupCallMuteBtn.title = 'Mute'; }
  if (groupToggleMicBtn) { setIcon(groupToggleMicBtn, 'mic'); groupToggleMicBtn.classList.remove('active'); groupToggleMicBtn.title = 'Mute/Unmute'; }
  if (groupToggleCamBtn) { setIcon(groupToggleCamBtn, 'video'); groupToggleCamBtn.classList.remove('active'); groupToggleCamBtn.title = 'Camera on/off'; }
}

// The call is truly over for me — nothing left to rejoin (host ended it,
// or I was the last one out). Compare with downgradeToAvailable() below,
// which is the "still going on without me" case.
function resetGroupCallState() {
  groupCallState = 'idle';
  groupCallId = null;
  groupCallInviterId = null;
  groupCallType = 'audio';
  groupCallParticipants.clear();
  resetGroupCallButtonIcons();
  stopRingtone();
  updateJoinableBannerUI();
}

// The call is still going on without me (I declined it, left it, or just
// found out about it as a late room-joiner) — keep the callId/host/
// participants bookkeeping around so the "Join call" banner can drop me
// straight back in later via acceptGroupCall(), instead of only getting
// one shot at the original invite.
function downgradeToAvailable() {
  groupCallState = 'available';
  resetGroupCallButtonIcons();
  stopRingtone();
  updateJoinableBannerUI();
}

function updateJoinableBannerUI() {
  if (!groupCallJoinableBar) return;
  if (groupCallState !== 'available') {
    groupCallJoinableBar.classList.add('hidden');
    return;
  }
  const inCount = [...groupCallParticipants.values()].filter((s) => s === 'in').length;
  if (groupJoinableLabel) {
    const kind = groupCallType === 'video' ? 'Video call' : 'Audio call';
    groupJoinableLabel.textContent = inCount > 0 ? `${kind} in progress (${inCount})` : `${kind} in progress`;
  }
  groupCallJoinableBar.classList.remove('hidden');
}

function startGroupCallTimer() {
  groupCallStartTime = Date.now();
  updateGroupCallTimer();
  groupCallTimerInterval = setInterval(updateGroupCallTimer, 1000);
}
function stopGroupCallTimer() {
  if (groupCallTimerInterval) clearInterval(groupCallTimerInterval);
  groupCallTimerInterval = null;
  groupCallStartTime = null;
}
function updateGroupCallTimer() {
  if (!groupCallStartTime) return;
  const secs = Math.floor((Date.now() - groupCallStartTime) / 1000);
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  const text = `${mm}:${ss}`;
  if (groupCallTimerEl) groupCallTimerEl.textContent = text;
  if (groupVideoTimerEl) groupVideoTimerEl.textContent = text;
}

function showGroupCallInviteUI(fromName, type) {
  if (!groupCallInviteOverlay) return;
  groupInvitePeerName.textContent = fromName;
  if (groupInviteIcon) setIcon(groupInviteIcon, type === 'video' ? 'video' : 'phone');
  if (groupInviteStatusText) groupInviteStatusText.textContent = `Incoming group ${type === 'video' ? 'video' : 'audio'} call`;
  groupCallInviteOverlay.classList.remove('hidden');
}
function hideGroupCallInviteUI() {
  if (groupCallInviteOverlay) groupCallInviteOverlay.classList.add('hidden');
}
function showGroupCallUI() {
  if (groupCallType === 'video') {
    showGroupVideoUI();
  } else if (groupCallBar) {
    groupCallBar.classList.remove('hidden');
  }
  startGroupCallTimer();
  updateGroupCallBarUI();
}
function hideGroupCallUI() {
  if (groupCallBar) groupCallBar.classList.add('hidden');
  hideGroupVideoUI();
  stopGroupCallTimer();
  detachAllSpeakerAnalysers();
}
function updateGroupCallBarUI() {
  if (!groupCallBar) return;
  const names = [...groupCallParticipants.entries()]
    .filter(([, status]) => status === 'in')
    .map(([pid]) => (peers.get(pid) ? peers.get(pid).name : 'Someone'));
  if (groupCallRosterEl) groupCallRosterEl.textContent = names.length ? names.join(', ') : 'Waiting for others…';
  if (groupCallLabelEl) groupCallLabelEl.textContent = `Audio call (${names.length + 1})`;
}

// --- Group video panel: show/hide, fullscreen, mobile minimize bubble —
// same patterns as the 1:1 #video-area panel (see showVideoArea() etc.
// above), kept as its own small set of functions on a separate element. ---
function showGroupVideoUI() {
  if (!groupVideoArea) return;
  const wasHidden = groupVideoArea.classList.contains('hidden');
  groupVideoArea.classList.remove('hidden');
  if (wasHidden) setGroupVideoMobileMinimized(mobileCallMQ.matches);
  updateGroupSwitchCameraVisibility();
}
function hideGroupVideoUI() {
  if (!groupVideoArea || groupVideoArea.classList.contains('hidden')) return;
  groupVideoArea.classList.add('hidden');
  groupVideoArea.classList.remove('mobile-minimized', 'desktop-minimized');
  if (document.fullscreenElement === groupVideoArea) document.exitFullscreen().catch(() => {});
  clearAllGroupVideoTiles();
  if (closeGroupCallMoreMenu) closeGroupCallMoreMenu();
}

// Desktop "Minimize" — same Discord-style pop-out idea as the 1:1 panel's
// setDesktopMinimized(); dragging still goes through the existing
// groupVideoHeader pointer handlers below, click-to-expand is wired on
// #group-video-grid further down.
function setGroupDesktopMinimized(minimized) {
  if (!groupVideoArea || mobileCallMQ.matches) return;
  groupVideoArea.classList.toggle('desktop-minimized', minimized);
  groupVideoArea.style.left = groupVideoArea.style.top = groupVideoArea.style.right = groupVideoArea.style.bottom = '';
  if (minimized) updateGroupBubbleRoles();
}
if (groupDesktopMinimizeBtn) {
  groupDesktopMinimizeBtn.onclick = () => {
    setGroupDesktopMinimized(true);
    if (closeGroupCallMoreMenu) closeGroupCallMoreMenu();
  };
}
function setGroupVideoMobileMinimized(minimized) {
  if (!groupVideoArea) return;
  groupVideoArea.classList.toggle('mobile-minimized', minimized);
  groupVideoArea.style.left = groupVideoArea.style.top = groupVideoArea.style.right = groupVideoArea.style.bottom = '';
  if (minimized) updateGroupBubbleRoles();
  if (!groupVideoFullscreenBtn) return;
  if (mobileCallMQ.matches) {
    setBtnIcon(groupVideoFullscreenBtn, minimized ? 'chevronUp' : 'chevronDown');
    groupVideoFullscreenBtn.title = minimized ? 'Expand call' : 'Minimize call';
  } else {
    setBtnIcon(groupVideoFullscreenBtn, 'maximize');
    groupVideoFullscreenBtn.title = 'Fullscreen';
  }
}
function requestGroupVideoMobileFullscreen() {
  const targetVisible = groupVideoArea.requestFullscreen && !groupVideoArea.classList.contains('hidden');
  const el = targetVisible ? groupVideoArea : document.documentElement;
  return el.requestFullscreen({ navigationUI: 'hide' });
}
function attemptGroupVideoMobileFullscreen() {
  if (!mobileCallMQ.matches || document.fullscreenElement) return;
  try {
    requestGroupVideoMobileFullscreen().catch(() => {});
  } catch {}
}
function updateGroupSwitchCameraVisibility() {
  if (!groupSwitchCameraBtn) return;
  const hasVideo = !!(groupCallLocalStream && groupCallLocalStream.getVideoTracks().length > 0);
  groupSwitchCameraBtn.classList.toggle('hidden', !(mobileCallMQ.matches && hasVideo));
}

// Whoever's left once everyone else has declined or hung up has no one to
// talk to — end it for them too instead of leaving a solo "call" running.
function maybeAutoLeaveIfAlone() {
  if (groupCallState !== 'active') return;
  const stillIn = [...groupCallParticipants.values()].some((s) => s === 'in');
  if (!stillIn) {
    addSystemMessage('Everyone else left the call.');
    leaveGroupCall(false); // they already know we're gone the moment our senders/connections drop
  }
}

function teardownMyGroupCallMedia() {
  for (const id of groupCallTracksAdded) removeGroupCallSendersFrom(id);
  const allMediaIds = new Set([...groupCallAudioEls.keys(), ...groupVideoTiles.keys()]);
  for (const id of allMediaIds) teardownGroupCallAudioWith(id);
  groupCallTracksAdded.clear();
  if (groupCallLocalStream) { groupCallLocalStream.getTracks().forEach((t) => t.stop()); groupCallLocalStream = null; }
  hideGroupCallUI();
}

function leaveGroupCall(notifyOthers = true) {
  if (groupCallState === 'idle') return;
  // The person who started the call leaving isn't "one participant fewer" —
  // it's the call ending, full stop, for everyone still on it (and for
  // anyone sitting on the "Join call" banner too). Everyone else leaving
  // is ordinary — the call just keeps going without them, and they get
  // downgraded to that same joinable banner instead of losing track of it.
  const amIHost = notifyOthers && myId != null && groupCallInviterId === myId;
  if (notifyOthers) broadcastGroupCallSignal(amIHost ? 'end' : 'leave');
  if (groupCallState === 'active') teardownMyGroupCallMedia();
  if (!notifyOthers || amIHost) {
    resetGroupCallState();
  } else {
    downgradeToAvailable();
  }
  updateTopButtonsDisabled();
}

function declineGroupCall() {
  if (groupCallState !== 'ringing-in') return;
  broadcastGroupCallSignal('decline'); // reaches the inviter and anyone else already in/ringing
  hideGroupCallInviteUI();
  // Not resetGroupCallState() — the call keeps going without me, and I
  // should still be able to join it later from the banner.
  downgradeToAvailable();
}

async function acceptGroupCall() {
  if (groupCallState !== 'ringing-in' && groupCallState !== 'available') return;
  hideGroupCallInviteUI();
  stopRingtone();
  try {
    groupCallLocalStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: groupCallType === 'video' });
  } catch (err) {
    addSystemMessage('Could not access microphone' + (groupCallType === 'video' ? '/camera' : '') + ': ' + err.message);
    broadcastGroupCallSignal('decline');
    // The call itself is still going on without me — same as a plain
    // decline, I should still get another shot at joining from the banner
    // (maybe after fixing mic/camera permissions) rather than losing track
    // of the call entirely.
    downgradeToAvailable();
    return;
  }
  groupCallState = 'active';
  updateJoinableBannerUI();
  // The inviter is "in" by construction — they never send themselves an
  // accept — and anyone else who accepted while we were still deciding is
  // already marked 'in' in our map from those broadcasts arriving earlier.
  groupCallParticipants.set(groupCallInviterId, 'in');
  broadcastGroupCallSignal('accept');
  if (groupCallType === 'video') {
    const selfTile = ensureGroupVideoTile('self', 'You');
    if (selfTile) selfTile.querySelector('video').srcObject = groupCallLocalStream;
    attachSpeakerAnalyser('self', groupCallLocalStream);
    const inviterEntry = peers.get(groupCallInviterId);
    ensureGroupVideoTile(groupCallInviterId, inviterEntry ? inviterEntry.name : 'Someone');
  }
  for (const [pid, status] of groupCallParticipants) {
    if (status === 'in') maybeConnectGroupCallAudioTo(pid);
  }
  showGroupCallUI();
  updateTopButtonsDisabled();
}

// A 3rd person joining the room while the other two are already mid-call
// used to just kill the call outright (see the callEligiblePeer() fix
// above) — now it stays up AND turns into a proper joinable group call in
// place, live media and all, instead of forcing the original two to hang
// up and redial as a group. Both original participants run this
// independently (no waiting on a signal to decide) and agree on who's
// "host" the same simple way: whoever's peer id sorts first, purely so
// there's a single, deterministic answer instead of a race — see the
// 'upgrade' signal below for how the other side adopts the same callId.
function maybeUpgradeActiveCallToGroup() {
  if (callPhase !== 'active' || groupCallState !== 'idle') return;
  if (peers.size <= 1 || !peerId || !localStream) return;
  const otherId = peerId;
  const otherEntry = peers.get(otherId);
  if (!otherEntry) return;
  const otherName = peerName;
  const type = isAudioOnlyCall ? 'audio' : 'video';
  const remoteStream = remoteVideo.srcObject;
  const iAmHost = myId < otherId;

  groupCallType = type;
  groupCallInviterId = iAmHost ? myId : otherId;
  groupCallState = 'active';
  groupCallLocalStream = localStream; // same live tracks, now shared with whoever else joins
  groupCallCurrentFacingMode = currentFacingMode || 'user';
  groupCallParticipants.clear();
  groupCallParticipants.set(otherId, 'in');
  groupCallTracksAdded.add(otherId); // already flowing on the existing connection — nothing to add

  // Carry over whatever mute/camera state was already set on the 1:1
  // call — the underlying tracks (and their .enabled flags) don't change,
  // only which buttons/icons reflect them.
  const audioTrack = localStream.getAudioTracks()[0];
  groupCallMuted = !!(audioTrack && !audioTrack.enabled);
  [groupCallMuteBtn, groupToggleMicBtn].forEach((btn) => {
    if (!btn) return;
    setIcon(btn, groupCallMuted ? 'micOff' : 'mic');
    btn.classList.toggle('active', groupCallMuted);
    btn.title = groupCallMuted ? 'Unmute' : 'Mute';
  });
  const camTrack = localStream.getVideoTracks()[0];
  groupCameraOff = !!(camTrack && !camTrack.enabled);
  if (groupToggleCamBtn) {
    setIcon(groupToggleCamBtn, groupCameraOff ? 'videoOff' : 'video');
    groupToggleCamBtn.classList.toggle('active', groupCameraOff);
    groupToggleCamBtn.title = groupCameraOff ? 'Turn camera on' : 'Turn camera off';
  }

  if (iAmHost) {
    groupCallId = genTransferId();
    sendGroupCallSignalTo(otherId, 'upgrade', groupCallId, { callType: type });
  }

  // Fold the 1:1 panel into the group one — same call, same media, just a
  // different (grid-shaped) window onto it from here on.
  if (isAudioOnlyCall) {
    audioCallBar.classList.add('hidden');
  } else {
    hideVideoArea();
  }
  callPhase = 'idle';
  inCall = false;
  stopCallTimer();

  if (type === 'video') {
    const selfTile = ensureGroupVideoTile('self', 'You');
    if (selfTile) {
      selfTile.querySelector('video').srcObject = localStream;
      selfTile.classList.toggle('muted', groupCallMuted);
      selfTile.classList.toggle('video-off', groupCameraOff);
    }
    attachSpeakerAnalyser('self', localStream);
    const otherTile = ensureGroupVideoTile(otherId, otherName);
    if (otherTile) otherTile.querySelector('video').srcObject = remoteStream;
  }
  showGroupCallUI();
  updateTopButtonsDisabled();
  addSystemMessage('Someone joined the room — your call is now a group call, and they can join in anytime.');
}

async function sendGroupCallInvite(type = 'audio') {
  if (groupCallState !== 'idle' || callPhase !== 'idle') return;
  const targets = connectedPeers();
  if (targets.length === 0) return;
  try {
    groupCallLocalStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: type === 'video' });
  } catch (err) {
    addSystemMessage('Could not access microphone' + (type === 'video' ? '/camera' : '') + ': ' + err.message);
    return;
  }
  groupCallType = type;
  groupCallCurrentFacingMode = 'user';
  groupCallId = genTransferId();
  groupCallInviterId = myId; // I'm the host — see leaveGroupCall()'s amIHost check
  groupCallState = 'active';
  groupCallParticipants.clear();
  targets.forEach((t) => groupCallParticipants.set(t.id, 'ringing'));
  broadcastGroupCallSignal('invite', { callType: type });
  if (type === 'video') {
    const selfTile = ensureGroupVideoTile('self', 'You');
    if (selfTile) selfTile.querySelector('video').srcObject = groupCallLocalStream;
    attachSpeakerAnalyser('self', groupCallLocalStream);
  }
  showGroupCallUI();
  updateTopButtonsDisabled();
  addSystemMessage(type === 'video' ? 'Video call started.' : 'Audio call started.');
}

function toggleGroupCallMute() {
  if (!groupCallLocalStream) return;
  const audioTracks = groupCallLocalStream.getAudioTracks();
  if (!audioTracks.length) return;
  groupCallMuted = !groupCallMuted;
  audioTracks.forEach((t) => { t.enabled = !groupCallMuted; });
  [groupCallMuteBtn, groupToggleMicBtn].forEach((btn) => {
    if (!btn) return;
    setIcon(btn, groupCallMuted ? 'micOff' : 'mic');
    btn.classList.toggle('active', groupCallMuted);
    btn.title = groupCallMuted ? 'Unmute' : 'Mute';
  });
  const selfTile = groupVideoTiles.get('self');
  if (selfTile) selfTile.classList.toggle('muted', groupCallMuted);
  broadcastGroupCallSignal(groupCallMuted ? 'mute' : 'unmute');
}

function toggleGroupCallCamera() {
  if (!groupCallLocalStream) return;
  const videoTracks = groupCallLocalStream.getVideoTracks();
  if (!videoTracks.length) return;
  const camTrack = videoTracks[0];
  camTrack.enabled = !camTrack.enabled;
  groupCameraOff = !camTrack.enabled;
  if (groupToggleCamBtn) {
    setIcon(groupToggleCamBtn, groupCameraOff ? 'videoOff' : 'video');
    groupToggleCamBtn.classList.toggle('active', groupCameraOff);
    groupToggleCamBtn.title = groupCameraOff ? 'Turn camera on' : 'Turn camera off';
  }
  const selfTile = groupVideoTiles.get('self');
  if (selfTile) selfTile.classList.toggle('video-off', groupCameraOff);
  broadcastGroupCallSignal(groupCameraOff ? 'cam-off' : 'cam-on');
}

// Switch between a phone's front and rear camera mid-call — same
// replaceTrack technique as the 1:1 switchCamera(), applied to every peer
// connection we've already sent our video to instead of just one.
async function switchGroupVideoCamera() {
  if (!groupCallLocalStream || groupSwitchingCamera) return;
  const oldTrack = groupCallLocalStream.getVideoTracks()[0];
  if (!oldTrack) return;
  const wantedFacingMode = groupCallCurrentFacingMode === 'user' ? 'environment' : 'user';
  groupSwitchingCamera = true;
  if (groupSwitchCameraBtn) groupSwitchCameraBtn.disabled = true;
  try {
    let newStream;
    try {
      newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { exact: wantedFacingMode } },
        audio: false,
      });
    } catch {
      newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: wantedFacingMode },
        audio: false,
      });
    }
    const newTrack = newStream.getVideoTracks()[0];
    newTrack.enabled = oldTrack.enabled;
    for (const id of groupCallTracksAdded) {
      const entry = peers.get(id);
      if (!entry || !entry.pc) continue;
      const sender = entry.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (sender) await sender.replaceTrack(newTrack);
    }
    groupCallLocalStream.removeTrack(oldTrack);
    oldTrack.stop();
    groupCallLocalStream.addTrack(newTrack);
    const selfTile = groupVideoTiles.get('self');
    if (selfTile) selfTile.querySelector('video').srcObject = groupCallLocalStream;
    groupCallCurrentFacingMode = wantedFacingMode;
    addSystemMessage(`Switched to the ${wantedFacingMode === 'environment' ? 'rear' : 'front'} camera.`);
  } catch (err) {
    addSystemMessage("Couldn't switch camera: " + (err && err.message ? err.message : err));
  } finally {
    groupSwitchingCamera = false;
    if (groupSwitchCameraBtn) groupSwitchCameraBtn.disabled = false;
  }
}

function handleGroupCallSignal(fromId, payload) {
  const { action, callId } = payload;
  const fromEntry = peers.get(fromId);
  if (!fromEntry) return;

  if (action === 'invite') {
    if (groupCallState === 'ringing-in' || groupCallState === 'active' || callPhase !== 'idle') {
      // Already ringing/on a call (group or 1:1) — same "busy" treatment a
      // real phone would give a second incoming call. Being merely
      // 'available' on a DIFFERENT call doesn't count as busy here since
      // that's not an active call, just a stale banner — let the fresh
      // invite override it.
      sendGroupCallSignalTo(fromId, 'decline', callId);
      return;
    }
    groupCallId = callId;
    groupCallInviterId = fromId;
    groupCallType = payload.callType === 'video' ? 'video' : 'audio';
    groupCallState = 'ringing-in';
    groupCallParticipants.clear();
    showGroupCallInviteUI(fromEntry.name, groupCallType);
    startRingtone('incoming');
    return;
  }

  // A late room-joiner (or anyone who's simply never heard of this call)
  // gets brought up to speed by whoever's already in it — see the
  // 'key'-exchange handler where this gets sent. Doesn't override anything
  // I already know about, and isn't itself a ring — just enough info to
  // light up the "Join call" banner.
  if (action === 'call-status') {
    if (groupCallState !== 'idle') return;
    groupCallId = callId;
    groupCallInviterId = payload.hostId || fromId;
    groupCallType = payload.callType === 'video' ? 'video' : 'audio';
    groupCallParticipants.clear();
    (payload.participants || []).forEach(([pid, status]) => {
      if (pid !== myId) groupCallParticipants.set(pid, status);
    });
    groupCallParticipants.set(fromId, 'in'); // whoever told me is in it themselves
    downgradeToAvailable();
    return;
  }

  // The other side of maybeUpgradeActiveCallToGroup() — my ongoing 1:1
  // call with them just got promoted to a group call because a 3rd person
  // joined the room. Only trust this from the actual peer I'm on that call
  // with; anything else is either stale or not meant for me.
  if (action === 'upgrade') {
    if (callPhase !== 'active' || peerId !== fromId || groupCallState !== 'idle') return;
    const otherId = fromId;
    const otherName = fromEntry.name;
    const type = payload.callType === 'video' ? 'video' : 'audio';
    const remoteStream = remoteVideo.srcObject;
    groupCallId = callId;
    groupCallType = type;
    groupCallInviterId = otherId; // they generated the callId — they're the deterministic host
    groupCallState = 'active';
    groupCallLocalStream = localStream;
    groupCallParticipants.clear();
    groupCallParticipants.set(otherId, 'in');
    groupCallTracksAdded.add(otherId);
    const audioTrack = localStream.getAudioTracks()[0];
    groupCallMuted = !!(audioTrack && !audioTrack.enabled);
    [groupCallMuteBtn, groupToggleMicBtn].forEach((btn) => {
      if (!btn) return;
      setIcon(btn, groupCallMuted ? 'micOff' : 'mic');
      btn.classList.toggle('active', groupCallMuted);
      btn.title = groupCallMuted ? 'Unmute' : 'Mute';
    });
    const camTrack = localStream.getVideoTracks()[0];
    groupCameraOff = !!(camTrack && !camTrack.enabled);
    if (groupToggleCamBtn) {
      setIcon(groupToggleCamBtn, groupCameraOff ? 'videoOff' : 'video');
      groupToggleCamBtn.classList.toggle('active', groupCameraOff);
      groupToggleCamBtn.title = groupCameraOff ? 'Turn camera on' : 'Turn camera off';
    }
    if (isAudioOnlyCall) {
      audioCallBar.classList.add('hidden');
    } else {
      hideVideoArea();
    }
    callPhase = 'idle';
    inCall = false;
    stopCallTimer();
    if (type === 'video') {
      const selfTile = ensureGroupVideoTile('self', 'You');
      if (selfTile) {
        selfTile.querySelector('video').srcObject = localStream;
        selfTile.classList.toggle('muted', groupCallMuted);
        selfTile.classList.toggle('video-off', groupCameraOff);
      }
      attachSpeakerAnalyser('self', localStream);
      const otherTile = ensureGroupVideoTile(otherId, otherName);
      if (otherTile) otherTile.querySelector('video').srcObject = remoteStream;
    }
    showGroupCallUI();
    updateTopButtonsDisabled();
    addSystemMessage('Someone joined the room — your call is now a group call, and they can join in anytime.');
    return;
  }

  // Everything else only matters for the call we're currently tracking —
  // a stray message about some other/already-ended call attempt is just
  // background noise at this point.
  if (callId !== groupCallId) return;

  if (action === 'end') {
    // The host ending it is authoritative — everyone's call ends together,
    // rather than the mesh just quietly losing one participant and
    // everyone else carrying on. Applies no matter what state I'm in:
    // still ringing, actively on it, or just watching the join banner.
    addSystemMessage(`${fromEntry.name} ended the call for everyone.`);
    if (groupCallState === 'ringing-in') hideGroupCallInviteUI();
    if (groupCallState === 'active') teardownMyGroupCallMedia();
    resetGroupCallState();
    updateTopButtonsDisabled();
    return;
  }
  if (action === 'accept') {
    groupCallParticipants.set(fromId, 'in');
    if (groupCallState === 'active') {
      maybeConnectGroupCallAudioTo(fromId);
      if (groupCallType === 'video') ensureGroupVideoTile(fromId, fromEntry.name);
    }
    updateGroupCallBarUI();
    updateJoinableBannerUI();
    return;
  }
  if (action === 'decline') {
    groupCallParticipants.set(fromId, 'declined');
    updateGroupCallBarUI();
    updateJoinableBannerUI();
    return;
  }
  if (action === 'mute' || action === 'unmute') {
    const st = groupRemoteMediaState.get(fromId) || {};
    st.muted = action === 'mute';
    groupRemoteMediaState.set(fromId, st);
    updateGroupVideoTileState(fromId);
    return;
  }
  if (action === 'cam-on' || action === 'cam-off') {
    const st = groupRemoteMediaState.get(fromId) || {};
    st.camOff = action === 'cam-off';
    groupRemoteMediaState.set(fromId, st);
    updateGroupVideoTileState(fromId);
    return;
  }
  if (action === 'leave') {
    groupCallParticipants.delete(fromId);
    removeGroupCallSendersFrom(fromId); // no-op if we'd never added one
    teardownGroupCallAudioWith(fromId);
    groupCallTracksAdded.delete(fromId);
    addSystemMessage(`${fromEntry.name} left the call.`);
    updateGroupCallBarUI();
    maybeAutoLeaveIfAlone();
    if (groupCallState === 'available') {
      const anyoneIn = [...groupCallParticipants.values()].some((s) => s === 'in');
      if (!anyoneIn) resetGroupCallState(); // nobody's left in it — nothing to join anymore
      else updateJoinableBannerUI();
    }
  }
}

groupInviteAcceptBtn.onclick = () => {
  if (groupCallType === 'video') attemptGroupVideoMobileFullscreen(); // must run before any `await` inside acceptGroupCall
  acceptGroupCall();
};
groupInviteDeclineBtn.onclick = () => declineGroupCall();
if (groupCallJoinBtn) {
  groupCallJoinBtn.onclick = () => {
    if (groupCallType === 'video') attemptGroupVideoMobileFullscreen(); // must run before any `await` inside acceptGroupCall
    acceptGroupCall();
  };
}
groupCallMuteBtn.onclick = () => toggleGroupCallMute();
groupCallLeaveBtn.onclick = () => leaveGroupCall(true);
if (groupToggleMicBtn) groupToggleMicBtn.onclick = () => toggleGroupCallMute();
if (groupToggleCamBtn) groupToggleCamBtn.onclick = () => toggleGroupCallCamera();
if (groupSwitchCameraBtn) groupSwitchCameraBtn.onclick = () => switchGroupVideoCamera();
if (groupVideoLeaveBtn) groupVideoLeaveBtn.onclick = () => leaveGroupCall(true);
if (groupVideoBubbleCloseBtn) groupVideoBubbleCloseBtn.onclick = (e) => { e.stopPropagation(); leaveGroupCall(true); };

if (groupVideoFullscreenBtn) groupVideoFullscreenBtn.onclick = async () => {
  if (mobileCallMQ.matches) {
    try {
      if (!document.fullscreenElement) {
        await requestGroupVideoMobileFullscreen();
      } else {
        await document.exitFullscreen();
      }
      return;
    } catch {
      setGroupVideoMobileMinimized(!groupVideoArea.classList.contains('mobile-minimized'));
      return;
    }
  }
  if (!document.fullscreenElement) {
    groupVideoArea.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen();
  }
};

// --- Mobile: drag the minimized group-call bubble; tap (without dragging)
// expands it back to the full-screen view. Same pattern as the 1:1 call's
// bubble drag handlers above, applied to the separate #group-video-area. ---
if (groupVideoArea) {
  let gvBubbleDragging = false, gvBubbleMoved = false, gvBubbleOffsetX = 0, gvBubbleOffsetY = 0;

  groupVideoArea.addEventListener('pointerdown', (e) => {
    if (!mobileCallMQ.matches || !groupVideoArea.classList.contains('mobile-minimized')) return;
    if (e.target.closest('.bubble-close')) return;
    gvBubbleDragging = true;
    gvBubbleMoved = false;
    const rect = groupVideoArea.getBoundingClientRect();
    gvBubbleOffsetX = e.clientX - rect.left;
    gvBubbleOffsetY = e.clientY - rect.top;
    groupVideoArea.style.right = 'auto';
    groupVideoArea.style.bottom = 'auto';
    groupVideoArea.style.left = rect.left + 'px';
    groupVideoArea.style.top = rect.top + 'px';
    groupVideoArea.setPointerCapture(e.pointerId);
  });

  groupVideoArea.addEventListener('pointermove', (e) => {
    if (!gvBubbleDragging) return;
    const dx = Math.abs(e.clientX - (parseFloat(groupVideoArea.style.left) + gvBubbleOffsetX));
    const dy = Math.abs(e.clientY - (parseFloat(groupVideoArea.style.top) + gvBubbleOffsetY));
    if (dx > 8 || dy > 8) gvBubbleMoved = true;
    const maxX = window.innerWidth - groupVideoArea.offsetWidth;
    const maxY = window.innerHeight - groupVideoArea.offsetHeight;
    const x = Math.min(Math.max(0, e.clientX - gvBubbleOffsetX), Math.max(0, maxX));
    const y = Math.min(Math.max(0, e.clientY - gvBubbleOffsetY), Math.max(0, maxY));
    groupVideoArea.style.left = x + 'px';
    groupVideoArea.style.top = y + 'px';
  });

  groupVideoArea.addEventListener('pointerup', (e) => {
    if (!gvBubbleDragging) return;
    gvBubbleDragging = false;
    if (!gvBubbleMoved && !e.target.closest('.bubble-close')) {
      setGroupVideoMobileMinimized(false);
      attemptGroupVideoMobileFullscreen();
    }
  });
  groupVideoArea.addEventListener('pointercancel', () => { gvBubbleDragging = false; });
}

// --- Desktop: drag the floating group-call panel anywhere on screen ---
if (groupVideoHeader) {
  let gvDragging = false, gvDragOffsetX = 0, gvDragOffsetY = 0;
  groupVideoHeader.addEventListener('pointerdown', (e) => {
    if (mobileCallMQ.matches) return;
    if (e.target.closest('button')) return;
    if (document.fullscreenElement) return;
    gvDragging = true;
    const rect = groupVideoArea.getBoundingClientRect();
    gvDragOffsetX = e.clientX - rect.left;
    gvDragOffsetY = e.clientY - rect.top;
    groupVideoArea.style.right = 'auto';
    groupVideoArea.style.left = rect.left + 'px';
    groupVideoArea.style.top = rect.top + 'px';
    groupVideoHeader.setPointerCapture(e.pointerId);
  });
  groupVideoHeader.addEventListener('pointermove', (e) => {
    if (!gvDragging) return;
    const maxX = window.innerWidth - groupVideoArea.offsetWidth;
    const maxY = window.innerHeight - groupVideoArea.offsetHeight;
    const x = Math.min(Math.max(0, e.clientX - gvDragOffsetX), Math.max(0, maxX));
    const y = Math.min(Math.max(0, e.clientY - gvDragOffsetY), Math.max(0, maxY));
    groupVideoArea.style.left = x + 'px';
    groupVideoArea.style.top = y + 'px';
  });
  ['pointerup', 'pointercancel'].forEach((evt) => {
    groupVideoHeader.addEventListener(evt, () => { gvDragging = false; });
  });
}
if (groupVideoGrid) {
  groupVideoGrid.addEventListener('click', () => {
    if (groupVideoArea.classList.contains('desktop-minimized')) setGroupDesktopMinimized(false);
  });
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
  const remoteTile = document.querySelector('.video-tile.remote');
  if (!localTile) return;
  if (sharingScreen) {
    // Your own screen preview becomes the main tile — you need somewhere to
    // actually see it (and any annotations the peer draws on it), since
    // your camera preview isn't useful here and your real screen is
    // already visible to you outside the browser.
    localTile.style.display = '';
    localTile.classList.add('is-main');
    localTile.classList.remove('is-pip');
    if (remoteTile) { remoteTile.classList.remove('is-main'); remoteTile.classList.add('is-pip'); }
  } else if (remoteSharingScreen) {
    localTile.style.display = 'none';
    if (remoteTile) { remoteTile.classList.add('is-main'); remoteTile.classList.remove('is-pip'); }
  } else {
    localTile.style.display = '';
    applyMainPipRoles();
  }
  updateAnnotationAvailability();
}

// ---------------------------------------------------------------
// Screen-share annotation
// ---------------------------------------------------------------
function annotationTargetTile() {
  // Whichever tile is currently rendering "the shared screen" — your own
  // if you're the one sharing, the peer's if they are. updateVideoLayout()
  // above always makes that tile the is-main one, so the canvas can simply
  // cover the whole stage rather than tracking a specific tile's rect.
  if (sharingScreen) return 'local';
  if (remoteSharingScreen) return 'remote';
  return null;
}

function updateAnnotationAvailability() {
  const active = !!annotationTargetTile();
  annotateBtn.classList.toggle('hidden', !active);
  annotateClearBtn.classList.toggle('hidden', !active);
  if (!active) {
    setAnnotateMode(false);
    clearAnnotationCanvas(false);
    annotationCanvas.classList.remove('active');
  } else {
    resizeAnnotationCanvas();
    annotationCanvas.classList.add('active');
  }
}

function resizeAnnotationCanvas() {
  const rect = videoStage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (annotationCanvas.width !== w || annotationCanvas.height !== h) {
    // Resizing a canvas clears it — snapshot and restore so an in-progress
    // drawing survives a window resize / orientation change instead of
    // silently vanishing for one side but not the other.
    let snapshot = null;
    if (annotationCanvas.width && annotationCanvas.height) {
      try { snapshot = annotationCanvas.toDataURL(); } catch {}
    }
    annotationCanvas.width = w;
    annotationCanvas.height = h;
    annotationCtx = annotationCanvas.getContext('2d');
    annotationCtx.lineCap = 'round';
    annotationCtx.lineJoin = 'round';
    if (snapshot) {
      const img = new Image();
      img.onload = () => annotationCtx.drawImage(img, 0, 0, w, h);
      img.src = snapshot;
    }
  }
}
window.addEventListener('resize', () => { if (annotationTargetTile()) resizeAnnotationCanvas(); });

function clearAnnotationCanvas(notifyPeer) {
  if (annotationCtx) annotationCtx.clearRect(0, 0, annotationCanvas.width, annotationCanvas.height);
  if (notifyPeer) sendAnnotation({ t: 'clear' });
}

function setAnnotateMode(on) {
  annotateMode = on && !!annotationTargetTile();
  annotationCanvas.classList.toggle('drawing', annotateMode);
  annotateBtn.classList.toggle('active', annotateMode);
  annotateBtn.title = annotateMode ? 'Stop drawing' : 'Draw on the shared screen';
}

function sendAnnotation(msg) {
  if (dataChannel && dataChannel.readyState === 'open') {
    try { dataChannel.send(JSON.stringify({ kind: 'annotate', ...msg })); } catch {}
  }
}

function annotationPointFromEvent(e) {
  const rect = annotationCanvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) / rect.width,
    y: (e.clientY - rect.top) / rect.height,
  };
}

function strokeSegment(ctx, from, to) {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  ctx.strokeStyle = '#ff3b30';
  ctx.lineWidth = Math.max(2, w * 0.004);
  ctx.beginPath();
  ctx.moveTo(from.x * w, from.y * h);
  ctx.lineTo(to.x * w, to.y * h);
  ctx.stroke();
}

function strokeDot(ctx, p) {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  ctx.fillStyle = '#ff3b30';
  ctx.beginPath();
  ctx.arc(p.x * w, p.y * h, Math.max(2, w * 0.004), 0, Math.PI * 2);
  ctx.fill();
}

annotationCanvas.addEventListener('pointerdown', (e) => {
  if (!annotateMode) return;
  annotateDrawing = true;
  annotateLast = annotationPointFromEvent(e);
  strokeDot(annotationCtx, annotateLast);
  sendAnnotation({ t: 'start', x: annotateLast.x, y: annotateLast.y });
  try { annotationCanvas.setPointerCapture(e.pointerId); } catch {}
});
annotationCanvas.addEventListener('pointermove', (e) => {
  if (!annotateMode || !annotateDrawing) return;
  const p = annotationPointFromEvent(e);
  strokeSegment(annotationCtx, annotateLast, p);
  sendAnnotation({ t: 'move', x: p.x, y: p.y });
  annotateLast = p;
});
function endLocalStroke() {
  annotateDrawing = false;
  annotateLast = null;
}
annotationCanvas.addEventListener('pointerup', endLocalStroke);
annotationCanvas.addEventListener('pointercancel', endLocalStroke);
annotationCanvas.addEventListener('pointerleave', () => { if (annotateDrawing) endLocalStroke(); });

let remoteAnnotateLast = null;
function handleRemoteAnnotation(payload) {
  if (!annotationTargetTile()) return; // share already ended on this side
  if (payload.t === 'clear') { clearAnnotationCanvas(false); return; }
  if (!annotationCtx) return;
  const p = { x: payload.x, y: payload.y };
  if (payload.t === 'start') {
    remoteAnnotateLast = p;
    strokeDot(annotationCtx, p);
    return;
  }
  if (payload.t === 'move') {
    if (remoteAnnotateLast) strokeSegment(annotationCtx, remoteAnnotateLast, p);
    remoteAnnotateLast = p;
    return;
  }
  if (payload.t === 'end') {
    remoteAnnotateLast = null;
  }
}

annotateBtn.onclick = () => setAnnotateMode(!annotateMode);
annotateClearBtn.onclick = () => clearAnnotationCanvas(true);

// ---------------------------------------------------------------
// Shared code/text pad — CRDT-based (Yjs) live co-editing. Lives for the
// whole browser session (not just one connection), so the content isn't
// lost across a data-channel reconnect — only a page reload clears it,
// same as the rest of the in-memory chat state. Updates ride the same
// data channel as everything else, plain JSON (like call-signal/annotate):
// the channel itself is already a direct peer-to-peer DTLS connection the
// server can't see into.
// ---------------------------------------------------------------
const padDoc = new Y.Doc();
const padYText = padDoc.getText('pad');

function commonPrefixSuffix(a, b) {
  let start = 0;
  const maxStart = Math.min(a.length, b.length);
  while (start < maxStart && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  return { start, endA, endB };
}

function applyLocalPadDiff(newValue) {
  const oldValue = padYText.toString();
  if (oldValue === newValue) return;
  const { start, endA, endB } = commonPrefixSuffix(oldValue, newValue);
  padDoc.transact(() => {
    if (endA > start) padYText.delete(start, endA - start);
    if (endB > start) padYText.insert(start, newValue.slice(start, endB));
  }, 'local');
}

padDoc.on('update', (update, origin) => {
  if (origin === 'remote') return;
  // Group-broadcast, not the 1:1 mirror — the pad works with everyone in
  // the room simultaneously, unlike calls/screen-share/annotation.
  const msg = JSON.stringify({ kind: 'pad-update', data: bufToBase64(update) });
  for (const entry of connectedPeers()) {
    try { entry.dataChannel.send(msg); } catch {}
  }
});

padYText.observe(() => {
  const newText = padYText.toString();
  if (codePadTextarea.value === newText) return;
  const pos = codePadTextarea.selectionStart;
  codePadTextarea.value = newText;
  try { codePadTextarea.selectionStart = codePadTextarea.selectionEnd = pos; } catch {}
});

function handleRemotePadUpdate(payload) {
  if (!payload.data) return;
  try {
    Y.applyUpdate(padDoc, new Uint8Array(base64ToBuf(payload.data)), 'remote');
  } catch (err) {
    console.error('pad update failed', err);
  }
}

// Sends this side's full pad state to ONE specific peer — called right
// after the ECDH handshake completes with them (see the 'key' message
// handler), so a peer who just joined or reconnected (or whose pad drifted
// while the connection was down) reconverges instead of only getting
// updates from that point forward. Yjs updates/state are idempotent, so
// both sides doing this redundantly, or several peers all doing it at
// once, is harmless — everyone converges on the same document either way.
function sendPadFullSync(id) {
  const entry = peers.get(id);
  if (entry && entry.dataChannel && entry.dataChannel.readyState === 'open') {
    try {
      const state = Y.encodeStateAsUpdate(padDoc);
      entry.dataChannel.send(JSON.stringify({ kind: 'pad-update', data: bufToBase64(state) }));
    } catch {}
  }
}

codePadTextarea.addEventListener('input', () => applyLocalPadDiff(codePadTextarea.value));

// ---------------------------------------------------------------
// Collaborative Whiteboard ("Board" tab) — Miro/FigJam-inspired but
// lightweight, built to sit *alongside* a call rather than replace the
// screen. Two clearly separate layers, per the intended architecture:
//
//   PERSISTENT (boardDoc, its own Yjs doc): the objects on the board and
//   their properties (shapes, strokes, text, stickies, images, connectors).
//   Synced exactly the way the text pad above is — boardDoc.on('update')
//   broadcasts binary CRDT updates to everyone over the data channel, and a
//   fresh/reconnecting peer gets a full-state catch-up (sendBoardFullSync)
//   from the 'key' exchange handshake. This keeps running in the
//   background even while the panel is closed, so a late joiner is fully
//   caught up whether or not they've opened the board yet.
//
//   EPHEMERAL (plain JSON messages, kind: 'board-presence'): cursors,
//   selections, in-progress strokes and who's-looking-at-the-board
//   presence. None of this is part of boardDoc and none of it is
//   persisted — it's fire-and-forget, exactly like the existing
//   typing/recording 'presence' signal, and it only flows while a peer
//   actually has the board panel open.
//
// BoardSync is the only thing that touches dataChannel/peers directly —
// every rendering/tool/UI function below calls into BoardSync's small API
// instead, so the canvas code doesn't know or care that the transport is
// WebRTC data channels.
// ---------------------------------------------------------------
const boardDoc = new Y.Doc();
const boardObjects = boardDoc.getMap('objects');
const boardMeta = boardDoc.getMap('meta');
const boardUndoManager = new Y.UndoManager(boardObjects, { trackedOrigins: new Set(['local']) });
const boardImageCache = new Map(); // object id -> decoded <img>, so images aren't re-decoded every render
const boardRemoteLiveStrokes = new Map(); // peer id -> in-progress stroke (ephemeral, never persisted)

const BoardSync = {
  broadcastOp(update) {
    const msg = JSON.stringify({ kind: 'board-update', data: bufToBase64(update) });
    for (const entry of connectedPeers()) { try { entry.dataChannel.send(msg); } catch {} }
  },
  sendFullSyncTo(id) {
    const entry = peers.get(id);
    if (!entry || !entry.dataChannel || entry.dataChannel.readyState !== 'open') return;
    try {
      const state = Y.encodeStateAsUpdate(boardDoc);
      entry.dataChannel.send(JSON.stringify({ kind: 'board-update', data: bufToBase64(state) }));
    } catch {}
  },
  applyRemoteOp(payload) {
    if (!payload.data) return;
    try { Y.applyUpdate(boardDoc, new Uint8Array(base64ToBuf(payload.data)), 'remote'); } catch (err) { console.error('board update failed', err); }
  },
  sendPresence(msg) {
    const packet = JSON.stringify({ kind: 'board-presence', ...msg });
    for (const entry of connectedPeers()) { try { entry.dataChannel.send(packet); } catch {} }
  },
};
boardDoc.on('update', (update, origin) => { if (origin !== 'remote') BoardSync.broadcastOp(update); });
function sendBoardFullSync(id) { BoardSync.sendFullSyncTo(id); }
function handleRemoteBoardUpdate(payload) { BoardSync.applyRemoteOp(payload); }

function boardColorForPeer(id) {
  let hash = 0;
  const s = String(id || '');
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) | 0;
  return `hsl(${Math.abs(hash) % 360}, 70%, 58%)`;
}
function genBoardId() { return 'b' + genTransferId(); }

// ---- Local-only state (never synced directly — only boardObjects/
// boardMeta content is) ----
let boardIsOpen = false;
let boardTool = 'select';
let boardColor = '#ff3b30';
let boardWidth = 3;
const boardView = { panX: 0, panY: 0, zoom: 1 };
let boardCtx = null;
const selectedIds = new Set();
let boardClipboard = [];
const boardPresence = new Map(); // peer id -> { name, color, cursor, selection, joined, presenting }
const boardCursorEls = new Map(); // peer id -> DOM element
let boardPresenceStrip = null;
let boardPresenting = false;
let boardFollowing = null; // peer id whose viewport I'm following, if any
let boardDrag = null; // scratch state for the current pointer gesture
const boardActivePointers = new Map(); // pointerId -> {x,y} screen coords, for pinch-zoom

const BOARD_BACKGROUNDS = {
  dark: { bg: '#0d1117', grid: 'rgba(255,255,255,0.08)' },
  light: { bg: '#f5f6f8', grid: 'rgba(0,0,0,0.08)' },
  sand: { bg: '#f1e9d8', grid: 'rgba(0,0,0,0.08)' },
  slate: { bg: '#1b2430', grid: 'rgba(255,255,255,0.07)' },
};
const STICKY_COLORS = ['#ffe066', '#ffb3c6', '#a0e7e5', '#b9fbc0', '#c3b1ff'];

// ---------------------------------------------------------------
// Object model — plain JS objects stored whole in boardObjects (a Y.Map),
// same pattern the old wbLive used: every edit replaces the object
// wholesale, so concurrent edits to *different* objects never conflict,
// and there's no field-level merge logic to get wrong.
// ---------------------------------------------------------------
function boardObjList() { return [...boardObjects.entries()].map(([id, o]) => ({ ...o, id })); }
function boardSetObject(id, obj, origin = 'local') { boardDoc.transact(() => { boardObjects.set(id, obj); }, origin); }
function boardDeleteObjects(ids) {
  if (!ids || ids.length === 0) return;
  const idSet = new Set(ids);
  boardDoc.transact(() => {
    for (const id of idSet) boardObjects.delete(id);
    for (const [cid, obj] of boardObjects.entries()) {
      if (obj.type !== 'connector') continue;
      if ((obj.fromId && idSet.has(obj.fromId)) || (obj.toId && idSet.has(obj.toId))) boardObjects.delete(cid);
    }
  }, 'local');
  for (const id of idSet) selectedIds.delete(id);
}

// Axis-aligned bounding box in world space — computed on demand (not
// stored) since several types (pen strokes, connectors) have no fixed w/h.
function boardBBox(obj) {
  switch (obj.type) {
    case 'pen':
    case 'highlighter': {
      const pts = obj.points || [];
      if (pts.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of pts) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
      const pad = (obj.width || 3) / 2 + 2;
      return { x: minX - pad, y: minY - pad, w: (maxX - minX) + pad * 2, h: (maxY - minY) + pad * 2 };
    }
    case 'line':
    case 'arrow': {
      const pad = (obj.width || 3) + 4;
      return { x: Math.min(obj.x1, obj.x2) - pad, y: Math.min(obj.y1, obj.y2) - pad, w: Math.abs(obj.x2 - obj.x1) + pad * 2, h: Math.abs(obj.y2 - obj.y1) + pad * 2 };
    }
    case 'connector': {
      const a = boardConnectorPoint(obj, 'from'), b = boardConnectorPoint(obj, 'to');
      if (!a || !b) return { x: 0, y: 0, w: 0, h: 0 };
      const pad = 6;
      return { x: Math.min(a.x, b.x) - pad, y: Math.min(a.y, b.y) - pad, w: Math.abs(b.x - a.x) + pad * 2, h: Math.abs(b.y - a.y) + pad * 2 };
    }
    default:
      return { x: obj.x || 0, y: obj.y || 0, w: obj.w || 0, h: obj.h || 0 };
  }
}
function boardBBoxCenter(bb) { return { x: bb.x + bb.w / 2, y: bb.y + bb.h / 2 }; }
function boardConnectorPoint(obj, which) {
  const id = which === 'from' ? obj.fromId : obj.toId;
  const pt = which === 'from' ? obj.fromPoint : obj.toPoint;
  if (id) {
    const target = boardObjects.get(id);
    return target ? boardBBoxCenter(boardBBox(target)) : null;
  }
  return pt || null;
}

function boardDist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function boardDistToSeg(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return boardDist(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return boardDist(p, { x: a.x + t * dx, y: a.y + t * dy });
}
function boardHitTest(worldPt) {
  const list = boardObjList().sort((a, b) => (b.z || 0) - (a.z || 0));
  for (const obj of list) {
    const bb = boardBBox(obj);
    const pad = 4 / boardView.zoom;
    if (worldPt.x < bb.x - pad || worldPt.x > bb.x + bb.w + pad || worldPt.y < bb.y - pad || worldPt.y > bb.y + bb.h + pad) continue;
    if (obj.type === 'pen' || obj.type === 'highlighter') {
      // A loose bbox hit is too generous for a thin scribble — check the
      // actual path so clicking empty space inside its box doesn't select it.
      const pts = obj.points || [];
      const thresh = Math.max(6, obj.width || 3) / boardView.zoom;
      let hit = pts.length === 1 && boardDist(worldPt, pts[0]) < thresh;
      for (let i = 1; i < pts.length && !hit; i++) hit = boardDistToSeg(worldPt, pts[i - 1], pts[i]) < thresh;
      if (!hit) continue;
    }
    return obj;
  }
  return null;
}
function boardNextZ() {
  let max = 0;
  for (const obj of boardObjects.values()) max = Math.max(max, obj.z || 0);
  return max + 1;
}
function boardIsResizable(type) { return type === 'rect' || type === 'ellipse' || type === 'sticky' || type === 'text' || type === 'image'; }
function boardTranslateObject(obj, dx, dy) {
  const clone = { ...obj };
  if (clone.points) clone.points = clone.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  if (clone.x !== undefined) clone.x += dx;
  if (clone.y !== undefined) clone.y += dy;
  if (clone.x1 !== undefined) { clone.x1 += dx; clone.y1 += dy; clone.x2 += dx; clone.y2 += dy; }
  if (clone.fromPoint) clone.fromPoint = { x: clone.fromPoint.x + dx, y: clone.fromPoint.y + dy };
  if (clone.toPoint) clone.toPoint = { x: clone.toPoint.x + dx, y: clone.toPoint.y + dy };
  return clone;
}

// ---------------------------------------------------------------
// View transform (pan/zoom) — purely local per person, except while
// following a presenter in Present mode.
// ---------------------------------------------------------------
function boardWorldToScreen(x, y) { return { x: x * boardView.zoom + boardView.panX, y: y * boardView.zoom + boardView.panY }; }
function boardScreenToWorld(x, y) { return { x: (x - boardView.panX) / boardView.zoom, y: (y - boardView.panY) / boardView.zoom }; }
function boardPointFromEvent(e) {
  const rect = boardCanvas.getBoundingClientRect();
  return boardScreenToWorld(e.clientX - rect.left, e.clientY - rect.top);
}
function boardSetView(panX, panY, zoom, { broadcast = false } = {}) {
  boardView.panX = panX; boardView.panY = panY; boardView.zoom = Math.max(0.05, Math.min(8, zoom));
  boardZoomLevel.textContent = Math.round(boardView.zoom * 100) + '%';
  renderBoard();
  if (broadcast) boardBroadcastViewportThrottled();
}
let boardViewportBroadcastTimer = null;
function boardBroadcastViewportThrottled() {
  if (!boardPresenting || boardViewportBroadcastTimer) return;
  boardViewportBroadcastTimer = setTimeout(() => {
    boardViewportBroadcastTimer = null;
    BoardSync.sendPresence({ type: 'viewport', panX: boardView.panX, panY: boardView.panY, zoom: boardView.zoom });
  }, 120);
}
function boardZoomBy(factor, aroundScreen) {
  if (boardFollowing) return; // view is locked to the presenter's
  const anchor = aroundScreen || { x: boardCanvas.clientWidth / 2, y: boardCanvas.clientHeight / 2 };
  const before = boardScreenToWorld(anchor.x, anchor.y);
  const zoom = boardView.zoom * factor;
  boardSetView(anchor.x - before.x * zoom, anchor.y - before.y * zoom, zoom, { broadcast: true });
}
function boardFitToContent() {
  if (boardFollowing) return;
  const list = boardObjList();
  const rect = boardCanvas.getBoundingClientRect();
  if (list.length === 0) { boardSetView(rect.width / 2, rect.height / 2, 1, { broadcast: true }); return; }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const obj of list) {
    const bb = boardBBox(obj);
    minX = Math.min(minX, bb.x); minY = Math.min(minY, bb.y);
    maxX = Math.max(maxX, bb.x + bb.w); maxY = Math.max(maxY, bb.y + bb.h);
  }
  const w = Math.max(1, maxX - minX), h = Math.max(1, maxY - minY);
  const zoom = Math.max(0.05, Math.min(3, Math.min(rect.width / (w + 160), rect.height / (h + 160))));
  boardSetView(rect.width / 2 - (minX + w / 2) * zoom, rect.height / 2 - (minY + h / 2) * zoom, zoom, { broadcast: true });
}

// ---------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------
function resizeBoardCanvas() {
  const rect = boardCanvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (boardCanvas.width === w && boardCanvas.height === h) { renderBoard(); return; }
  boardCanvas.width = w;
  boardCanvas.height = h;
  boardCtx = boardCanvas.getContext('2d');
  renderBoard();
}
window.addEventListener('resize', () => { if (boardIsOpen) resizeBoardCanvas(); });

function renderBoard() {
  if (!boardCtx || !boardIsOpen) return;
  const ctx = boardCtx;
  const dpr = window.devicePixelRatio || 1;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cw = boardCanvas.clientWidth, ch = boardCanvas.clientHeight;
  const bg = BOARD_BACKGROUNDS[boardMeta.get('background') || 'dark'] || BOARD_BACKGROUNDS.dark;
  ctx.fillStyle = bg.bg;
  ctx.fillRect(0, 0, cw, ch);

  if (boardMeta.get('grid') !== false) {
    const step = 40 * boardView.zoom;
    if (step > 6) {
      ctx.strokeStyle = bg.grid;
      ctx.lineWidth = 1;
      const offX = boardView.panX % step, offY = boardView.panY % step;
      ctx.beginPath();
      for (let x = offX; x < cw; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, ch); }
      for (let y = offY; y < ch; y += step) { ctx.moveTo(0, y); ctx.lineTo(cw, y); }
      ctx.stroke();
    }
  }

  ctx.save();
  ctx.translate(boardView.panX, boardView.panY);
  ctx.scale(boardView.zoom, boardView.zoom);
  const list = boardObjList().sort((a, b) => (a.z || 0) - (b.z || 0));
  for (const obj of list) boardDrawObject(ctx, obj);
  for (const stroke of boardRemoteLiveStrokes.values()) boardDrawObject(ctx, { type: stroke.type || 'pen', points: stroke.points, color: stroke.color, width: stroke.width });
  if (boardDrag && boardDrag.draft) boardDrawObject(ctx, boardDrag.draft);

  ctx.lineWidth = 1.5 / boardView.zoom;
  for (const id of selectedIds) {
    const obj = boardObjects.get(id);
    if (!obj) continue;
    const bb = boardBBox(obj);
    ctx.save();
    ctx.strokeStyle = '#4dabf7';
    ctx.setLineDash([5 / boardView.zoom, 4 / boardView.zoom]);
    ctx.strokeRect(bb.x, bb.y, bb.w, bb.h);
    ctx.restore();
  }
  for (const [pid, p] of boardPresence) {
    if (!p.selection || p.selection.length === 0) continue;
    ctx.save();
    ctx.strokeStyle = p.color || boardColorForPeer(pid);
    ctx.setLineDash([5 / boardView.zoom, 4 / boardView.zoom]);
    ctx.lineWidth = 1.5 / boardView.zoom;
    for (const id of p.selection) {
      const obj = boardObjects.get(id);
      if (obj) ctx.strokeRect(boardBBox(obj).x, boardBBox(obj).y, boardBBox(obj).w, boardBBox(obj).h);
    }
    ctx.restore();
  }
  if (selectedIds.size === 1 && boardTool === 'select') {
    const obj = boardObjects.get([...selectedIds][0]);
    if (obj && boardIsResizable(obj.type)) boardDrawHandles(ctx, obj);
  }
  ctx.restore();
  ctx.restore();
  boardRenderCursors();
  if (boardDrag && boardDrag.mode === 'marquee') boardDrawMarquee();
}

function boardDrawObject(ctx, obj) {
  ctx.save();
  const rot = obj.rotation || 0;
  if (rot && obj.x !== undefined && obj.w !== undefined) {
    const cx = obj.x + obj.w / 2, cy = obj.y + obj.h / 2;
    ctx.translate(cx, cy); ctx.rotate(rot); ctx.translate(-cx, -cy);
  }
  switch (obj.type) {
    case 'pen':
    case 'highlighter': {
      const pts = obj.points || [];
      if (pts.length === 0) break;
      ctx.strokeStyle = obj.color || '#ff3b30';
      ctx.globalAlpha = obj.type === 'highlighter' ? 0.35 : 1;
      ctx.lineWidth = obj.width || 3;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (pts.length === 1) {
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath(); ctx.arc(pts[0].x, pts[0].y, (obj.width || 3) / 2, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'rect':
      ctx.strokeStyle = obj.color || '#ff3b30';
      ctx.lineWidth = obj.width || 3;
      if (obj.fill) { ctx.fillStyle = obj.fill; ctx.fillRect(obj.x, obj.y, obj.w, obj.h); }
      ctx.strokeRect(obj.x, obj.y, obj.w, obj.h);
      break;
    case 'ellipse':
      ctx.strokeStyle = obj.color || '#ff3b30';
      ctx.lineWidth = obj.width || 3;
      ctx.beginPath();
      ctx.ellipse(obj.x + obj.w / 2, obj.y + obj.h / 2, Math.abs(obj.w) / 2, Math.abs(obj.h) / 2, 0, 0, Math.PI * 2);
      if (obj.fill) { ctx.fillStyle = obj.fill; ctx.fill(); }
      ctx.stroke();
      break;
    case 'line':
    case 'arrow': {
      ctx.strokeStyle = obj.color || '#ff3b30';
      ctx.fillStyle = obj.color || '#ff3b30';
      ctx.lineWidth = obj.width || 3;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(obj.x1, obj.y1); ctx.lineTo(obj.x2, obj.y2); ctx.stroke();
      if (obj.type === 'arrow') {
        const angle = Math.atan2(obj.y2 - obj.y1, obj.x2 - obj.x1);
        const size = Math.max(10, (obj.width || 3) * 3);
        ctx.beginPath();
        ctx.moveTo(obj.x2, obj.y2);
        ctx.lineTo(obj.x2 - size * Math.cos(angle - Math.PI / 7), obj.y2 - size * Math.sin(angle - Math.PI / 7));
        ctx.lineTo(obj.x2 - size * Math.cos(angle + Math.PI / 7), obj.y2 - size * Math.sin(angle + Math.PI / 7));
        ctx.closePath(); ctx.fill();
      }
      break;
    }
    case 'connector': {
      const a = boardConnectorPoint(obj, 'from'), b = boardConnectorPoint(obj, 'to');
      if (a && b) {
        ctx.strokeStyle = obj.color || '#8a93a3';
        ctx.fillStyle = ctx.strokeStyle;
        ctx.lineWidth = obj.width || 2;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        const angle = Math.atan2(b.y - a.y, b.x - a.x);
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - 9 * Math.cos(angle - Math.PI / 7), b.y - 9 * Math.sin(angle - Math.PI / 7));
        ctx.lineTo(b.x - 9 * Math.cos(angle + Math.PI / 7), b.y - 9 * Math.sin(angle + Math.PI / 7));
        ctx.closePath(); ctx.fill();
      }
      break;
    }
    case 'sticky': {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
      ctx.fillStyle = obj.color || '#ffe066';
      ctx.fillRect(obj.x, obj.y, obj.w, obj.h);
      ctx.restore();
      ctx.fillStyle = '#1a1a1a';
      ctx.font = `${Math.max(12, obj.fontSize || 16)}px system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      boardWrapText(ctx, obj.text || '', obj.x + 10, obj.y + 10, obj.w - 20, (obj.fontSize || 16) * 1.25);
      break;
    }
    case 'text':
      ctx.fillStyle = obj.color || '#e6e6e6';
      ctx.font = `${obj.fontSize || 18}px system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      boardWrapText(ctx, obj.text || '', obj.x, obj.y, obj.w || 300, (obj.fontSize || 18) * 1.3);
      break;
    case 'image': {
      let img = boardImageCache.get(obj.id);
      if (!img) {
        img = new Image();
        img.onload = () => renderBoard();
        img.src = obj.src;
        boardImageCache.set(obj.id, img);
      }
      if (img.complete && img.naturalWidth) ctx.drawImage(img, obj.x, obj.y, obj.w, obj.h);
      else { ctx.strokeStyle = '#555'; ctx.strokeRect(obj.x, obj.y, obj.w, obj.h); }
      break;
    }
  }
  ctx.restore();
}
function boardWrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = String(text).split(/\s+/);
  let line = '', cy = y;
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width > maxWidth && line) { ctx.fillText(line, x, cy); line = word; cy += lineHeight; }
    else line = test;
  }
  if (line) ctx.fillText(line, x, cy);
}
function boardHandleRects(obj) {
  const bb = boardBBox(obj);
  const s = 7 / boardView.zoom;
  return {
    nw: { x: bb.x, y: bb.y }, ne: { x: bb.x + bb.w, y: bb.y },
    sw: { x: bb.x, y: bb.y + bb.h }, se: { x: bb.x + bb.w, y: bb.y + bb.h },
    rotate: { x: bb.x + bb.w / 2, y: bb.y - 28 / boardView.zoom },
    size: s, bb,
  };
}
function boardDrawHandles(ctx, obj) {
  const h = boardHandleRects(obj);
  ctx.save();
  ctx.fillStyle = '#4dabf7'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1 / boardView.zoom;
  for (const key of ['nw', 'ne', 'sw', 'se']) {
    const p = h[key];
    ctx.beginPath(); ctx.rect(p.x - h.size / 2, p.y - h.size / 2, h.size, h.size); ctx.fill(); ctx.stroke();
  }
  ctx.beginPath(); ctx.moveTo(h.bb.x + h.bb.w / 2, h.bb.y); ctx.lineTo(h.rotate.x, h.rotate.y); ctx.strokeStyle = '#4dabf7'; ctx.stroke();
  ctx.beginPath(); ctx.arc(h.rotate.x, h.rotate.y, h.size / 1.4, 0, Math.PI * 2); ctx.fillStyle = '#4dabf7'; ctx.fill(); ctx.stroke();
  ctx.restore();
}
function boardHandleAt(obj, worldPt) {
  const h = boardHandleRects(obj);
  const tol = h.size * 1.4;
  for (const key of ['nw', 'ne', 'sw', 'se', 'rotate']) { if (boardDist(worldPt, h[key]) < tol) return key; }
  return null;
}

// ---------------------------------------------------------------
// Ephemeral presence — cursors, selections, live in-progress strokes,
// presence roster and Present-mode viewport following. Entirely local
// (never touches boardDoc); see BoardSync.sendPresence / the dispatcher
// below (boardHandlePresence, wired to incoming 'board-presence' messages
// in the main data-channel switch).
// ---------------------------------------------------------------
function boardEnsurePresenceStrip() {
  if (!boardPresenceStrip) { boardPresenceStrip = document.createElement('div'); boardPresenceStrip.id = 'board-presence-strip'; boardCanvasWrap.appendChild(boardPresenceStrip); }
  return boardPresenceStrip;
}
function boardRenderPresenceStrip() {
  const strip = boardEnsurePresenceStrip();
  strip.innerHTML = '';
  for (const [pid, p] of boardPresence) {
    if (!p.joined) continue;
    const chip = document.createElement('div');
    chip.className = 'board-presence-chip';
    chip.style.background = p.color || boardColorForPeer(pid);
    chip.title = p.name || 'Peer';
    chip.textContent = (p.name || '?').trim().slice(0, 1).toUpperCase();
    strip.appendChild(chip);
  }
}
function boardRenderCursors() {
  const seen = new Set();
  for (const [pid, p] of boardPresence) {
    if (!p.cursor) continue;
    seen.add(pid);
    let el = boardCursorEls.get(pid);
    if (!el) {
      el = document.createElement('div');
      el.className = 'board-cursor';
      el.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 2l6 18 3-8 8-3z"/></svg><span class="board-cursor-label"></span>';
      boardCursorsLayer.appendChild(el);
      boardCursorEls.set(pid, el);
    }
    const color = p.color || boardColorForPeer(pid);
    el.querySelector('svg').style.fill = color;
    el.querySelector('.board-cursor-label').textContent = p.name || 'Peer';
    el.querySelector('.board-cursor-label').style.background = color;
    const sp = boardWorldToScreen(p.cursor.x, p.cursor.y);
    el.style.transform = `translate(${sp.x}px, ${sp.y}px)`;
  }
  for (const [pid, el] of boardCursorEls) { if (!seen.has(pid)) { el.remove(); boardCursorEls.delete(pid); } }
}
function boardStopFollowing() { boardFollowing = null; boardPresentBanner.classList.add('hidden'); }
function boardHandlePresence(fromId, msg) {
  let p = boardPresence.get(fromId);
  if (!p) { p = { name: 'Peer', color: boardColorForPeer(fromId) }; boardPresence.set(fromId, p); }
  switch (msg.type) {
    case 'join':
      p.joined = true; p.name = msg.name || p.name;
      boardRenderPresenceStrip();
      break;
    case 'leave':
      p.joined = false; p.cursor = null; p.selection = [];
      boardCursorEls.get(fromId)?.remove(); boardCursorEls.delete(fromId);
      boardRemoteLiveStrokes.delete(fromId);
      boardRenderPresenceStrip();
      if (boardFollowing === fromId) boardStopFollowing();
      renderBoard();
      break;
    case 'cursor':
      p.cursor = { x: msg.x, y: msg.y };
      if (boardIsOpen) boardRenderCursors();
      break;
    case 'selection':
      p.selection = msg.ids || [];
      if (boardIsOpen) renderBoard();
      break;
    case 'stroke-live':
      boardRemoteLiveStrokes.set(fromId, { type: msg.strokeType, color: msg.color, width: msg.width, points: msg.points });
      if (boardIsOpen) renderBoard();
      break;
    case 'stroke-end':
      boardRemoteLiveStrokes.delete(fromId);
      if (boardIsOpen) renderBoard();
      break;
    case 'present-start':
      p.presenting = true; p.name = msg.name || p.name;
      boardFollowing = fromId;
      boardPresentText.textContent = `Following ${p.name}'s view`;
      boardPresentBanner.classList.remove('hidden');
      break;
    case 'present-stop':
      p.presenting = false;
      if (boardFollowing === fromId) boardStopFollowing();
      break;
    case 'viewport':
      if (boardFollowing === fromId) boardSetView(msg.panX, msg.panY, msg.zoom);
      break;
  }
}
function boardHandlePeerGone(id) {
  boardPresence.delete(id);
  boardCursorEls.get(id)?.remove(); boardCursorEls.delete(id);
  boardRemoteLiveStrokes.delete(id);
  if (boardFollowing === id) boardStopFollowing();
  boardRenderPresenceStrip();
  if (boardIsOpen) renderBoard();
}

// ---------------------------------------------------------------
// Pointer input — dispatched per active tool. A second simultaneous
// pointer always means pinch-zoom, regardless of tool.
// ---------------------------------------------------------------
function boardSetTool(tool) {
  if (boardDrag && boardDrag.mode === 'connector-pick') boardDrag = null;
  boardTool = tool;
  selectedIds.clear();
  boardToolbar.querySelectorAll('.board-tool-btn[data-tool]').forEach((btn) => btn.classList.toggle('active', btn.dataset.tool === tool));
  boardCanvas.style.cursor = tool === 'select' ? 'default' : (tool === 'eraser' ? 'cell' : 'crosshair');
  renderBoard();
}
boardToolbar.querySelectorAll('.board-tool-btn[data-tool]').forEach((btn) => { btn.onclick = () => boardSetTool(btn.dataset.tool); });
boardColorInput.oninput = () => { boardColor = boardColorInput.value; };
boardWidthInput.oninput = () => { boardWidth = Number(boardWidthInput.value) || 3; };

let boardCursorBroadcastTimer = null;
function boardThrottledCursor(worldPt) {
  if (boardCursorBroadcastTimer) return;
  boardCursorBroadcastTimer = setTimeout(() => { boardCursorBroadcastTimer = null; }, 45);
  BoardSync.sendPresence({ type: 'cursor', x: worldPt.x, y: worldPt.y });
}
function boardBroadcastSelection() { BoardSync.sendPresence({ type: 'selection', ids: [...selectedIds] }); }

boardCanvas.addEventListener('pointerdown', (e) => {
  boardActivePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { boardCanvas.setPointerCapture(e.pointerId); } catch {}
  if (boardActivePointers.size >= 2) { boardDrag = null; return; } // pinch takes over
  const world = boardPointFromEvent(e);

  if (e.button === 1 || (e.button === 0 && e.altKey)) {
    boardDrag = { mode: 'pan', startScreen: { x: e.clientX, y: e.clientY }, startPan: { x: boardView.panX, y: boardView.panY } };
    return;
  }

  switch (boardTool) {
    case 'select': {
      if (selectedIds.size === 1) {
        const obj = boardObjects.get([...selectedIds][0]);
        if (obj && boardIsResizable(obj.type)) {
          const handle = boardHandleAt(obj, world);
          if (handle) { boardDrag = { mode: handle === 'rotate' ? 'rotate' : 'resize', handle, id: obj.id, start: world, orig: { ...obj } }; return; }
        }
      }
      const hit = boardHitTest(world);
      if (hit) {
        if (!e.shiftKey && !selectedIds.has(hit.id)) selectedIds.clear();
        selectedIds.add(hit.id);
        boardDrag = { mode: 'move', start: world, origins: [...selectedIds].map((id) => ({ id, obj: { ...boardObjects.get(id) } })) };
      } else {
        if (!e.shiftKey) selectedIds.clear();
        boardDrag = { mode: 'marquee', start: world, cur: world };
      }
      boardBroadcastSelection();
      renderBoard();
      break;
    }
    case 'pen':
    case 'highlighter':
      boardDrag = { mode: 'draw', points: [world] };
      break;
    case 'eraser':
      boardDrag = { mode: 'erase', erased: new Set() };
      boardEraseAt(world, boardDrag.erased);
      break;
    case 'rect': case 'ellipse': case 'line': case 'arrow':
      boardDrag = { mode: 'shape', shape: boardTool, start: world, cur: world };
      break;
    case 'text':
      boardCreateTextAt(world, 'text');
      boardSetTool('select');
      break;
    case 'sticky':
      boardCreateTextAt(world, 'sticky');
      boardSetTool('select');
      break;
    case 'connector': {
      const hit = boardHitTest(world);
      if (!boardDrag || boardDrag.mode !== 'connector-pick') {
        boardDrag = { mode: 'connector-pick', fromId: hit ? hit.id : null, fromPoint: hit ? null : world };
      } else {
        const { fromId, fromPoint } = boardDrag;
        boardDrag = null;
        boardSetObject(genBoardId(), { type: 'connector', fromId, fromPoint, toId: hit ? hit.id : null, toPoint: hit ? null : world, color: boardColor, width: Math.max(2, boardWidth - 1), z: boardNextZ() });
        boardSetTool('select');
      }
      break;
    }
  }
});

boardCanvas.addEventListener('pointermove', (e) => {
  if (boardActivePointers.has(e.pointerId)) boardActivePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (boardActivePointers.size >= 2) { boardHandlePinch(); return; }
  const world = boardPointFromEvent(e);
  if (boardIsOpen) boardThrottledCursor(world);
  if (!boardDrag) return;

  switch (boardDrag.mode) {
    case 'pan':
      boardSetView(boardDrag.startPan.x + (e.clientX - boardDrag.startScreen.x), boardDrag.startPan.y + (e.clientY - boardDrag.startScreen.y), boardView.zoom, { broadcast: true });
      break;
    case 'move': {
      const dx = world.x - boardDrag.start.x, dy = world.y - boardDrag.start.y;
      boardDoc.transact(() => { for (const { id, obj } of boardDrag.origins) boardObjects.set(id, boardTranslateObject(obj, dx, dy)); }, 'local');
      renderBoard();
      break;
    }
    case 'resize':
      boardApplyResize(world);
      break;
    case 'rotate': {
      const c = boardBBoxCenter(boardBBox(boardDrag.orig));
      boardSetObject(boardDrag.id, { ...boardObjects.get(boardDrag.id), rotation: Math.atan2(world.y - c.y, world.x - c.x) + Math.PI / 2 });
      break;
    }
    case 'marquee':
      boardDrag.cur = world;
      renderBoard();
      break;
    case 'draw': {
      const last = boardDrag.points[boardDrag.points.length - 1];
      if (!last || boardDist(last, world) > 2 / boardView.zoom) boardDrag.points.push(world);
      BoardSync.sendPresence({ type: 'stroke-live', strokeType: boardTool, color: boardColor, width: boardWidth, points: boardDrag.points });
      boardDrag.draft = { type: boardTool, points: boardDrag.points, color: boardColor, width: boardWidth };
      renderBoard();
      break;
    }
    case 'erase':
      boardEraseAt(world, boardDrag.erased);
      break;
    case 'shape':
      boardDrag.cur = world;
      boardDrag.draft = boardShapeFromDrag(boardDrag.shape, boardDrag.start, world);
      renderBoard();
      break;
  }
});

function boardEndDrag(e) {
  if (e && boardActivePointers.has(e.pointerId)) boardActivePointers.delete(e.pointerId);
  if (boardActivePointers.size >= 1) return; // another finger is still down
  if (!boardDrag || boardDrag.mode === 'connector-pick') return; // waiting on the second click, not a drag to finish
  const mode = boardDrag.mode;
  if (mode === 'draw') {
    BoardSync.sendPresence({ type: 'stroke-end' });
    if (boardDrag.points.length > 0) boardSetObject(genBoardId(), { type: boardTool, points: boardDrag.points, color: boardColor, width: boardWidth, z: boardNextZ() });
  } else if (mode === 'shape') {
    const obj = boardShapeFromDrag(boardDrag.shape, boardDrag.start, boardDrag.cur || boardDrag.start);
    const bigEnough = Math.abs(obj.w ?? (obj.x2 - obj.x1)) > 2 / boardView.zoom || Math.abs(obj.h ?? (obj.y2 - obj.y1)) > 2 / boardView.zoom;
    if (bigEnough) boardSetObject(genBoardId(), { ...obj, color: boardColor, width: boardWidth, z: boardNextZ() });
  } else if (mode === 'marquee') {
    const x1 = Math.min(boardDrag.start.x, boardDrag.cur.x), x2 = Math.max(boardDrag.start.x, boardDrag.cur.x);
    const y1 = Math.min(boardDrag.start.y, boardDrag.cur.y), y2 = Math.max(boardDrag.start.y, boardDrag.cur.y);
    for (const obj of boardObjList()) {
      const bb = boardBBox(obj);
      if (bb.x >= x1 && bb.y >= y1 && bb.x + bb.w <= x2 && bb.y + bb.h <= y2) selectedIds.add(obj.id);
    }
    boardBroadcastSelection();
  }
  boardDrag = null;
  renderBoard();
}
boardCanvas.addEventListener('pointerup', boardEndDrag);
boardCanvas.addEventListener('pointercancel', boardEndDrag);
boardCanvas.addEventListener('pointerleave', (e) => { if (boardDrag && boardDrag.mode !== 'connector-pick') boardEndDrag(e); });

function boardHandlePinch() {
  const pts = [...boardActivePointers.values()];
  if (pts.length < 2) return;
  const [a, b] = pts;
  const dist = Math.hypot(a.x - b.x, a.y - b.y);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if (!boardDrag || boardDrag.mode !== 'pinch') {
    boardDrag = { mode: 'pinch', startDist: dist, startZoom: boardView.zoom, startMid: mid, startPan: { x: boardView.panX, y: boardView.panY } };
    return;
  }
  const rect = boardCanvas.getBoundingClientRect();
  const zoom = boardDrag.startZoom * (dist / (boardDrag.startDist || dist));
  const midLocal = { x: boardDrag.startMid.x - rect.left, y: boardDrag.startMid.y - rect.top };
  const before = { x: (midLocal.x - boardDrag.startPan.x) / boardDrag.startZoom, y: (midLocal.y - boardDrag.startPan.y) / boardDrag.startZoom };
  boardSetView(midLocal.x - before.x * zoom + (mid.x - boardDrag.startMid.x), midLocal.y - before.y * zoom + (mid.y - boardDrag.startMid.y), zoom, { broadcast: true });
}

function boardApplyResize(world) {
  const { id, handle, orig, start } = boardDrag;
  const dx = world.x - start.x, dy = world.y - start.y;
  let { x, y, w, h } = orig;
  if (handle.includes('w')) { x = orig.x + dx; w = orig.w - dx; }
  if (handle.includes('e')) w = orig.w + dx;
  if (handle.includes('n')) { y = orig.y + dy; h = orig.h - dy; }
  if (handle.includes('s')) h = orig.h + dy;
  boardSetObject(id, { ...boardObjects.get(id), x, y, w: Math.max(10, w), h: Math.max(10, h) });
}
function boardShapeFromDrag(shape, start, end) {
  if (shape === 'line' || shape === 'arrow') return { type: shape, x1: start.x, y1: start.y, x2: end.x, y2: end.y };
  return { type: shape, x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.abs(end.x - start.x), h: Math.abs(end.y - start.y) };
}
function boardDrawMarquee() {
  if (!boardCtx || !boardDrag || !boardDrag.cur) return;
  const ctx = boardCtx, dpr = window.devicePixelRatio || 1;
  const a = boardWorldToScreen(boardDrag.start.x, boardDrag.start.y), b = boardWorldToScreen(boardDrag.cur.x, boardDrag.cur.y);
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.strokeStyle = '#4dabf7'; ctx.fillStyle = 'rgba(77,171,247,0.12)'; ctx.lineWidth = 1;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
  ctx.restore();
}
function boardEraseAt(world, erasedSet) {
  const hit = boardHitTest(world);
  if (hit && !erasedSet.has(hit.id)) { erasedSet.add(hit.id); boardDeleteObjects([hit.id]); renderBoard(); }
}

// Plain wheel pans; ctrl/pinch-modified wheel zooms — trackpad pinch already
// reports as a ctrl-modified wheel event in every major browser, matching
// how Figma/Miro read the same gesture.
boardCanvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (boardFollowing) return;
  if (e.ctrlKey || e.metaKey) {
    const rect = boardCanvas.getBoundingClientRect();
    boardZoomBy(Math.exp(-e.deltaY * 0.01), { x: e.clientX - rect.left, y: e.clientY - rect.top });
  } else {
    boardSetView(boardView.panX - e.deltaX, boardView.panY - e.deltaY, boardView.zoom, { broadcast: true });
  }
}, { passive: false });

// ---------------------------------------------------------------
// Text / sticky editing — canvas can't take text input directly, so an
// absolutely-positioned <textarea> is overlaid at the object's on-screen
// position while editing, then removed once committed.
// ---------------------------------------------------------------
function boardCreateTextAt(world, kind) {
  const id = genBoardId();
  const obj = kind === 'sticky'
    ? { type: 'sticky', x: world.x - 80, y: world.y - 60, w: 160, h: 120, text: '', color: STICKY_COLORS[Math.floor(Math.random() * STICKY_COLORS.length)], fontSize: 16, z: boardNextZ() }
    : { type: 'text', x: world.x, y: world.y - 12, w: 300, text: '', color: boardColor, fontSize: 18, z: boardNextZ() };
  boardSetObject(id, obj);
  selectedIds.clear(); selectedIds.add(id);
  boardOpenTextEditor(id);
}
function boardOpenTextEditor(id) {
  const obj = boardObjects.get(id);
  if (!obj) return;
  const bb = boardBBox(obj);
  const topLeft = boardWorldToScreen(bb.x, bb.y);
  boardTextEditor.style.left = topLeft.x + 'px';
  boardTextEditor.style.top = topLeft.y + 'px';
  boardTextEditor.style.width = Math.max(60, bb.w * boardView.zoom) + 'px';
  boardTextEditor.style.height = Math.max(30, bb.h * boardView.zoom) + 'px';
  boardTextEditor.style.fontSize = ((obj.fontSize || 16) * boardView.zoom) + 'px';
  boardTextEditor.style.color = obj.type === 'sticky' ? '#1a1a1a' : (obj.color || '#e6e6e6');
  boardTextEditor.value = obj.text || '';
  boardTextEditor.dataset.id = id;
  boardTextEditor.classList.remove('hidden');
  boardTextEditor.focus();
  boardTextEditor.select();
}
boardTextEditor.addEventListener('input', () => {
  const id = boardTextEditor.dataset.id;
  const obj = boardObjects.get(id);
  if (obj) boardSetObject(id, { ...obj, text: boardTextEditor.value });
});
function boardCloseTextEditor() {
  const id = boardTextEditor.dataset.id;
  boardTextEditor.classList.add('hidden');
  if (!id) return;
  const obj = boardObjects.get(id);
  if (obj && obj.type === 'text' && !obj.text.trim()) boardDeleteObjects([id]);
  boardTextEditor.dataset.id = '';
  renderBoard();
}
boardTextEditor.addEventListener('blur', boardCloseTextEditor);
boardTextEditor.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.target.blur(); e.stopPropagation(); });
boardCanvas.addEventListener('dblclick', (e) => {
  const hit = boardHitTest(boardPointFromEvent(e));
  if (hit && (hit.type === 'text' || hit.type === 'sticky')) { selectedIds.clear(); selectedIds.add(hit.id); boardOpenTextEditor(hit.id); }
});

// ---------------------------------------------------------------
// Image insertion — downscaled client-side before it ever reaches boardDoc,
// so a phone photo doesn't blow up the synced document size.
// ---------------------------------------------------------------
boardImageBtn.onclick = () => boardImageInput.click();
boardImageInput.onchange = () => {
  const file = boardImageInput.files && boardImageInput.files[0];
  boardImageInput.value = '';
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const MAX = 1400;
      let { naturalWidth: iw, naturalHeight: ih } = img;
      let src = reader.result;
      if (iw > MAX || ih > MAX) {
        const scale = MAX / Math.max(iw, ih);
        const c = document.createElement('canvas');
        c.width = iw * scale; c.height = ih * scale;
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        src = c.toDataURL('image/jpeg', 0.85);
        iw = c.width; ih = c.height;
      }
      const rect = boardCanvas.getBoundingClientRect();
      const center = boardScreenToWorld(rect.width / 2, rect.height / 2);
      const dispW = Math.min(360, iw), dispH = dispW * (ih / iw);
      boardSetObject(genBoardId(), { type: 'image', x: center.x - dispW / 2, y: center.y - dispH / 2, w: dispW, h: dispH, src, z: boardNextZ() });
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
};

// ---------------------------------------------------------------
// Copy / paste / duplicate / delete / undo-redo
// ---------------------------------------------------------------
function boardDeleteSelection() { boardDeleteObjects([...selectedIds]); boardBroadcastSelection(); renderBoard(); }
function boardCopySelection() { boardClipboard = [...selectedIds].map((id) => ({ ...boardObjects.get(id) })).filter(Boolean); }
function boardPasteClipboard(offset = 24) {
  if (boardClipboard.length === 0) return;
  const idMap = new Map();
  for (const obj of boardClipboard) idMap.set(obj.id, genBoardId());
  boardDoc.transact(() => {
    selectedIds.clear();
    for (const obj of boardClipboard) {
      const clone = boardTranslateObject({ ...obj }, offset, offset);
      if (clone.type === 'connector') { clone.fromId = idMap.get(clone.fromId) || clone.fromId; clone.toId = idMap.get(clone.toId) || clone.toId; }
      clone.z = boardNextZ();
      const newId = idMap.get(obj.id);
      boardObjects.set(newId, clone);
      selectedIds.add(newId);
    }
  }, 'local');
  boardBroadcastSelection();
  renderBoard();
}
function boardDuplicateSelection() { boardCopySelection(); boardPasteClipboard(24); }

function boardUpdateUndoRedoButtons() {
  boardUndoBtn.disabled = boardUndoManager.undoStack.length === 0;
  boardRedoBtn.disabled = boardUndoManager.redoStack.length === 0;
}
boardUndoManager.on('stack-item-added', boardUpdateUndoRedoButtons);
boardUndoManager.on('stack-item-popped', boardUpdateUndoRedoButtons);
boardUndoBtn.onclick = () => { boardUndoManager.undo(); renderBoard(); };
boardRedoBtn.onclick = () => { boardUndoManager.redo(); renderBoard(); };
boardDeleteBtn.onclick = boardDeleteSelection;

function boardIsEditingText() { return document.activeElement === boardTextEditor || document.activeElement === codePadTextarea; }
window.addEventListener('keydown', (e) => {
  if (!boardIsOpen || boardIsEditingText()) return;
  const meta = e.ctrlKey || e.metaKey;
  if (meta && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? boardRedoBtn.onclick() : boardUndoBtn.onclick(); }
  else if (meta && e.key.toLowerCase() === 'y') { e.preventDefault(); boardRedoBtn.onclick(); }
  else if (meta && e.key.toLowerCase() === 'c') boardCopySelection();
  else if (meta && e.key.toLowerCase() === 'v') boardPasteClipboard();
  else if (meta && e.key.toLowerCase() === 'd') { e.preventDefault(); boardDuplicateSelection(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { if (selectedIds.size) { e.preventDefault(); boardDeleteSelection(); } }
  else if (e.key === 'Escape') { selectedIds.clear(); if (boardDrag && boardDrag.mode === 'connector-pick') boardDrag = null; boardBroadcastSelection(); renderBoard(); }
  else if (/^[vphetsrolac]$/i.test(e.key)) {
    const map = { v: 'select', p: 'pen', h: 'highlighter', e: 'eraser', t: 'text', s: 'sticky', r: 'rect', o: 'ellipse', l: 'line', a: 'arrow', c: 'connector' };
    boardSetTool(map[e.key.toLowerCase()]);
  }
});

// ---------------------------------------------------------------
// Toolbar: zoom controls, grid/background, present mode, AI menu
// ---------------------------------------------------------------
boardZoomInBtn.onclick = () => boardZoomBy(1.2);
boardZoomOutBtn.onclick = () => boardZoomBy(1 / 1.2);
boardFitBtn.onclick = () => boardFitToContent();

boardMoreBtn.onclick = () => { boardMoreMenu.classList.toggle('hidden'); boardAiMenu.classList.add('hidden'); };
boardAiBtn.onclick = () => { boardAiMenu.classList.toggle('hidden'); boardMoreMenu.classList.add('hidden'); };
document.addEventListener('click', (e) => {
  if (!boardMoreMenu.contains(e.target) && !boardMoreBtn.contains(e.target)) boardMoreMenu.classList.add('hidden');
  if (!boardAiMenu.contains(e.target) && !boardAiBtn.contains(e.target)) boardAiMenu.classList.add('hidden');
});

function boardRefreshMetaUI() {
  boardGridCheck.textContent = boardMeta.get('grid') !== false ? '✓' : '';
  const bg = boardMeta.get('background') || 'dark';
  boardBgSwatches.querySelectorAll('.board-bg-swatch').forEach((el) => el.classList.toggle('active', el.dataset.bg === bg));
}
boardMeta.observe(() => { boardRefreshMetaUI(); if (boardIsOpen) renderBoard(); });
boardGridToggle.onclick = () => boardDoc.transact(() => boardMeta.set('grid', boardMeta.get('grid') === false), 'local');
boardBgSwatches.querySelectorAll('.board-bg-swatch').forEach((el) => { el.onclick = () => boardDoc.transact(() => boardMeta.set('background', el.dataset.bg), 'local'); });

boardPresentBtn.onclick = () => {
  boardPresenting = !boardPresenting;
  boardPresentBtn.classList.toggle('active', boardPresenting);
  boardMoreMenu.classList.add('hidden');
  if (boardPresenting) {
    BoardSync.sendPresence({ type: 'present-start', name: myName });
    BoardSync.sendPresence({ type: 'viewport', panX: boardView.panX, panY: boardView.panY, zoom: boardView.zoom });
    addSystemMessage('You started presenting the board — everyone else now follows your view.');
  } else {
    BoardSync.sendPresence({ type: 'present-stop' });
    addSystemMessage('You stopped presenting the board.');
  }
};
boardStopFollowBtn.onclick = boardStopFollowing;

// AI button — UI-only placeholder for now; runBoardAI() is the intended
// integration point for a future LLM call (diagram generation, board
// summarization, sticky-note clustering, task extraction).
boardAiMenu.querySelectorAll('[data-ai]').forEach((btn) => { btn.onclick = () => { runBoardAI(btn.dataset.ai); boardAiMenu.classList.add('hidden'); }; });
function runBoardAI(action) {
  const labels = { diagram: 'Generate diagram', summarize: 'Summarize board', group: 'Group sticky notes', tasks: 'Convert to tasks' };
  addSystemMessage(`"${labels[action] || action}" needs an LLM connected to work — coming soon.`);
}

// ---------------------------------------------------------------
// Panel open/close — wired from setPadTab('board') / leaving it, below.
// ---------------------------------------------------------------
function openBoardView() {
  boardIsOpen = true;
  resizeBoardCanvas();
  boardRefreshMetaUI();
  BoardSync.sendPresence({ type: 'join', name: myName });
  boardPresence.set(myId, { name: myName, color: boardColorForPeer(myId), joined: true });
  boardRenderPresenceStrip();
  boardUpdateUndoRedoButtons();
  renderBoard();
}
function closeBoardView() {
  boardIsOpen = false;
  BoardSync.sendPresence({ type: 'leave' });
  if (boardPresenting) { boardPresenting = false; boardPresentBtn.classList.remove('active'); BoardSync.sendPresence({ type: 'present-stop' }); }
  boardStopFollowing();
  selectedIds.clear();
}

// ---- Code / Board tab switching ----
let padActiveTab = 'code';
function setPadTab(tab) {
  const leavingBoard = padActiveTab === 'board' && tab !== 'board';
  padActiveTab = tab;
  padTabCodeBtn.classList.toggle('active', tab === 'code');
  padTabBoardBtn.classList.toggle('active', tab === 'board');
  codePadTextarea.classList.toggle('hidden', tab !== 'code');
  boardPanel.classList.toggle('hidden', tab !== 'board');
  padCopyBtn.classList.toggle('hidden', tab !== 'code'); // nothing sensible to "copy" from the board
  boardMaximizeBtn.classList.toggle('hidden', tab !== 'board');
  padClearBtn.title = tab === 'code' ? 'Clear text (for everyone)' : 'Clear board (for everyone)';
  if (tab === 'code') {
    codePadTextarea.focus();
  } else {
    openBoardView();
  }
  if (leavingBoard) closeBoardView();
}
padTabCodeBtn.onclick = () => setPadTab('code');
padTabBoardBtn.onclick = () => setPadTab('board');

boardMaximizeBtn.onclick = () => {
  codePadPanel.classList.toggle('maximized');
  setBtnIcon(boardMaximizeBtn, codePadPanel.classList.contains('maximized') ? 'minimize' : 'maximize');
  resizeBoardCanvas();
};

padBtn.onclick = () => {
  const showing = !codePadPanel.classList.contains('hidden');
  if (showing) {
    codePadPanel.classList.add('hidden');
    if (padActiveTab === 'board') closeBoardView();
  } else {
    codePadPanel.classList.remove('hidden');
    setPadTab(padActiveTab);
  }
};
padCloseBtn.onclick = () => {
  codePadPanel.classList.add('hidden');
  if (padActiveTab === 'board') closeBoardView();
};
padCopyBtn.onclick = async () => {
  const ok = await copyToClipboard(codePadTextarea.value);
  flashButton(padCopyBtn, svgIcon(ok ? 'check' : 'x'));
};
padClearBtn.onclick = () => {
  if (padActiveTab === 'board') {
    if (boardObjects.size === 0) return;
    boardDeleteObjects([...boardObjects.keys()]);
    renderBoard();
    return;
  }
  if (!padYText.length) return;
  padDoc.transact(() => { padYText.delete(0, padYText.length); }, 'local');
};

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
backupBtn.onclick = runBackup;
if (memoryWarningBackupBtn) memoryWarningBackupBtn.onclick = runBackup;
if (memoryWarningDismissBtn) {
  memoryWarningDismissBtn.onclick = () => {
    memoryWarningDismissed = true;
    hideMemoryWarning();
  };
}

async function runBackup() {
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
}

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
    restoreChatLog();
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
