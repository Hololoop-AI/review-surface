/* global EventSource, Notification, document, location, window, clearOfBoxes, freePlace, stepOutOffset, queuedNoteId, cleanQueuedNote, mergeQueuedNotes, sameQueuedNote */
// clearOfBoxes, freePlace and stepOutOffset come from src/window-geometry.js, and queuedNoteId,
// cleanQueuedNote, mergeQueuedNotes and sameQueuedNote from src/queued-notes.js: the server serves
// both ahead of this script (chromeClientPrelude in server.js).

const sessionDataElement = document.getElementById("review-surface-session");
const sessionData = JSON.parse(sessionDataElement?.textContent || "{}");
const key = String(sessionData.key || "");
const filePath = String(sessionData.file || "");
const queueStorageKey = "review-surface:queued:" + key;
// Review-chrome state that must survive a browser refresh. Keyed per session so one review's
// triage can never leak into another artifact's.
const warningSelectionStorageKey = "review-surface:warning-selection:" + key;
// Unsent annotation-card text lives only in the sandboxed iframe, so a full page reload would
// destroy it unless the chrome persists what the SDK reports. Keyed per session like the queue,
// so a draft can never reappear over a different artifact.
const reviewStateStorageKey = "review-surface:review-state:" + key;
// Drafts Review Surface could not replay. The text outlives the draft that carried it, so the user can
// still read and copy it after the anchor it was written against is gone for good.
const retiredDraftStorageKey = "review-surface:retired-drafts:" + key;
/** @type {any[]} */
const retiredDraftNodes = [];
/** @type {Set<HTMLElement>} */
const unsentBubbles = new Set();
/** @type {Map<HTMLElement, { unsent: any }>} */
const unsentEntries = new Map();
const internalQueueKeyField = "_reviewSurfaceQueueKey";
const initialChat = Array.isArray(sessionData.initialChat) ? sessionData.initialChat : [];
const MODE_TOGGLE_HOTKEY_KEY = String(sessionData.modeToggleHotkeyKey || "").toLowerCase();
const attachmentMaxBytes = Number(sessionData.attachmentMaxBytes) || 0;
const attachmentMaxCount = Number(sessionData.attachmentMaxCount) || 4;
// Threaded from the server's single accepted-image list. An unwired list falls
// back to the same defaults as the SDK's acceptedImageTypes, so a composer chip
// and an annotation-card chip show a picture for the same types.
const CHAT_ATTACHMENT_MIME = new Set(
  (Array.isArray(sessionData.attachmentAcceptedMime) && sessionData.attachmentAcceptedMime.length
    ? sessionData.attachmentAcceptedMime
    : ["image/png", "image/jpeg", "image/webp"]
  ).map(String),
);
// Any file may be attached (driver, round 23); the image list above only decides which chips get
// a picture.
// A file glyph for a chip whose file has no picture to show.
const FILE_CHIP_ICON =
  '<span class="chat-attachment-file" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg></span>';
// The chrome is the only path from the sandboxed (opaque-origin) artifact iframe to
// the loopback server, so it is the sole place a same-origin confused-deputy can be
// mediated: the frame's postMessage source check proves a message came from the
// artifact frame but NOT that a user gesture (paste/drop/pick) drove it, so hostile
// artifact script could otherwise drive unbounded uploads. Bound both the rate and
// the cumulative bytes per chrome session here; the server keeps a bounded disk
// quota as the durable backstop.
const UPLOAD_RATE_WINDOW_MS = 60_000;
const UPLOAD_RATE_MAX = 30;
const UPLOAD_SESSION_BYTE_QUOTA = 256 * 1024 * 1024; // 256 MiB per chrome session
// The rate and cumulative-byte guards bound uploads over time, but not how many run
// AT ONCE: each accepted message starts fetch() immediately, so a hostile artifact
// could post ~30 large bodies in one tick and hold hundreds of MiB of structured
// clones + server body buffers concurrently before the cumulative quota trips (D8).
// Cap the number in flight; the over-cap ones are refused with a retry hint (like the
// rate guard) and a freed slot admits the next.
const UPLOAD_MAX_IN_FLIGHT = 4;
const uploadTimestamps = [];
let uploadedBytesTotal = 0;
let uploadsInFlight = 0;

function formatByteLimit(bytes) {
  if (bytes >= 1024 * 1024) return Math.round(bytes / (1024 * 1024)) + " MB";
  if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
  return bytes + " bytes";
}

// Turn the server's atomic-reject detail (C4) into one human line naming the cap
// that was hit, so the user knows what to fix. Nothing was delivered - the queue is
// preserved - so the wording is about correcting, not about a partial send.
function describeAttachmentRejection(rejected, caps) {
  const reasons = new Set(rejected.map((ref) => ref && ref.reason));
  const parts = [];
  if (reasons.has("prompt-bytes-exceeded") && caps && caps.maxPromptBytes) {
    parts.push("files exceed the " + formatByteLimit(caps.maxPromptBytes) + " per-prompt limit");
  }
  if (reasons.has("too-many") && caps && caps.maxPerPrompt) {
    parts.push("more than " + caps.maxPerPrompt + " files on one prompt");
  }
  if (reasons.has("too-many-in-request")) {
    parts.push("too many files queued at once");
  }
  if (reasons.has("malformed")) {
    parts.push("a file attachment was malformed");
  }
  if (reasons.has("not-found")) {
    parts.push("a file is no longer available");
  }
  const detail = parts.length ? parts.join("; ") : "some attachments could not be delivered";
  return "Not sent — " + detail + ". Remove or fix the file, then send again.";
}

function isModeToggleHotkeyEvent(event) {
  if (event.shiftKey || event.altKey) return false;
  return Boolean(event.metaKey || event.ctrlKey) && String(event.key || "").toLowerCase() === MODE_TOGGLE_HOTKEY_KEY;
}

// iOS zooms in on a focused text field whose font is under 16 px and does not zoom back out;
// `maximum-scale=1` stops that, and iOS still lets the reader pinch-zoom. Elsewhere (Android) it
// would block pinch zoom, so only iOS gets it.
function keepIosFromZoomingOnFocus() {
  const nav = typeof navigator === "object" && navigator ? navigator : null;
  if (!nav) return;
  const ios =
    /iPhone|iPad|iPod/.test(String(nav.userAgent || "")) ||
    (nav.platform === "MacIntel" && Number(nav.maxTouchPoints) > 1);
  if (!ios || typeof document.querySelector !== "function") return;
  const meta = document.querySelector('meta[name="viewport"]');
  const content = String(meta?.getAttribute?.("content") || "");
  if (!meta || /maximum-scale\s*=/.test(content)) return;
  meta.setAttribute("content", content ? content + ", maximum-scale=1" : "width=device-width, maximum-scale=1");
}
keepIosFromZoomingOnFocus();

const frame = /** @type {HTMLIFrameElement} */ (document.getElementById("artifact"));
const panelScroll = /** @type {HTMLDivElement} */ (document.getElementById("panelScroll"));
const annotationPills = /** @type {HTMLDivElement} */ (document.getElementById("annotationPills"));
// The queue in the footer: how many notes are queued for this page's agent, a one-click Send, and
// a drop-up to check them. Declared up here because render() keeps it in step with the queue.
const queueDock = /** @type {HTMLDivElement} */ (document.getElementById("queueDock"));
const queueOpen = /** @type {HTMLButtonElement} */ (document.getElementById("queueOpen"));
const queueCount = /** @type {HTMLSpanElement} */ (document.getElementById("queueCount"));
const queueSend = /** @type {HTMLButtonElement} */ (document.getElementById("queueSend"));
const queueMenu = /** @type {HTMLDivElement} */ (document.getElementById("queueMenu"));
const queueList = /** @type {HTMLDivElement} */ (document.getElementById("queueList"));
const queueMenuSend = /** @type {HTMLButtonElement} */ (document.getElementById("queueMenuSend"));
// Whether the page was last told a footer panel (This page, Queued) is open: see syncFooterPanel.
let footerPanelPosted = false;
// Whether the page was last told a pinned window is open (syncFooterPanel).
let pinnedWindowsPosted = false;
// Set once the threads footer has been wired, so render() can ask it to re-show itself.
let footerReady = false;
const chatLog = /** @type {HTMLDivElement} */ (document.getElementById("chatLog"));
const chatComposer = /** @type {HTMLDivElement} */ (document.getElementById("chatComposer"));
const chatInput = /** @type {HTMLTextAreaElement} */ (document.getElementById("chatInput"));
const chatAttachments = /** @type {HTMLDivElement} */ (document.getElementById("chatAttachments"));
const chatAttachButton = /** @type {HTMLButtonElement} */ (document.getElementById("chatAttach"));
const chatAttachInput = /** @type {HTMLInputElement} */ (document.getElementById("chatAttachInput"));
const chatAttachmentNotice = /** @type {HTMLSpanElement} */ (document.getElementById("chatAttachmentNotice"));
const panel = /** @type {HTMLElement} */ (document.getElementById("panel"));
const panelHead = /** @type {HTMLDivElement} */ (document.getElementById("panelHead"));
const panelSummary = /** @type {HTMLSpanElement} */ (document.getElementById("panelSummary"));
const panelToggle = /** @type {HTMLButtonElement} */ (document.getElementById("panelToggle"));
const panelScrim = /** @type {HTMLDivElement} */ (document.getElementById("panelScrim"));
const sendButton = /** @type {HTMLButtonElement} */ (document.getElementById("send"));
const sendAndEndButton = /** @type {HTMLButtonElement} */ (document.getElementById("sendAndEnd"));
const annotationSwitch = /** @type {HTMLButtonElement} */ (document.getElementById("annotation"));
const hostBell = /** @type {HTMLButtonElement} */ (document.getElementById("hostBell"));
const hostBellCount = /** @type {HTMLSpanElement} */ (document.getElementById("hostBellCount"));
const hostReportButton = /** @type {HTMLButtonElement} */ (document.getElementById("hostReport"));
const reportBanner = /** @type {HTMLDivElement} */ (document.getElementById("reportBanner"));
const reportBannerText = /** @type {HTMLSpanElement} */ (document.getElementById("reportBannerText"));
const moreWrap = /** @type {HTMLDivElement} */ (document.getElementById("moreWrap"));
const moreButton = /** @type {HTMLButtonElement} */ (document.getElementById("moreButton"));
const moreMenu = /** @type {HTMLDivElement} */ (document.getElementById("moreMenu"));
const reloadArtifactButton = /** @type {HTMLButtonElement} */ (document.getElementById("reloadArtifact"));
const exportArtifactButton = /** @type {HTMLButtonElement} */ (document.getElementById("exportArtifact"));
const shareArtifactButton = /** @type {HTMLButtonElement} */ (document.getElementById("shareArtifact"));
const shareDialog = /** @type {HTMLDivElement} */ (document.getElementById("shareDialog"));
const shareForm = /** @type {HTMLFormElement} */ (document.getElementById("shareForm"));
const shareCloseButton = /** @type {HTMLButtonElement} */ (document.getElementById("shareClose"));
const shareCancelButton = /** @type {HTMLButtonElement} */ (document.getElementById("shareCancel"));
const sharePublishButton = /** @type {HTMLButtonElement} */ (document.getElementById("sharePublish"));
const sharePasswordInput = /** @type {HTMLInputElement} */ (document.getElementById("sharePassword"));
const shareStatus = /** @type {HTMLDivElement} */ (document.getElementById("shareStatus"));
const shareResult = /** @type {HTMLDivElement} */ (document.getElementById("shareResult"));
const shareUrlInput = /** @type {HTMLInputElement} */ (document.getElementById("shareUrl"));
const shareUpdateKeyInput = /** @type {HTMLInputElement} */ (document.getElementById("shareUpdateKey"));
const copyShareUrlButton = /** @type {HTMLButtonElement} */ (document.getElementById("copyShareUrl"));
const copyUpdateKeyButton = /** @type {HTMLButtonElement} */ (document.getElementById("copyUpdateKey"));
const endButton = /** @type {HTMLButtonElement} */ (document.getElementById("end"));
const copyPathButton = /** @type {HTMLButtonElement} */ (document.getElementById("copyPath"));
const copyHint = /** @type {HTMLSpanElement} */ (document.getElementById("copyHint"));
const copyHintText = /** @type {HTMLSpanElement} */ (document.getElementById("copyHintText"));
const presenceBanner = /** @type {HTMLDivElement} */ (document.getElementById("presenceBanner"));
const handoffBanner = /** @type {HTMLDivElement} */ (document.getElementById("handoffBanner"));
const handoffTakeoverButton = /** @type {HTMLButtonElement} */ (document.getElementById("handoffTakeover"));
const outdatedBanner = /** @type {HTMLDivElement} */ (document.getElementById("outdatedBanner"));
const outdatedText = /** @type {HTMLSpanElement} */ (document.getElementById("outdatedText"));
const outdatedReloadButton = /** @type {HTMLButtonElement} */ (document.getElementById("outdatedReload"));
const outdatedDismissButton = /** @type {HTMLButtonElement} */ (document.getElementById("outdatedDismiss"));
const endedOverlay = /** @type {HTMLDivElement} */ (document.getElementById("endedOverlay"));
const layoutGateOverlay = /** @type {HTMLDivElement} */ (document.getElementById("layoutGateOverlay"));
const layoutGateTitle = /** @type {HTMLDivElement} */ (document.getElementById("layoutGateTitle"));
const layoutGateCopy = /** @type {HTMLParagraphElement} */ (document.getElementById("layoutGateCopy"));
const layoutGateAction = /** @type {HTMLButtonElement} */ (document.getElementById("layoutGateAction"));
const warningsWrap = /** @type {HTMLDivElement} */ (document.getElementById("warningsWrap"));
const warningsButton = /** @type {HTMLButtonElement} */ (document.getElementById("warningsButton"));
const warningsCount = /** @type {HTMLSpanElement} */ (document.getElementById("warningsCount"));
const warningsDrawer = /** @type {HTMLDivElement} */ (document.getElementById("warningsDrawer"));
const warningsSummary = /** @type {HTMLParagraphElement} */ (document.getElementById("warningsSummary"));
const warningsSelectAll = /** @type {HTMLInputElement} */ (document.getElementById("warningsSelectAll"));
const warningsSelected = /** @type {HTMLSpanElement} */ (document.getElementById("warningsSelected"));
const warningsList = /** @type {HTMLDivElement} */ (document.getElementById("warningsList"));
const warningsQueueButton = /** @type {HTMLButtonElement} */ (document.getElementById("warningsQueueButton"));
const sendHint = /** @type {HTMLDivElement} */ (document.getElementById("sendHint"));
const whiteboardOverlay = /** @type {HTMLDivElement} */ (document.getElementById("whiteboardOverlay"));
const whiteboardFrame = /** @type {HTMLIFrameElement} */ (document.getElementById("whiteboardFrame"));
const whiteboardCloseButton = /** @type {HTMLButtonElement} */ (document.getElementById("whiteboardClose"));
const whiteboardError = /** @type {HTMLDivElement} */ (document.getElementById("whiteboardError"));
// A host page (the host's own live page, such as Cadre's fleet) loads straight from its address:
// no artifact load handshake, so no artifact source to drive one.
const artifactSrc = sessionData.hostUrl
  ? ""
  : frame.dataset.artifactSrc || frame.getAttribute?.("data-artifact-src") || frame.src || "";

const queued = loadQueuedPrompts();
const noteIdField = "_reviewSurfaceNoteId";
const queueBaseStorageKey = queueStorageKey + ":base";
const QUEUE_PUSH_DELAY_MS = 300;
const QUEUE_RETRY_DELAY_MS = 5000;
let queueBase = loadQueueBase();
/** @type {ReturnType<typeof setTimeout> | undefined} */
let queuePushTimer;
let queueSyncing = false;
/** @type {"" | "push" | "pull"} */
let queueSyncAgain = "";
let annotation = true;
let ended = false;
let agentPresence = "waiting";
let pendingSnapshot = "";
const layoutGateEnabled = sessionData.layoutGateEnabled !== false;
const configuredLayoutGateMaxHoldMs = Number(sessionData.layoutGateMaxHoldMs);
const layoutGateMaxHoldMs =
  Number.isFinite(configuredLayoutGateMaxHoldMs) && configuredLayoutGateMaxHoldMs > 0
    ? Math.min(configuredLayoutGateMaxHoldMs, 60_000)
    : 12_000;
let chromeOutdatedReason = "";
let chromeOutdatedGeneration = 0;
let outdatedReloadInFlight = false;
/** @type {{ selector: string, revision: number } | null} */
let unrestorableDraftMiss = null;
let retiredDrafts = loadRetiredDrafts();
let layoutGateVisible = false;
let layoutGateArmed = false;
let layoutGateManuallyBypassed = !layoutGateEnabled;
let layoutGateFailureActive = false;
// A failure only the user can retire. The artifact-load card clears itself once a load succeeds;
// the server-replacement card must not, because the page is still running the pre-upgrade client
// against the replacement server and nothing else would tell the user that.
let layoutGateFailureSticky = false;
let layoutGateCycle = 0;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let layoutGateTimer;
// The warning inbox is server-owned review state. The chrome renders it and posts triage
// actions; it never decides on its own that a warning went away.
let layoutWarnings = Array.isArray(sessionData.initialLayoutWarnings) ? sessionData.initialLayoutWarnings : [];
const selectedWarningIds = new Set(loadJsonState(warningSelectionStorageKey, []));
let warningsDrawerOpen = false;
let endAfterSubmit = false;
let workingBubble = null;
let submitQueuedPromise = null;
let submitQueuedAgain = false;
let lastScroll = { x: 0, y: 0 };
// In-iframe review context (an open annotation card's unsent text, surface-owned question
// answers). The sandbox means the chrome cannot read it back after a reload, so the SDK reports
// it as it changes and the chrome replays it once the new document is up. It is persisted per
// session so a full page reload replays it too.
let lastReviewState = loadJsonState(reviewStateStorageKey, null);
if (lastReviewState && typeof lastReviewState !== "object") lastReviewState = null;
const ARTIFACT_SILENCE_PROBE_MS = 8000;
const ARTIFACT_LOAD_BEGIN_RETRY_DELAYS_MS = [100, 300];
// Backoff for retrying a whole begin-load attempt after its in-call retries ran out. The
// in-call retries span 400ms, which only covers a slow response - not the multi-second window
// where the server is being replaced (a version-driven restart, or another `review-surface <file>`
// invocation restarting the shared server). Without these the chrome abandons the artifact for
// good: the frame is never navigated, `artifact_revision` never advances, and the page sits on
// the layout gate and then on an empty frame with nothing to click.
const ARTIFACT_LOAD_RECOVERY_DELAYS_MS = [1000, 3000, 8000, 20000];
// How long a chrome told to reload after a server restart keeps probing /health before giving
// up, and how long it waits for an outage to appear at all before treating a healthy answer as
// "the server never went away".
const CHROME_RESTART_SETTLE_MS = 5000;
const CHROME_RESTART_WAIT_MS = 60000;
// Probe fast while the replacement is expected to bind, then back off: a server that never comes
// back would otherwise spend the whole wait filling the network log with refused connections.
const CHROME_RESTART_PROBE_MS = 100;
const CHROME_RESTART_SLOW_PROBE_MS = 500;
// A probe must always settle, so the control that is waiting on it always comes back.
const HEALTH_PROBE_TIMEOUT_MS = 4000;
const HEALTH_NO_ANSWER_TITLE = "Review Surface did not answer.";
const HEALTH_NO_ANSWER_COPY =
  "Review Surface did not answer the check, so this page cannot tell whether it is running. Try again in a moment.";
let artifactLoadToken = "";
let artifactLoadRevision = Number(sessionData.initialArtifactRevision) || 0;
let artifactLoadRequestSequence = Number(sessionData.initialArtifactLoadSequence) || 0;
let chromeLoadToken = String(sessionData.chromeLoadToken || "");
artifactLoadToken = String(sessionData.initialArtifactLoadToken || "");
let artifactSpokeToken = "";
let artifactMessageSequence = 0;
let layoutDiagnosticSequence = 0;
let artifactLoadRecoveryAttempt = 0;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let artifactLoadRecoveryTimer;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let artifactSilenceTimer;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let copyHintTimer;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let sendHintTimer;

function artifactFrameSrcForLoad(load) {
  const separator = artifactSrc.includes("?") ? "&" : "?";
  return (
    artifactSrc +
    separator +
    "artifact_revision=" +
    encodeURIComponent(load.revision) +
    "&artifact_load_token=" +
    encodeURIComponent(load.token)
  );
}

function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char],
  );
}

function loadJsonState(storageKey, fallback) {
  try {
    const raw = sessionStorage.getItem(storageKey);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function saveJsonState(storageKey, value) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(value));
    return true;
  } catch {
    // The in-memory state still works if browser storage is unavailable.
    return false;
  }
}

// A queued prompt is authored by the untrusted artifact iframe, so its attachment
// refs are validated at the single boundary every prompt crosses before it is
// persisted or rendered. Anything that is not a well-formed `{id}` object is
// dropped: the queue is written to sessionStorage BEFORE it renders, so one bad
// entry would throw out of render(), stay on disk, and throw again on every
// reload - wedging the tab permanently instead of failing once. The card's own
// flow only ever produces `{id, name}`, so a malformed entry is fabricated and
// there is no user image to preserve. The server re-validates independently.
// Each surviving ref is PROJECTED onto a fresh primitives-only object rather than
// kept by reference: postMessage delivers a structured clone, which faithfully
// preserves BigInt values and cycles that `JSON.stringify` then refuses. Passing
// the artifact's own object through would carry that junk into sessionStorage and
// the POST body, where the throw makes the queue unsendable - the same wedge as a
// poisoned entry, just one step later.
// The projection lives in src/queued-notes.js (`cleanQueuedNote`), shared with the server, which
// cleans every note it stores the same way.
function sanitizeQueuedPrompt(prompt) {
  return cleanQueuedNote(prompt);
}

function loadQueuedPrompts() {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(queueStorageKey) || "[]");
    // Also sanitize on restore: a tab poisoned before this guard existed still has
    // the bad prompt on disk and would otherwise stay wedged after an upgrade.
    return Array.isArray(parsed) ? parsed.map(sanitizeQueuedPrompt).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function saveQueueLocally() {
  try {
    if (queued.length) {
      sessionStorage.setItem(queueStorageKey, JSON.stringify(queued));
    } else {
      sessionStorage.removeItem(queueStorageKey);
    }
  } catch {
    // The in-memory queue still works if browser storage is unavailable.
  }
}

function persistQueuedPrompts() {
  for (const prompt of queued) ensureNoteId(prompt);
  saveQueueLocally();
  scheduleQueuePush();
}

// The queued notes also live on the server (GET/PUT /api/<key>/queue, src/queue-store.js), so they
// outlive this tab - a closed or evicted tab, a cleared cache - and show on every device that opens
// the page; sessionStorage is this tab's instant copy across a reload. `queueBase` is the list this
// tab and the server last agreed on: a write names its revision, and when another tab or device
// wrote first the server refuses it with its own list, which `mergeQueuedNotes`
// (src/queued-notes.js) folds this tab's changes into before writing again.

/** Give a note the id that tells it apart across tabs and devices, once. @param {any} prompt */
function ensureNoteId(prompt) {
  if (prompt && typeof prompt === "object" && !queuedNoteId(prompt)) {
    prompt[noteIdField] = "q" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
}

/** @param {any} value @returns {value is { items: any[], revision: number }} */
function isQueueList(value) {
  return Boolean(value) && Array.isArray(value.items) && Number.isInteger(value.revision);
}

/** @returns {{ items: any[], revision: number, json: string } | null} */
function loadQueueBase() {
  const base = loadJsonState(queueBaseStorageKey, null);
  return isQueueList(base) ? { ...base, json: JSON.stringify(base.items) } : null;
}

/** @param {any[]} items a list no one else holds @param {number} revision */
function setQueueBase(items, revision) {
  queueBase = { items, revision, json: JSON.stringify(items) };
  saveJsonState(queueBaseStorageKey, { items, revision });
}

function scheduleQueuePush(delay = QUEUE_PUSH_DELAY_MS) {
  clearTimeout(queuePushTimer);
  queuePushTimer = setTimeout(() => void syncQueue(), delay);
}

/**
 * Put this tab's changes on the server, after taking in any the server has that this tab has not
 * seen. One sync runs at a time; a sync asked for during it runs when it ends. A sync that fails
 * for a passing reason (offline, the server restarting) tries again later and when the stream
 * reconnects; one the server refuses for good (403, 404, 413) stops. Meanwhile the notes are
 * still in this tab.
 * @param {{ pull?: boolean }} [options] pull: read the server's list first even if nothing changed here
 */
async function syncQueue({ pull = false } = {}) {
  if (queueSyncing) {
    queueSyncAgain = queueSyncAgain === "pull" || pull ? "pull" : "push";
    return;
  }
  queueSyncing = true;
  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (pull || !queueBase) {
        const response = await fetch("/api/" + key + "/queue");
        if (!response?.ok) {
          if (!response || response.status >= 500) scheduleQueuePush(QUEUE_RETRY_DELAY_MS);
          return;
        }
        const remote = await response.json().catch(() => null);
        if (!isQueueList(remote)) return;
        takeRemoteQueue(remote.items, remote.revision);
        pull = false;
      }
      const base = /** @type {{ items: any[], revision: number, json: string }} */ (queueBase);
      const json = JSON.stringify(queued);
      if (json === base.json) return;
      const response = await fetch("/api/" + key + "/queue", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ items: queued, base_revision: base.revision }),
      });
      if (response?.status === 409) {
        const remote = await response.json().catch(() => null);
        if (isQueueList(remote)) takeRemoteQueue(remote.items, remote.revision);
        else pull = true;
        continue;
      }
      if (!response?.ok) {
        if (!response || response.status >= 500) scheduleQueuePush(QUEUE_RETRY_DELAY_MS);
        return;
      }
      const saved = await response.json().catch(() => null);
      if (Number.isInteger(saved?.revision)) setQueueBase(JSON.parse(json), saved.revision);
      return;
    }
    // other devices kept writing first: try again shortly rather than give up
    scheduleQueuePush(QUEUE_RETRY_DELAY_MS);
  } catch {
    scheduleQueuePush(QUEUE_RETRY_DELAY_MS);
  } finally {
    queueSyncing = false;
    const again = queueSyncAgain;
    queueSyncAgain = "";
    if (again) void syncQueue({ pull: again === "pull" });
  }
}

/**
 * Fold the server's list into this tab's: this tab's notes keep their objects (an open note editor
 * holds one), taking the server's text where only the server changed it.
 * @param {any[]} remoteItems @param {number} revision
 */
function takeRemoteQueue(remoteItems, revision) {
  for (const prompt of queued) ensureNoteId(prompt);
  const remote = remoteItems.map(cleanQueuedNote).filter(Boolean);
  const merged = mergeQueuedNotes(queueBase ? queueBase.items : [], queued, remote);
  const ours = new Map(queued.map((prompt) => [queuedNoteId(prompt), prompt]));
  let changed = merged.length !== queued.length;
  const next = merged.map((note, index) => {
    const mine = ours.get(queuedNoteId(note));
    if (mine && mine !== note && JSON.stringify(mine) !== JSON.stringify(note)) {
      for (const field of Object.keys(mine)) delete mine[field];
      Object.assign(mine, note);
      changed = true;
    }
    const kept = mine || note;
    if (kept !== queued[index]) changed = true;
    return kept;
  });
  setQueueBase(JSON.parse(JSON.stringify(remote)), revision);
  if (!changed) return;
  queued.splice(0, queued.length, ...next);
  saveQueueLocally();
  // a note open in the Queued list's editor keeps its box and what is typed in it
  render(Boolean(queueList.querySelector?.(".queue-item-input")));
}

function promptTargetLabel(prompt) {
  if (prompt?.target?.type === "table-cell") {
    const semantic = [prompt.target.rowLabel, prompt.target.columnLabel].filter(Boolean).join(" → ");
    if (semantic) return semantic;
  }
  return String(prompt?.selector || "");
}

/** @param {boolean} [keepRows] leave the Queued window's rows as they are */
function render(keepRows = false) {
  annotationPills.innerHTML = queued
    .map((prompt, index) => {
      const targetLabel = promptTargetLabel(prompt);
      const showLocator = targetLabel && prompt.selector && targetLabel !== prompt.selector;
      return (
        '<div class="pill-wrap"><div class="pill"><span class="pill-preview">' +
        escapeHtml(prompt.prompt || (attachmentCount(prompt) ? attachmentOnlyLabel(prompt) : "")) +
        "</span>" +
        pillAttachmentsHtml(prompt) +
        '<button class="pill-close" type="button" aria-label="Remove queued prompt" data-index="' +
        index +
        '"><svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true" focusable="false"><path d="M1 1L9 9M9 1L1 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div><div class="pill-tooltip">' +
        (targetLabel
          ? '<div class="tooltip-label">Target</div><div class="pill-tooltip-target">' +
            escapeHtml(targetLabel) +
            "</div>"
          : "") +
        (showLocator
          ? '<div class="tooltip-label">Locator</div><div class="pill-tooltip-target">' +
            escapeHtml(prompt.selector) +
            "</div>"
          : "") +
        '<div class="tooltip-label">Prompt</div><div class="pill-tooltip-prompt">' +
        escapeHtml(prompt.prompt) +
        "</div></div></div>"
      );
    })
    .join("");

  for (const button of annotationPills.querySelectorAll(".pill-close")) {
    const closeButton = /** @type {HTMLButtonElement} */ (button);
    closeButton.addEventListener("click", (event) => removeQueuedPrompt(Number(closeButton.dataset.index), event));
  }
  updateSendState();
  scrollPanelToBottom();
  renderSheetSummary();
  if (!keepRows) renderQueueDock();
  postAnnotationMarkers();
}

// The page draws a marker on each element a queued note is about (artifact-sdk.js setNoteMarkers).
// A note written in the chat, or on the whole page, has no element to sit on.
// Posted only when the markers change, and to a freshly loaded page only when there are any.
let lastMarkersJson = "[]";
// Threads started on the page are markers where they were started (artifact-sdk.js
// setThreadMarkers); a click on one opens it there.
let lastThreadMarkersJson = "[]";
/** @param {boolean} [freshPage] */
function postThreadMarkers(freshPage = false) {
  const markers = threads
    // a thread on the whole page has no place to mark: like an annotation on the page body, it is
    // found in the Threads list and the footer (driver, round 16)
    .filter(
      (thread) =>
        threadHere(thread) &&
        thread.status !== "ended" &&
        !thread.archived &&
        thread.anchor?.selector &&
        !wholePageSelector(thread.anchor.selector),
    )
    .map((thread) => ({
      key: thread.key,
      selector: thread.anchor.selector,
      // the words it was started on: a page rewritten in a later round can put other content at
      // the same selector, and the marker must not land there (driver, round 46)
      text: String(thread.anchor.text || ""),
      // the opening message, which the marker previews (driver, 10 Dec 2026)
      preview: String(thread.title || "").replace(/^Thread:\s*/, ""),
    }));
  const json = JSON.stringify(markers);
  const unchanged = freshPage ? !markers.length : json === lastThreadMarkersJson;
  lastThreadMarkersJson = json;
  if (!unchanged) postToFrame({ type: "review-surface:threadMarkers", markers });
}

/** @param {boolean} [freshPage] the artifact just (re)loaded and has drawn none yet */
function postAnnotationMarkers(freshPage = false) {
  const markers = queued
    .map((prompt, index) => ({
      index,
      selector: String(prompt.selector || ""),
      text: String(prompt.prompt || ""),
      tag: prompt.tag,
      target: prompt.target?.type === "text-range" ? prompt.target : undefined,
    }))
    // the page as a whole ("html", "body", "html > body") has no element to mark (driver, round 26)
    .filter((m) => m.selector && !wholePageSelector(m.selector) && m.tag !== "message")
    .map(({ index, selector, text, target }) =>
      target ? { index, selector, text, target } : { index, selector, text },
    );
  const json = JSON.stringify(markers);
  const unchanged = freshPage ? !markers.length : json === lastMarkersJson;
  lastMarkersJson = json;
  if (!unchanged) postToFrame({ type: "review-surface:annotationMarkers", markers });
}

/**
 * A marker's Edit in the page: open that note for editing in the chrome's own editor, where the
 * page's preview was. The page is untrusted, so it can only ask; the text is changed in the
 * chrome, by the reader. The note is the one at `index`, and only while it still reads `was`: a
 * stale ask opens nothing, and so does one that does not say where.
 * @param {number} index
 * @param {string} was
 * @param {{ left?: unknown, top?: unknown } | null} rect
 */
function editQueuedFromPage(index, was, rect) {
  if (ended) return;
  const note = /** @type {any} */ (queued[index]);
  if (!note?.selector || note.tag === "message" || String(note.prompt || "") !== was) return;
  const left = Number(rect?.left);
  const top = Number(rect?.top);
  if (!rect || !Number.isFinite(left) || !Number.isFinite(top)) return;
  openNoteEditor(note, left, top);
}

// The in-place editor for a queued note, opened from its marker's preview. It is the chrome's own
// element laid over the page frame where the preview was, so the reader edits the note right
// there while the untrusted page never touches its text. Enter saves, Shift+Enter is a new line,
// Escape cancels the edit (the note stays as it was), a click anywhere else saves; emptied, a
// note with no image goes.
/** @type {HTMLDivElement | null} */
let noteEditor = null;
/** @type {((save: boolean) => void) | null} */
let finishNoteEditor = null;
function noteEditorOpen() {
  return Boolean(noteEditor && !noteEditor.hidden);
}
// A touch screen (a phone, a tablet): Enter in a text box there is a new line, and the box's
// buttons queue and send. Desktops keep Enter to queue or send.
function isTouchScreen() {
  return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)")?.matches === true;
}

/** Whether a keydown in a note or chat box submits it: Enter, but never on a touch screen. */
function enterSubmits(event) {
  return event.key === "Enter" && !event.shiftKey && !event.isComposing && !isTouchScreen();
}

/** @param {boolean} save */
function closeNoteEditor(save) {
  if (finishNoteEditor) finishNoteEditor(save);
}
/**
 * @param {any} prompt
 * @param {number} left the preview's left, in the page frame
 * @param {number} top the preview's top, in the page frame
 */
function openNoteEditor(prompt, left, top) {
  const was = String(prompt.prompt || "");
  closeFooterPanels();
  outlineInPage(prompt);
  // its marker is highlighted while it is edited, as an open thread's is
  postToFrame({ type: "review-surface:activeNote", selector: String(prompt.selector || "") });
  if (!noteEditor) {
    noteEditor = document.createElement("div");
    noteEditor.className = "note-editor";
    noteEditor.setAttribute("role", "dialog");
    noteEditor.setAttribute("aria-label", "Edit this queued note");
    document.body.appendChild(noteEditor);
  }
  const box = document.createElement("textarea");
  box.className = "note-editor-input";
  box.rows = 3;
  box.value = was;
  box.setAttribute("aria-label", "Edit this queued note");
  const hint = document.createElement("div");
  hint.className = "note-editor-hint";
  hint.textContent = "Enter to save · Shift+Enter for a new line · Esc to cancel";
  // a touch screen's Enter is a new line; the box saves when a tap lands outside it
  hint.hidden = isTouchScreen();
  noteEditor.replaceChildren(box, hint);
  const area = frame.getBoundingClientRect?.() || {
    left: 0,
    top: 0,
    width: window.innerWidth,
    height: window.innerHeight,
  };
  // The page only hints where: the editor is always kept inside the visible part of the page
  // frame, never offscreen and never over the bar above it.
  const viewW = window.innerWidth || area.width || 320;
  const visible = visibleChromeArea();
  const viewH = visible.bottom || area.height || 480;
  const width = Math.min(300, viewW - 24);
  const height = 120;
  const minTop = Math.max(12, area.top, visible.top + 12);
  const maxTop = Math.max(minTop, Math.min(area.top + area.height, viewH) - height - 12);
  const minLeft = Math.max(12, area.left);
  const maxLeft = Math.max(minLeft, Math.min(area.left + area.width, viewW) - width - 12);
  let at = {
    left: Math.min(maxLeft, Math.max(minLeft, area.left + left)),
    top: Math.min(maxTop, Math.max(minTop, area.top + top)),
  };
  // never over an open thread's window (driver, round 16: text panels never cover one another)
  const pops = openChatWindows()
    .map((win) => win.el.getBoundingClientRect())
    .filter((r) => r && r.width > 0);
  if (pops.length)
    at = clearOfBoxes(at, width, height, pops, {
      left: minLeft,
      top: minTop,
      right: maxLeft + width,
      bottom: maxTop + height,
    });
  noteEditor.style.left = Math.round(at.left) + "px";
  noteEditor.style.top = Math.round(at.top) + "px";
  noteEditor.hidden = false;
  postChromeBoxes();
  finishNoteEditor = (save) => {
    finishNoteEditor = null;
    postToFrame({ type: "review-surface:activeNote", selector: "" });
    if (noteEditor) noteEditor.hidden = true;
    postChromeBoxes();
    outlineInPage(null);
    // focus goes back to the page rather than nowhere
    frame.focus?.();
    const at = queued.indexOf(prompt);
    const next = box.value.trim();
    // a box left as it was opened changes nothing: the note keeps the text it has now, which
    // another device may have written meanwhile
    if (save && !ended && next !== was.trim()) {
      const kept = Boolean(next || attachmentCount(prompt));
      if (kept) prompt.prompt = next;
      // another device removed or sent it while it was open here: the edit brings it back
      if (kept && at === -1) queued.push(prompt);
      else if (!kept && at !== -1) queued.splice(at, 1);
      persistQueuedPrompts();
    }
    render();
    syncFooterPanel();
  };
  box.addEventListener("keydown", (key) => {
    if (enterSubmits(key)) {
      key.preventDefault();
      closeNoteEditor(true);
    } else if (key.key === "Escape") {
      key.preventDefault();
      key.stopPropagation();
      closeNoteEditor(false);
    }
  });
  syncFooterPanel();
  fitToText(box, 220);
  // It was placed for a 120px editor; a long note grows the box to 220px, and near the bottom of
  // the page that ran under the footer's bar until the page was scrolled (driver, 4 Dec 2026). As
  // it grows, it moves up so its whole height stays above the bar.
  const keepAbove = () => {
    const editor = noteEditor;
    if (!editor || editor.hidden) return;
    const grown = editor.offsetHeight || height;
    const limit = Math.min(area.top + area.height, viewH) - grown - 12;
    const top = parseFloat(editor.style.top) || 0;
    if (top > limit) editor.style.top = Math.round(Math.max(minTop, limit)) + "px";
  };
  box.addEventListener("input", keepAbove);
  keepAbove();
  box.focus();
  box.setSelectionRange?.(box.value.length, box.value.length);
}
document.addEventListener("mousedown", (event) => {
  if (!noteEditorOpen() || noteEditor?.contains(/** @type {Node} */ (event.target))) return;
  closeNoteEditor(true);
});

function renderQueueDock() {
  if (!queueDock) return;
  const count = queued.length;
  // a note just removed keeps the list open while its Undo is offered
  const holding = removedNotes.length > 0 && !ended;
  queueDock.hidden = (count === 0 && !holding) || ended;
  queueCount.textContent = String(count);
  queueSend.disabled = ended || count === 0;
  queueMenuSend.disabled = queueSend.disabled;
  queueSend.setAttribute("aria-label", `Send ${count} queued ${count === 1 ? "note" : "notes"} to this page's agent`);
  const rows = queued.map((prompt, index) => {
    const row = document.createElement("div");
    row.className = "queue-item";
    const text = document.createElement("span");
    text.className = "queue-item-text";
    text.textContent = prompt.prompt || (attachmentCount(prompt) ? attachmentOnlyLabel(prompt) : "");
    // What the note is on, in the page's own words when the annotation carried them.
    const target = prompt.tag !== "message" && prompt.text ? prompt.text : promptTargetLabel(prompt);
    if (target) {
      const on = document.createElement("span");
      on.className = "queue-item-target";
      on.textContent = target;
      row.appendChild(on);
    }
    row.appendChild(text);
    // Clicking what the note says, or what it is on, shows that element on the page.
    // An annotation with no element (on the whole page, or queued from a thread) lights the page's
    // edges instead, faintly: "no element attached" (driver, rounds 17 and 18).
    if (prompt.tag !== "message") {
      row.classList.add("can-reveal");
      if (prompt.selector && !wholePageSelector(prompt.selector)) row.title = "Show it on the page";
      row.onclick = (event) => {
        if (/** @type {Element | null} */ (event?.target)?.closest?.("button, textarea")) return;
        // a note being edited never sends the page scrolling: a click that lands on its row
        // (a press of Edit whose button moved, a browser that retargets it) stays in the editor
        if (rowHasEditor(row)) return;
        setMenuOpen(queueOpen, queueMenu, false);
        // an annotation on the whole page has no element to scroll to: the page's edges light up
        // briefly instead, and the page stays where it is (driver, round 17)
        if (!prompt.selector || wholePageSelector(prompt.selector)) flashPageEdges();
        else postToFrame({ type: "review-surface:revealElement", selector: prompt.selector });
      };
    }
    if (!ended) {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "queue-item-edit";
      edit.setAttribute("aria-label", "Edit this note");
      edit.title = "Edit";
      edit.innerHTML = QUEUE_ICON_EDIT;
      edit.onclick = (event) => editQueuedPrompt(index, row, text, event);
      // Edit on the note already being edited saves it and closes the editor. The press keeps
      // the focus in the box, so the box's own blur does not close it first and leave the
      // click to land elsewhere (on the row, which would scroll the page to the note)
      edit.addEventListener("mousedown", (event) => {
        if (rowHasEditor(row)) event.preventDefault();
      });
      row.appendChild(edit);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "queue-item-remove";
    remove.setAttribute("aria-label", "Remove this note");
    remove.title = "Remove (you can undo)";
    remove.innerHTML = QUEUE_ICON_REMOVE;
    remove.onclick = (event) => removeQueuedPrompt(index, event);
    row.appendChild(remove);
    return row;
  });
  // each removal keeps its own Undo in its note's place, newest placed first so older ones land
  // before it where they shared a place
  if (holding)
    for (const removed of [...removedNotes].reverse())
      rows.splice(Math.min(removed.index, rows.length), 0, removedRow(removed));
  queueList.replaceChildren(...rows);
  if ((count === 0 && !holding) || ended) setMenuOpen(queueOpen, queueMenu, false);
  if (footerReady) {
    renderThreads();
  }
}

function updateSendState() {
  sendButton.disabled = ended;
  if (sendAndEndButton) sendAndEndButton.disabled = sendButton.disabled;
  if (warningsQueueButton) updateWarningSelectionState();
}

function attachmentCount(prompt) {
  return Array.isArray(prompt.attachments) ? prompt.attachments.length : 0;
}
/** Where a stored attachment is served, under the session it was stored for. */
function attachmentUrl(sessionKey, id) {
  return "/api/" + encodeURIComponent(sessionKey) + "/attachments/" + encodeURIComponent(id);
}
// The server stores an image under its own extension and every other file under another, so the
// id says which attachments have a picture to show.
/** @param {{ id?: string }} attachment */
function isImageAttachment(attachment) {
  return /\.(png|jpg|webp)$/.test(String(attachment?.id || ""));
}
// What a prompt with attachments and no words is called. @param {any} prompt
function attachmentOnlyLabel(prompt) {
  const noun = prompt.attachments.every(isImageAttachment) ? "Image" : "File";
  return noun + (prompt.tag === "message" ? " message" : " annotation");
}

// How many thumbnails the compact pill shows before the rest collapse into a badge.
const PILL_THUMBNAIL_LIMIT = 4;

// Thumbnails for a queued prompt's images, served straight from the same-origin
// attachment endpoint (the ids are already server-vetted at upload time); any other
// file is served only as a download, so it shows the chips' file glyph and its name. The pill
// has room for only a few, but the per-prompt cap is configurable
// (REVIEW_SURFACE_MAX_ATTACHMENTS_PER_PROMPT), so a prompt can legitimately carry more
// than fit: the remainder collapses into a +N badge rather than being dropped from
// the preview, which would make the queue look like it lost the extra files (W-A).
function pillAttachmentsHtml(prompt) {
  const count = attachmentCount(prompt);
  if (!count) return "";
  const hidden = count - PILL_THUMBNAIL_LIMIT;
  return (
    '<span class="pill-attachments">' +
    prompt.attachments
      .slice(0, PILL_THUMBNAIL_LIMIT)
      .map((attachment) => {
        const alt = escapeHtml(attachment.name || "file");
        if (!isImageAttachment(attachment)) {
          return (
            '<span class="pill-attachment pill-attachment-file" title="' +
            alt +
            '">' +
            FILE_CHIP_ICON +
            '<span class="pill-attachment-name">' +
            alt +
            "</span></span>"
          );
        }
        return (
          '<img class="pill-attachment" src="' +
          attachmentUrl(key, attachment.id) +
          '" alt="' +
          alt +
          '" title="' +
          alt +
          '">'
        );
      })
      .join("") +
    (hidden > 0
      ? '<span class="pill-attachment-more" title="' +
        hidden +
        " more file" +
        (hidden === 1 ? "" : "s") +
        '">+' +
        hidden +
        "</span>"
      : "") +
    "</span>"
  );
}

const DEFAULT_SEND_HINT = "Write a message or annotate an element first.";

function showSendHint(message = DEFAULT_SEND_HINT, holdMs = 2600) {
  sendHint.textContent = message;
  sendHint.hidden = false;
  clearTimeout(sendHintTimer);
  sendHintTimer = setTimeout(() => {
    sendHint.hidden = true;
    sendHint.textContent = DEFAULT_SEND_HINT;
  }, holdMs);
  chatInput.focus();
}

function hideSendHint() {
  clearTimeout(sendHintTimer);
  sendHint.hidden = true;
}

function setMenuOpen(button, menu, open) {
  // a resized panel opens at its usual place and size next time (round 46)
  if (!open) resetPanelBox(menu);
  const was = !menu.hidden;
  menu.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  // the Queued panel opens in its own place: windows in the way glide aside, and back (round 52)
  if (footerReady && menu === queueMenu && open !== was) {
    if (open) makeRoomFor(queueMenu);
    else stepBackFrom(queueMenu);
  }
  syncFooterPanel();
  // a hidden window restarts its animations when shown: redraw an Undo's countdown from the time
  // actually left, rather than from the full six seconds
  if (menu === queueMenu && open && removedNotes.length) render();
}

function closeMenus() {
  setMenuOpen(moreButton, moreMenu, false);
}

function toggleMenu(button, menu) {
  const open = menu.hidden;
  closeMenus();
  setMenuOpen(button, menu, open);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the textarea-based fallback below.
  }
  const helper = document.createElement("textarea");
  helper.value = text;
  helper.style.position = "fixed";
  helper.style.opacity = "0";
  document.body.appendChild(helper);
  helper.select();
  document.execCommand("copy");
  helper.remove();
  return true;
}

function addChat(role, text, shouldScroll = true) {
  // The agent's thinking belongs to the chat window, not the sidebar's transcript.
  if (!text || role === "thinking") return;

  const el = document.createElement("div");
  el.className = "bubble " + role;
  el.innerHTML = "<small>" + (role === "agent" ? "Agent" : "You") + "</small><div>" + escapeHtml(text) + "</div>";
  chatLog.appendChild(el);
  if (shouldScroll) scrollElementIntoView(el);
  return el;
}

function syncChat(chat) {
  for (const el of [...chatLog.querySelectorAll(".bubble.user:not(.unsent),.bubble.agent:not(.agent-working)")]) {
    el.remove();
  }

  let lastChatBubble = null;
  for (const item of chat) lastChatBubble = addChat(item.role, item.text, false) || lastChatBubble;
  if (workingBubble) chatLog.appendChild(workingBubble);
  // Handed-back drafts were written at the end of the conversation, and a rebuild re-appends the
  // whole transcript - so without this they end up above it, where the scroll below would leave
  // them off-screen. They are the one thing here the user cannot recover anywhere else.
  for (const bubble of unsentBubbles) chatLog.appendChild(bubble);
  for (const note of retiredDraftNodes) chatLog.appendChild(note);
  const anchor = retiredDraftNodes[retiredDraftNodes.length - 1] || workingBubble || lastChatBubble;
  if (anchor) scrollElementIntoView(anchor);
}

function setAgentPresence(state) {
  agentPresence = state === "listening" || state === "working" || state === "push" ? state : "waiting";
  updateSendState();
  renderSheetSummary();
  if (presenceBanner) presenceBanner.hidden = ended || agentPresence !== "waiting";

  if (agentPresence !== "working") {
    if (workingBubble) workingBubble.remove();
    workingBubble = null;
    return;
  }

  if (!workingBubble) {
    workingBubble = document.createElement("div");
    workingBubble.className = "bubble agent agent-working";
    workingBubble.innerHTML = '<span class="spinner"></span><span>Working...</span>';
    chatLog.appendChild(workingBubble);
  }
  scrollElementIntoView(workingBubble);
}

function setHandoffSuperseded(visible) {
  if (handoffBanner) handoffBanner.hidden = ended || !visible;
}

// The server this page was connected to went away. What is true beyond that depends on why, so
// the shutdown names its reason and each one gets its own line - a page told "Review Surface was updated"
// after a deliberate stop is being told something false. An unnamed reason (SIGTERM, or any
// caller that names none) claims neither.
// Both shutdown events carry the reason the same way, so both render from one rule.
function shutdownEventReason(event) {
  try {
    return String(JSON.parse(event?.data || "{}").reason || "");
  } catch {
    return "";
  }
}

function chromeOutdatedCopy(reason) {
  if (reason === "upgrade") return "Review Surface was updated. This page is running the previous version.";
  if (reason === "local-build") {
    return "Review Surface was restarted to pick up a local build. This page is running the copy the previous server sent.";
  }
  if (reason === "stop") return "Review Surface was stopped. Reload after you start it again.";
  return "The Review Surface server this page was connected to is no longer running. Reloading will work once it is running again.";
}

// Say so where the user can dismiss it, and never reload on their behalf - a forced reload
// interrupts whatever they were reading or writing.
function setChromeOutdated(visible, reason = chromeOutdatedReason) {
  chromeOutdatedReason = String(reason || "");
  chromeOutdatedGeneration += 1;
  if (outdatedText) outdatedText.textContent = chromeOutdatedCopy(chromeOutdatedReason);
  outdatedReloadInFlight = false;
  if (outdatedReloadButton) outdatedReloadButton.disabled = false;
  if (outdatedBanner) outdatedBanner.hidden = ended || !visible;
}

function setReviewState(state) {
  lastReviewState = state;
  // The artifact reported a card, so its anchor exists: whatever miss was recorded is answered.
  if (state?.card) unrestorableDraftMiss = null;
  if (!state || (!state.card && !(Array.isArray(state.fields) && state.fields.length))) {
    try {
      sessionStorage.removeItem(reviewStateStorageKey);
    } catch {
      // The in-memory state still works if browser storage is unavailable.
    }
    return;
  }
  saveJsonState(reviewStateStorageKey, state);
}

function hasUnsentDraft() {
  return Boolean(lastReviewState && lastReviewState.card && String(lastReviewState.card.text || "").trim());
}

// The SDK looked for this draft's anchor in a loaded artifact and did not find it. Retiring a
// draft is itself data loss - the user may still be typing while the agent rewrites the element
// they anchored to - so one miss only records the answer. The draft is retired only when a
// SECOND artifact revision reports the same anchor missing: an element that is merely being
// rewritten comes back, and a report on the revision already recorded is the same answer twice,
// not two answers. Any report for a different draft, or for a draft that is no longer stored,
// leaves the stored text alone.
function discardUnrestorableDraft(selector) {
  if (!selector || !lastReviewState || !lastReviewState.card) return;
  if (String(lastReviewState.card.selector || "") !== selector) return;
  const revision = artifactLoadRevision;
  if (unrestorableDraftMiss?.selector !== selector) {
    unrestorableDraftMiss = { selector, revision };
    return;
  }
  if (unrestorableDraftMiss.revision === revision) return;
  unrestorableDraftMiss = null;
  keepRetiredDraft(String(lastReviewState.card.text || ""));
  setReviewState({ ...lastReviewState, card: null });
}

// Retiring a draft ends Review Surface's ability to replay it, so the text itself is handed back to the
// user before it goes: it is written to the conversation panel verbatim, where it is selectable,
// nothing overwrites what they may already be typing, and no control can discard it by accident.
// It is persisted per session so a reload does not take the last copy with it.
function loadRetiredDrafts() {
  const stored = loadJsonState(retiredDraftStorageKey, []);
  if (!Array.isArray(stored)) return [];
  return stored.filter(
    (entry) =>
      (typeof entry === "string" && entry.trim()) ||
      (entry && typeof entry === "object" && typeof entry.unsent?.prompt === "string"),
  );
}

// No entry already handed back is ever dropped to make room for a new one. When browser storage
// refuses the write, the note says so on the spot instead of an older one quietly disappearing at
// the next page load - the text the user wrote is the thing being protected here.
function keepRetiredDraft(text) {
  if (!text.trim()) return;
  retiredDrafts = [...retiredDrafts, text];
  renderRetiredDraft(text, saveJsonState(retiredDraftStorageKey, retiredDrafts));
}

function renderRetiredDraft(text, stored = true) {
  if (!chatLog) return;
  const el = document.createElement("div");
  el.className = "bubble note";
  el.innerHTML =
    "<small>Unsent annotation</small><div>The element this note was attached to is no longer in the artifact, so Review Surface could not reopen the card. Your text is kept here:</div>" +
    '<div class="note-draft">' +
    escapeHtml(text) +
    "</div>" +
    (stored
      ? ""
      : '<div class="note-warning">This browser refused to store it, so copy it before you reload this page.</div>');
  retiredDraftNodes.push(el);
  chatLog.appendChild(el);
  scrollElementIntoView(el);
  showKeptNotesInPageChat();
}

// With the conversation panel not shown, the notes only the reader holds - a message that did
// not send and a draft handed back - are shown in This page's chat, after its conversation.
/** @param {boolean} [scroll] go to the end to show them: not when redrawing the conversation */
function showKeptNotesInPageChat(scroll = true) {
  // called from the page's stream as well as from any window's redraw: always drawn in This session's
  const win = pageWindow;
  if (win.chat !== pageChatKey) return;
  if (!unsentBubbles.size && !retiredDraftNodes.length) return;
  for (const bubble of unsentBubbles) win.log.appendChild(bubble);
  for (const note of retiredDraftNodes) win.log.appendChild(note);
  // A redraw decides its own scroll: notes kept in this browser (an unsent message, a draft) sit
  // at the end of This session, and going to them on every redraw threw the reader off a new reply
  // they had just been shown from its start - This session only, as threads keep no notes (driver,
  // rounds 46-47: "Still misbehaves on this session; thread chats seem to behave correctly").
  if (scroll) win.log.scrollTop = win.log.scrollHeight;
  else showMoreBelow(win);
}

async function refreshChromeLoadHandoff(requestSequence) {
  const response = await fetch("/api/" + key + "/chrome-loads/begin", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  const data = await response.json().catch(() => ({}));
  const token = String(data?.chrome_load_token || "");
  if (!response.ok || !token) throw new Error("failed to refresh chrome handoff");
  if (requestSequence !== artifactLoadRequestSequence) return false;
  chromeLoadToken = token;
  const revision = Number(data?.artifact_revision);
  const loadToken = String(data?.artifact_load_token || "");
  if (Number.isSafeInteger(revision) && revision >= 0) artifactLoadRevision = revision;
  if (loadToken) artifactLoadToken = loadToken;
  return true;
}

function scrollPanelToBottom() {
  panelScroll.scrollTop = panelScroll.scrollHeight;
}

// ---- Phone-width conversation sheet ----
// Below this width chrome.css turns the conversation panel into a dock the user raises as a
// bottom sheet over the artifact - only for a thread shown inside another page's window; an
// ordinary page has no sheet on a phone (chrome.css hides its panel, and the footer's This page
// chat replaces it). This controller owns intent, accessibility state, gestures,
// visual-viewport measurements, and the dock summary; CSS owns the geometry. The query must match
// the one chrome.css lays the sheet out under.
const MOBILE_SHEET_MEDIA = "(max-width: 860px)";
// How far a drag on the dock must travel before it counts as a gesture rather than a tap.
const SHEET_DRAG_THRESHOLD_PX = 48;
const sheetStorageKey = "review-surface:sheet-open:" + key;

// ---- Desktop conversation panel ----
// Hidden above the phone breakpoint: the page's conversation lives in the footer's "This page"
// tab. A thread shown inside another page's window keeps its panel - it is the whole point there.
document.body.classList.toggle("panel-collapsed", !new URLSearchParams(location.search || "").has("embed"));

const sheetMedia = typeof window.matchMedia === "function" ? window.matchMedia(MOBILE_SHEET_MEDIA) : null;
// The user's intent, kept across a chrome reload so a live-reload or server upgrade does not drop
// them back onto a closed dock mid-conversation.
let sheetOpen = readSheetOpen();
// The latest agent reply that landed while the sheet was closed: the dock previews it until the
// user opens the sheet, so a reply never arrives silently behind the artifact.
let unreadAgentReply = "";
/** @type {{ pointerId: any, startY: number, moved: boolean } | null} */
let sheetDrag = null;
let suppressSheetClick = false;

function readSheetOpen() {
  try {
    return sessionStorage.getItem(sheetStorageKey) === "1";
  } catch {
    return false;
  }
}

function isMobileSheet() {
  return Boolean(sheetMedia && sheetMedia.matches);
}

function setSheetOpen(open) {
  const next = Boolean(open);
  const changed = next !== sheetOpen;
  sheetOpen = next;
  try {
    if (sheetOpen) sessionStorage.setItem(sheetStorageKey, "1");
    else sessionStorage.removeItem(sheetStorageKey);
  } catch {
    // Storage refused is not worth a broken sheet: the state just stops surviving a reload.
  }
  if (sheetOpen) unreadAgentReply = "";
  applySheetState();
  if (!changed || !isMobileSheet()) return;
  if (sheetOpen) scrollPanelToBottom();
}

// Re-derives every sheet attribute from the phone layout, sheet-open, and session-ended state so a
// viewport crossing the breakpoint in either direction cannot make an ended panel interactive or
// leave a closed dock trapping focus.
function applySheetState() {
  const mobile = isMobileSheet();
  const open = mobile && sheetOpen;
  document.body.classList.toggle("sheet-open", open);
  const docked = mobile && !open;
  panelScroll.inert = ended || docked;
  chatComposer.inert = ended || docked;
  const activeElement = document.activeElement;
  if (docked && activeElement && (panelScroll.contains(activeElement) || chatComposer.contains(activeElement))) {
    panelToggle.focus();
  }
  panelToggle.setAttribute("aria-expanded", open ? "true" : "false");
  panelToggle.setAttribute("aria-label", open ? "Hide conversation" : "Show conversation");
  renderSheetSummary();
}

// What the closed dock says. One line, most actionable state first: work the user has queued,
// then a reply they have not seen, then whether the agent is there to receive a send.
function sheetSummary() {
  if (ended) return { text: "Session ended", accent: false, unread: false };
  if (queued.length > 0) {
    return { text: queued.length === 1 ? "1 queued" : queued.length + " queued", accent: true, unread: false };
  }
  if (unreadAgentReply) return { text: unreadAgentReply, accent: false, unread: true };
  if (agentPresence === "working") return { text: "Agent is working…", accent: false, unread: false };
  if (agentPresence === "listening") return { text: "Agent listening", accent: false, unread: false };
  if (agentPresence === "push") return { text: "Sends are delivered", accent: false, unread: false };
  return { text: "Agent not listening", accent: false, unread: false };
}

function renderSheetSummary() {
  const summary = sheetSummary();
  panelSummary.textContent = summary.text;
  panelSummary.classList.toggle("is-accent", summary.accent);
  panelSummary.classList.toggle("is-unread", summary.unread);
}

// A brief pulse on the dock when something the user should notice lands while the sheet is
// closed: a prompt they queued from the artifact, or an agent reply.
function pulseSheetDock() {
  if (!isMobileSheet() || sheetOpen) return;
  panelHead.classList.remove("is-fresh");
  // Restart the animation even when the previous pulse is still running.
  void panelHead.offsetWidth;
  panelHead.classList.add("is-fresh");
}

function noteAgentReply(text) {
  if (!isMobileSheet() || sheetOpen) return;
  unreadAgentReply = String(text || "");
  renderSheetSummary();
  pulseSheetDock();
}

// The phone keyboard shrinks the visual viewport without touching the layout viewport on iOS, so
// the sheet reads its height and offset from here; chrome.css consumes these only under the phone
// breakpoint. Android reports the same numbers through the layout viewport thanks to the
// `interactive-widget=resizes-content` viewport meta, which makes this a no-op there.
// The highest and lowest visible y a framing host reported (README, "Framing hosts": viewport), in
// this page's CSS px, or 0 for none. Inside a host's iframe on iOS the keyboard shrinks only the top
// window's visual viewport, and focusing a text field pans that window, so this page can see
// neither the keyboard open nor its own top scroll away without the host's word.
let hostViewportTop = 0;
let hostViewportBottom = 0;

// Whether a text field is being typed in: the page's note or report box (the SDK says so with
// `composing`), one of this chrome's own (This session chat, a new thread, a queued note's editor), or
// one in a thread window (same-origin frames, watched from here). The host's viewport is a phone
// keyboard's measure and counts only then: the host reports late after a keyboard closes, and its
// last, lowered bottom would hold the footer up mid-screen.
let frameFieldFocused = false;
// The documents (this chrome's, each thread window's) whose focused element is a text field.
const fieldFocusedIn = new Set();

function isTextEntry(node) {
  const el = /** @type {any} */ (node);
  if (!el || el.disabled || el.readOnly) return false;
  if (el.isContentEditable === true) return true;
  const tag = String(el.tagName || "").toUpperCase();
  if (tag === "TEXTAREA") return true;
  if (tag !== "INPUT") return false;
  return ["", "text", "search", "email", "url", "tel", "password", "number"].includes(
    String(el.type || "").toLowerCase(),
  );
}

// A field gained or lost focus: a field taking focus brings the keyboard, so what shows is
// re-measured while it animates in; the last one losing it drops the host's word at once.
function setFieldFocused(source, focused) {
  if (focused === fieldFocusedIn.has(source)) return;
  if (focused) fieldFocusedIn.add(source);
  else fieldFocusedIn.delete(source);
  syncVisualViewport();
  if (focused) resyncVisibleAreaSoon();
}

/** Counts a focused text field in `doc` (this chrome's document, or a thread window's) as typing. */
function watchFieldFocus(doc, source) {
  doc.addEventListener("focusin", (event) => setFieldFocused(source, isTextEntry(event.target)));
  // focus leaving for another document says nothing of where it went: not a field here
  doc.addEventListener("focusout", (event) => setFieldFocused(source, isTextEntry(event.relatedTarget)));
}

watchFieldFocus(document, document);

// What of this page shows: its visual viewport, narrowed at both ends by the host's while a text
// field is typed in.
function visibleChromeArea() {
  const viewport = window.visualViewport;
  const ownTop = viewport ? Math.max(0, viewport.offsetTop || 0) : 0;
  let bottom = viewport && viewport.height > 0 ? ownTop + viewport.height : Number(window.innerHeight) || 0;
  const typing = frameFieldFocused || fieldFocusedIn.size > 0;
  const hostBottom = typing ? hostViewportBottom : 0;
  const hostTop = typing ? hostViewportTop : 0;
  if (hostBottom > 0) bottom = bottom > 0 ? Math.min(bottom, hostBottom) : hostBottom;
  let top = Math.max(ownTop, hostTop);
  // a host top at or under the bottom that is left would leave nothing: the own top stands
  if (!(top < bottom)) top = ownTop;
  return { top, bottom };
}

// A phone keyboard animates in after its text field is focused, and iOS fires the viewport events
// before it has finished (or late), so a box that opens or gains focus re-measures a few times.
const COMPOSING_RESYNC_MS = [150, 400, 800];
let composingResyncTimers = [];

function resyncVisibleAreaSoon() {
  for (const timer of composingResyncTimers) clearTimeout(timer);
  composingResyncTimers = COMPOSING_RESYNC_MS.map((ms) => setTimeout(syncVisualViewport, ms));
}

// The chat-window field being typed in on a phone. Where the browser shrinks the whole page for the
// keyboard (Android) no bottom inset can be measured, so the page's own shrink counts as a keyboard
// only while this is set; the focus alone never says a keyboard is up.
/** @type {HTMLElement | null} */
let typingField = null;
// The tallest that has shown at this window width, which is what shows with no keyboard up: a
// keyboard is up when what shows while typing is at least this much shorter.
let restingHeight = 0;
let restingWidth = 0;
const KEYBOARD_MIN_PX = 120;

/** `field` is no longer typed in: it blurred, was disabled, or its window closed. @param {HTMLElement} field */
function stopTyping(field) {
  if (typingField !== field) return;
  typingField = null;
  syncVisualViewport();
}

function syncVisualViewport() {
  const root = document.documentElement;
  if (!root || !root.style || typeof root.style.setProperty !== "function") return;
  const { top, bottom } = visibleChromeArea();
  const height = bottom - top;
  if (!(height > 0)) return;
  root.style.setProperty("--vv-height", Math.round(height) + "px");
  root.style.setProperty("--vv-top", Math.round(top) + "px");
  // What the bottom edge hides (a keyboard): the footer, its menus and the chat window ride above it.
  // Only a text field being typed in brings a keyboard: with none, a short visual viewport is a
  // zoom (pinch, or a browser's zoom setting), and the footer stays where it is (card 691705, 16 Dec
  // 2026: zoomed in by 10%, the whole footer vanished on Android). A zoom shrinks the visual
  // viewport by its scale, a keyboard by its height, so the page's own measure is taken at scale 1;
  // the host's word (visibleChromeArea, applied only while typing) counts as it is.
  const layoutBottom = Number(window.innerHeight) || 0;
  const typing = Boolean(typingField) || frameFieldFocused || fieldFocusedIn.size > 0;
  const viewport = window.visualViewport;
  const scale = viewport && viewport.scale > 0 ? viewport.scale : 1;
  const ownTop = viewport ? Math.max(0, viewport.offsetTop || 0) : 0;
  // at scale 1 this is the visual viewport's bottom; iOS pans the page up over its keyboard
  const ownShown = viewport && viewport.height > 0 ? ownTop + viewport.height * scale : layoutBottom;
  const hostBottom = hostViewportBottom > 0 ? Math.min(hostViewportBottom, layoutBottom) : layoutBottom;
  const inset = typing ? Math.max(0, layoutBottom - Math.min(ownShown, hostBottom)) : 0;
  root.style.setProperty("--vv-bottom-inset", Math.round(inset) + "px");
  // A phone's keyboard is up: the chat window fills what shows above it, title to text box,
  // instead of keeping its usual height and losing its top (driver, 8 Dec 2026: This page's chat
  // "collapsed down to a single line when typed into").
  // The keyboard is up only when it takes room: the bottom edge hides a keyboard's height (iOS, or
  // the host's word), or the page shrank for it while a box is typed in (Android resizes the page,
  // so no inset shows). A box that keeps its focus after the keyboard is put away no longer counts:
  // the window went to its keyboard size with no keyboard, and a tap out then left it near full
  // screen (driver, round 38: "Windows should not go full screen when tapped out of").
  const width = Number(window.innerWidth) || 0;
  if (width !== restingWidth) {
    restingWidth = width;
    restingHeight = 0;
  }
  // measured at scale 1, so a zoom while typing is not a page shrunk for a keyboard
  const shownHeight = height * scale;
  restingHeight = Math.max(restingHeight, shownHeight);
  const keyboardUp = inset > 80 || (Boolean(typingField) && restingHeight - shownHeight > KEYBOARD_MIN_PX);
  document.body?.classList?.toggle("keyboard-open", keyboardUp);
  document.body?.classList?.toggle("threads-typing", typingField?.id === "threadsNewText");
  // While typing on a phone, the chat window is sized from the bottom up: the bottom of what shows
  // (the keyboard's top) is measured reliably, but on an iPhone the top came out ~290px low (the
  // driver's screenshot, 11 Dec 2026), most likely because iOS pans this frame and the host's
  // window both and the two offsets add up. The host's own visible height is the trustworthy
  // span, so the window takes that much up from the bottom.
  const span = hostViewportBottom > 0 ? hostViewportBottom - hostViewportTop : height;
  // The driver's spec (12 Dec 2026): nearly all of what shows, the text box at its bottom edge,
  // and a small margin around it, more above, so a strip of the page stays in view and a tap
  // there closes the window.
  const TYPING_MARGIN_TOP = 36;
  const TYPING_MARGIN_BOTTOM = 6;
  const typingHeight = Math.max(160, Math.min(span, bottom) - TYPING_MARGIN_TOP - TYPING_MARGIN_BOTTOM);
  root.style.setProperty("--vv-typing-height", Math.round(typingHeight) + "px");
  root.style.setProperty(
    "--vv-typing-top",
    Math.round(Math.max(0, bottom - TYPING_MARGIN_BOTTOM - typingHeight)) + "px",
  );
  // The annotation card lives inside the artifact frame, which an iOS keyboard covers without
  // resizing, so the frame cannot see where the keyboard starts. Tell it, in its own coordinates.
  // The footer rides on top of the keyboard, over the frame, so its footprint (the layout row
  // reserved under the frame) is not visible either.
  if (frame && typeof frame.getBoundingClientRect === "function") {
    const frameRect = frame.getBoundingClientRect();
    const reserved = layoutBottom > 0 ? Math.max(0, layoutBottom - frameRect.bottom) : 0;
    const areaTop = Math.round(Math.max(0, top - frameRect.top));
    const areaBottom = Math.round(bottom - reserved - frameRect.top);
    // a frame scrolled mostly out of sight leaves no strip of it showing: say nothing
    if (areaBottom > areaTop) postToFrame({ type: "review-surface:visibleArea", top: areaTop, bottom: areaBottom });
  }
}

function sheetDragOffset(event) {
  return sheetDrag ? Number(event.clientY) - sheetDrag.startY : 0;
}

function clearSheetDrag() {
  sheetDrag = null;
  panel.classList.remove("is-dragging");
  panel.style.transform = "";
}

function finishSheetDrag(event) {
  if (!sheetDrag || event.pointerId !== sheetDrag.pointerId) return;
  const offset = sheetDragOffset(event);
  const moved = sheetDrag.moved;
  clearSheetDrag();
  if (!moved) return;
  // The click that follows a completed drag must not undo what the drag decided.
  suppressSheetClick = true;
  if (sheetOpen && offset > SHEET_DRAG_THRESHOLD_PX) setSheetOpen(false);
  else if (!sheetOpen && offset < -SHEET_DRAG_THRESHOLD_PX) setSheetOpen(true);
}

panelHead.addEventListener("click", () => {
  if (!isMobileSheet()) return;
  if (suppressSheetClick) {
    suppressSheetClick = false;
    return;
  }
  setSheetOpen(!sheetOpen);
});
panelScrim.addEventListener("click", () => setSheetOpen(false));
panelHead.addEventListener("pointerdown", (event) => {
  if (!isMobileSheet() || event.button) return;
  sheetDrag = { pointerId: event.pointerId, startY: Number(event.clientY), moved: false };
  if (typeof panelHead.setPointerCapture === "function") panelHead.setPointerCapture(event.pointerId);
});
panelHead.addEventListener("pointermove", (event) => {
  if (!sheetDrag || event.pointerId !== sheetDrag.pointerId) return;
  const offset = sheetDragOffset(event);
  if (Math.abs(offset) > 6) sheetDrag.moved = true;
  if (!sheetDrag.moved) return;
  panel.classList.add("is-dragging");
  // Follow the finger: an open sheet only moves down, a closed dock only up.
  panel.style.transform = sheetOpen
    ? "translateY(" + Math.max(0, offset) + "px)"
    : "translateY(calc(100% - var(--dock-h) - env(safe-area-inset-bottom, 0px) + " + Math.min(0, offset) + "px))";
});
panelHead.addEventListener("pointerup", finishSheetDrag);
panelHead.addEventListener("pointercancel", (event) => {
  if (!sheetDrag || event.pointerId !== sheetDrag.pointerId) return;
  clearSheetDrag();
  suppressSheetClick = false;
});
if (sheetMedia && typeof sheetMedia.addEventListener === "function") {
  sheetMedia.addEventListener("change", (event) => {
    if (!event.matches) {
      sheetOpen = false;
      try {
        sessionStorage.removeItem(sheetStorageKey);
      } catch {
        // Storage refusal only prevents persistence; the in-memory state is already reset.
      }
    }
    applySheetState();
  });
}
if (window.visualViewport && typeof window.visualViewport.addEventListener === "function") {
  window.visualViewport.addEventListener("resize", syncVisualViewport);
  window.visualViewport.addEventListener("scroll", syncVisualViewport);
}
window.addEventListener("resize", syncVisualViewport);
syncVisualViewport();

function scrollElementIntoView(el) {
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** How to close the editor open in a row: Edit pressed again on the same note saves and closes it. */
/** @type {WeakMap<Element, (save: boolean) => void>} */
const rowEditors = new WeakMap();
/** @param {Element} row */
const rowHasEditor = (row) => Boolean(row.querySelector?.(".queue-item-input"));

/**
 * Rewrite a queued note in place: its text becomes a box; Enter saves, Shift+Enter is a new line,
 * Escape keeps the note as it was. Emptied, a note with no images is removed.
 * @param {number} index
 * @param {HTMLElement} row
 * @param {HTMLElement} text
 * @param {Event} [event]
 */
function editQueuedPrompt(index, row, text, event) {
  if (event) event.stopPropagation();
  const prompt = queued[index];
  if (!prompt) return;
  if (rowHasEditor(row)) {
    rowEditors.get(row)?.(true);
    return;
  }
  const box = document.createElement("textarea");
  box.className = "queue-item-input";
  box.rows = 3;
  const was = String(prompt.prompt || "");
  box.value = was;
  box.setAttribute("aria-label", "Edit this queued note");
  text.replaceWith(box);
  outlineInPage(prompt);
  let done = false;
  /** @param {boolean} save @param {boolean} [inPlace] keep the rows: a click is about to land on one */
  const finish = (save, inPlace = false) => {
    if (done) return;
    done = true;
    outlineInPage(null);
    let at = queued.indexOf(prompt);
    const next = box.value.trim();
    // a box left as it was opened changes nothing: the note keeps the text it has now, which
    // another device may have written meanwhile
    const changed = save && next !== was.trim();
    const kept = Boolean(!changed || next || attachmentCount(prompt));
    // another device removed or sent it while it was open here: the edit brings it back
    if (changed && kept && at === -1) at = queued.push(prompt) - 1;
    if (changed && at !== -1) {
      if (kept) prompt.prompt = next;
      else queued.splice(at, 1);
      persistQueuedPrompts();
    }
    // Leaving the box for a button in this list (Remove, another Edit): the rows must stay as
    // they are, or the click lands on a rebuilt row; that button's own handler redraws. A note
    // that was emptied away is removed all the same, and the list redrawn.
    if (inPlace && kept && at !== -1) {
      text.textContent = String(prompt.prompt || "") || attachmentOnlyLabel(prompt);
      box.replaceWith(text);
      render(true);
      return;
    }
    render();
  };
  rowEditors.set(row, (save) => finish(save));
  box.addEventListener("keydown", (key) => {
    if (enterSubmits(key)) {
      key.preventDefault();
      finish(true);
    } else if (key.key === "Escape") {
      key.preventDefault();
      key.stopPropagation();
      finish(false);
    }
  });
  box.addEventListener("blur", (blur) => {
    const to = /** @type {Element | null} */ (blur?.relatedTarget ?? null);
    finish(true, queueButtonPressed || Boolean(to?.closest?.("button") && queueList.contains(to)));
  });
  fitToText(box, 200);
  // The box grows with its text; the last note's box grew under the panel's Send bar until the list
  // was scrolled by hand (driver, 4 Dec 2026). Keep the whole box in view as it grows.
  const keepInView = () => keepRowInList(row);
  box.addEventListener("input", keepInView);
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
  keepInView();
  if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(keepInView);
}

/** Scroll the queue's list just enough that `row` shows whole above its bottom bar. @param {any} row */
function keepRowInList(row) {
  const rowBox = row?.getBoundingClientRect?.();
  const listBox = queueList.getBoundingClientRect?.();
  if (!rowBox || !listBox) return;
  if (rowBox.bottom > listBox.bottom) queueList.scrollTop += Math.ceil(rowBox.bottom - listBox.bottom) + 4;
  else if (rowBox.top < listBox.top) queueList.scrollTop -= Math.ceil(listBox.top - rowBox.top) + 4;
}

let queueButtonPressed = false;
queueList.addEventListener("mousedown", (event) => {
  queueButtonPressed = Boolean(/** @type {Element | null} */ (event.target)?.closest?.("button"));
});
document.addEventListener(
  "mouseup",
  () => {
    queueButtonPressed = false;
  },
  true,
);

// Two quiet controls per note, a pencil to edit and a bin to remove, shown only while the row is
// pointed at or focused (always on a touch screen); a click on the note itself still shows its
// block on the page. Remove acts at once and offers Undo in the note's place for a few seconds -
// closing the panel does not cut that short - rather than asking first: a confirm on every
// removal gets clicked through, an undo catches the one that was a mistake.
const QUEUE_ICON_EDIT =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L7 19.5 3 21z"/><path d="M13.5 7l3 3"/></svg>';
const QUEUE_ICON_REMOVE =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/></svg>';
const UNDO_REMOVE_MS = 6000;
// Every removal keeps its own Undo and its own countdown: removing a second note while the first's
// Undo is offered leaves the first's running (driver, round 28: the second used to end the first's).
/** @typedef {{ prompt: any, next: any, index: number, at: number, timer: ReturnType<typeof setTimeout> }} RemovedNote */
/** @type {RemovedNote[]} */
let removedNotes = [];

// what was removed stays removed: every Undo still offered is dropped
function forgetRemovedNote() {
  for (const removed of removedNotes) clearTimeout(removed.timer);
  removedNotes = [];
}

/** @param {RemovedNote} removed */
function removedRow(removed) {
  const row = document.createElement("div");
  row.className = "queue-item queue-item-removed";
  if (row.dataset) row.dataset.removedAt = String(removed.at);
  row.setAttribute("role", "status");
  const said = document.createElement("span");
  said.className = "queue-item-text";
  said.textContent = "Note removed";
  const undo = document.createElement("button");
  undo.type = "button";
  undo.className = "queue-item-undo";
  undo.textContent = "Undo";
  undo.onclick = (event) => undoRemoveQueuedPrompt(removed, event);
  row.appendChild(said);
  row.appendChild(undo);
  // a bar that runs down with the Undo's time; a redraw picks it up where it had got to
  const left = document.createElement("div");
  left.className = "queue-item-countdown";
  left.setAttribute("aria-hidden", "true");
  if (left.style) {
    left.style.animationDuration = UNDO_REMOVE_MS + "ms";
    left.style.animationDelay = -Math.min(UNDO_REMOVE_MS, Date.now() - removed.at) + "ms";
  }
  row.appendChild(left);
  return row;
}

function removeQueuedPrompt(index, event) {
  if (event) event.stopPropagation();
  const [prompt] = queued.splice(index, 1);
  if (prompt) {
    /** @type {RemovedNote} */
    const removed = {
      prompt,
      // the note that followed it, so an Undo puts it back in its place whatever else was removed
      next: queued[index] ?? null,
      index,
      at: Date.now(),
      timer: setTimeout(() => {
        removedNotes = removedNotes.filter((other) => other !== removed);
        // a note being edited in the list is not redrawn away mid-edit: only this Undo row goes
        if (queued.length && queueList.querySelector?.(".queue-item-input")) {
          const rows = /** @type {HTMLElement[]} */ ([...(queueList.children || [])]);
          rows.find((row) => row.dataset?.removedAt === String(removed.at))?.remove?.();
          return;
        }
        render();
      }, UNDO_REMOVE_MS),
    };
    removedNotes.push(removed);
  }
  persistQueuedPrompts();
  render();
  // the pressed button is gone with its row: keyboard focus goes to the Undo that took its place
  /** @type {HTMLElement | null} */ (queueList.querySelector?.(".queue-item-undo"))?.focus?.();
}

/** where an undone note goes back: before the note that followed it, or, if that one is itself
 * removed, before the one that followed that; at the end when nothing followed it
 * @param {RemovedNote} removed */
function restoreIndex(removed) {
  for (let next = removed.next, steps = 0; next && steps < 1000; steps += 1) {
    const at = queued.indexOf(next);
    if (at !== -1) return at;
    const gone = removedNotes.find((other) => other.prompt === next);
    if (!gone) break;
    next = gone.next;
  }
  return removed.next ? Math.min(removed.index, queued.length) : queued.length;
}
/** @param {RemovedNote} removed @param {Event} [event] */
function undoRemoveQueuedPrompt(removed, event) {
  if (event) event.stopPropagation();
  if (!removedNotes.includes(removed) || ended) return;
  clearTimeout(removed.timer);
  removedNotes = removedNotes.filter((other) => other !== removed);
  queued.splice(restoreIndex(removed), 0, removed.prompt);
  persistQueuedPrompts();
  render();
}

function promptQueueKey(prompt) {
  return prompt && typeof prompt[internalQueueKeyField] === "string" ? prompt[internalQueueKeyField].trim() : "";
}

function enqueuePrompt(rawPrompt) {
  const prompt = sanitizeQueuedPrompt(rawPrompt);
  if (!prompt) return;

  const queueKey = promptQueueKey(prompt);
  if (queueKey) {
    const index = queued.findIndex((item) => promptQueueKey(item) === queueKey);
    if (index !== -1) {
      // the same note, answered again: it keeps its id, so other devices see it change, not go
      const id = queuedNoteId(queued[index]);
      if (id) prompt[noteIdField] = id;
      queued[index] = prompt;
    } else {
      queued.push(prompt);
    }
  } else {
    queued.push(prompt);
  }

  persistQueuedPrompts();
  render();
}

function stripInternalPromptFields(prompt) {
  if (!prompt || typeof prompt !== "object") return prompt;
  const clean = { ...prompt };
  delete clean[internalQueueKeyField];
  delete clean[noteIdField];
  return clean;
}

/**
 * While a note is edited, the page outlines the element it is on, as it did while the note was
 * written; null clears the outline. A message has no element, so it outlines nothing.
 * @param {any} prompt
 */
function outlineInPage(prompt) {
  const selector = prompt && prompt.tag !== "message" && typeof prompt.selector === "string" ? prompt.selector : "";
  // a note on a text selection also names the passage, which the page lights up
  const target = selector && prompt.target?.type === "text-range" ? prompt.target : null;
  postToFrame(
    target
      ? { type: "review-surface:outlineElement", selector, target }
      : { type: "review-surface:outlineElement", selector },
  );
}

/**
 * A note's text box grows with what is typed, up to `max` px, and only scrolls past that: a small
 * box that scrolled a line at a time was jumpy, and a full-height scrollbar crowded it.
 * @param {HTMLTextAreaElement} box
 * @param {number} max
 */
function fitToText(box, max) {
  const fit = () => {
    if (!box.style) return;
    box.style.height = "auto";
    // the box's own border is outside scrollHeight; its min-height still applies below
    const border = box.offsetHeight - box.clientHeight;
    box.style.height = Math.min(box.scrollHeight + border, max) + "px";
  };
  box.addEventListener("input", fit);
  fit();
}

function postToFrame(message) {
  if (frame.contentWindow) frame.contentWindow.postMessage(message, "*");
}

function requestSnapshot() {
  postToFrame({ type: "review-surface:requestSnapshot" });
}

// One composer's image attachments: its chips, send gate and notice. Each composer (the sidebar's
// Conversation and the footer's This session chat) gets its own instance over its own chip list and
// notice, so neither can see or send the other's images.
// `onChange` runs after every render, so something that mirrors the chips (a button label) follows.
// Every chat window has its own chips list, so its controller always draws there, shown or not.
/** @param {{ list: HTMLElement, notice: HTMLElement, onChange?: () => void, sessionKey?: string }} dom */
function createChatAttachmentsController({ list, notice, onChange = () => {}, sessionKey = key }) {
  const items = [];
  let nextId = 0;
  let capRejected = false;
  let sendBlocked = false;

  function currentImageCount() {
    return items.filter((item) => item.file).length;
  }

  function renderAttachments() {
    list.innerHTML = items
      .map((item) => {
        const status = item.status === "uploading" ? "Uploading…" : item.status === "error" ? item.error : "";
        const preview = item.preview
          ? '<img class="chat-attachment-thumb" src="' + escapeHtml(item.preview) + '" alt="">'
          : FILE_CHIP_ICON;
        const retry =
          item.status === "error" && item.file
            ? '<button type="button" aria-label="Retry ' +
              escapeHtml(item.name) +
              '" data-chat-attachment-retry="' +
              item.localId +
              '">Retry</button>'
            : "";
        const errorData = item.errorCode ? ' data-error="' + escapeHtml(item.errorCode) + '"' : "";
        return (
          '<div class="chat-attachment-chip chat-attachment-' +
          item.status +
          '"' +
          errorData +
          ">" +
          preview +
          '<span class="chat-attachment-copy"><strong>' +
          escapeHtml(item.name) +
          "</strong>" +
          (status ? '<span class="chat-attachment-status" aria-live="polite">' + escapeHtml(status) + "</span>" : "") +
          "</span>" +
          retry +
          '<button type="button" aria-label="Remove ' +
          escapeHtml(item.name) +
          '" title="Remove ' +
          escapeHtml(item.name) +
          '" data-chat-attachment-remove="' +
          item.localId +
          '">×</button></div>'
        );
      })
      .join("");
    syncNotice();
    onChange();
  }

  // The notice is DERIVED from the current item states on every render, never
  // written imperatively by a caller: a blocked send that only stamped a string
  // went stale the moment the pending upload it described failed, leaving the
  // user waiting on an upload that was already over.
  function syncNotice() {
    if (currentImageCount() < attachmentMaxCount) capRejected = false;
    const pending = items.some((item) => item.status === "uploading");
    const errored = items.some((item) => item.status === "error");
    if (!pending && !errored) sendBlocked = false;
    notice.textContent =
      sendBlocked && pending
        ? "Waiting for a file to finish uploading…"
        : sendBlocked && errored
          ? "A file couldn't be attached. Retry or remove it before sending."
          : capRejected
            ? "You can attach up to " + attachmentMaxCount + " file" + (attachmentMaxCount === 1 ? "" : "s") + "."
            : "";
  }

  async function startUpload(item) {
    const abortController = new AbortController();
    item.abortController = abortController;
    item.status = "uploading";
    item.error = "";
    renderAttachments();
    try {
      const bytes = await item.file.arrayBuffer();
      if (!items.includes(item)) return;
      await uploadAttachment(
        { localId: item.localId, bytes, mime: item.file.type, name: item.name },
        (result) => {
          if (!items.includes(item)) return;
          if (result.ok && result.id) {
            item.status = "ready";
            item.id = result.id;
          } else {
            item.status = "error";
            item.error = String(result.error || "Upload failed");
          }
          renderAttachments();
        },
        abortController.signal,
        sessionKey,
      );
    } catch (error) {
      if (!items.includes(item)) return;
      item.status = "error";
      item.error = error instanceof Error ? error.message : String(error);
      renderAttachments();
    }
  }

  function addFiles(files) {
    let added = false;
    let imageCount = currentImageCount();
    for (const file of Array.from(files || [])) {
      const tooLarge = attachmentMaxBytes > 0 && Number(file.size) > attachmentMaxBytes;
      // The cap counts only chips that can upload, mirroring currentImageCount:
      // if a size-refused chip (file: null) consumed a slot here, syncNotice
      // would clear the cap notice on the same render tick and a valid image
      // later in the batch would vanish with no chip and no explanation.
      if (!tooLarge && imageCount >= attachmentMaxCount) {
        capRejected = true;
        continue;
      }
      const localId = String(nextId++);
      const item = {
        localId,
        file: tooLarge ? null : file,
        name: String(file.name || "file"),
        // a picture only for an image; any other file shows its name beside a file glyph
        preview: tooLarge || !CHAT_ATTACHMENT_MIME.has(String(file.type || "")) ? "" : URL.createObjectURL(file),
        status: tooLarge ? "error" : "uploading",
        error: tooLarge ? "File is larger than the " + formatByteLimit(attachmentMaxBytes) + " limit" : "",
        errorCode: "",
        id: "",
        abortController: /** @type {AbortController | null} */ (null),
      };
      items.push(item);
      if (!tooLarge) imageCount += 1;
      added = true;
      if (!tooLarge) startUpload(item);
    }
    renderAttachments();
    return added;
  }

  function rejectUnreadableDrop() {
    items.push({
      localId: String(nextId++),
      file: null,
      name: "file",
      preview: "",
      status: "error",
      error: "The dropped file could not be read. Use the attach button instead.",
      errorCode: "UNSUPPORTED_TYPE",
      id: "",
      abortController: /** @type {AbortController | null} */ (null),
    });
    renderAttachments();
  }

  function remove(localId) {
    const index = items.findIndex((item) => item.localId === localId);
    if (index < 0) return;
    const [item] = items.splice(index, 1);
    item.abortController?.abort();
    if (item.preview) URL.revokeObjectURL(item.preview);
    renderAttachments();
  }

  function reset() {
    for (const item of items) {
      item.abortController?.abort();
      if (item.preview) URL.revokeObjectURL(item.preview);
    }
    items.length = 0;
    capRejected = false;
    sendBlocked = false;
    renderAttachments();
  }

  return {
    addFiles,
    rejectUnreadableDrop,
    remove,
    retry(localId) {
      const item = items.find((candidate) => candidate.localId === localId);
      if (item?.file) startUpload(item);
    },
    hasItems: () => items.length > 0,
    blocksSend: () => items.some((item) => item.status === "uploading" || item.status === "error"),
    noteSendBlocked() {
      sendBlocked = true;
      syncNotice();
    },
    collectReady: () =>
      items.filter((item) => item.status === "ready").map((item) => ({ id: item.id, name: item.name })),
    reset,
    render: renderAttachments,
  };
}

const chatAttachmentController = createChatAttachmentsController({
  list: chatAttachments,
  notice: chatAttachmentNotice,
});

/**
 * A place a freeform message for the round is written: its text box, its images, and how it says
 * there was nothing to send.
 * @typedef {{ text: () => string, clear: () => void, attachments: ReturnType<typeof createChatAttachmentsController>, sendBlocked: () => void, nothingToSend: () => void, endHeld: () => void }} RoundComposer
 */
/** @type {RoundComposer} */
const sidebarComposer = {
  text: () => chatInput.value.trim(),
  clear: () => {
    chatInput.value = "";
  },
  attachments: chatAttachmentController,
  sendBlocked: () => chatAttachmentController.noteSendBlocked(),
  nothingToSend: () => showSendHint(),
  endHeld() {
    // show the panel holding the unsent message, so it can be sent or cleared
    document.body.classList.remove("panel-collapsed");
    setSheetOpen(true);
    showSendHint("Please send or clear your message first, so that it is not lost.", 6000);
    // on a phone the conversation panel is not shown, so say it where the reader is: This
    // session's window when it is open (brought in front), else the chat window in front
    if (!chatInput.offsetParent) {
      const pageOpen = openWindowOf(pageChatKey);
      if (pageOpen) raiseWindow(pageOpen);
      (pageOpen || frontWindow() || pageWindow).hint.textContent =
        "A message typed in the conversation panel is waiting; open this page on a wider screen to send or clear it.";
    }
  },
};

/** @param {boolean} [endAfter] @param {RoundComposer} [composer] whose message and images go with the queue */
function sendQueued(endAfter, composer = sidebarComposer) {
  if (ended) return false;
  // a note still open in the in-place editor is saved first, so Send sends what it says now
  closeNoteEditor(true);
  // what was removed stays removed once the rest is sent
  forgetRemovedNote();
  closeMenus();

  if (endAfter) {
    const other = composer === sidebarComposer ? pageChatComposer : sidebarComposer;
    if (other.text() || other.attachments.hasItems()) {
      other.endHeld();
      return false;
    }
  }

  // A pending or failed chip holds back only the COMPOSER message (and an
  // explicit end, which would strand the chips) - queued annotation prompts
  // still deliver, mirroring how the annotation card holds only its own card
  // open. Gating the whole pipeline here made Send and Send & End silently
  // deliver nothing while the only signal sat in the composer toolbar.
  const chipsBlocked = composer.attachments.blocksSend();
  if (chipsBlocked) composer.sendBlocked();

  if (!chipsBlocked) {
    const text = composer.text();
    const attachments = composer.attachments.collectReady();
    if (text || attachments.length) {
      const prompt = { uid: "", prompt: text, selector: "", tag: "message", text: "Freeform message" };
      if (attachments.length) prompt.attachments = attachments;
      queued.push(prompt);
      persistQueuedPrompts();
      const said = text || attachmentOnlyLabel(prompt);
      addChat("user", said);
      renderedChat.push({ role: "user", text: said });
      composer.attachments.reset();
      composer.clear();
      render();
    }
  }
  if (!queued.length) {
    if (!chipsBlocked) composer.nothingToSend();
    return false;
  }
  hideSendHint();

  if (endAfter && !chipsBlocked) endAfterSubmit = true;
  requestSnapshot();
  return true;
}

// One prompt from an annotation action that asked to go now (a "Study" button): posted
// alone, through the same endpoint as Send, with the queue left exactly as it was - the
// reviewer's other drafted annotations still go when they press Send. No DOM snapshot:
// that belongs to the full review, and this is one aside.
async function sendPromptNow(rawPrompt) {
  const prompt = sanitizeQueuedPrompt(rawPrompt);
  if (prompt) await deliverPromptNow(prompt, null);
}

async function deliverPromptNow(prompt, unsentBubble) {
  if (ended) {
    showSendHint("Session ended. Return to your agent to continue.", 6000);
    return false;
  }
  try {
    const response = await fetch("/api/" + key + "/prompts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompts: [stripInternalPromptFields(prompt)] }),
    });
    if (!response.ok) {
      if (response.status === 409) {
        const data = await response.json().catch(() => null);
        if (data?.status === "ended") {
          markSessionEnded();
          showSendHint("Session ended. Return to your agent to continue.", 6000);
          return false;
        }
      }
      throw new Error("failed to send");
    }
  } catch {
    markPromptUnsent(prompt, unsentBubble);
    showSendHint("That didn't send. It is kept in the conversation with a Resend button.", 6000);
    return false;
  }
  if (unsentBubble) {
    unsentBubble.classList.remove("unsent");
    unsentBubble.querySelector(".unsent-mark")?.remove();
    unsentBubbles.delete(unsentBubble);
    const entry = unsentEntries.get(unsentBubble);
    unsentEntries.delete(unsentBubble);
    if (entry) {
      retiredDrafts = retiredDrafts.filter((candidate) => candidate !== entry);
      saveJsonState(retiredDraftStorageKey, retiredDrafts);
    }
  } else {
    addChat("user", prompt.prompt);
  }
  renderedChat.push({ role: "user", text: prompt.prompt });
  if (agentPresence === "listening") setAgentPresence("working");
  return true;
}

function markPromptUnsent(prompt, existing, storedEntry = null) {
  const bubble = existing || addChat("user", prompt.prompt);
  if (!bubble) return;
  bubble.classList.add("unsent");
  unsentBubbles.add(bubble);
  showKeptNotesInPageChat();
  if (!unsentEntries.has(bubble)) {
    const entry = storedEntry || { unsent: stripInternalPromptFields(prompt) };
    if (!storedEntry) {
      retiredDrafts = [...retiredDrafts, entry];
      saveJsonState(retiredDraftStorageKey, retiredDrafts);
    }
    unsentEntries.set(bubble, entry);
  }
  let mark = bubble.querySelector(".unsent-mark");
  if (!mark) {
    mark = document.createElement("div");
    mark.className = "unsent-mark";
    const label = document.createElement("span");
    label.textContent = "Not sent";
    const resend = document.createElement("button");
    resend.type = "button";
    resend.className = "unsent-resend";
    resend.textContent = "Resend";
    mark.appendChild(label);
    mark.appendChild(resend);
    bubble.appendChild(mark);
  }
  const resend = /** @type {HTMLButtonElement | null} */ (mark.querySelector(".unsent-resend"));
  if (resend) {
    resend.disabled = false;
    resend.onclick = () => {
      if (!ended) resend.disabled = true;
      void deliverPromptNow(prompt, bubble);
    };
  }
}

async function submitQueued() {
  if (submitQueuedPromise) {
    submitQueuedAgain = true;
    return submitQueuedPromise;
  }

  let succeeded = false;
  submitQueuedPromise = submitQueuedOnce();
  try {
    const result = await submitQueuedPromise;
    succeeded = result !== false;
    return result;
  } finally {
    submitQueuedPromise = null;
    const shouldSubmitAgain = submitQueuedAgain;
    submitQueuedAgain = false;
    if (!succeeded) {
      endAfterSubmit = false;
    } else if (!ended && shouldSubmitAgain) {
      if (queued.length) {
        submitQueued().catch(() => {});
      } else if (endAfterSubmit) {
        endAfterSubmit = false;
        endSession();
      }
    }
  }
}

async function submitQueuedOnce() {
  const prompts = queued.slice();
  // what is sent, as it is now: a read of the server's list may rewrite these notes during the send
  const sentCopies = prompts.map((prompt) => JSON.parse(JSON.stringify(prompt)));
  const shouldEndSession = endAfterSubmit;
  const body = {
    prompts: prompts.map(stripInternalPromptFields),
    domSnapshot: pendingSnapshot,
    // the notes as this tab held them, so the server drops them from the stored queue - each only
    // if it was not edited on another device meanwhile (see syncQueue)
    sent_notes: sentCopies,
  };
  if (shouldEndSession) body.endSession = true;
  const response = await fetch("/api/" + key + "/prompts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    if (response.status === 409) {
      const data = await response.json().catch(() => null);
      // The session already ended before this batch arrived - most likely this chrome missed the
      // SSE `ended` event (a dropped connection). Go read-only now instead of leaving Send enabled
      // for another attempt that will be refused the same way.
      if (data?.status === "ended") {
        endAfterSubmit = false;
        markSessionEnded();
        return false;
      }
      if (Array.isArray(data?.warnings)) setLayoutWarnings(data.warnings);
      endAfterSubmit = false;
      return false;
    }
    // C4: the server persisted nothing (atomic reject) - the queue below is left
    // intact because the splice only runs on success. Surface exactly what failed
    // so the user can fix the offending attachment(s) rather than losing them.
    if (response.status === 400) {
      const detail = await response.json().catch(() => ({}));
      if (Array.isArray(detail.rejected) && detail.rejected.length) {
        showSendHint(describeAttachmentRejection(detail.rejected, detail.caps), 6000);
      }
    }
    throw new Error("failed to submit queued prompts");
  }
  // A sent note leaves the queue, also when the reader edited it during the send. One a read of the
  // server's list rewrote meanwhile with another device's edit stays queued: it now says what the
  // server holds, not what was sent, and the server keeps it too.
  const agreedById = new Map((queueBase ? queueBase.items : []).map((note) => [queuedNoteId(note), note]));
  prompts.forEach((prompt, sentAt) => {
    const index = queued.indexOf(prompt);
    if (index === -1) return;
    const agreed = agreedById.get(queuedNoteId(prompt));
    const editedElsewhere =
      Boolean(agreed) && !sameQueuedNote(prompt, sentCopies[sentAt]) && sameQueuedNote(prompt, agreed);
    if (!editedElsewhere) queued.splice(index, 1);
  });
  // The server dropped from the stored queue each sent note it held exactly as sent. When its answer
  // says that list is this tab's agreed one less those notes, agree with it, so this tab's own write
  // after the send is not refused as stale. A sent note the server held with other text (an edit of
  // this tab's not yet saved, or another device's) stays in the agreed list, and the next sync
  // settles it.
  const sent = await Promise.resolve()
    .then(() => response.json())
    .catch(() => null);
  if (queueBase && sent?.queue_dropped === true && sent.queue_revision === queueBase.revision + 1) {
    const sentById = new Map(sentCopies.map((copy) => [queuedNoteId(copy), copy]));
    setQueueBase(
      queueBase.items.filter((note) => {
        const copy = sentById.get(queuedNoteId(note));
        return !(copy && queuedNoteId(note) && sameQueuedNote(copy, note));
      }),
      sent.queue_revision,
    );
  }
  persistQueuedPrompts();
  render();
  if (shouldEndSession) {
    endAfterSubmit = false;
    markSessionEnded();
    return;
  }
  if (agentPresence === "listening") setAgentPresence("working");
}

function normalizeLayoutFindings(value) {
  return Array.isArray(value)
    ? value.filter((item) => item && typeof item === "object" && String(item.severity || "").toLowerCase() === "error")
    : [];
}

function clearLayoutGateTimer() {
  if (layoutGateTimer) clearTimeout(layoutGateTimer);
  layoutGateTimer = undefined;
}

// "checking" shows only the Hololoop ring, and only once a load has run past 300 ms; "held" and
// "failure" show the card with its words and action.
function setLayoutGateState(state) {
  if (layoutGateOverlay) layoutGateOverlay.dataset.state = state;
}

function setLayoutGateCard(state) {
  setLayoutGateState(state);
  if (!layoutGateTitle || !layoutGateCopy) return;

  if (state === "held") {
    layoutGateTitle.innerHTML = "Fixing a layout issue...";
    layoutGateCopy.textContent =
      "The browser found inaccessible or unusable content. Your agent has been notified and this will reveal after the next clean reload.";
    return;
  }

  layoutGateTitle.innerHTML = "Checking layout.<br>One moment.";
  layoutGateCopy.textContent = "Review Surface is waiting for fonts and final geometry before revealing this artifact.";
}

function setLayoutGateActive(active) {
  layoutGateVisible = active;
  if (layoutGateOverlay) layoutGateOverlay.hidden = !active;
  document.body?.classList?.toggle("layout-gate-active", active);
}

// Terminal, user-recoverable failure state for the one thing the chrome cannot work around on
// its own: the artifact never loaded and retrying stopped helping. The overlay is reused because
// it already covers the empty artifact area; without this the user is left looking at either a
// spinner that never resolves or a blank frame, with nothing explaining it and nothing to click.
// Bumping the cycle retires any pending reveal timer so a stale one cannot hide this card.
function setLayoutGateFailure(title, copy, actionLabel = "Reload", onAction, { sticky = false } = {}) {
  if (ended && artifactLoadToken) return;
  // A sticky card is the user's to retire, and that has to hold against being overwritten as
  // well as against being cleared: the version-skew warning is the only thing telling this page
  // it is running the pre-upgrade client, and a later ordinary load failure must not replace it.
  if (layoutGateFailureActive && layoutGateFailureSticky && !sticky) return;
  layoutGateFailureActive = true;
  layoutGateFailureSticky = sticky;
  layoutGateCycle += 1;
  clearLayoutGateTimer();
  layoutGateArmed = false;
  setLayoutGateState("failure");
  if (layoutGateTitle) layoutGateTitle.textContent = title;
  if (layoutGateCopy) layoutGateCopy.textContent = copy;
  if (layoutGateAction) {
    layoutGateAction.disabled = false;
    layoutGateAction.textContent = actionLabel;
    layoutGateAction.onclick = onAction || (() => location.reload());
  }
  setLayoutGateActive(true);
}

// Every failure card in this feature is raised in a state where the server may not be listening,
// so none of them may navigate on trust: a reload into a dead port replaces a recoverable page
// with the browser's own connection-error page. Ask first, and say so when nothing answers.
// Title and body are written together: a probe that timed out establishes neither that the server
// is running nor that it is gone, so a heading naming a definite cause may not stand over a line
// saying the cause is unknown.
function checkServerThenReload(failureTitle, stillDownCopy) {
  let checking = false;
  return async () => {
    if (checking) return;
    checking = true;
    if (layoutGateAction) layoutGateAction.disabled = true;
    // The card this click was made on. A probe can take until HEALTH_PROBE_TIMEOUT_MS, and the
    // overlay may have moved on to a different card - or back to the checking gate - by then; its
    // copy is not this probe's to overwrite.
    const cycle = layoutGateCycle;
    let outcome = "not-running";
    let navigating = false;
    try {
      outcome = await probeChromeHealth();
      if (outcome === "running") {
        navigating = true;
        await flushWhiteboardsBeforeChromeReload();
        location.reload();
      }
    } finally {
      // Every path that does not navigate hands the control back, including a probe that timed
      // out or threw: a button that stays disabled is worse than the reload it was guarding.
      if (!navigating) {
        checking = false;
        if (layoutGateAction) layoutGateAction.disabled = false;
        if (cycle === layoutGateCycle) {
          const answered = outcome !== "no-answer";
          if (layoutGateTitle) layoutGateTitle.textContent = answered ? failureTitle : HEALTH_NO_ANSWER_TITLE;
          if (layoutGateCopy) layoutGateCopy.textContent = answered ? stillDownCopy : HEALTH_NO_ANSWER_COPY;
        }
      }
    }
  };
}

// A load attempt that gets going again retires the failure card. This runs even when the gate is
// disabled or the user already bypassed it, because otherwise the card would keep covering an
// artifact that has since loaded.
function clearLayoutGateFailure() {
  if (!layoutGateFailureActive || layoutGateFailureSticky) return;
  layoutGateFailureActive = false;
  if (layoutGateAction) {
    layoutGateAction.textContent = "Show anyway";
    layoutGateAction.onclick = () => forceRevealLayoutGate("manual");
  }
  revealLayoutGate();
}

function revealLayoutGate() {
  if (layoutGateFailureSticky) return;
  clearLayoutGateTimer();
  layoutGateArmed = false;
  setLayoutGateActive(false);
}

function forceRevealLayoutGate(reason) {
  if (!layoutGateEnabled || ended) return;
  if (reason === "manual") layoutGateManuallyBypassed = true;
  revealLayoutGate();
}

function startLayoutGateCycle() {
  clearLayoutGateFailure();
  // A sticky failure owns the overlay until the user acts on it, so a later load must not repaint
  // the checking card over the message it left there.
  if (layoutGateFailureSticky) return;
  if (!layoutGateEnabled || layoutGateManuallyBypassed || ended) return;

  layoutGateCycle += 1;
  layoutGateArmed = true;
  setLayoutGateCard("checking");
  setLayoutGateActive(true);
  clearLayoutGateTimer();

  const cycle = layoutGateCycle;
  layoutGateTimer = setTimeout(() => {
    if (cycle !== layoutGateCycle || !layoutGateVisible || ended) return;
    forceRevealLayoutGate("timeout");
  }, layoutGateMaxHoldMs);
  layoutGateTimer?.unref?.();
}

// The gate only waits for fonts and final geometry now. It never holds the artifact hostage
// pending an agent repair: findings are the user's to triage, so a completed pass always reveals
// and hands the result to the passive inbox.
function handleLayoutGatePass() {
  if (!layoutGateEnabled || layoutGateManuallyBypassed) return;
  if (!layoutGateArmed && !layoutGateVisible) return;
  revealLayoutGate();
}

function initializeLayoutGate() {
  if (!layoutGateEnabled) {
    setLayoutGateActive(false);
    return;
  }

  if (layoutGateAction) layoutGateAction.onclick = () => forceRevealLayoutGate("manual");
  startLayoutGateCycle();
}

// ---------------------------------------------------------------------------
// Passive layout-warning inbox
// ---------------------------------------------------------------------------

async function submitLayoutDiagnostics(pass) {
  const response = await fetch("/api/" + key + "/layout-diagnostics", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      complete: pass?.complete !== false,
      target_presence_complete: pass?.targetPresenceComplete === true,
      artifact_revision: Number(pass?.artifactRevision) || 0,
      artifact_load_token: String(pass?.artifactLoadToken || artifactLoadToken),
      artifact_pass_sequence: Number(pass?.artifactPassSequence) || 0,
      viewport_width: Number(pass?.viewportWidth) || 0,
      findings: normalizeLayoutFindings(pass?.findings),
    }),
  });
  if (!response.ok) throw new Error("failed to submit layout diagnostics");
  return response.json();
}

async function reportArtifactFailures(failures, loadToken = artifactLoadToken) {
  if (ended || loadToken !== artifactLoadToken) return;
  await fetch("/api/" + key + "/artifact-failures", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ failures, artifact_load_token: loadToken, artifact_revision: artifactLoadRevision }),
  });
}

// The narrow fatal probe. A healthy artifact boots its SDK and starts talking within seconds; if
// nothing ever arrives we ask the server whether the document is servable at all. Probing only on
// silence keeps the normal path to a single artifact request, and a non-OK answer is the one
// signal that separates "the review is unusable" from "the review has layout problems".
function armArtifactAvailabilityProbe(loadToken = artifactLoadToken) {
  clearTimeout(artifactSilenceTimer);
  artifactSilenceTimer = setTimeout(() => {
    if (loadToken !== artifactLoadToken) return;
    probeArtifactAvailability(loadToken).catch(() => {});
  }, ARTIFACT_SILENCE_PROBE_MS);
  artifactSilenceTimer?.unref?.();
}

function artifactProbeSrc() {
  const separator = artifactSrc.includes("?") ? "&" : "?";
  return (
    artifactSrc +
    separator +
    "probe=1&artifact_revision=" +
    encodeURIComponent(artifactLoadRevision) +
    "&artifact_load_token=" +
    encodeURIComponent(artifactLoadToken)
  );
}

async function probeArtifactAvailability(loadToken) {
  if (loadToken !== artifactLoadToken) return;
  try {
    const response = await fetch(artifactProbeSrc(), { cache: "no-store" });
    if (loadToken !== artifactLoadToken) return;
    if (response.status === 409) return;
    if (response.ok) return;
    await reportArtifactFailures(
      [{ kind: "artifact-unavailable", detail: "the artifact document responded with HTTP " + response.status }],
      loadToken,
    );
  } catch {
    // A transient fetch failure is uncertainty, not proof - stay silent.
  }
}

function activeWarnings() {
  return layoutWarnings.filter((warning) => warning && warning.active);
}

function pendingLayoutWarningIds() {
  const ids = new Set();
  for (const prompt of queued) {
    if (prompt?.tag !== "layout-warnings" || prompt.target?.type !== "layout-warnings") continue;
    for (const warning of Array.isArray(prompt.target.warnings) ? prompt.target.warnings : []) {
      if (warning?.id) ids.add(String(warning.id));
    }
  }
  return ids;
}

function setLayoutWarnings(next) {
  layoutWarnings = Array.isArray(next) ? next : [];
  // Selections only ever reference warnings the user may still act on.
  const pending = pendingLayoutWarningIds();
  const selectable = new Set(
    layoutWarnings.filter((warning) => warning.selectable && !pending.has(warning.id)).map((warning) => warning.id),
  );
  for (const id of [...selectedWarningIds]) {
    if (!selectable.has(id)) selectedWarningIds.delete(id);
  }
  persistWarningSelection();
  renderWarnings();
}

function persistWarningSelection() {
  saveJsonState(warningSelectionStorageKey, [...selectedWarningIds]);
}

function warningRelativeTime(value) {
  const at = Date.parse(String(value || ""));
  if (!Number.isFinite(at)) return "";
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + "h ago";
  return Math.round(hours / 24) + "d ago";
}

function createWarningChip(text, extraClass) {
  const chip = document.createElement("span");
  chip.className = "warning-chip" + (extraClass ? " " + extraClass : "");
  chip.textContent = text;
  return chip;
}

function createWarningRow(warning) {
  const row = document.createElement("div");
  row.className = "warning-row" + (warning.outstanding ? " is-outstanding" : "");
  row.dataset.warningId = warning.id;
  const pending = pendingLayoutWarningIds().has(warning.id);
  const selectable = warning.selectable && !pending;
  const unavailableLabel = pending ? "is queued to send" : "is already queued for a fix";
  const statusLabel = pending ? "Queued for send" : warning.status_label;

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.className = "warning-select";
  checkbox.checked = selectable && selectedWarningIds.has(warning.id);
  checkbox.disabled = !selectable;
  checkbox.setAttribute(
    "aria-label",
    selectable
      ? "Select " + warning.title + " on " + warning.viewport_label
      : warning.title + " on " + warning.viewport_label + " " + unavailableLabel,
  );
  checkbox.addEventListener("change", () => {
    if (checkbox.checked) selectedWarningIds.add(warning.id);
    else selectedWarningIds.delete(warning.id);
    persistWarningSelection();
    updateWarningSelectionState();
  });
  row.appendChild(checkbox);

  const body = document.createElement("div");
  body.className = "warning-body";

  const title = document.createElement("div");
  title.className = "warning-title";
  title.textContent = warning.title;
  body.appendChild(title);

  const explanation = document.createElement("p");
  explanation.className = "warning-explanation";
  explanation.textContent = warning.explanation;
  body.appendChild(explanation);

  const meta = document.createElement("div");
  meta.className = "warning-meta";
  meta.appendChild(createWarningChip("Severe", "severity"));
  meta.appendChild(createWarningChip(statusLabel, "status-" + warning.status));
  meta.appendChild(createWarningChip(warning.viewport_label + " · " + warning.viewport_width + "px"));
  const seen = warningRelativeTime(warning.last_seen_at);
  if (seen) meta.appendChild(createWarningChip("Seen " + seen));
  body.appendChild(meta);

  const target = document.createElement("code");
  target.className = "warning-target";
  target.textContent = warning.selector || "(whole page)";
  body.appendChild(target);

  const actions = document.createElement("div");
  actions.className = "warning-actions";
  if (warning.selector) {
    const reveal = document.createElement("button");
    reveal.type = "button";
    reveal.className = "warning-action";
    reveal.textContent = "Reveal";
    reveal.setAttribute("aria-label", "Reveal " + warning.title + " in the artifact");
    reveal.addEventListener("click", () => revealWarning(warning));
    actions.appendChild(reveal);
  }
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "warning-action";
  dismiss.textContent = "Dismiss";
  dismiss.disabled = !selectable;
  dismiss.setAttribute(
    "aria-label",
    selectable
      ? "Dismiss " + warning.title + " for this artifact revision"
      : warning.title + " cannot be dismissed while " + (pending ? "queued to send" : "a fix is queued"),
  );
  dismiss.addEventListener("click", () => dismissWarning(warning.id));
  actions.appendChild(dismiss);
  body.appendChild(actions);

  row.appendChild(body);
  return row;
}

function renderWarnings() {
  if (!warningsWrap) return;
  const pending = pendingLayoutWarningIds();
  let selectionChanged = false;
  for (const id of [...selectedWarningIds]) {
    if (pending.has(id)) {
      selectedWarningIds.delete(id);
      selectionChanged = true;
    }
  }
  if (selectionChanged) persistWarningSelection();
  const active = activeWarnings();
  const count = active.length;

  warningsWrap.hidden = count === 0 || ended;
  if (warningsWrap.hidden && warningsDrawerOpen) setWarningsDrawerOpen(false);
  warningsCount.textContent = String(count);
  warningsButton.setAttribute(
    "aria-label",
    count === 1 ? "1 unresolved layout issue" : count + " unresolved layout issues",
  );

  const outstanding = active.filter((warning) => warning.outstanding).length;
  warningsSummary.textContent =
    (count === 1 ? "1 unresolved issue" : count + " unresolved issues") +
    (outstanding > 0 ? " · " + outstanding + " already queued for a fix" : "");

  warningsList.replaceChildren();
  if (count === 0) {
    const empty = document.createElement("p");
    empty.className = "warnings-empty";
    empty.textContent = "No unresolved layout issues.";
    warningsList.appendChild(empty);
  } else {
    for (const warning of active) warningsList.appendChild(createWarningRow(warning));
  }
  updateWarningSelectionState();
}

function updateWarningSelectionState() {
  const pending = pendingLayoutWarningIds();
  const selectable = activeWarnings().filter((warning) => warning.selectable && !pending.has(warning.id));
  const selectedCount = selectable.filter((warning) => selectedWarningIds.has(warning.id)).length;
  warningsSelectAll.disabled = selectable.length === 0;
  // Default selection is never "everything": Select all is an explicit action.
  warningsSelectAll.checked = selectable.length > 0 && selectedCount === selectable.length;
  warningsSelectAll.indeterminate = selectedCount > 0 && selectedCount < selectable.length;
  warningsSelected.textContent = selectedCount === 0 ? "None selected" : selectedCount + " selected";
  warningsQueueButton.disabled = selectedCount === 0 || ended;
}

function toggleSelectAllWarnings() {
  const pending = pendingLayoutWarningIds();
  const selectable = activeWarnings().filter((warning) => warning.selectable && !pending.has(warning.id));
  const shouldSelect = warningsSelectAll.checked;
  for (const warning of selectable) {
    if (shouldSelect) selectedWarningIds.add(warning.id);
    else selectedWarningIds.delete(warning.id);
  }
  persistWarningSelection();
  renderWarnings();
}

function setWarningsDrawerOpen(open) {
  warningsDrawerOpen = open && !ended;
  warningsDrawer.hidden = !warningsDrawerOpen;
  warningsButton.setAttribute("aria-expanded", String(warningsDrawerOpen));
  syncFooterPanel();
  if (warningsDrawerOpen) {
    closeMenus();
    warningsSelectAll.focus();
  }
}

function toggleWarningsDrawer() {
  setWarningsDrawerOpen(warningsDrawer.hidden);
}

function closeWarningsDrawer({ restoreFocus = false } = {}) {
  if (!warningsDrawerOpen) return;
  setWarningsDrawerOpen(false);
  if (restoreFocus) warningsButton.focus();
}

function revealWarning(warning) {
  postToFrame({ type: "review-surface:revealElement", selector: warning.selector });
}

async function dismissWarning(id) {
  try {
    const response = await fetch("/api/" + key + "/layout-warnings/dismiss", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    });
    if (!response.ok) throw new Error("failed to dismiss layout warning");
    const data = await response.json();
    if (Array.isArray(data.warnings)) setLayoutWarnings(data.warnings);
  } catch {
    // Leave the warning in place - a failed dismissal must never look like a resolution.
  }
}

// One queued batch = one ordinary queued prompt. The CLI cannot tell it apart from any other
// feedback, which is exactly the point: no parallel agent protocol.
async function queueSelectedWarningFixes() {
  if (ended) return;
  const ids = [...selectedWarningIds];
  if (ids.length === 0) return;
  warningsQueueButton.disabled = true;
  try {
    const response = await fetch("/api/" + key + "/layout-warnings/queue", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    if (!response.ok) throw new Error("failed to queue layout warning fixes");
    const data = await response.json();
    if (data.prompt) {
      enqueuePrompt({
        uid: "",
        prompt: data.prompt.prompt,
        selector: "",
        tag: "layout-warnings",
        text: data.prompt.text,
        target: data.prompt.target,
      });
    }
    selectedWarningIds.clear();
    persistWarningSelection();
    if (Array.isArray(data.warnings)) setLayoutWarnings(data.warnings);
    closeWarningsDrawer({ restoreFocus: true });
  } catch {
    updateWarningSelectionState();
  }
}

async function refreshLayoutWarnings() {
  try {
    const response = await fetch("/api/" + key + "/layout-warnings");
    if (!response.ok) return;
    const data = await response.json();
    if (Array.isArray(data.warnings)) setLayoutWarnings(data.warnings);
  } catch {
    // Keep whatever the chrome already has; never clear on a failed refresh.
  }
}

async function endSession() {
  if (ended) return;
  const response = await fetch("/api/" + key + "/end", { method: "POST" });
  if (!response.ok) throw new Error("failed to end session");
  markSessionEnded();
}

function markSessionEnded() {
  if (ended) return;
  // an editor still open saves nothing once the session is over
  closeNoteEditor(false);
  ended = true;
  cancelArtifactLoadRecovery();
  closeMenus();
  closeShareDialog();
  closeWarningsDrawer();
  renderWarnings();
  closeWhiteboard();
  setReportMode(false);
  annotationSwitch.disabled = true;
  hostReportButton.disabled = true;
  moreButton.disabled = true;
  chatInput.disabled = true;
  updateSendState();
  applySheetState();
  if (presenceBanner) presenceBanner.hidden = true;
  if (handoffBanner) handoffBanner.hidden = true;
  if (outdatedBanner) outdatedBanner.hidden = true;
  layoutGateManuallyBypassed = true;
  if (!layoutGateFailureActive || artifactLoadToken) {
    layoutGateFailureSticky = false;
    revealLayoutGate();
  }
  postToFrame({ type: "review-surface:setAnnotationMode", enabled: false });
  endedOverlay.hidden = false;
  // An ended page starts no new threads and sends no queue; its footer still lists its threads.
  renderQueueDock();
  renderThreads();
}

function copyFilePath() {
  copyText(filePath);
  copyHint.classList.add("copied");
  copyHintText.textContent = "Copied";
  clearTimeout(copyHintTimer);
  copyHintTimer = setTimeout(() => {
    copyHint.classList.remove("copied");
    copyHintText.textContent = "Copy";
  }, 1600);
}

function exportFileName() {
  const base = (filePath.split(/[\\/]/).pop() || "artifact.html").replace(/\.html?$/i, "");
  return (base || "artifact") + ".export.html";
}

function setExportLabel(text) {
  const label = exportArtifactButton.querySelector("span");
  if (label) label.textContent = text;
}

function unresolvedAssetText(count) {
  return count === 1 ? "1 unresolved asset" : `${count} unresolved assets`;
}

function noticeText(count) {
  return count === 1 ? "1 notice" : `${count} notices`;
}

function exportWarningText(unresolvedCount, noticeCount) {
  if (unresolvedCount > 0 && noticeCount > 0) {
    return `${unresolvedAssetText(unresolvedCount)} and ${noticeText(noticeCount)}`;
  }
  if (unresolvedCount > 0) return unresolvedAssetText(unresolvedCount);
  return noticeText(noticeCount);
}

async function exportArtifact() {
  // The bundle inlines local assets server-side, so it can take a moment - keep the menu open
  // and narrate progress in place instead of closing it and leaving the user with no feedback.
  exportArtifactButton.disabled = true;
  setExportLabel("Exporting...");
  try {
    const response = await fetch("/api/" + key + "/export");
    if (!response.ok) throw new Error("export failed");
    const warningCount = Number(response.headers.get("x-review-surface-export-warning-count") || "0");
    const noticeCount = Number(response.headers.get("x-review-surface-export-notice-count") || "0");
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = exportFileName();
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    if (warningCount > 0 || noticeCount > 0) {
      setExportLabel(`Exported with ${exportWarningText(warningCount, noticeCount)}`);
    } else {
      setExportLabel("Export standalone HTML");
      closeMenus();
    }
  } catch {
    setExportLabel("Export failed - retry");
  } finally {
    exportArtifactButton.disabled = false;
  }
}

function openShareDialog() {
  closeMenus();
  shareDialog.hidden = false;
  shareStatus.textContent = "";
  shareStatus.classList.remove("error");
  shareResult.hidden = true;
  sharePasswordInput.value = "";
  sharePasswordInput.focus();
}

function closeShareDialog() {
  shareDialog.hidden = true;
}

async function copyToButton(value, button, label) {
  await copyText(value);
  button.textContent = "Copied";
  setTimeout(() => {
    button.textContent = label;
  }, 1200);
}

async function publishShare(event) {
  event.preventDefault();
  sharePublishButton.disabled = true;
  shareStatus.classList.remove("error");
  shareStatus.textContent = "Publishing to ht-ml.app...";
  shareResult.hidden = true;
  const password = sharePasswordInput.value.trim();
  const passwordProtected = Boolean(password);
  try {
    const response = await fetch("/api/" + key + "/share", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(password ? { password } : {}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "publish failed");
    shareUrlInput.value = data.url || "";
    shareUpdateKeyInput.value = data.update_key || "";
    const unresolvedAssets = Array.isArray(data.unresolved_local_assets) ? data.unresolved_local_assets : [];
    const notices = Array.isArray(data.notices) ? data.notices : [];
    const warningCount = unresolvedAssets.length;
    const noticeCount = notices.length;
    const noticeSummary = noticeCount ? noticeText(noticeCount) : "";
    shareStatus.textContent =
      warningCount > 0
        ? `Published with ${warningCount === 1 ? "1 unresolved local asset" : `${warningCount} unresolved local assets`}${noticeSummary ? ` and ${noticeSummary}` : ""}.${passwordProtected ? " This page is PASSWORD-PROTECTED; viewers also need the password." : ""}`
        : noticeCount > 0
          ? `Published with ${noticeSummary}.${passwordProtected ? " This page is PASSWORD-PROTECTED; viewers also need the password." : ""}`
          : passwordProtected
            ? "Published. This page is PASSWORD-PROTECTED; viewers also need the password."
            : "Published. Anyone with the link can view this page.";
    shareResult.hidden = false;
    shareUrlInput.focus();
    shareUrlInput.select();
  } catch (error) {
    shareStatus.classList.add("error");
    shareStatus.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    sharePublishButton.disabled = false;
  }
}

function cancelArtifactLoadRecovery() {
  if (artifactLoadRecoveryTimer) clearTimeout(artifactLoadRecoveryTimer);
  artifactLoadRecoveryTimer = undefined;
}

// Retry a begin-load attempt that failed for a recoverable reason. Returns false once the
// backoff is exhausted so the caller can surface the terminal failure. A `superseded` or
// `out-of-order` outcome never lands here: another reviewer or a newer request in this same
// chrome owns the artifact, and retrying would fight it.
function scheduleArtifactLoadRecovery() {
  if (ended) return false;
  const delay = ARTIFACT_LOAD_RECOVERY_DELAYS_MS[artifactLoadRecoveryAttempt];
  if (delay === undefined) return false;
  artifactLoadRecoveryAttempt += 1;
  const sequence = artifactLoadRequestSequence;
  cancelArtifactLoadRecovery();
  artifactLoadRecoveryTimer = setTimeout(() => {
    artifactLoadRecoveryTimer = undefined;
    if (ended || sequence !== artifactLoadRequestSequence) return;
    replaceArtifactFrame({ recoveryRetry: true }).catch(() => {});
  }, delay);
  artifactLoadRecoveryTimer?.unref?.();
  return true;
}

// The backoff budget belongs to the load attempt that started it, not to the page: anything
// asking for a fresh load - a live reload, Reload artifact, a takeover - gets the whole budget
// again, and only the recovery timer's own retries spend it down. A page that carried an
// exhausted counter forward would have no retries left at all for the next outage.
async function replaceArtifactFrame({ recoveryRetry = false } = {}) {
  cancelArtifactLoadRecovery();
  if (!recoveryRetry) artifactLoadRecoveryAttempt = 0;
  clearTimeout(artifactSilenceTimer);
  // The iframe is sandboxed, so reload by resetting the iframe URL from chrome.
  if (!artifactSrc) {
    startLayoutGateCycle();
    // A host page is same-origin: reload it in place, at the address the host gave it, rather
    // than rewriting that address with a cache-busting query the host never asked to handle.
    if (sessionData.hostUrl) {
      try {
        frame.contentWindow?.location.reload();
      } catch {
        frame.src = sessionData.hostUrl;
      }
      return true;
    }
    const currentSrc = frame.src || "about:blank";
    frame.src = currentSrc + (currentSrc.includes("?") ? "&" : "?") + "reviewSurface_reload=" + Date.now();
    return true;
  }
  const requestSequence = ++artifactLoadRequestSequence;
  const requestId = `review-surface-load-${Date.now().toString(36)}-${requestSequence}-${Math.random().toString(36).slice(2)}`;
  const previousToken = artifactLoadToken;
  const preservePreviousLoad = () => {
    if (
      requestSequence === artifactLoadRequestSequence &&
      !ended &&
      previousToken &&
      artifactSpokeToken !== previousToken
    ) {
      armArtifactAvailabilityProbe(previousToken);
    }
    return false;
  };
  // Keep whatever is on screen, then try again later. A begin-load can fail for reasons that
  // clear on their own - the shared server is mid-restart, or its handoff map was reset by that
  // restart and this chrome's one re-handshake landed in the same outage window. Giving up here
  // is what leaves the review permanently unloaded.
  const recoverLater = () => {
    preservePreviousLoad();
    if (requestSequence !== artifactLoadRequestSequence) return false;
    if (scheduleArtifactLoadRecovery()) return false;
    // Out of retries. Only say so when there is nothing on screen to say it over: a chrome that
    // already shows an artifact keeps showing it rather than losing a usable review.
    if (!artifactLoadToken) {
      setLayoutGateFailure(
        "Review Surface could not load this artifact.",
        "The Review Surface server did not answer this review's load request. It usually restarted while this page was opening. Check and reload to reconnect.",
        "Check and reload",
        checkServerThenReload(
          "Review Surface could not load this artifact.",
          "Review Surface is still not answering. Start it again with your agent, then use Check and reload.",
        ),
      );
    }
    return false;
  };
  let load;
  let transportAttempt = 0;
  let handoffRefreshAttempted = false;
  while (true) {
    // An ended session still loads its page: links from other pages land on ended sessions, and
    // read-only is the point. Retries after a failure still stop on `ended` (recoverLater).
    if (requestSequence !== artifactLoadRequestSequence) return false;
    try {
      const response = await fetch("/api/" + key + "/artifact-loads/begin", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          request_id: requestId,
          request_sequence: requestSequence,
          chrome_load_token: chromeLoadToken,
        }),
      });
      const candidate = await response.json().catch(() => ({}));
      if (!response.ok) {
        const status = String(candidate?.status || "");
        if (status === "no-handoff") {
          // One re-handshake per attempt keeps a live reviewer from being ping-ponged; the
          // retry that follows is a whole fresh attempt, so the rule still holds.
          if (handoffRefreshAttempted) return recoverLater();
          handoffRefreshAttempted = true;
          try {
            const refreshed = await refreshChromeLoadHandoff(requestSequence);
            if (!refreshed) return false;
          } catch {
            return recoverLater();
          }
          continue;
        }
        if (status === "superseded") {
          setHandoffSuperseded(true);
          // The takeover banner sits in the conversation panel, which the layout gate overlay
          // covers whenever the gate is enabled. A chrome that never loaded the artifact would
          // otherwise show the checking spinner until the gate's max hold expires and then
          // reveal an empty frame, with the only recovery control hidden the whole time. Say it
          // on the overlay instead. Still no background retry: the reload is the user's to make.
          if (!artifactLoadToken) {
            setLayoutGateFailure(
              "This review is already open in another tab.",
              "Review Surface loads an artifact in one tab at a time. Take over here to move the review into this tab, or switch back to the tab that already has it.",
              "Take over here",
            );
          }
          return preservePreviousLoad();
        }
        if (status === "out-of-order") return preservePreviousLoad();
        throw new Error("failed to begin artifact load");
      }
      const candidateRevision = Number(candidate?.artifact_revision);
      const candidateToken = String(candidate?.artifact_load_token || "");
      if (!Number.isSafeInteger(candidateRevision) || candidateRevision < 0 || !candidateToken) {
        throw new Error("invalid artifact load");
      }
      load = { artifact_revision: candidateRevision, artifact_load_token: candidateToken };
      break;
    } catch {
      const delay = ARTIFACT_LOAD_BEGIN_RETRY_DELAYS_MS[transportAttempt++];
      if (delay === undefined) return recoverLater();
      await new Promise((resolve) => window.setTimeout(resolve, delay));
    }
  }
  if (requestSequence !== artifactLoadRequestSequence) return false;
  const revision = Number(load?.artifact_revision);
  const token = String(load?.artifact_load_token || "");
  if (!Number.isSafeInteger(revision) || revision < 0 || !token) return recoverLater();
  artifactLoadRecoveryAttempt = 0;
  artifactLoadRevision = revision;
  artifactLoadToken = token;
  artifactSpokeToken = "";
  inlineWhiteboardChannels.clear();
  setHandoffSuperseded(false);
  startLayoutGateCycle();
  frame.src = artifactFrameSrcForLoad({ revision, token });
  return true;
}

function resetFrame() {
  if (artifactResetPromise) return artifactResetPromise;
  const hasLiveInlineWhiteboard = [...inlineWhiteboardChannels].some(
    ([index, channel]) => channel.initialized && index !== overlayIndex,
  );
  if (!hasLiveInlineWhiteboard) {
    return replaceArtifactFrame();
  }
  artifactResetPromise = flushInlineWhiteboards()
    .then((flushed) => {
      if (!flushed) return false;
      return replaceArtifactFrame();
    })
    .finally(() => {
      artifactResetPromise = null;
    });
  return artifactResetPromise;
}

// ---------------------------------------------------------------------------
// Whiteboards. The artifact SDK embeds one sandboxed whiteboard frame in place
// of each rendered Mermaid diagram. The chrome owns every server round trip
// and serves all frames concurrently. The overlay hosts the same frame page
// fullscreen when an inline frame asks to maximize - the inline frame is
// suspended while the overlay owns that diagram so two editors never autosave
// one sidecar.
// ---------------------------------------------------------------------------

/** @type {Map<number, { diagramId: string, source: string, sourceHash: string }>} */
const whiteboards = new Map();
/** @type {number | null} */
let overlayIndex = null;
let overlayFrameReady = false;
let overlayChannelId = "";
let overlayOpeningIndex = null;
let nextWhiteboardFlushId = 0;
let artifactResetPromise = null;
let chromeRestartReloadPromise = null;
const whiteboardTeardowns = new Map();
const whiteboardFlushes = new Map();
const whiteboardSaveChains = new Map();
const inlineWhiteboardChannels = new Map();

function whiteboardTheme() {
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function postToWhiteboardOverlay(message) {
  if (whiteboardFrame.contentWindow && overlayChannelId) {
    whiteboardFrame.contentWindow.postMessage({ ...message, channelId: overlayChannelId }, "*");
  }
}

function postToInlineWhiteboard(index, message) {
  const channel = inlineWhiteboardChannels.get(index);
  if (channel?.window) channel.window.postMessage({ ...message, channelId: channel.channelId }, "*");
}

function postToWhiteboard(index, placement, message) {
  if (placement === "overlay") postToWhiteboardOverlay(message);
  else postToInlineWhiteboard(index, message);
}

async function fetchMermaidSources() {
  const response = await fetch("/api/" + key + "/mermaid-sources");
  if (!response.ok) throw new Error("could not read the artifact's Mermaid sources");
  const data = await response.json();
  return Array.isArray(data.sources) ? data.sources : [];
}

async function authenticateWhiteboardChannel(token) {
  const response = await fetch("/api/" + key + "/whiteboard-channel", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
  return response.ok;
}

function showWhiteboardError(text) {
  whiteboardError.textContent = text;
  whiteboardError.hidden = false;
  whiteboardOverlay.hidden = false;
}

function whiteboardRecord(index) {
  let record = whiteboards.get(index);
  if (!record) {
    record = { diagramId: "", source: "", sourceHash: "" };
    whiteboards.set(index, record);
  }
  return record;
}

async function handleWhiteboardReady(index, mode, isCurrent) {
  try {
    const sources = await fetchMermaidSources();
    const source = sources.find((item) => item.index === index);
    if (!source) throw new Error("this diagram's Mermaid source was not found in the artifact file");
    const savedResponse = await fetch("/api/" + key + "/whiteboard/" + index);
    const saved = savedResponse.ok ? (await savedResponse.json()).whiteboard : null;
    const record = whiteboardRecord(index);
    record.source = String(source.source || "");
    record.sourceHash = String(source.hash || "");
    if (!isCurrent()) return false;
    postToWhiteboard(index, mode, {
      type: "review-surface-whiteboard:init",
      mode,
      diagramIndex: index,
      diagramId: record.diagramId,
      source: record.source,
      sourceHash: record.sourceHash,
      saved,
      theme: whiteboardTheme(),
    });
    return true;
  } catch (error) {
    if (mode === "overlay") {
      showWhiteboardError("Could not open the whiteboard: " + (error instanceof Error ? error.message : String(error)));
    }
    return false;
  }
}

function showWhiteboardOverlay(index) {
  if (ended) return;
  overlayIndex = index;
  overlayFrameReady = false;
  overlayChannelId = "";
  inlineWhiteboardChannels.delete(index);
  whiteboardError.hidden = true;
  whiteboardOverlay.hidden = false;
  postToFrame({ type: "review-surface:suspendWhiteboard", diagramIndex: index });
  // A fresh document per open: the frame boots, posts ready, and receives its
  // init - no stale editor state can leak between opens.
  whiteboardFrame.src =
    "/whiteboard-frame?diagramIndex=" + encodeURIComponent(String(index)) + "&key=" + encodeURIComponent(key);
}

function finishWhiteboardClose(index) {
  whiteboardOverlay.hidden = true;
  whiteboardError.hidden = true;
  whiteboardFrame.src = "about:blank";
  overlayIndex = null;
  overlayFrameReady = false;
  overlayChannelId = "";
  inlineWhiteboardChannels.delete(index);
  if (!ended) postToFrame({ type: "review-surface:resumeWhiteboard", diagramIndex: index });
}

function whiteboardTeardownKey(index, placement) {
  return placement + ":" + index;
}

function beginWhiteboardTeardown(index, placement, onComplete) {
  const key = whiteboardTeardownKey(index, placement);
  const pending = whiteboardTeardowns.get(key);
  if (pending) {
    if (onComplete) pending.promise.then(onComplete);
    return pending.promise;
  }
  const flushId = `whiteboard-${++nextWhiteboardFlushId}`;
  let resolve;
  const promise = new Promise((complete) => {
    resolve = complete;
  });
  const teardown = { index, placement, flushId, promise, resolve, onComplete };
  whiteboardTeardowns.set(key, teardown);
  const message = { type: "review-surface-whiteboard:prepareTeardown", flushId };
  postToWhiteboard(index, placement, message);
  return promise;
}

function finishWhiteboardTeardown(index, message, placement) {
  const flushId = String(message.flushId || "");
  const key = whiteboardTeardownKey(index, placement);
  const teardown = whiteboardTeardowns.get(key);
  if (!teardown || teardown.index !== index || teardown.placement !== placement || teardown.flushId !== flushId) return;
  whiteboardTeardowns.delete(key);
  teardown.onComplete?.(true);
  teardown.resolve(true);
}

function failWhiteboardTeardown(index, message, placement) {
  const flushId = String(message.flushId || "");
  const key = whiteboardTeardownKey(index, placement);
  const teardown = whiteboardTeardowns.get(key);
  if (!teardown || teardown.index !== index || teardown.placement !== placement || teardown.flushId !== flushId) return;
  whiteboardTeardowns.delete(key);
  teardown.onComplete?.(false);
  teardown.resolve(false);
}

function whiteboardFlushKey(index, placement) {
  return placement + ":" + index;
}

function beginWhiteboardFlush(index, placement) {
  const flushKey = whiteboardFlushKey(index, placement);
  const pending = whiteboardFlushes.get(flushKey);
  if (pending) return pending.promise;
  const flushId = `whiteboard-flush-${++nextWhiteboardFlushId}`;
  let resolve;
  const promise = new Promise((complete) => {
    resolve = complete;
  });
  whiteboardFlushes.set(flushKey, { index, placement, flushId, promise, resolve });
  postToWhiteboard(index, placement, { type: "review-surface-whiteboard:flush", flushId });
  return promise;
}

function finishWhiteboardFlush(index, message, placement) {
  const flushId = String(message.flushId || "");
  const flushKey = whiteboardFlushKey(index, placement);
  const flush = whiteboardFlushes.get(flushKey);
  if (!flush || flush.index !== index || flush.placement !== placement || flush.flushId !== flushId) return;
  whiteboardFlushes.delete(flushKey);
  flush.resolve(Boolean(message.ok));
}

async function flushWhiteboardsBeforeChromeReload() {
  const flushes = [];
  for (const [index, channel] of inlineWhiteboardChannels) {
    if (channel.initialized && index !== overlayIndex) flushes.push(beginWhiteboardFlush(index, "inline"));
  }
  if (overlayIndex !== null && overlayFrameReady) flushes.push(beginWhiteboardFlush(overlayIndex, "overlay"));
  if (flushes.length === 0) return;
  let timeout;
  await Promise.race([
    Promise.all(flushes),
    new Promise((resolve) => {
      timeout = setTimeout(resolve, 1500);
    }),
  ]);
  clearTimeout(timeout);
}

async function flushInlineWhiteboards() {
  for (const [index, channel] of [...inlineWhiteboardChannels]) {
    if (!channel.initialized || index === overlayIndex) continue;
    if (!(await beginWhiteboardTeardown(index, "inline"))) return false;
  }
  return true;
}

function openWhiteboardOverlay(index) {
  if (ended || overlayIndex !== null || overlayOpeningIndex !== null) return;
  overlayOpeningIndex = index;
  beginWhiteboardTeardown(index, "inline", (flushed) => {
    if (overlayOpeningIndex !== index) return;
    overlayOpeningIndex = null;
    if (flushed && !ended && overlayIndex === null) showWhiteboardOverlay(index);
  });
}

function closeWhiteboard() {
  const index = overlayIndex;
  if (index === null) return;
  if (!overlayFrameReady) {
    finishWhiteboardClose(index);
    return;
  }
  beginWhiteboardTeardown(index, "overlay", (flushed) => {
    if (flushed && overlayIndex === index) finishWhiteboardClose(index);
  });
}

async function persistWhiteboardScene(index, message) {
  const response = await fetch("/api/" + key + "/whiteboard/" + index, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      source_hash: String(message.sourceHash || ""),
      text_metrics_version: Number(message.textMetricsVersion) || 0,
      scene: message.scene || null,
      baseline: message.baseline || null,
    }),
  });
  if (!response.ok) throw new Error("failed to save whiteboard scene");
}

function saveWhiteboardScene(index, message) {
  const previous = whiteboardSaveChains.get(index) || Promise.resolve();
  const result = previous.catch(() => {}).then(() => persistWhiteboardScene(index, message));
  const tail = result.catch(() => {});
  whiteboardSaveChains.set(index, tail);
  tail.finally(() => {
    if (whiteboardSaveChains.get(index) === tail) whiteboardSaveChains.delete(index);
  });
  return result;
}

function handleWhiteboardSave(index, message, mode) {
  const flushId = String(message.flushId || "");
  saveWhiteboardScene(index, message).then(
    () => {
      if (flushId) postToWhiteboard(index, mode, { type: "review-surface-whiteboard:saveResult", flushId, ok: true });
    },
    (error) => {
      if (flushId) {
        postToWhiteboard(index, mode, {
          type: "review-surface-whiteboard:saveResult",
          flushId,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );
}

function whiteboardSummaryText(summaryLines) {
  return (Array.isArray(summaryLines) ? summaryLines : [])
    .filter((line) => typeof line === "string")
    .slice(0, 50)
    .map((line) => line.slice(0, 300))
    .join("\n");
}

async function queueWhiteboardFeedback(index, message, mode) {
  const diagramId = whiteboardRecord(index).diagramId;
  try {
    // Persist the exact reviewed state before queueing, so the paths in the
    // prompt point at what the user actually saw.
    await saveWhiteboardScene(index, message);
    const response = await fetch("/api/" + key + "/whiteboard/" + index + "/feedback-files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scene: message.scene || null, pngDataUrl: String(message.pngDataUrl || "") }),
    });
    if (!response.ok) throw new Error("failed to write whiteboard feedback files");
    const files = await response.json();
    const note = String(message.note || "").slice(0, 4000);
    const summary = whiteboardSummaryText(message.summaryLines);
    const promptText =
      (note ? note + "\n\n" : "") +
      "Whiteboard edits to diagram " +
      (index + 1) +
      (diagramId ? " (" + diagramId + ")" : "") +
      ":\n" +
      (summary || "(no summary)") +
      "\n\nEdited scene JSON: " +
      String(files.scene_path || "") +
      (files.preview_path ? "\nPNG preview: " + String(files.preview_path) : "");
    enqueuePrompt({
      uid: "",
      prompt: promptText,
      selector: "",
      tag: "whiteboard",
      text: "Whiteboard: diagram " + (index + 1),
      target: {
        type: "excalidraw-scene",
        diagramIndex: index,
        diagramId,
        sourceHash: String(message.sourceHash || ""),
        scenePath: String(files.scene_path || ""),
        previewPath: String(files.preview_path || ""),
        imageFallback: Boolean(message.imageFallback),
        stats: message.stats && typeof message.stats === "object" ? message.stats : {},
      },
      // Re-queueing the same diagram's whiteboard before sending replaces the
      // earlier unsent prompt instead of stacking duplicates.
      [internalQueueKeyField]: "whiteboard:" + index,
    });
    // Queued from the whiteboard inside the artifact, like any other in-artifact prompt.
    pulseSheetDock();
    postToWhiteboard(index, mode, { type: "review-surface-whiteboard:queueResult", ok: true });
    if (mode === "overlay") closeWhiteboard();
  } catch (error) {
    postToWhiteboard(index, mode, {
      type: "review-surface-whiteboard:queueResult",
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

// Inline frames live inside the artifact iframe, so a live reload replaces
// them wholesale and they re-init against fresh sources on their own. Only an
// open overlay outlives the reload; tell it when its diagram's source changed
// underneath it so the frame can surface staleness (never silently merge).
async function refreshWhiteboardSource() {
  if (overlayIndex === null) return;
  const index = overlayIndex;
  try {
    const sources = await fetchMermaidSources();
    const source = sources.find((item) => item.index === index);
    const nextHash = source ? String(source.hash || "") : "";
    const record = whiteboardRecord(index);
    if (nextHash !== record.sourceHash) {
      record.source = source ? String(source.source || "") : "";
      record.sourceHash = nextHash;
      postToWhiteboardOverlay({
        type: "review-surface-whiteboard:sourceChanged",
        source: record.source,
        sourceHash: record.sourceHash,
      });
    }
  } catch {
    // Best effort - the staleness banner also re-arms on the next open.
  }
}

function validWhiteboardIndex(value) {
  const index = Number(value);
  return Number.isInteger(index) && index >= 0 && index <= 999 ? index : null;
}

function handleAuthenticatedWhiteboardMessage(index, message, mode) {
  if (message.type === "review-surface-whiteboard:save") handleWhiteboardSave(index, message, mode);
  if (message.type === "review-surface-whiteboard:queueFeedback") queueWhiteboardFeedback(index, message, mode);
  if (message.type === "review-surface-whiteboard:maximize" && mode === "inline") openWhiteboardOverlay(index);
  if (message.type === "review-surface-whiteboard:close" && mode === "overlay") closeWhiteboard();
  if (message.type === "review-surface-whiteboard:teardownReady") finishWhiteboardTeardown(index, message, mode);
  if (message.type === "review-surface-whiteboard:teardownFailed") failWhiteboardTeardown(index, message, mode);
  if (message.type === "review-surface-whiteboard:flushComplete") finishWhiteboardFlush(index, message, mode);
}

// Inline whiteboard frames are created by the SDK inside the artifact document,
// so a genuine one is always a direct child of the *current* artifact window.
// Descent - not the channel token - is what proves the sender is ours: the
// frame page is framable by any origin, so a token is not a secret an attacker
// cannot obtain. Without this, any window that could postMessage to this chrome
// (a page that framed it, or one holding a window.open handle) could open a
// channel and queue a fabricated prompt. Mirrors the artifact-message handler's
// `event.source !== frame.contentWindow` guard.
function isArtifactChildWindow(source) {
  if (!source) return false;
  try {
    // Reading `parent` on a cross-origin WindowProxy is permitted; the frame's
    // sandbox makes everything else about it opaque.
    return source.parent === frame.contentWindow;
  } catch {
    return false;
  }
}

function handleInlineWhiteboardMessage(event, message) {
  if (ended) return;
  if (!isArtifactChildWindow(event.source)) return;
  const index = validWhiteboardIndex(message.diagramIndex);
  if (index === null) return;
  if (message.type === "review-surface-whiteboard:ready") {
    if (inlineWhiteboardChannels.has(index)) return;
    const channelId = String(message.channelToken || "");
    if (!channelId) return;
    authenticateWhiteboardChannel(channelId).then((authenticated) => {
      if (!authenticated || ended || inlineWhiteboardChannels.has(index)) return;
      const channel = { window: event.source, channelId, initialized: false };
      inlineWhiteboardChannels.set(index, channel);
      whiteboardRecord(index).diagramId = String(message.diagramId || "");
      handleWhiteboardReady(index, "inline", () => inlineWhiteboardChannels.get(index) === channel).then(
        (initialized) => {
          if (inlineWhiteboardChannels.get(index) === channel) channel.initialized = initialized;
        },
      );
    });
    return;
  }
  const channel = inlineWhiteboardChannels.get(index);
  if (!channel || channel.window !== event.source || channel.channelId !== message.channelId) return;
  handleAuthenticatedWhiteboardMessage(index, message, "inline");
}

function handleOverlayWhiteboardMessage(event, message) {
  if (event.source !== whiteboardFrame.contentWindow || overlayIndex === null) return;
  const index = validWhiteboardIndex(message.diagramIndex);
  if (index === null || index !== overlayIndex) return;
  if (message.type === "review-surface-whiteboard:ready") {
    if (overlayFrameReady || overlayChannelId) return;
    const channelId = String(message.channelToken || "");
    if (!channelId) return;
    overlayChannelId = channelId;
    authenticateWhiteboardChannel(channelId).then(async (authenticated) => {
      const isCurrent = () =>
        overlayIndex === index && overlayChannelId === channelId && event.source === whiteboardFrame.contentWindow;
      if (!authenticated) {
        if (isCurrent()) overlayChannelId = "";
        return;
      }
      if (!isCurrent()) return;
      const initialized = await handleWhiteboardReady(index, "overlay", isCurrent);
      if (initialized && isCurrent()) overlayFrameReady = true;
    });
    return;
  }
  if (!overlayFrameReady || message.channelId !== overlayChannelId) return;
  handleAuthenticatedWhiteboardMessage(index, message, "overlay");
}

window.addEventListener("message", (event) => {
  const message = event.data || {};
  if (event.source === whiteboardFrame.contentWindow) {
    handleOverlayWhiteboardMessage(event, message);
  } else if (event.source !== frame.contentWindow) {
    handleInlineWhiteboardMessage(event, message);
  }
});

function loadFrame() {
  if (artifactSrc) {
    if (artifactLoadToken) {
      frame.src = artifactFrameSrcForLoad({ revision: artifactLoadRevision, token: artifactLoadToken });
    }
    replaceArtifactFrame().catch(() => {});
  }
}

function reloadArtifact() {
  closeMenus();
  resetFrame().then((reloaded) => {
    if (reloaded) refreshWhiteboardSource();
  });
}

async function reloadAfterServerRestart(reason) {
  if (chromeRestartReloadPromise) return chromeRestartReloadPromise;
  chromeRestartReloadPromise = reloadChromeAfterServerRestart(reason);
  return chromeRestartReloadPromise;
}

// Three outcomes, not two: a port that accepts a connection and then says nothing proves neither
// that the server is running nor that it is gone, and a probe that never settles would leave the
// control the user is holding disabled for as long as the browser's own network timeout takes.
async function probeChromeHealth() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_PROBE_TIMEOUT_MS);
  try {
    const res = await fetch("/health", { cache: "no-store", signal: controller.signal });
    return res.ok ? "running" : "not-running";
  } catch {
    return controller.signal.aborted ? "no-answer" : "not-running";
  } finally {
    clearTimeout(timer);
  }
}

// The replacement server usually binds within a second, but it is a fresh node process competing
// with whatever else the machine is doing, and several `review-surface` invocations can be racing for
// the same port. Reloading on a fixed short deadline regardless of whether anything is listening
// trades a recoverable page for the browser's connection-error page, which no Review Surface code can
// recover from. So wait for the port to answer, and if it never does, say so instead.
async function reloadChromeAfterServerRestart(reason = "") {
  let sawOutage = false;
  let healthy = false;
  let settled = false;
  // Keep the pre-outage behavior: a server that never actually went away is reloaded promptly.
  const settleDeadline = Date.now() + CHROME_RESTART_SETTLE_MS;
  const deadline = Date.now() + CHROME_RESTART_WAIT_MS;

  while (Date.now() < deadline) {
    // The bounded probe is what keeps this loop honest: a port that accepts and then says nothing
    // would otherwise hold one iteration open past the deadline, and neither the reload nor the
    // card below would ever happen.
    const outcome = await probeChromeHealth();
    healthy = outcome === "running";
    if (!healthy) sawOutage = true;
    if (healthy && (sawOutage || Date.now() >= settleDeadline)) {
      settled = true;
      break;
    }

    const probeDelay = Date.now() < settleDeadline ? CHROME_RESTART_PROBE_MS : CHROME_RESTART_SLOW_PROBE_MS;
    await new Promise((resolve) => setTimeout(resolve, probeDelay));
  }

  // A loop that ended on the deadline carries whatever the last probe happened to see, and in a
  // hidden tab the browser clamps these timers to seconds or minutes - so a single probe can be
  // the only one that ran. Neither answer may be trusted then: a stale failure claims a running
  // server is gone, and a stale success reloads into a port nothing is listening on.
  if (!settled) healthy = (await probeChromeHealth()) === "running";

  if (!healthy) {
    chromeRestartReloadPromise = null;
    setLayoutGateFailure(
      "Review Surface is not running.",
      "The Review Surface server restarted and did not come back. Start it again with your agent, then check and reload this page.",
      "Check and reload",
      checkServerThenReload(
        "Review Surface is not running.",
        "Review Surface is still not running. Start it again with your agent, then use Check and reload.",
      ),
      { sticky: true },
    );
    return;
  }

  // Unsent annotation text is the user's writing. A reload replays it, but it is still their
  // call when to interrupt the card they are typing into, so offer the reload instead of taking
  // it. The same applies to a page the user is only reading: the banner never reloads by itself.
  if (hasUnsentDraft()) {
    chromeRestartReloadPromise = null;
    // The line this page shows comes from the same reason its siblings were sent. An event that
    // named none leaves the branch that claims neither.
    setChromeOutdated(true, reason);
    return;
  }

  await flushWhiteboardsBeforeChromeReload();
  location.reload();
}

// The banner is shown at the moment a server goes away, and in the deliberate-stop case nothing
// is coming to replace it, so this button probes before it navigates for the same reason the
// not-running card does: a reload into a dead port lands on the browser's own error page.
async function reloadChromeForOutdatedBanner() {
  if (outdatedReloadInFlight) return;
  outdatedReloadInFlight = true;
  if (outdatedReloadButton) outdatedReloadButton.disabled = true;
  // The banner this click was made on: a later one carries a newer reason, and that line stands.
  const generation = chromeOutdatedGeneration;
  let outcome = "not-running";
  let navigating = false;
  try {
    outcome = await probeChromeHealth();
    if (outcome === "running") {
      navigating = true;
      await flushWhiteboardsBeforeChromeReload();
      location.reload();
    }
  } finally {
    if (!navigating) {
      outdatedReloadInFlight = false;
      if (outdatedReloadButton) outdatedReloadButton.disabled = false;
      if (outdatedText && generation === chromeOutdatedGeneration) {
        outdatedText.textContent =
          outcome === "no-answer"
            ? HEALTH_NO_ANSWER_COPY
            : "Review Surface is still not running. Start it again, then use Check and reload.";
      }
    }
  }
}

window.addEventListener("message", (event) => {
  if (event.source !== frame.contentWindow) return;

  const msg = event.data || {};
  const messageToken = String(msg.artifact_load_token || "");
  if (messageToken !== artifactLoadToken) return;
  const messageSequence = ++artifactMessageSequence;
  artifactSpokeToken = messageToken;
  clearTimeout(artifactSilenceTimer);
  // The page looks final (loaded, fonts in, diagrams drawn): show it now. The layout check keeps
  // running behind it and only feeds the warning inbox.
  if (msg.type === "review-surface:readyToShow") {
    handleLayoutGatePass();
    return;
  }
  if (msg.type === "review-surface:layoutDiagnostics") {
    const diagnosticSequence = ++layoutDiagnosticSequence;
    submitLayoutDiagnostics({
      complete: msg.complete !== false,
      targetPresenceComplete: msg.target_presence_complete === true,
      artifactRevision: msg.artifact_revision,
      artifactLoadToken: msg.artifact_load_token,
      artifactPassSequence: msg.artifact_pass_sequence,
      viewportWidth: msg.viewport_width,
      findings: msg.findings,
    })
      .then((result) => {
        if (messageToken !== artifactLoadToken || diagnosticSequence !== layoutDiagnosticSequence) return;
        if (Array.isArray(result?.warnings)) setLayoutWarnings(result.warnings);
        if (result?.status === "stale") {
          if (messageSequence === artifactMessageSequence) armArtifactAvailabilityProbe(messageToken);
          return;
        }
        // Any finished pass reveals, complete or not: a page that keeps changing (a clock, a
        // live list) never completes one, and used to sit behind the curtain until the hold limit.
        handleLayoutGatePass();
      })
      .catch(() => {});
    return;
  }
  // The artifact spoke, so it rendered and ran its SDK - there is nothing fatal to probe for.
  if (navigator.userActivation?.isActive !== false) {
    if (msg.type === "review-surface:closeFooterPanels") closeFooterPanels();
    // a click in the page with only pinned windows open: it annotates, and the pins glint
    if (msg.type === "review-surface:clickedOutside") glintPinnedWindows();
    if (msg.type === "review-surface:editQueued")
      editQueuedFromPage(
        Number(msg.index),
        String(msg.was ?? ""),
        msg.rect && typeof msg.rect === "object" ? msg.rect : null,
      );
  }
  if (msg.type === "review-surface:queuePrompt") {
    enqueuePrompt(msg.prompt);
    // Queued from inside the artifact, where the closed dock is the only sign it landed.
    pulseSheetDock();
  }
  if (msg.type === "review-surface:snapshot") {
    pendingSnapshot = msg.snapshot || "";
    // submitQueuedOnce throws to signal "nothing was delivered" - its own
    // finally already reset the end intent and it left the queue intact for a
    // retry, so the rejection has no remaining consumer here.
    submitQueued().catch(() => {});
  }
  if (msg.type === "review-surface:scroll") {
    lastScroll = { x: Number(msg.x) || 0, y: Number(msg.y) || 0 };
  }
  // the page has a note box open: on a phone the threads step aside while it is
  if (msg.type === "review-surface:composing") {
    document.body.classList.toggle("composing", msg.open === true);
    // its text field has focus (a keyboard is up or coming), or no longer
    frameFieldFocused = msg.open === true && msg.typing === true;
    // on a phone the footer's row is freed while a box is open: the page frame grew
    syncVisualViewport();
    if (msg.open === true) resyncVisibleAreaSoon();
  }
  if (msg.type === "review-surface:reviewState") {
    setReviewState(msg.state && typeof msg.state === "object" ? msg.state : null);
  }
  if (msg.type === "review-surface:reviewDraftUnrestorable") {
    discardUnrestorableDraft(String(msg.selector || ""));
  }
  if (msg.type === "review-surface:artifactAssetFailure") {
    reportArtifactFailures(
      [{ kind: "artifact-asset-unavailable", detail: String(msg.detail || "a local artifact asset failed to load") }],
      messageToken,
    ).catch(() => {});
  }
  if (msg.type === "review-surface:uploadAttachment") uploadAttachment(msg);
  // There is deliberately no attachment-delete message. See removeAttachment's
  // removal note below: the iframe cannot be trusted to decide a delete, and the
  // chrome cannot see every live reference, so reclamation is the sweeper's job.
  if (msg.type === "review-surface:sendQueuedPrompts") sendQueued();
  if (msg.type === "review-surface:sendPrompt") sendPromptNow(msg.prompt);
  if (msg.type === "review-surface:anchorLocated") placeAnchoredCard(msg);
  // like the page's other asks, opening a thread needs a real click on the page (review, round 28)
  if (
    msg.type === "review-surface:openThread" &&
    typeof msg.key === "string" &&
    navigator.userActivation?.isActive !== false
  )
    openChat(msg.key, { from: "marker" });
  if (msg.type === "review-surface:endSession" && usable(endButton)) endSession();
  if (msg.type === "review-surface:toggleAnnotationMode") toggleAnnotationMode();
  // Escape in the page with no box open
  if (msg.type === "review-surface:reportModeOff") setReportMode(false);
  // Only on a real click: the reviewer's click inside the frame activates this window too, and
  // without that an artifact script could navigate the reviewer away on its own.
  if (msg.type === "review-surface:openPage" && navigator.userActivation?.isActive !== false) {
    openReviewPage(msg.href);
  }
  // A report is sent and its link followed only on a real click in the box, never by a script.
  if (msg.type === "review-surface:report" && navigator.userActivation?.isActive !== false) sendHostReport(msg);
  if (msg.type === "review-surface:reportOpenLink" && navigator.userActivation?.isActive !== false) {
    openHostReportLink();
  }
});

// A link inside the artifact to another review page. The artifact frame cannot show that page (it
// refuses to be framed), so the chrome navigates itself - and only to this server's own page
// routes, as a root-relative path, so an artifact can never send the reviewer to another origin.
// `/open` is resolved to its session first rather than followed: a proxy in front of Review Surface
// that follows the redirect itself would otherwise leave the chrome running at the /open URL.
const REVIEW_PAGE_PATH = /^\/session\/[0-9a-f]{16}$/;

async function openReviewPage(href) {
  const path = String(href || "");
  if (REVIEW_PAGE_PATH.test(path)) {
    location.assign(path);
    return;
  }
  const file = path.startsWith("/open?") ? new URLSearchParams(path.slice("/open?".length)).get("file") : "";
  if (!file) return;
  let failure = "Review Surface did not answer.";
  try {
    const response = await fetch("/open?file=" + encodeURIComponent(file), {
      headers: { accept: "application/json" },
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && REVIEW_PAGE_PATH.test(String(data?.url || ""))) {
      location.assign(data.url);
      return;
    }
    failure = String(data?.error || "Review Surface could not open it.");
  } catch {
    // keep the default failure line
  }
  renderPageLinkFailure(file, failure);
}

function renderPageLinkFailure(file, failure) {
  if (!chatLog) return;
  const el = document.createElement("div");
  el.className = "bubble note";
  el.innerHTML =
    "<small>Link not opened</small><div>This page links to " +
    escapeHtml(file) +
    ", but " +
    escapeHtml(failure) +
    "</div>";
  chatLog.appendChild(el);
  scrollElementIntoView(el);
}

// The sandboxed artifact iframe can't reach the loopback server (opaque origin),
// so it hands captured image bytes here and the chrome performs the same-origin
// upload, then reports the server-vetted id back to the card.
// `targetKey` is the session the file is stored under: this page's by default, a thread's for a
// thread window's files. Only the chrome's own composers pass it; the page frame never can.
async function uploadAttachment(message, reportResult = postToFrame, signal, targetKey = key) {
  const localId = String(message.localId || "");
  if (!localId) return;
  // Echoed verbatim on every result so the artifact can tell a reply to ITS upload
  // from one still in flight for a previous document (E1). The chrome never
  // interprets it; it only round-trips it.
  const nonce = message.nonce;
  const bytes = message.bytes;
  let size;
  if (ArrayBuffer.isView(bytes)) {
    size = bytes.byteLength;
  } else {
    try {
      const byteLengthGetter = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "byteLength")?.get;
      size = byteLengthGetter ? byteLengthGetter.call(bytes) : NaN;
    } catch {
      size = NaN;
    }
  }
  if (!Number.isFinite(size) || size < 0) {
    reportResult({
      type: "review-surface:attachmentResult",
      nonce,
      localId,
      ok: false,
      error: "invalid upload payload",
    });
    return;
  }
  // Reject over-cap images before they hit the network: an over-cap upload aborts
  // mid-stream, and the browser can hang or reset instead of surfacing the 413, so
  // the chip would never leave "uploading". Catching it here guarantees the card
  // reaches its error+retry state. The server still enforces the cap authoritatively.
  if (attachmentMaxBytes > 0 && size > attachmentMaxBytes) {
    reportResult({
      type: "review-surface:attachmentResult",
      nonce,
      localId,
      ok: false,
      error: "File is larger than the " + formatByteLimit(attachmentMaxBytes) + " limit",
    });
    return;
  }
  // Confused-deputy guard: rate + cumulative-byte ceiling before touching the network.
  const now = Date.now();
  while (uploadTimestamps.length && now - uploadTimestamps[0] > UPLOAD_RATE_WINDOW_MS) uploadTimestamps.shift();
  if (uploadTimestamps.length >= UPLOAD_RATE_MAX) {
    reportResult({
      type: "review-surface:attachmentResult",
      nonce,
      localId,
      ok: false,
      error: "Too many uploads. Wait a moment and retry.",
    });
    return;
  }
  if (uploadedBytesTotal + size > UPLOAD_SESSION_BYTE_QUOTA) {
    reportResult({
      type: "review-surface:attachmentResult",
      nonce,
      localId,
      ok: false,
      error: "Upload limit reached for this session (" + formatByteLimit(UPLOAD_SESSION_BYTE_QUOTA) + ").",
    });
    return;
  }
  // In-flight ceiling: refuse rather than pile another large body onto the network
  // while the bound is full. The card keeps its retry affordance, and a settled
  // upload (below) frees a slot for the next.
  if (uploadsInFlight >= UPLOAD_MAX_IN_FLIGHT) {
    reportResult({
      type: "review-surface:attachmentResult",
      nonce,
      localId,
      ok: false,
      error: "Too many uploads in flight. Wait a moment and retry.",
    });
    return;
  }
  uploadTimestamps.push(now);
  uploadedBytesTotal += size;
  uploadsInFlight += 1;
  try {
    const response = await fetch("/api/" + targetKey + "/attachments", {
      method: "POST",
      headers: {
        "content-type": String(message.mime || "application/octet-stream"),
        // the name a file other than an image is kept under, and known by to the agent
        ...(message.name
          ? { "x-attachment-name": encodeURIComponent([...String(message.name)].slice(0, 200).join("")) }
          : {}),
      },
      body: bytes,
      signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Upload failed");
    reportResult({
      type: "review-surface:attachmentResult",
      nonce,
      localId,
      ok: true,
      id: (data.attachment && data.attachment.id) || "",
    });
  } catch (error) {
    reportResult({
      type: "review-surface:attachmentResult",
      nonce,
      localId,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    uploadsInFlight -= 1;
  }
}

// There is intentionally no eager attachment delete here. Removing a chip used to
// ask the chrome to DELETE the stored file once no queued prompt referenced it,
// but that check is not authoritative: attachments are content-addressed, so two
// tabs (or two cards) can hold the SAME id, and a chip that is ready but not yet
// queued in another tab is invisible from here. The delete was also driven by the
// untrusted iframe, making the chrome a confused deputy - a malicious artifact
// could destroy bytes a live card still needed, which then failed as `not-found`
// on send. Unreferenced files are reclaimed by the server's reference-aware TTL
// sweeper and the disk-cap backstop, which see every session's pending prompts
// at once. Deleting late is cheap; deleting bytes someone still needs is not.

loadFrame();

// A framing host's bell, in the slot the page's own bell had (README, "Framing hosts"). Only the
// framing window's answer shows it; the host owns what it shows and opens its own panel under it.
const hostWindow = window.parent && window.parent !== window ? window.parent : null;
let hostBellOpen = false;
// The origin of the framing window's first `review-surface-host:` message. Once known, only that origin is
// heard, and what the page tells the host about a report goes to that origin alone.
let hostOrigin = "";

function postToHost(message) {
  hostWindow?.postMessage(message, "*");
}

function renderHostBell(state) {
  const count = Math.max(0, Math.floor(Number(state.count) || 0));
  const problem = state.problem === true;
  hostBellOpen = state.open === true;
  hostBell.classList.toggle("has-unread", count > 0);
  hostBell.classList.toggle("has-problem", problem && count > 0);
  hostBell.setAttribute("aria-expanded", String(hostBellOpen));
  hostBell.setAttribute("aria-label", String(state.label || "Notifications"));
  hostBellCount.hidden = count === 0;
  hostBellCount.textContent = count ? String(count) : "";
}

function handleHostMessage(message) {
  if (message.type === "review-surface-host:carryBell") {
    hostBell.hidden = false;
  } else if (message.type === "review-surface-host:bellState" && !hostBell.hidden) {
    renderHostBell(message);
  } else if (message.type === "review-surface-host:carryReport") {
    carryHostReport(message);
  } else if (message.type === "review-surface-host:reportDone") {
    finishHostReport(message);
  } else if (message.type === "review-surface-host:viewport") {
    const asNumber = (value) => (value === null || value === "" ? Number.NaN : Number(value));
    const bottom = asNumber(message.bottom);
    if (!Number.isFinite(bottom) || bottom < 0) return;
    // top is optional (hosts that predate it send only bottom): absent is 0, the window's top
    const top = message.top === undefined ? 0 : asNumber(message.top);
    if (!Number.isFinite(top) || top < 0) return;
    if (bottom > 0 && top >= bottom) return;
    // a bottom of 0 is the host taking its word back: the chrome's own viewport alone counts again.
    // Kept while nothing is typed in, but not applied until a field has focus (visibleChromeArea).
    hostViewportBottom = bottom;
    hostViewportTop = bottom > 0 ? top : 0;
    syncVisualViewport();
  }
}

hostBell.onclick = () => {
  // a click on the bar is a click outside every popover here, as it always was
  closeFooterPanels();
  const rect = hostBell.getBoundingClientRect();
  postToHost({
    type: "review-surface:bellClick",
    rect: { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left },
  });
};

// A host's report mode (README, "Framing hosts"): the host names the button, its colour, the
// question and its choices; the page draws the toggle before the pen and, while it is pressed,
// a click in the page opens a report box instead of a note box. A report goes to the host alone,
// never to the agent's queue. The host's answer comes back to the box.
const REPORT_ANSWER_MS = 15000;
const REPORT_NO_ANSWER = "No answer came back; it may not have been sent. Your words are kept.";
/** @type {{ id: string, text: string, choice: string, selector: string } | null} */
let lastUnanswered = null;
// What the strip under the bar says in report mode when the host gives no `hint` of its own.
const REPORT_HINT =
  "Report mode: select an element on the page to describe the problem. Press Esc or the bug button to exit.";
/** @type {{ label: string, color: string, question: string, choices: { id: string, label: string, says: string }[], send: string, picture: boolean, hint: string } | null} */
let hostReport = null;
let reportMode = false;
let annotationBeforeReport = true;
/** @type {{ id: string, timer: any } | null} */
let reportPending = null;
// The link of the host's last answer: the page's box asks for it by click, never names it.
let reportLink = "";

function boundedText(value, max) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function hostReportFrom(message) {
  const label = boundedText(message.label, 60);
  const question = boundedText(message.question, 80);
  const send = boundedText(message.send, 32);
  const color =
    typeof message.color === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(message.color) ? message.color : "";
  const list = Array.isArray(message.choices) ? message.choices : [];
  // the question is optional (a host may let the choices speak for themselves), but text when given
  if (message.question !== undefined && typeof message.question !== "string") return null;
  if (!label || !send || !color || list.length < 2 || list.length > 4) return null;
  const choices = [];
  for (const choice of list) {
    const id = choice && typeof choice.id === "string" ? choice.id : "";
    const choiceLabel = boundedText(choice?.label, 24);
    if (!id || id.length > 32 || !choiceLabel || choices.some((known) => known.id === id)) return null;
    choices.push({ id, label: choiceLabel, says: boundedText(choice.says, 120) });
  }
  const hint = boundedText(message.hint, 140) || REPORT_HINT;
  return { label, color, question, choices, send, picture: message.picture === true, hint };
}

function carryHostReport(message) {
  // a thread window belongs to the page around it, and a report needs an origin to answer to
  if (embeddedThread || !/^https?:\/\//.test(hostOrigin)) return;
  const config = hostReportFrom(message);
  if (!config) return;
  hostReport = config;
  hostReportButton.hidden = false;
  hostReportButton.setAttribute("aria-label", config.label);
  if (typeof hostReportButton.style?.setProperty === "function") {
    hostReportButton.style.setProperty("--report-color", config.color);
  }
  if (typeof reportBanner.style?.setProperty === "function")
    reportBanner.style.setProperty("--report-color", config.color);
  if (reportMode) postToFrame(reportModeMessage());
  renderModeButtons();
}

function reportModeMessage() {
  if (!reportMode || !hostReport) return { type: "review-surface:setReportMode", enabled: false };
  // the strip's hint is the chrome's; the page is told only what its box shows
  const { label, color, question, choices, send, picture } = hostReport;
  return { type: "review-surface:setReportMode", enabled: true, label, color, question, choices, send, picture };
}

function renderModeButtons() {
  annotationSwitch.setAttribute("aria-pressed", String(annotation && !reportMode));
  hostReportButton.setAttribute("aria-pressed", String(reportMode));
  // the strip under the bar says how report mode works for as long as it is on
  const bannerWas = reportBanner.hidden;
  reportBanner.hidden = !(reportMode && hostReport);
  reportBannerText.textContent = reportMode && hostReport ? hostReport.hint : "";
  // the banner moves the page down: what shows of it changed
  if (bannerWas !== reportBanner.hidden) syncVisualViewport();
}

// Report mode turns annotating on (a click must reach an element) and, when it ends, puts back
// what was there before, unless the pen ended it, which asks for annotating.
function setReportMode(on, annotationAfter = annotationBeforeReport) {
  if (on === reportMode || (on && (!hostReport || ended))) return;
  reportMode = on;
  reportLink = "";
  if (on) {
    annotationBeforeReport = annotation;
    annotation = true;
  } else {
    annotation = annotationAfter;
    clearTimeout(reportPending?.timer);
    reportPending = null;
    lastUnanswered = null;
  }
  postToFrame(reportModeMessage());
  postToFrame({ type: "review-surface:setAnnotationMode", enabled: annotation && !ended });
  renderModeButtons();
}

hostReportButton.onclick = () => {
  closeFooterPanels();
  setReportMode(!reportMode);
};

function newReportId() {
  const cryptoApi = typeof crypto !== "undefined" ? crypto : null;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();
  return "r" + Date.now().toString(36) + Math.random().toString(36).slice(2);
}

// The page's box sent a report: checked against what the host offered, and passed to the host.
function sendHostReport(msg) {
  reportLink = "";
  const refuse = (notice) =>
    postToFrame({ type: "review-surface:reportDone", ok: false, notice, href: "", linkLabel: "" });
  if (!hostReport || !reportMode || ended || !hostOrigin) {
    refuse("This page can't send reports right now.");
    return;
  }
  const choice = hostReport.choices.find((known) => known.id === msg.choice);
  const text = typeof msg.text === "string" ? msg.text.trim().slice(0, 4000) : "";
  if (!choice || !text) {
    refuse("Say what is wrong and choose what happens to it.");
    return;
  }
  const element = msg.element && typeof msg.element === "object" ? msg.element : {};
  const field = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");
  const selector = field(element.selector, 1000);
  clearTimeout(reportPending?.timer);
  // the same words about the same element, resent after no answer came, keep their id, so a host
  // that did get the first one can tell it is the same report
  const id =
    lastUnanswered &&
    lastUnanswered.text === text &&
    lastUnanswered.choice === choice.id &&
    lastUnanswered.selector === selector
      ? lastUnanswered.id
      : newReportId();
  lastUnanswered = null;
  reportPending = {
    id,
    timer: setTimeout(() => {
      if (reportPending?.id !== id) return;
      reportPending = null;
      lastUnanswered = { id, text, choice: choice.id, selector };
      postToFrame({ type: "review-surface:reportDone", ok: false, notice: REPORT_NO_ANSWER, href: "", linkLabel: "" });
    }, REPORT_ANSWER_MS),
  };
  hostWindow?.postMessage(
    {
      type: "review-surface:report",
      id,
      choice: choice.id,
      text,
      picture: hostReport.picture && msg.picture === true,
      element: {
        selector,
        tag: field(element.tag, 40),
        text: field(element.text, 200),
        heading: field(element.heading, 120),
      },
      page: { key, file: filePath, title: String(document.title || "") },
    },
    hostOrigin,
  );
}

// A link in the host's answer: http(s), or a path on the host itself.
function hostLink(href) {
  if (typeof href !== "string" || !href.trim()) return "";
  try {
    const url = new URL(href, hostOrigin);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

function finishHostReport(message) {
  if (!reportPending || message.id !== reportPending.id) return;
  clearTimeout(reportPending.timer);
  reportPending = null;
  const ok = message.ok === true;
  reportLink = ok ? hostLink(message.href) : "";
  postToFrame({
    type: "review-surface:reportDone",
    ok,
    notice: boundedText(message.notice, 300) || (ok ? "Sent." : "That did not send."),
    href: reportLink,
    linkLabel: reportLink ? boundedText(message.linkLabel, 60) || "Open" : "",
  });
}

// The answer's link opens in the top window. The artifact frame may not navigate the top
// window itself, so its click lands here, and only the link the host gave is followed.
function openHostReportLink() {
  if (!reportLink) return;
  // single use: a later click (from the page, not the reader) cannot reopen it
  const link = reportLink;
  reportLink = "";
  try {
    window.top.location.href = link;
  } catch {
    // a host that keeps its top window to itself: the notice still says where it went
  }
}

if (hostWindow) {
  window.addEventListener("message", (event) => {
    if (event.source !== hostWindow) return;
    const message = event.data || {};
    const origin = typeof event.origin === "string" ? event.origin : "";
    if (hostOrigin && origin !== hostOrigin) return;
    if (!/^review-surface-host:/.test(String(message.type || ""))) return;
    // the first host message pins the host's origin: a later document in the framing window
    // (navigated elsewhere) is not heard. An opaque origin is never pinned and never trusted.
    if (!origin || origin === "null") return;
    if (!hostOrigin) hostOrigin = origin;
    handleHostMessage(message);
  });
  // focus is in this page after the bell's click, so Escape lands here: pass it on
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && hostBellOpen) postToHost({ type: "review-surface:bellClose" });
  });
  postToHost({ type: "review-surface:barHello" });
}

function toggleAnnotationMode() {
  if (ended) return;
  // the pen in report mode means "write notes": report mode ends, with annotating on
  if (reportMode) return setReportMode(false, true);
  annotation = !annotation;
  renderModeButtons();
  postToFrame({ type: "review-surface:setAnnotationMode", enabled: annotation });
}

annotationSwitch.onclick = toggleAnnotationMode;

sendButton.onclick = () => sendQueued(false);
if (usable(sendAndEndButton)) sendAndEndButton.onclick = () => sendQueued(true);
moreButton.onclick = () => {
  closeWarningsDrawer();
  toggleMenu(moreButton, moreMenu);
};
warningsButton.onclick = toggleWarningsDrawer;
warningsSelectAll.onchange = toggleSelectAllWarnings;
warningsQueueButton.onclick = queueSelectedWarningFixes;
// The one place a paste or drop is turned into a file list, so both surfaces see
// the same payload. Pasted screenshots arrive as items, not files, in some
// browsers; `.files` alone silently attaches nothing there.
function transferredFiles(dataTransfer) {
  const files = Array.from(dataTransfer?.files || []).filter(Boolean);
  if (files.length) return files;
  return Array.from(dataTransfer?.items || [])
    .filter((item) => item && item.kind === "file")
    .map((item) => item.getAsFile())
    .filter(Boolean);
}
// Finder/Explorer file copies put the copied file's name or path in text/plain;
// that placeholder must not land in the message beside the attached image. Real
// captions (any line that is not a pasted file's name) keep the default paste.
// Mirrors planClipboardPaste in artifact-sdk.js, which owns the same rule for
// the annotation card - this file is served raw and cannot import it.
function keepsClipboardText(text, files) {
  const lines = String(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return false;
  const names = files.map((file) => String(file?.name || "")).filter(Boolean);
  if (!names.length) return true;
  return !lines.every((line) =>
    names.some((name) => line === name || line.endsWith("/" + name) || line.endsWith("\\" + name)),
  );
}
// Wires one composer's attach button, file picker, paste, drop and chip buttons to its controller.
// Both composers go through here, so the sidebar and the This session chat attach the same way.
/**
 * @param {{ controller: ReturnType<typeof createChatAttachmentsController>, textarea: HTMLTextAreaElement, dropZone: HTMLElement, list: HTMLElement, attachButton: HTMLButtonElement, fileInput: HTMLInputElement, accepts?: () => boolean }} parts
 * `accepts` says whether the composer takes images right now (a side thread's chat window does not).
 */
function wireChatAttachments({ controller, textarea, dropZone, list, attachButton, fileInput, accepts = () => true }) {
  attachButton.onclick = () => fileInput.click();
  fileInput.addEventListener("change", () => {
    controller.addFiles(fileInput.files);
    fileInput.value = "";
  });
  textarea.addEventListener("paste", (event) => {
    if (!accepts()) return;
    const files = transferredFiles(event.clipboardData);
    const added = controller.addFiles(files);
    if (added && !keepsClipboardText(event.clipboardData?.getData("text/plain") || "", files)) event.preventDefault();
  });
  dropZone.addEventListener("dragover", (event) => {
    if (accepts() && Array.from(event.dataTransfer?.types || []).includes("Files")) {
      event.preventDefault();
      dropZone.classList.add("is-dropping");
    }
  });
  dropZone.addEventListener("dragleave", (event) => {
    const entering = /** @type {Node | null} */ (event.relatedTarget);
    if (!dropZone.contains(entering)) dropZone.classList.remove("is-dropping");
  });
  dropZone.addEventListener("drop", (event) => {
    dropZone.classList.remove("is-dropping");
    if (!accepts() || !Array.from(event.dataTransfer?.types || []).includes("Files")) return;
    event.preventDefault();
    const files = transferredFiles(event.dataTransfer);
    // A drag advertising Files with nothing enumerable: the default was already
    // consumed, so refuse visibly (like the card) instead of swallowing it.
    if (files.length) controller.addFiles(files);
    else controller.rejectUnreadableDrop();
  });
  list.addEventListener("click", (event) => {
    const target = /** @type {HTMLElement | null} */ (event.target);
    const remove = /** @type {HTMLElement | null} */ (target?.closest?.("[data-chat-attachment-remove]") || null);
    if (remove) controller.remove(String(remove.dataset.chatAttachmentRemove || ""));
    const retry = /** @type {HTMLElement | null} */ (target?.closest?.("[data-chat-attachment-retry]") || null);
    if (retry) controller.retry(String(retry.dataset.chatAttachmentRetry || ""));
  });
}
wireChatAttachments({
  controller: chatAttachmentController,
  textarea: chatInput,
  dropZone: chatComposer,
  list: chatAttachments,
  attachButton: chatAttachButton,
  fileInput: chatAttachInput,
});
// A file drop that misses the composer must not navigate the chrome away from
// the session (losing chips, uploads, and the SSE connection). Text drags stay
// untouched so dropping text into the textarea keeps working.
document.addEventListener("dragover", (event) => {
  if (Array.from(event.dataTransfer?.types || []).includes("Files")) event.preventDefault();
});
document.addEventListener("drop", (event) => {
  if (Array.from(event.dataTransfer?.types || []).includes("Files")) event.preventDefault();
});
chatInput.addEventListener("keydown", (event) => {
  if (enterSubmits(event)) {
    event.preventDefault();
    sendQueued(false);
  }
});
chatInput.addEventListener("input", hideSendHint);
copyPathButton.onclick = copyFilePath;
reloadArtifactButton.onclick = reloadArtifact;
exportArtifactButton.onclick = exportArtifact;
// a host may hide Publish link, Send page and end, and End session (REVIEW_SURFACE_MENU_HIDE), or
// disable them (REVIEW_SURFACE_MENU_DISABLE): a disabled item stays in the menu and does nothing
/** @param {HTMLElement | null} button */
function usable(button) {
  return Boolean(button) && button?.getAttribute?.("aria-disabled") !== "true";
}
if (usable(shareArtifactButton)) shareArtifactButton.onclick = openShareDialog;
shareCloseButton.onclick = closeShareDialog;
shareCancelButton.onclick = closeShareDialog;
shareForm.addEventListener("submit", publishShare);
shareDialog.addEventListener("click", (event) => {
  if (event.target === shareDialog) closeShareDialog();
});
copyShareUrlButton.onclick = () => copyToButton(shareUrlInput.value, copyShareUrlButton, "Copy URL");
copyUpdateKeyButton.onclick = () => copyToButton(shareUpdateKeyInput.value, copyUpdateKeyButton, "Copy key");
if (usable(endButton))
  endButton.onclick = () => {
    closeMenus();
    endSession();
  };
handoffTakeoverButton.onclick = () => location.reload();
if (outdatedReloadButton) outdatedReloadButton.onclick = () => reloadChromeForOutdatedBanner();
if (outdatedDismissButton) outdatedDismissButton.onclick = () => setChromeOutdated(false);
document.addEventListener("mousedown", (event) => {
  const target = /** @type {Node} */ (event.target);
  if (!moreMenu.hidden && !moreWrap.contains(target)) setMenuOpen(moreButton, moreMenu, false);
  if (warningsDrawerOpen && !warningsWrap.contains(target)) closeWarningsDrawer();
});
// A non-modal popover closes when focus leaves it, so keyboard users are never stranded inside a
// panel they cannot see the end of.
warningsWrap.addEventListener("focusout", (event) => {
  const next = /** @type {Node | null} */ (event.relatedTarget);
  if (warningsDrawerOpen && next && !warningsWrap.contains(next)) closeWarningsDrawer();
});
whiteboardCloseButton.onclick = closeWhiteboard;
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (!whiteboardOverlay.hidden) {
      closeWhiteboard();
    } else if (!shareDialog.hidden) {
      closeShareDialog();
    } else if (!threadsMenu.hidden) {
      setThreadsMenuOpen(false);
      threadsButton.focus();
    } else if (!threadModal.hidden) {
      minimizeThread();
    } else if (openChatWindows().length) {
      // the window in front (the one pressed or opened last)
      const unpinned = openChatWindows().filter((win) => !pinnedChats.has(win.chat));
      // the front window that can close; with only pinned ones open, the front one flashes
      const front = frontOf(unpinned.length ? unpinned : openChatWindows());
      if (front) closeChat(front);
    } else if (warningsDrawerOpen) {
      closeWarningsDrawer({ restoreFocus: true });
    } else if (!moreMenu.hidden) {
      closeMenus();
    } else if (sheetOpen && isMobileSheet()) {
      setSheetOpen(false);
    } else {
      closeMenus();
      // with nothing else to close, Escape leaves report mode (the host's own panel comes first)
      if (reportMode && !hostBellOpen) setReportMode(false);
    }
  }
});
// Capture phase so the mode hotkey fires no matter where focus is in the chrome - including
// mid-keystroke in chatInput or an annotation-card textarea - without disturbing normal typing.
document.addEventListener(
  "keydown",
  (event) => {
    if (!isModeToggleHotkeyEvent(event)) return;
    event.preventDefault();
    toggleAnnotationMode();
  },
  true,
);
frame.addEventListener("load", () => {
  // a new document has no note box open yet; it says so again if a replayed draft opens one
  document.body.classList.remove("composing");
  if (frameFieldFocused) {
    frameFieldFocused = false;
    syncVisualViewport();
  }
  if (artifactSpokeToken !== artifactLoadToken) armArtifactAvailabilityProbe(artifactLoadToken);
  if (reportMode) postToFrame(reportModeMessage());
  postToFrame({ type: "review-surface:setAnnotationMode", enabled: annotation && !ended });
  // Replay the pre-reload scroll position so hot reloads don't jump the artifact to the top.
  postToFrame({ type: "review-surface:restoreScroll", x: lastScroll.x, y: lastScroll.y });
  if (lastReviewState) postToFrame({ type: "review-surface:restoreReviewState", state: lastReviewState });
  postAnnotationMarkers(true);
  postThreadMarkers(true);
  pinnedWindowsPosted = false;
  if (footerPanelOpen()) syncFooterPanel(true);
  else {
    footerPanelPosted = false;
    syncFooterPanel();
  }
  if (overlayIndex !== null) {
    inlineWhiteboardChannels.delete(overlayIndex);
    postToFrame({ type: "review-surface:suspendWhiteboard", diagramIndex: overlayIndex });
  }
});

initializeLayoutGate();

// The live stream is how the server tells this page what it did not ask for: the agent replied,
// the page was rewritten, the review ended. Sending never uses it; that is plain requests. Each
// open stream holds one of the browser's six connections to this host for as long as it is open,
// so six open tabs used to stall every request from every tab. Only a tab someone can see needs
// it: a hidden tab closes its stream, and on reopening the server's snapshot (chat, presence,
// ended, reload count) catches it up on what it missed.
/** @type {EventSource | null} */
let liveStream = null;
let renderedChat = chatEntries(initialChat);
/** @type {{ boot: string, version: string, count: number } | null} */
let seenReloadState = readReloadState(sessionData.initialReloadState);

function readReloadState(value) {
  const count = Number(value?.count);
  return typeof value?.boot === "string" && Number.isFinite(count)
    ? { boot: value.boot, version: String(value.version || ""), count }
    : null;
}

function reloadStateOf(event) {
  return readReloadState(JSON.parse(event?.data || "{}"));
}

function chatEntries(chat) {
  return (Array.isArray(chat) ? chat : [])
    .map((item) => ({ role: String(item?.role || ""), text: String(item?.text || "") }))
    .filter((item) => item.text && item.role !== "thinking");
}

function chatShowsAll(chat) {
  if (chat.length > renderedChat.length) return false;
  return renderedChat.every((item, index) =>
    index < chat.length ? item.role === chat[index].role && item.text === chat[index].text : item.role === "user",
  );
}

async function noticeServerGone() {
  if (chromeRestartReloadPromise || (outdatedBanner && !outdatedBanner.hidden)) return;
  if ((await probeChromeHealth()) !== "not-running") return;
  if (chromeRestartReloadPromise || (outdatedBanner && !outdatedBanner.hidden)) return;
  setChromeOutdated(true, "");
}

function reloadArtifactFrame() {
  resetFrame().then((reloaded) => {
    if (reloaded) refreshWhiteboardSource();
  });
}

function openLiveStream() {
  if (liveStream) return;
  const stream = new EventSource("/events/" + key);
  liveStream = stream;
  stream.addEventListener("reload", (event) => {
    seenReloadState = reloadStateOf(event) ?? seenReloadState;
    reloadArtifactFrame();
  });
  // Sent on every (re)connect: a count that moved while the stream was closed is a rewrite this
  // page missed. A different server means the count restarted, so what changed is unknown and
  // the page reloads once; one running another version also missed the shutdown notice a
  // connected tab would have had, so it raises that notice itself.
  stream.addEventListener("reload-count", (event) => {
    const state = reloadStateOf(event);
    if (!state) return;
    const previous = seenReloadState;
    seenReloadState = state;
    if (!previous || chromeRestartReloadPromise) return;
    if (previous.boot !== state.boot) {
      if (previous.version && state.version && previous.version !== state.version) {
        setChromeOutdated(true, "upgrade");
      }
      reloadArtifactFrame();
    } else if (previous.count !== state.count) {
      reloadArtifactFrame();
    }
  });
  stream.addEventListener("chrome-reload", (event) => reloadAfterServerRestart(shutdownEventReason(event)));
  // The replacement server serves a different artifact's review. This page keeps working against
  // it; it is only running the previous version of the chrome, which is the user's to act on.
  stream.addEventListener("chrome-outdated", (event) => setChromeOutdated(true, shutdownEventReason(event)));
  stream.addEventListener("agent-reply", (event) => {
    const text = JSON.parse(event.data).text;
    addChat("agent", text);
    if (text) renderedChat.push({ role: "agent", text: String(text) });
    noteAgentReply(text);
    refreshPageChat();
  });
  stream.addEventListener("agent-thinking", () => refreshPageChat());
  // Another tab or device changed this page's queued notes.
  stream.addEventListener("queue-changed", (event) => {
    try {
      if (JSON.parse(event.data).revision === queueBase?.revision) return;
    } catch {
      // read the list anyway
    }
    void syncQueue({ pull: true });
  });
  stream.addEventListener("queued-notes", (event) => {
    try {
      void claimPushedNotes(JSON.parse(event.data).notes || []);
    } catch {
      // a malformed push claims nothing
    }
  });
  // Every reopen resends the whole chat. Rebuilding an unchanged one would scroll the reader to the
  // end and drop a message still being sent, so only a chat that changed is rebuilt.
  stream.addEventListener("chat-sync", (event) => {
    const chat = JSON.parse(event.data).chat || [];
    const entries = chatEntries(chat);
    if (chatShowsAll(entries)) return;
    renderedChat = entries;
    syncChat(chat);
  });
  stream.addEventListener("agent-presence", (event) => {
    setAgentPresence(JSON.parse(event.data).state);
    refreshPageChat();
  });
  stream.addEventListener("layout-warnings", (event) => setLayoutWarnings(JSON.parse(event.data).warnings || []));
  stream.addEventListener("ended", () => markSessionEnded());
  stream.addEventListener("thread-linked", () => openThreadsStream());
  // A reconnecting stream means this chrome may have missed updates while it was away.
  let checkedOutage = false;
  stream.addEventListener("open", () => {
    checkedOutage = false;
    refreshLayoutWarnings();
    // whatever the other devices did to the queued notes while this tab was away or asleep
    void syncQueue({ pull: true });
  });
  stream.addEventListener("error", () => {
    if (checkedOutage || liveStream !== stream || stream.readyState === EventSource.OPEN) return;
    checkedOutage = true;
    noticeServerGone();
  });
}

function closeLiveStream() {
  liveStream?.close();
  liveStream = null;
}

document.addEventListener("visibilitychange", () => (document.hidden ? closeLiveStream() : openLiveStream()));
if (!document.hidden) openLiveStream();

// Threads: conversations beside the pages, each its own session. The footer lists every live one -
// this page's first, then those on other pages, which can continue here - and counts the ones with
// a reply you have not seen (seen counts live in localStorage, so the count follows you from page
// to page); clicking one opens it in the thread window,
// a central window over this page that keeps running when minimized. The list arrives on its own
// stream, opened only once the page has a thread: every stream is one of the six connections a
// browser allows per host. While the tab is hidden it stays open only while a thread is live, so a
// reply that lands while you are elsewhere can raise a desktop notification that opens the thread.
const threadsWrap = /** @type {HTMLDivElement} */ (document.getElementById("threadsWrap"));
const threadsButton = /** @type {HTMLButtonElement} */ (document.getElementById("threadsButton"));
const threadsCount = /** @type {HTMLSpanElement} */ (document.getElementById("threadsCount"));
const threadsMenu = /** @type {HTMLDivElement} */ (document.getElementById("threadsMenu"));
const threadsList = /** @type {HTMLDivElement} */ (document.getElementById("threadsList"));
const threadsNotify = /** @type {HTMLButtonElement} */ (document.getElementById("threadsNotify"));
const threadsArchivedLabel = /** @type {HTMLDivElement} */ (document.getElementById("threadsArchivedLabel"));
const threadsArchivedList = /** @type {HTMLDivElement | null} */ (document.getElementById("threadsArchivedList"));
const threadsOtherLabel = /** @type {HTMLDivElement} */ (document.getElementById("threadsOtherLabel"));
const threadsOtherList = /** @type {HTMLDivElement} */ (document.getElementById("threadsOtherList"));
const threadsNew = /** @type {HTMLFormElement} */ (document.getElementById("threadsNew"));
const threadsNewText = /** @type {HTMLTextAreaElement} */ (document.getElementById("threadsNewText"));
const threadsNewAgents = /** @type {HTMLDivElement} */ (document.getElementById("threadsNewAgents"));
const threadsTabs = /** @type {HTMLDivElement} */ (document.getElementById("threadsTabs"));
const threadsMore = /** @type {HTMLButtonElement} */ (document.getElementById("threadsMore"));
const threadsPrev = /** @type {HTMLButtonElement} */ (document.getElementById("threadsPrev"));
const threadsNext = /** @type {HTMLButtonElement} */ (document.getElementById("threadsNext"));
// The right-hand end of the footer: "This page" beside the queue and its Send.
const threadsPageTab = /** @type {HTMLDivElement} */ (document.getElementById("threadsPageTab"));
/** @type {{ id: string, label: string, title: string, prefix: string }[]} */
const threadAgents = Array.isArray(sessionData.threadAgents) ? sessionData.threadAgents : [];
const threadModal = /** @type {HTMLDivElement} */ (document.getElementById("threadModal"));
const threadScrim = /** @type {HTMLDivElement} */ (document.getElementById("threadScrim"));
const threadModalTitle = /** @type {HTMLHeadingElement} */ (document.getElementById("threadModalTitle"));
const threadModalPresence = /** @type {HTMLSpanElement} */ (document.getElementById("threadModalPresence"));
const threadOpenTab = /** @type {HTMLAnchorElement} */ (document.getElementById("threadOpenTab"));
const threadMinimize = /** @type {HTMLButtonElement} */ (document.getElementById("threadMinimize"));
const threadFrames = /** @type {HTMLDivElement} */ (document.getElementById("threadFrames"));
const embeddedThread = Boolean(sessionData.embedded);
/** @type {any[]} */
let threads = [];
// The footer's "This page" tab (see pageChatThread): declared here because the footer's first
// render runs before that section.
const pageChatKey = "page:" + key;
// The host's message-feed conversations, shown beside the threads (see refreshFeed).
/** @type {any[]} */
let feedThreads = [];
// Conversations you opened stay listed after you read them, until the page reloads.
/** @type {Map<string, any>} */
const feedKeep = new Map();

/** @type {Map<string, number> | null} */
let threadReplyCounts = null;
/** @type {Map<string, HTMLIFrameElement>} */
const threadFrameByKey = new Map();
let activeThread = "";
// Each chat's unsent text while it is not shown (the chat a window shows, and what it last drew,
// are the window's own: see ChatWindow).
/** @type {Map<string, string>} */
const chatDrafts = new Map();
let threadsStream = /** @type {EventSource | null} */ (null);

/** @param {string} threadKey */
function threadSeenCount(threadKey) {
  try {
    return Number(window.localStorage.getItem("review-surface:thread-seen:" + threadKey)) || 0;
  } catch {
    return 0;
  }
}

/** @param {any} thread */
function markThreadSeen(thread) {
  try {
    window.localStorage.setItem("review-surface:thread-seen:" + thread.key, String(thread.agent_replies || 0));
  } catch {
    // storage unavailable: the badge simply forgets across reloads
  }
}

function chatShowing() {
  return !document.hidden && openChatWindows().length > 0;
}

function threadWindowShowing() {
  return !threadModal.hidden && !document.hidden;
}

/** @param {any} thread */
function threadUnread(thread) {
  if (thread.key === activeThread && threadWindowShowing()) return false;
  if (openWindowOf(thread.key) && !document.hidden) return false;
  if (thread.feed) return Boolean(thread.feedUnread);
  return (thread.agent_replies || 0) > threadSeenCount(thread.key);
}

/** @param {any} thread */
function threadPresenceLabel(thread) {
  if (thread.pageChat) {
    if (thread.status === "ended") return "Ended";
    if (thread.presence === "working") return "Working…";
    if (thread.presence === "listening") return "Ready";
    if (thread.presence === "push") return "Ready";
    return "Offline";
  }
  if (thread.feed) return thread.asks?.length ? "Needs you" : thread.feedUnread ? "New" : "";
  if (thread.status === "ended") return "Ended";
  if (thread.archived) return "Archived";
  if (thread.presence === "working") return "Working…";
  if (thread.presence === "listening") return "Ready";
  // Its engine is still writing the first answer, and only polls once that is sent.
  if (!thread.agent_replies) return "Starting…";
  // Whose turn it is, from what the thread recorded: true for a kept-awake Study agent and for an
  // agent that asked mid-run and reads the answer when it next checks.
  if (thread.state === "agent-working") return "Waking up…";
  return "Ready";
}

/** A thread from an older server carries no `here`; it was always this page's own.
 * @param {any} thread */
function threadHere(thread) {
  return thread.here !== false;
}

// A hidden tab holds the threads stream only for a live thread on its own page: held for every
// thread anywhere, every hidden tab would hold one and the sixth tab would hang again.
/** @param {any} thread */
function threadHeldWhileHidden(thread) {
  return threadHere(thread) && threadLive(thread);
}

/** @param {any} thread */
function threadLive(thread) {
  if (thread.status === "ended" || thread.archived) return false;
  return thread.presence === "working" || thread.presence === "listening" || !thread.agent_replies;
}

/** @param {boolean} open */
function setThreadsMenuOpen(open) {
  // its explanation closes with it, so it opens again without it (driver, round 23)
  if (!open) {
    const info = document.getElementById("threadsInfoText");
    if (info) info.hidden = true;
    document.getElementById("threadsInfo")?.setAttribute("aria-expanded", "false");
    document.getElementById("threadsInfo")?.classList.remove("is-open");
    stopTyping(threadsNewText);
  }
  // closing it puts it back in its place at its size (setMenuOpen); it does not move (round 48)
  setMenuOpen(threadsButton, threadsMenu, open);
  // opened, it is in front of every window; pinned windows it would cover step aside (round 49)
  if (open) {
    bringToFront(threadsWrap);
    makeRoomFor(threadsMenu);
  } else {
    if (threadsWrap?.style) threadsWrap.style.zIndex = "";
    stepBackFrom(threadsMenu);
  }
  // a hidden list runs no animation: drawn again on opening, an Undo's bar starts where its time
  // has got to, not from the beginning (driver, round 22; the Queued list does the same)
  if (open && endingThreads.size) renderThreads();
}

// A press on the Threads or Queued panel brings it in front of a window moved over it, as a press
// on a window does (driver, round 51)
threadsWrap?.addEventListener?.("pointerdown", () => bringToFront(threadsWrap), true);

/** @param {any} thread */
function threadItem(thread) {
  if (endingThreads.has(thread.key)) return endingThreadRow(thread.key);
  const row = document.createElement("div");
  row.className = "thread-row";
  const item = document.createElement("button");
  item.type = "button";
  item.className = "menu-item thread-item" + (threadUnread(thread) ? " unread" : "");
  item.setAttribute("role", "menuitem");
  item.dataset.threadKey = thread.key;
  const title = document.createElement("span");
  title.className = "thread-item-title";
  title.textContent = thread.title;
  const meta = document.createElement("span");
  meta.className = "thread-item-meta";
  const started = Array.isArray(thread.pages) ? thread.pages[0] : null;
  meta.textContent =
    threadPresenceLabel(thread) + (!threadHere(thread) && started ? " · started on " + started.title : "");
  item.appendChild(title);
  item.appendChild(meta);
  if (thread.last_agent_reply?.text) {
    const snippet = document.createElement("span");
    snippet.className = "thread-item-snippet";
    snippet.textContent = thread.last_agent_reply.text;
    item.appendChild(snippet);
  }
  // picked from the panel, it opens in the panel's place (driver, round 50), and windows that
  // stepped aside for the panel stay aside rather than slide back under it
  item.onclick = () => openChat(thread.key, { from: "panel" });
  row.appendChild(item);
  // Ending a thread happens here, where threads are managed: an icon button like the Queued
  // list's, and the same Undo - the thread ends only once its Undo has run out (driver, round 21).
  if (threadHere(thread) && thread.archived && thread.status !== "ended" && !embeddedThread) {
    const back = document.createElement("button");
    back.type = "button";
    back.className = "queue-item-remove thread-end thread-restore";
    back.setAttribute("aria-label", "Bring this thread back");
    back.title = "Bring this thread back";
    back.innerHTML = THREAD_ICON_RESTORE;
    back.onclick = (event) => {
      event.stopPropagation();
      setThreadArchived(thread.key, false);
    };
    row.appendChild(back);
  }
  if (
    threadHere(thread) &&
    !thread.archived &&
    thread.status !== "ended" &&
    !thread.feed &&
    !thread.pageChat &&
    !embeddedThread
  ) {
    const end = document.createElement("button");
    end.type = "button";
    end.className = "queue-item-remove thread-end";
    end.setAttribute("aria-label", "Archive this thread (you can undo)");
    end.title = "Archive this thread";
    end.innerHTML = THREAD_ICON_END;
    end.onclick = (event) => {
      event.stopPropagation();
      endThreadSoon(thread.key);
    };
    row.appendChild(end);
  }
  if (!threadHere(thread) && !embeddedThread && !thread.feed) {
    const carry = document.createElement("button");
    carry.type = "button";
    carry.className = "thread-continue";
    carry.textContent = "Continue here";
    carry.title = "Add this thread to this page and open it. It remains on its other pages.";
    carry.onclick = () => void continueThreadHere(thread.key, carry);
    row.appendChild(carry);
  }
  return row;
}

// The footer's tabs, like a chat dock: one per thread, unread and most recent first, as many as
// the footer has room for; the rest are behind "+N", which opens the full list.
/** @param {any} thread */
function threadTab(thread) {
  const tab = document.createElement("button");
  tab.type = "button";
  tab.className =
    "thread-tab" +
    (thread.pageChat ? " page-tab" : "") +
    (threadUnread(thread) ? " unread" : "") +
    (thread.key === activeThread || openWindowOf(thread.key) ? " active" : "");
  tab.dataset.threadKey = thread.key;
  // counted by "+N" when out of view: a thread of this page, not a message from the feed
  if (threadHere(thread) && !thread.feed && !thread.pageChat) tab.dataset.here = "1";
  const started = Array.isArray(thread.pages) ? thread.pages[0] : null;
  // This page's tab says whom it talks to (driver, round 18), the others their full title
  tab.title = thread.pageChat
    ? "This session's agent · " + threadPresenceLabel(thread)
    : thread.title +
      (threadHere(thread) || !started ? "" : " - started on " + started.title) +
      " - " +
      threadPresenceLabel(thread);
  const title = document.createElement("span");
  title.className = "thread-tab-title";
  title.textContent = thread.title;
  tab.appendChild(title);
  // A second click on an open chat's tab folds it away again, like the queue's button.
  tab.onclick = () => {
    const open = openWindowOf(thread.key);
    // a pinned window is not folded by its tab: it comes in front and flashes (round 50)
    if (open) {
      if (pinnedChats.has(thread.key)) raiseWindow(open);
      closeChat(open);
    } else openChat(thread.key, { from: "tab" });
  };
  return tab;
}

// Every tab stays in the row, which scrolls sideways when they do not fit (driver, round 17). When
// they do not, the row pages by whole tabs (driver, round 27): every tab takes the same width, sized
// so a whole number of them fill the row beside the arrows and "+N"; the row snaps to a tab's edge,
// so at rest every tab in view is whole and none is faded or cut; an arrow moves by a row of tabs.
// "+N", right of the right arrow, counts this page's threads whose tabs are out of view. It is
// worked out from which tabs a row holds, not from pixels, so it never flickers mid-scroll; with
// only this page's threads it is simply how many tabs there are less how many fit.
const TAB_MIN_WIDTH = 190;
const TAB_GAP = 6;
let tabPage = { size: 0, step: 0 };
/** gives `count` tabs one width that fills `room` exactly, and returns it
 * @param {number} room @param {number} count */
function shareTabRow(room, count) {
  const width = (room - (count - 1) * TAB_GAP) / count;
  threadsTabs.style.setProperty?.("--tab-w", width + "px");
  threadsTabs.classList.add("paged");
  return width;
}
const tabsThatFit = (/** @type {number} */ room) =>
  Math.max(1, Math.floor((room + TAB_GAP) / (TAB_MIN_WIDTH + TAB_GAP)));
function layoutThreadTabs() {
  const count = threadsTabs.children.length;
  threadsWrap.classList.toggle("has-tabs", count > 0);
  // first with the tabs at their own widths and no arrows: do they fit as they are?
  threadsTabs.classList.remove("paged");
  threadsTabs.style.removeProperty?.("--tab-w");
  threadsPrev.hidden = true;
  threadsNext.hidden = true;
  threadsMore.hidden = true;
  tabPage = { size: 0, step: 0 };
  if (count && threadsTabs.scrollWidth - threadsTabs.clientWidth > 1) {
    if (count <= tabsThatFit(threadsTabs.clientWidth)) {
      // all fit at the shared width: they share the row and no arrows show; the arrows come only
      // when a tab would be out of view (driver, round 28)
      shareTabRow(threadsTabs.clientWidth, count);
    } else {
      // the arrows and "+N" take their places, and a whole number of tabs share what is left
      threadsPrev.hidden = false;
      threadsNext.hidden = false;
      threadsMore.hidden = false;
      const size = tabsThatFit(threadsTabs.clientWidth);
      tabPage = { size, step: shareTabRow(threadsTabs.clientWidth, size) + TAB_GAP };
    }
  }
  syncTabArrows();
}
/** the first tab in view, by whole tabs */
function firstTabInView() {
  return tabPage.step ? Math.round((threadsTabs.scrollLeft || 0) / tabPage.step) : 0;
}
function syncTabArrows() {
  const paged = tabPage.size > 0;
  const max = threadsTabs.scrollWidth - threadsTabs.clientWidth;
  const at = threadsTabs.scrollLeft || 0;
  const more = { before: paged && at > 1, after: paged && at < max - 1 };
  // the arrows keep their places while the row pages, so the tabs that fit never change; an arrow
  // with nothing on its side dims
  threadsPrev.classList.toggle("is-off", !more.before);
  threadsNext.classList.toggle("is-off", !more.after);
  threadsPrev.disabled = !more.before;
  threadsNext.disabled = !more.after;
  const out = paged ? threadTabsOutOfView() : 0;
  threadsMore.classList.toggle("is-off", out === 0);
  threadsMore.disabled = out === 0;
  threadsMore.textContent = "+" + out;
  const label = out === 1 ? "1 more thread on this page" : out + " more threads on this page";
  threadsMore.setAttribute("aria-label", label + ": open Threads");
  threadsMore.title = label;
}
/** this page's threads whose tabs are outside the row of tabs in view */
function threadTabsOutOfView() {
  const first = firstTabInView();
  const tabs = /** @type {HTMLElement[]} */ ([...threadsTabs.children]);
  return tabs.filter((tab, index) => tab.dataset.here === "1" && (index < first || index >= first + tabPage.size))
    .length;
}
/** @param {number} direction */
function scrollTabs(direction) {
  if (!tabPage.size) return;
  const max = threadsTabs.scrollWidth - threadsTabs.clientWidth;
  const target = Math.max(0, Math.min(max, (firstTabInView() + direction * tabPage.size) * tabPage.step));
  const reduce =
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)")?.matches;
  if (typeof threadsTabs.scrollTo === "function")
    threadsTabs.scrollTo({ left: target, behavior: reduce ? "auto" : "smooth" });
  else threadsTabs.scrollLeft = target;
}

// An archive box: the thread is put away, its agent stops, and a message brings it back (driver,
// round 24). And the same box with an arrow out of it, to bring one back.
const THREAD_ICON_END =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9"/><path d="M10 13h4"/></svg>';
const THREAD_ICON_RESTORE =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9"/><path d="M12 18v-6M9.5 14.5 12 12l2.5 2.5"/></svg>';
/**
 * @param {string} threadKey
 * @param {boolean} archived
 * @param {boolean} [beacon]
 */
function setThreadArchived(threadKey, archived, beacon = false) {
  const url = "/api/" + encodeURIComponent(threadKey) + "/archive";
  const body = JSON.stringify({ archived });
  if (beacon && typeof navigator.sendBeacon === "function") {
    navigator.sendBeacon(url, new Blob([body], { type: "application/json" }));
  } else {
    void fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => {});
  }
  const thread = threads.find((candidate) => candidate.key === threadKey);
  if (thread) thread.archived = archived;
  renderThreads();
}
// Each archived thread keeps its own Undo and countdown: archiving another meanwhile leaves the
// first's running (driver, round 28: it used to archive the first at once, past undoing).
/** @type {Map<string, { at: number, timer: ReturnType<typeof setTimeout> }>} */
const endingThreads = new Map();
/** @param {string} threadKey */
function endThreadSoon(threadKey) {
  if (endingThreads.has(threadKey)) return;
  const open = openWindowOf(threadKey);
  // the thread is being put away: its window goes too, pinned or not
  if (open) closeChat(open, true);
  endingThreads.set(threadKey, {
    at: Date.now(),
    timer: setTimeout(() => finishEndingThread(threadKey), UNDO_REMOVE_MS),
  });
  renderThreads();
}
// its Undo ran out, or the page is going away: archive it now
/** @param {string} threadKey @param {boolean} [beacon] */
function finishEndingThread(threadKey, beacon = false) {
  const ending = endingThreads.get(threadKey);
  if (!ending) return;
  clearTimeout(ending.timer);
  endingThreads.delete(threadKey);
  setThreadArchived(threadKey, true, beacon);
}
/** @param {string} threadKey @param {Event} [event] */
function undoEndingThread(threadKey, event) {
  event?.stopPropagation?.();
  const ending = endingThreads.get(threadKey);
  if (!ending) return;
  clearTimeout(ending.timer);
  endingThreads.delete(threadKey);
  renderThreads();
}
window.addEventListener?.("pagehide", () => {
  for (const threadKey of [...endingThreads.keys()]) finishEndingThread(threadKey, true);
});
/** @param {string} threadKey */
function endingThreadRow(threadKey) {
  const row = document.createElement("div");
  row.className = "queue-item queue-item-removed thread-ending";
  row.setAttribute("role", "status");
  const said = document.createElement("span");
  said.className = "queue-item-text";
  said.textContent = "Thread archived";
  const undo = document.createElement("button");
  undo.type = "button";
  undo.className = "queue-item-undo";
  undo.textContent = "Undo";
  undo.onclick = (event) => undoEndingThread(threadKey, event);
  const left = document.createElement("div");
  left.className = "queue-item-countdown";
  left.setAttribute("aria-hidden", "true");
  if (left.style) {
    left.style.animationDuration = UNDO_REMOVE_MS + "ms";
    left.style.animationDelay =
      -Math.min(UNDO_REMOVE_MS, Date.now() - (endingThreads.get(threadKey)?.at || Date.now())) + "ms";
  }
  row.appendChild(said);
  row.appendChild(undo);
  row.appendChild(left);
  return row;
}
/** @type {number | null} */
let lastThreadCount = null;
function bumpThreadsButton() {
  threadsButton.classList.remove("bump");
  void threadsButton.offsetWidth;
  threadsButton.classList.add("bump");
  window.setTimeout(() => threadsButton.classList.remove("bump"), 700);
}
function renderThreads() {
  postThreadMarkers();
  const offerNew = threadAgents.length > 0 && !ended;
  // Each page's threads are that page's own: a thread from another page is on that page's footer,
  // not this one (driver, 3 Dec 2026: "each page's threads should now only pertain to that page").
  // A host page (Cadre's fleet) belongs to no one page, so it still lists every thread; so does a
  // host conversation tied to no page (a run's question must not vanish from every footer).
  const listed = sessionData.hostUrl
    ? listedThreads()
    : listedThreads().filter((thread) => threadHere(thread) || (thread.feed && !thread.page));
  threadsWrap.hidden = embeddedThread || (listed.length === 0 && !offerNew && (queued.length === 0 || ended));
  document.body.classList.toggle("has-threads-footer", !threadsWrap.hidden);
  // The count is how many threads this page has (driver, round 20: it read as that, and the bump
  // says one was added); a thread with a reply you have not seen colours it.
  const pageThreads = listed.filter(
    (thread) => !thread.pageChat && !thread.feed && thread.status !== "ended" && !thread.archived,
  );
  // A thread added since the last look: the Threads button gives a small bump as its count rises
  // (driver, round 19). Not on the first render, which only counts what is already there.
  if (lastThreadCount !== null && pageThreads.length > lastThreadCount) {
    bumpThreadsButton();
    if (threadsNewHold) releaseThreadsNewBox();
  }
  lastThreadCount = pageThreads.length;
  const unread = listed.filter(threadUnread);
  // The button always wears the accent; its badge, at its corner like the bell's, counts the
  // threads with a reply you have not seen, and is gone when there are none (driver, round 25).
  const unseenThreads = unread.filter((thread) => !thread.pageChat && !thread.archived);
  threadsCount.hidden = unseenThreads.length === 0;
  threadsCount.textContent = String(unseenThreads.length);
  // the button's look follows any chat in the footer with a reply not seen, This session's
  // included (round 22: excluding it had changed the button's look)
  threadsButton.classList.toggle("has-unread", unread.length > 0);
  threadsButton.setAttribute(
    "aria-label",
    `Threads, ${pageThreads.length}` + (unseenThreads.length ? `, ${unseenThreads.length} with new replies` : ""),
  );
  // This session first; on a host page, which lists every thread, this page's lead; then unread,
  // then newest.
  const ordered = [...listed].sort(
    (a, b) =>
      Number(Boolean(b.pageChat)) - Number(Boolean(a.pageChat)) ||
      Number(threadHere(b)) - Number(threadHere(a)) ||
      Number(threadUnread(b)) - Number(threadUnread(a)) ||
      String(b.updated_at).localeCompare(String(a.updated_at)),
  );
  const here = ordered.filter(threadHere);
  const elsewhere = ordered.filter((thread) => !threadHere(thread));
  // The summary counts side conversations; "This page" is always there and is not one.
  const hereThreads = here.filter((thread) => !thread.pageChat);
  // "This page" is the page's own conversation, with its own button at the right of the footer;
  // the list is the side threads (driver, 4 Dec 2026: "why the reference to the main chat").
  // ended threads go to the bottom, under Archived, and leave the footer (driver, round 23)
  const putAway = (/** @type {any} */ thread) => thread.status === "ended" || thread.archived === true;
  const liveHere = hereThreads.filter((thread) => !putAway(thread));
  const archived = hereThreads.filter(putAway);
  threadsList.replaceChildren(...liveHere.map(threadItem));
  if (threadsArchivedList) {
    threadsArchivedLabel.hidden = archived.length === 0;
    threadsArchivedList.replaceChildren(...archived.map(threadItem));
  }
  threadsOtherLabel.hidden = elsewhere.length === 0;
  threadsOtherList.replaceChildren(...elsewhere.map(threadItem));
  // The footer's tabs are the conversations still going; an ended thread stays in the list above.
  threadsTabs.replaceChildren(
    ...ordered.filter((thread) => !thread.pageChat && thread.status !== "ended" && !thread.archived).map(threadTab),
  );
  threadsPageTab.replaceChildren(...ordered.filter((thread) => thread.pageChat).map(threadTab));
  layoutThreadTabs();
  threadsNew.hidden = !offerNew;
  if (!offerNew) stopTyping(threadsNewText);
  if (threadsNewAgents.children.length !== threadAgents.length) {
    threadsNewAgents.replaceChildren(
      ...threadAgents.map((agent) => {
        const start = document.createElement("button");
        start.type = "button";
        start.className = "button thread-agent";
        // One way to start: the button says what it does. Several: each is named by its agent.
        start.textContent = threadAgents.length === 1 ? "Send" : agent.label;
        start.title = agent.title || `Ask ${agent.label}`;
        start.dataset.agent = agent.id;
        start.onclick = () => void startThread(agent);
        return start;
      }),
    );
  }
  renderNotifyChoice();
  const active = threads.find((thread) => thread.key === activeThread);
  if (active) {
    threadModalTitle.textContent = active.title;
    threadModalPresence.textContent = threadPresenceLabel(active);
  }
}

// "Continue here": the thread is linked to this page too (a further `thread-of`), so this page's
// footer lists it as its own and its agent can see it was carried here. The stream's next snapshot
// moves it into "On this page"; the window opens on it straight away.
/** @param {string} threadKey @param {HTMLButtonElement} control */
async function continueThreadHere(threadKey, control) {
  control.disabled = true;
  try {
    const response = await fetch("/api/links", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "thread-of", from: threadKey, to: key }),
    });
    if (!response.ok) throw new Error("refused");
    threads = threads.map((thread) => (thread.key === threadKey ? { ...thread, here: true } : thread));
    openChat(threadKey);
  } catch {
    control.disabled = false;
    control.textContent = "Not linked - try again";
  }
}

// A thread started from the footer is about the page as a whole: the host's agent gets
// `prefix + question` through the same send-now path as the annotation card's Study button, so the
// review's own queue is untouched and the page keeps its round. Whatever the host starts arrives
// back as a thread linked to this page, which pops up in the thread window.
/** @param {{ id: string, label: string, prefix: string }} agent */
// One thread start at a time: a second Enter or click while the first is on its way would open a
// second thread with the same words (review, round 28).
let startingThread = false;
/** @type {ReturnType<typeof setTimeout> | null} */
let threadsNewHold = null;
// the box takes words again: the new thread has arrived, or it is taking too long to wait for
function releaseThreadsNewBox() {
  if (threadsNewHold) clearTimeout(threadsNewHold);
  threadsNewHold = null;
  threadsNewText.disabled = false;
  threadsNewText.placeholder = "Explore a side idea or clarify something...";
}
async function startThread(agent) {
  if (startingThread || threadsNewText.disabled) return;
  const question = threadsNewText.value.trim();
  if (!question) {
    if (threadsNewAttachmentController.hasItems())
      threadsNewText.placeholder = "Add a few words to start the thread...";
    threadsNewText.focus();
    return;
  }
  // files attached here go with the thread's first message (driver, round 24)
  if (threadsNewAttachmentController.blocksSend()) {
    threadsNewAttachmentController.noteSendBlocked();
    return;
  }
  const files = threadsNewAttachmentController.collectReady();
  startingThread = true;
  let sent;
  try {
    sent = await deliverPromptNow(
      {
        uid: "",
        prompt: (agent.prefix || "") + question,
        selector: "",
        tag: "thread",
        text: "",
        action: agent.id,
        ...(files.length ? { attachments: files } : {}),
      },
      null,
    );
  } finally {
    startingThread = false;
  }
  if (sent) {
    threadsNewAttachmentController.reset();
    // The menu stays up, saying the thread is starting, until the thread's own window replaces it
    // (openChat closes the menu): it used to close at once and leave a blank moment that looked
    // like a failure (driver, 7 Dec 2026).
    threadsNewText.value = "";
    threadsNewText.placeholder = "Starting the thread…";
    threadsNewText.disabled = true;
    stopTyping(threadsNewText);
    if (threadsNewHold) clearTimeout(threadsNewHold);
    threadsNewHold = setTimeout(releaseThreadsNewBox, 20000);
  }
}

const threadsNewAttachments = /** @type {HTMLDivElement} */ (document.getElementById("threadsNewAttachments"));
const threadsNewAttachmentController = createChatAttachmentsController({
  list: threadsNewAttachments || document.createElement("div"),
  notice: document.getElementById("threadsNewAttachmentNotice") || document.createElement("span"),
});
if (threadsNewAttachments) {
  wireChatAttachments({
    controller: threadsNewAttachmentController,
    textarea: threadsNewText,
    dropZone: threadsNew,
    list: threadsNewAttachments,
    attachButton: /** @type {HTMLButtonElement} */ (document.getElementById("threadsNewAttach")),
    fileInput: /** @type {HTMLInputElement} */ (document.getElementById("threadsNewAttachInput")),
  });
}

/** @param {string} threadKey */
function openThread(threadKey) {
  const thread = threads.find((candidate) => candidate.key === threadKey);
  if (!thread) return;
  undoEndingThread(threadKey);
  activeThread = threadKey;
  let threadFrame = threadFrameByKey.get(threadKey);
  if (!threadFrame) {
    threadFrame = document.createElement("iframe");
    threadFrame.className = "thread-frame";
    threadFrame.title = thread.title;
    threadFrame.src = thread.url + "?embed=thread";
    // The thread's chrome is same-origin: its compose box typing counts as typing here, where the
    // host's viewport is heard. Each load is a new document, so it is watched afresh.
    const watched = threadFrame;
    watched.addEventListener("load", () => {
      setFieldFocused(watched, false);
      try {
        if (watched.contentDocument) watchFieldFocus(watched.contentDocument, watched);
      } catch {
        // a frame that is not same-origin after all: its fields simply do not count
      }
    });
    threadFrameByKey.set(threadKey, threadFrame);
    threadFrames.appendChild(threadFrame);
  }
  for (const [frameKey, element] of threadFrameByKey) element.hidden = frameKey !== threadKey;
  threadOpenTab.href = thread.url;
  threadModal.hidden = false;
  // Replies that arrived while the window was minimized landed below the fold of a hidden frame;
  // the thread is same-origin, so bring its conversation to the newest message.
  const shown = threadFrame;
  window.requestAnimationFrame(() => {
    const scroller = shown.contentDocument?.getElementById("panelScroll");
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  });
  setThreadsMenuOpen(false);
  markThreadSeen(thread);
  renderThreads();
}

// Minimized, not closed: the thread's frame stays loaded so its conversation keeps streaming, and
// the footer takes over telling you when it answers.
function minimizeThread() {
  if (threadModal.hidden) return;
  threadModal.hidden = true;
  activeThread = "";
  renderThreads();
  threadsButton.focus();
}

/** @param {any} thread */
function notifyThreadReply(thread) {
  if (!("Notification" in window) || Notification.permission !== "granted" || !document.hidden) return;
  const note = new Notification(thread.title, {
    body: thread.last_agent_reply?.text || "New reply",
    tag: "review-surface-thread-" + thread.key,
  });
  note.onclick = () => {
    window.focus();
    openChat(thread.key);
    note.close();
  };
}

/** @param {any[]} next */
function receiveThreads(next) {
  const previous = threadReplyCounts;
  threads = next;
  threadReplyCounts = new Map(next.map((thread) => [thread.key, thread.agent_replies || 0]));
  if (previous) {
    for (const thread of next) {
      // A thread that appears on this page while it is open was just started from it (the Study
      // button, or the footer): it pops up rather than waiting in the footer. One that appears on
      // another page only joins the list.
      // An agent's message arrives with its first line already written: it waits in the footer,
      // unread, and raises a notification, rather than taking over the screen.
      if (!previous.has(thread.key)) {
        if (thread.status === "ended" || !threadHere(thread)) continue;
        if (thread.agent_replies) notifyThreadReply(thread);
        else openChat(thread.key);
        continue;
      }
      // Desktop notifications come from the pages a thread is on; every other open page would
      // otherwise raise the same one again.
      if (threadHere(thread) && (thread.agent_replies || 0) > (previous.get(thread.key) || 0)) {
        notifyThreadReply(thread);
      }
    }
  }
  const active = next.find((thread) => thread.key === activeThread);
  if (active && threadWindowShowing()) markThreadSeen(active);
  for (const win of openChatWindows()) followChatInWindow(win, next);
  renderThreads();
  if (next.length === 0 || (document.hidden && !next.some(threadHeldWhileHidden))) closeThreadsStream();
}
/** An open window's chat, kept up with the threads stream. @param {ChatWindow} win @param {any[]} next */
function followChatInWindow(win, next) {
  const chatting = next.find((thread) => thread.key === win.chat);
  if (chatting) {
    if (chatShowing()) markThreadSeen(chatting);
    // The open window's status follows the thread, so a reply being worked on reads "Thinking…"
    // rather than whatever it said when the window opened.
    win.presence.textContent = threadPresenceLabel(chatting);
    // and a change of presence alone redraws it too: the working line comes and goes with it
    if (
      chatting.updated_at !== win.seenUpdate ||
      (chatting.presence || "") !== win.seenPresence ||
      (chatting.turn_ended_at || "") !== win.seenTurnEnded
    )
      void refreshChat(win);
  }
}

function openThreadsStream() {
  if (embeddedThread || threadsStream || typeof EventSource === "undefined") return;
  threadsStream = new EventSource("/events/" + key + "/threads");
  threadsStream.addEventListener("threads", (event) => receiveThreads(JSON.parse(event.data).threads || []));
}

function closeThreadsStream() {
  threadsStream?.close();
  threadsStream = null;
}

async function checkForThreads() {
  if (embeddedThread || threadsStream) return;
  try {
    const response = await fetch("/api/" + key + "/threads");
    if (!response.ok || threadsStream) return;
    receiveThreads((await response.json()).threads || []);
  } catch {
    return;
  }
  if (threads.length > 0 && (!document.hidden || threads.some(threadHeldWhileHidden))) openThreadsStream();
}

function toggleThreadsMenu() {
  const open = threadsMenu.hidden;
  closeMenus();
  // one floating window at a time: an open chat would otherwise sit over the list
  if (open) closeUnpinnedChatWindows();
  setThreadsMenuOpen(open);
}
threadsButton.onclick = toggleThreadsMenu;
threadsMore.onclick = toggleThreadsMenu;
if (threadsPrev) threadsPrev.onclick = () => scrollTabs(-1);
if (threadsNext) threadsNext.onclick = () => scrollTabs(1);
threadsTabs.addEventListener?.("scroll", () => syncTabArrows(), { passive: true });
// a mouse wheel turns into a sideways scroll over the row
threadsTabs.addEventListener?.(
  "wheel",
  (/** @type {WheelEvent} */ event) => {
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    if (threadsTabs.scrollWidth <= threadsTabs.clientWidth) return;
    threadsTabs.scrollLeft = (threadsTabs.scrollLeft || 0) + event.deltaY;
    event.preventDefault();
  },
  { passive: false },
);
window.addEventListener("resize", () => {
  if (!threadsWrap.hidden) layoutThreadTabs();
});
threadsNotify.onclick = () => {
  Notification.requestPermission().then(() => renderThreads());
};
// Enter starts the thread, as it sends in every other chat box (Shift+Enter for a new line).
threadsNewText.addEventListener("keydown", (event) => {
  if (enterSubmits(event) && threadAgents.length > 0) {
    event.preventDefault();
    void startThread(threadAgents[0]);
  }
});

// "Notify me" only where the browser can: it never shows on a plain-http address that is not this
// computer (a browser refuses notifications there without asking), nor once it has been answered.
function renderNotifyChoice() {
  const supported = "Notification" in window;
  const secure = window.isSecureContext !== false;
  const permission = supported ? Notification.permission : "unsupported";
  threadsNotify.hidden = !supported || !secure || permission !== "default";
}
threadMinimize.onclick = minimizeThread;
threadScrim.onclick = minimizeThread;
document.addEventListener("mousedown", (event) => {
  if (!threadsMenu.hidden && !threadsWrap.contains(/** @type {Node} */ (event.target))) setThreadsMenuOpen(false);
});
// Coming back to the tab is when the open thread's replies are actually read.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (!threads.some(threadHeldWhileHidden)) closeThreadsStream();
    return;
  }
  if (threads.length > 0) openThreadsStream();
  else void checkForThreads();
  const active = threads.find((thread) => thread.key === activeThread);
  if (active && !threadModal.hidden) markThreadSeen(active);
  renderThreads();
});
// The chat window: a thread as a conversation, the way a message app shows one - a small window
// above the footer with the messages and a reply box. Most threads are messages, not reports, so
// this is where a tab opens; "open with its page" moves to the big thread window for a thread whose
// page matters. It holds no stream: the threads stream already says when this thread moved, and
// the conversation is then fetched once.

// ---- Several chat windows (driver, rounds 45-49) ----
// This session keeps the window the page server draws (#chatPop); every thread and run question gets
// its own copy, made from a clean template and kept for as long as the page is open, so each keeps
// its own conversation, draft, files, size, pin and place. Each window is a record of its parts and
// its own chat's state, and the chat code is always handed the window it works on: a window's own
// handlers act on it, and what arrives later (an answer, a stream's news, a timer) finds its window
// by the chat it is for, so nothing written for one window lands in another.
/**
 * @typedef {{ by: HTMLElement, left: string, top: string, right: string, bottom: string,
 *   steppedTo: { left: number, top: number } }} WindowPush
 * @typedef {{ by: HTMLElement, back: { left: string, top: string }, to: { left: number, top: number } }} WindowNudge
 * @typedef {{ el: HTMLDivElement, title: HTMLSpanElement, presence: HTMLSpanElement,
 *   log: HTMLDivElement, form: HTMLFormElement, input: HTMLTextAreaElement, head: HTMLDivElement,
 *   back: HTMLButtonElement, info: HTMLButtonElement, infoText: HTMLParagraphElement,
 *   hint: HTMLSpanElement, send: HTMLButtonElement, expand: HTMLButtonElement,
 *   pin: HTMLButtonElement | null, more: HTMLButtonElement | null, close: HTMLButtonElement,
 *   full: HTMLButtonElement, attachments: HTMLDivElement, attachBar: HTMLDivElement,
 *   attach: HTMLButtonElement, attachInput: HTMLInputElement, attachmentNotice: HTMLSpanElement,
 *   chat: string, placement: "page" | "side" | "anchored", refreshSeq: number, refreshDrawn: number,
 *   thinkingTimer: ReturnType<typeof setTimeout> | null, followNext: boolean,
 *   liveThinkingOpen: boolean, seenUpdate: string,
 *   seenPresence: string, seenTurnEnded: string, openQuestion: string, anchorRequest: number,
 *   pushedBy: WindowPush | null, nudges: WindowNudge[] }} ChatWindow
 *
 * A window's own chat's state: `chat` is the chat it shows ("" for none); `placement` where it
 * sits; `refreshSeq` / `refreshDrawn` its newest redraw asked for and drawn; `thinkingTimer` the
 * redraw that folds old live thinking; `followNext` whether the next redraw follows the
 * conversation down; `liveThinkingOpen` whether its live thinking is open; `seenUpdate` /
 * `seenPresence` / `seenTurnEnded` what it last drew; a run question's `openQuestion`, the one a
 * reply answers; `anchorRequest` the page's answer it waits for; `pushedBy` / `nudges` where it
 * stepped aside from, and for what.
 */
/** The parts of a window, by the id the page server gives This session's. */
const CHAT_WINDOW_PARTS = /** @type {const} */ ({
  title: "chatPopTitle",
  presence: "chatPopPresence",
  log: "chatPopLog",
  form: "chatPopForm",
  input: "chatPopInput",
  head: "chatPopHead",
  back: "chatPopBack",
  info: "chatPopInfo",
  infoText: "chatPopInfoText",
  hint: "chatPopHint",
  send: "chatPopSend",
  expand: "chatPopExpand",
  pin: "chatPopPin",
  // "More below": shown while the conversation goes on under the view, so a reply opened at its
  // start says it has more (driver, round 48). A press goes to the end.
  more: "chatPopMore",
  close: "chatPopClose",
  full: "chatPopFull",
  attachments: "chatPopAttachments",
  attachBar: "chatPopAttachBar",
  attach: "chatPopAttach",
  attachInput: "chatPopAttachInput",
  attachmentNotice: "chatPopAttachmentNotice",
});
/**
 * A window's record: `el`, its parts as `find` finds them, and its own chat's state, empty.
 * @param {HTMLDivElement} el @param {(part: string) => any} find @returns {ChatWindow}
 */
function chatWindowRecord(el, find) {
  /** @type {any} */
  const win = {
    el,
    chat: "",
    placement: "page",
    refreshSeq: 0,
    refreshDrawn: 0,
    thinkingTimer: null,
    followNext: false,
    liveThinkingOpen: false,
    seenUpdate: "",
    seenPresence: "",
    seenTurnEnded: "",
    openQuestion: "",
    anchorRequest: 0,
    pushedBy: null,
    nudges: [],
  };
  for (const [name, part] of Object.entries(CHAT_WINDOW_PARTS)) win[name] = find(part);
  return win;
}
/** This session's window, the one the page server draws. */
const pageWindow = chatWindowRecord(/** @type {HTMLDivElement} */ (document.getElementById("chatPop")), (part) =>
  document.getElementById(part),
);
/** "More below" shows while the conversation goes on under the view. @param {ChatWindow} win */
function showMoreBelow(win) {
  if (!win.more) return;
  win.more.hidden = chatLogAtBottom(win);
}
// Pinned thread windows stay open through a click outside, until unpinned or closed by their own
// button (driver, round 46: the pin takes the title-bar place of "Open the thread with its page",
// which moved under the window's (i)).
/** @type {Set<string>} */
const pinnedChats = new Set();
/** @param {ChatWindow} win */
function showPin(win) {
  if (!win.pin) return;
  const pinned = pinnedChats.has(win.chat);
  win.pin.setAttribute("aria-pressed", String(pinned));
}
// A clean copy to make the others from, taken before This session's window gets any content.
const chatWindowTemplate = /** @type {HTMLDivElement} */ (pageWindow.el.cloneNode(true));
for (const part of chatWindowTemplate.querySelectorAll("[id]")) {
  part.setAttribute("data-part", part.id);
  part.removeAttribute("id");
}
chatWindowTemplate.removeAttribute("id");
/** @type {Map<string, ChatWindow>} each thread's or run question's own window, by its key */
const chatWindows = new Map();
/** The window a chat is shown in, made the first time it is asked for. @param {string} key */
function windowFor(key) {
  if (key === pageChatKey) return pageWindow;
  let win = chatWindows.get(key);
  if (win) return win;
  const el = /** @type {HTMLDivElement} */ (chatWindowTemplate.cloneNode(true));
  el.hidden = true;
  el.classList.add("chat-pop-copy");
  // which chat it is for, to find it by in the page's inspector (and the tests)
  el.dataset.chatKey = key;
  win = chatWindowRecord(el, (part) => el.querySelector(`[data-part="${part}"]`));
  // its own names for assistive tech: the copied labels pointed at This session's title
  const n = chatWindows.size + 1;
  win.title.id = "chatWindowTitle" + n;
  win.infoText.id = "chatWindowInfo" + n;
  el.setAttribute("aria-labelledby", win.title.id);
  win.info.setAttribute("aria-controls", win.infoText.id);
  pageWindow.el.parentElement?.insertBefore(el, pageWindow.el.nextSibling);
  chatWindows.set(key, win);
  wireChatWindow(win);
  watchWindowBox(el);
  return win;
}
/** Every window, This session's first. */
function allChatWindows() {
  return [pageWindow, ...chatWindows.values()];
}
/** The windows showing now. */
function openChatWindows() {
  return allChatWindows().filter((win) => !win.el.hidden && win.chat);
}
/** The window showing `key`, if one is. @param {string} key */
function openWindowOf(key) {
  return openChatWindows().find((win) => win.chat === key) || null;
}
/** The frontmost of `wins` (the one pressed or opened last), if any. @param {ChatWindow[]} wins */
function frontOf(wins) {
  if (!wins.length) return null;
  return wins.reduce((a, b) => (Number(b.el.style?.zIndex || 0) > Number(a.el.style?.zIndex || 0) ? b : a));
}
/** The open window in front, if any. */
function frontWindow() {
  return frontOf(openChatWindows());
}
/** A brief accent ring: "here it is". @param {HTMLElement} el */
function flashWindow(el) {
  el.classList?.remove("flash");
  void el.offsetWidth;
  el.classList?.add("flash");
  setTimeout(() => el.classList?.remove("flash"), 900);
}
/** Brings a window in front of the others. @param {ChatWindow} win */
function raiseWindow(win) {
  bringToFront(win.el);
}
// Windows and the footer's panels stack between 61 and 69: in front of the page and its notices,
// behind the bar's menus (70), the note editor and dialogs (75). A count that only went up put a
// window in front of all of those after twenty presses; the order is renumbered instead.
const WINDOW_STACK_BASE = 61;
const WINDOW_STACK_TOP = 69;
/** @param {HTMLElement} el */
function bringToFront(el) {
  if (!el?.style) return;
  const below = [...allChatWindows().map((win) => win.el), threadsWrap]
    .filter(
      (other) =>
        other && other !== el && !other.hidden && other.style && Number(other.style.zIndex) >= WINDOW_STACK_BASE,
    )
    .sort((a, b) => Number(a.style.zIndex) - Number(b.style.zIndex));
  below.forEach((other, i) => {
    other.style.zIndex = String(Math.min(WINDOW_STACK_TOP - 1, WINDOW_STACK_BASE + i));
  });
  el.style.zIndex = String(Math.min(WINDOW_STACK_TOP, WINDOW_STACK_BASE + below.length));
}
/** A pinned window's pin glints: "this is why it stays" (driver, round 51). @param {ChatWindow} win */
function glintPin(win) {
  const pin = win.pin;
  if (!pin || pin.hidden || !pin.classList) return;
  pin.classList.remove("glint");
  void pin.offsetWidth;
  pin.classList.add("glint");
  setTimeout(() => pin.classList.remove("glint"), 750);
}
/** Every open pinned window's pin glints: a click outside left them open. */
function glintPinnedWindows() {
  for (const win of openChatWindows())
    if (pinnedChats.has(win.chat) && !win.el.classList.contains("full")) glintPin(win);
}

const sendPageAndEndButton = /** @type {HTMLButtonElement} */ (document.getElementById("sendPageAndEnd"));
// This session's window has no Send review of its own (driver, round 26): Send is a direct chat
// and carries its files; the review goes from the queue's Send. Its unsent text and files still go
// with the ⋮ menu's Send page and end, so they are never stranded by it.
const pageChatAttachments = createChatAttachmentsController({
  list: pageWindow.attachments,
  notice: pageWindow.attachmentNotice,
});
/** @type {RoundComposer} */
const pageChatComposer = {
  text: pageChatDraft,
  clear: () => clearChatDraft(pageChatKey),
  attachments: pageChatAttachments,
  // Say it where the message was written; from the ⋮ menu the window may be shut, so open it.
  sendBlocked() {
    showPageChat();
    pageChatAttachments.noteSendBlocked();
  },
  nothingToSend() {
    showPageChat();
    pageWindow.hint.textContent = "There is nothing queued to send.";
  },
  endHeld() {
    showPageChat();
    pageWindow.hint.textContent = "Please send or clear your message first, so that it is not lost.";
  },
};
function pageChatDraft() {
  return (pageWindow.chat === pageChatKey ? pageWindow.input.value : chatDrafts.get(pageChatKey) || "").trim();
}
/** Keeps the unsent text of the chat `win` shows, for when it shows again. @param {ChatWindow} win */
function stashChatDraft(win) {
  if (win.chat) chatDrafts.set(win.chat, win.input.value);
}
/** @param {string} threadKey */
function clearChatDraft(threadKey) {
  if (threadKey === pageChatKey) pageWindow.input.value = "";
  else if (chatWindows.has(threadKey)) /** @type {ChatWindow} */ (chatWindows.get(threadKey)).input.value = "";
  chatDrafts.delete(threadKey);
}
/** This session's window, opened when it is closed, else brought in front as it is. */
function showPageChat() {
  if (pageWindow.chat !== pageChatKey || pageWindow.el.hidden) openChat(pageChatKey);
  else raiseWindow(pageWindow);
}
// Every chat window takes files, sent with its next message: a thread's stored under the thread's
// own session (driver, round 24), This session's under the page's (round 26). Each thread keeps
// its own unsent files, in its own window's chips list, there again when it is reopened.
/** @type {Map<string, ReturnType<typeof createChatAttachmentsController>>} */
const threadAttachmentControllers = new Map();
/** @param {string} threadKey */
function threadFiles(threadKey) {
  let controller = threadAttachmentControllers.get(threadKey);
  if (!controller) {
    const win = windowFor(threadKey);
    controller = createChatAttachmentsController({
      list: win.attachments,
      notice: win.attachmentNotice,
      sessionKey: threadKey,
    });
    threadAttachmentControllers.set(threadKey, controller);
  }
  return controller;
}
/** The unsent files of the chat `win` shows. @param {ChatWindow} win */
function windowFiles(win) {
  return win.chat === pageChatKey ? pageChatAttachments : threadFiles(win.chat);
}
/** `win`'s files, whichever chat it shows when asked. @param {ChatWindow} win */
function windowFilesFacade(win) {
  return {
    addFiles: (/** @type {any} */ files) => windowFiles(win).addFiles(files),
    rejectUnreadableDrop: () => windowFiles(win).rejectUnreadableDrop(),
    remove: (/** @type {any} */ id) => windowFiles(win).remove(id),
    retry: (/** @type {any} */ id) => windowFiles(win).retry(id),
    hasItems: () => windowFiles(win).hasItems(),
    blocksSend: () => windowFiles(win).blocksSend(),
    noteSendBlocked: () => windowFiles(win).noteSendBlocked(),
    collectReady: () => windowFiles(win).collectReady(),
    reset: () => windowFiles(win).reset(),
    render: () => windowFiles(win).render(),
  };
}

// ---- Where a chat window sits ----
// Threads is one window: its list and each thread open in the same place and size, at the left
// of the footer, and "‹ Threads" goes back to the list (driver, 7-8 Dec 2026). A thread started on
// a passage opens by default as a card at that passage, and can join the Threads window and come
// back. This page keeps its own corner at the right. Any chat window moves by its title bar. Each
// window's `placement` says which of these it is.

/**
 * Where it was opened from decides where a thread opens and how its passage shows (driver, round
 * 52): from its marker on the page, as a card at its passage, the passage lit while it is open, as
 * an annotation's marker lights its own; from the Threads panel or its footer tab, in the panel's
 * place, the page brought to its passage and the passage boxed for a moment, as a queued
 * annotation is when pressed.
 * @param {string} threadKey @param {{ from?: "panel" | "tab" | "marker" }} [how]
 */
function openChat(threadKey, how = {}) {
  const thread = listedThreads().find((candidate) => candidate.key === threadKey);
  if (!thread) return;
  undoEndingThread(threadKey);
  // Each chat in its own window; on a phone, where each takes the full width, one at a time.
  if (phoneLayout()) {
    for (const other of openChatWindows()) if (other !== windowFor(threadKey)) closeChat(other, true);
  }
  const win = windowFor(threadKey);
  raiseWindow(win);
  // One open window at a time: a thread opening saves and closes the annotation editor, as a click
  // anywhere else would; a click in the page never reaches the editor's own click-away (driver,
  // round 16: the two must not overlap).
  closeNoteEditor(true);
  // a window only ever shows its own chat: open, it is this one
  const wasOpenHere = chatWindowOpen(win);
  const was = wasOpenHere ? win.placement : "";
  // a whole-page thread opens like one from the Threads list, where its window was last left
  const placed = thread.anchor?.selector && !wholePageSelector(thread.anchor.selector);
  const listed = how.from === "panel" || how.from === "tab";
  win.placement = thread.pageChat ? "page" : placed && !listed ? "anchored" : "side";
  // leaving its passage (this thread opened again into the Threads window) unlights it
  if (was === "anchored" && win.placement !== "anchored") clearAnchorOutline();
  // A thread opened from a resized Threads panel takes the panel's place and size: the two share
  // one spot, so the box stays put and only what is in it changes (round 46).
  const panelBox = !threadsMenu.hidden && threadsMenu.style?.width ? threadsMenu.getBoundingClientRect() : null;
  // the page is told first which thread is open, since that closes any annotation preview and its
  // light: told after, it put out the passage's light the card had just asked for
  if (win.placement === "anchored") tellActiveThread(thread.key);
  placeChat(win, thread);
  const inPanelsPlace = Boolean(panelBox && win.placement === "side" && !phoneLayout());
  if (inPanelsPlace) placeBox(win.el, /** @type {DOMRect} */ (panelBox));
  stashChatDraft(win);
  // Full screen belongs to the window it was asked for: another chat opens at its own size, not
  // full screen because the last one was (driver, round 41). Each chat has its own window, and a
  // window leaves full screen as it closes, so nothing is left to undo here.
  win.chat = threadKey;
  win.input.value = chatDrafts.get(threadKey) || "";
  win.seenUpdate = "";
  win.title.textContent = thread.title;
  win.presence.textContent = threadPresenceLabel(thread);
  win.hint.textContent = "";
  win.log.replaceChildren();
  win.followNext = true;
  if (win.more) win.more.hidden = true;
  showKeptNotesInPageChat(win === pageWindow);
  // Behind the (i) at the end of the line under the title: what this chat does. A
  // thread's is the page server's one text, so every thread says the same, old ones included
  // (driver, round 18: a thread started earlier still showed its own old line).
  const about = thread.pageChat ? PAGE_CHAT_ABOUT : thread.feed ? "" : THREAD_ABOUT;
  win.infoText.textContent = about;
  win.info.hidden = !about;
  setChatInfoOpen(win, false);
  // "Open the thread with its page" is parked: the button stays hidden (driver, round 47)
  win.expand.hidden = true;
  // a window opens unpinned, every time (driver, round 47); This session has a pin too. A press on
  // the tab or marker of the window already open is not a reopen and keeps its pin.
  if (!wasOpenHere) pinnedChats.delete(threadKey);
  // a phone shows one window at a time, so there is nothing for a pin to keep open
  if (win.pin) win.pin.hidden = Boolean(thread.feed) || phoneLayout();
  showPin(win);
  // files for This session and threads alike; a run's question takes none
  const takesFiles = !thread.feed && !(thread.status === "ended" && !thread.pageChat);
  win.attach.hidden = !takesFiles;
  win.attachments.hidden = !takesFiles;
  win.attachBar.hidden = !takesFiles;
  win.el.classList.toggle("page-chat", Boolean(thread.pageChat));
  win.input.placeholder = thread.pageChat
    ? "Talk to the agent directly..."
    : thread.feed
      ? "Reply…"
      : thread.status === "ended"
        ? "This thread has ended."
        : thread.archived
          ? "Send a message to bring it back..."
          : "Message this thread...";
  // an ended thread can be read, not written to (driver, round 23)
  win.input.disabled = !thread.pageChat && !thread.feed && thread.status === "ended";
  if (win.input.disabled) stopTyping(win.input);
  if (thread.feed) feedKeep.set(thread.key, thread);
  win.el.hidden = false;
  placeInfoButton(win);
  // picked from the panel, it takes the panel's place: what stepped aside for the panel stays
  // aside for it, until it closes
  if (how.from === "panel")
    for (const other of allChatWindows()) if (other.pushedBy?.by === threadsMenu) other.pushedBy.by = win.el;
  setThreadsMenuOpen(false);
  threadsNewText.disabled = false;
  threadsNewText.placeholder = "Explore a side idea or clarify something...";
  // One footer popup at a time: the chat and the queue's drop-up share the corner above the footer.
  setMenuOpen(queueOpen, queueMenu, false);
  // in its own place, measured now it shows: windows in the way step aside (round 52)
  // This session takes its corner and moves what is in the way; a thread window does not move the
  // others: it is the one that goes to a free place (round 56)
  if (!wasOpenHere && win.placement === "page") makeRoomFor(win.el);
  else if (!wasOpenHere && win.placement === "side") moveToFreePlace(win);
  // from the list or the footer, as a queued annotation pressed: the page goes to the passage and
  // boxes it for a moment (round 52)
  // only for a thread on the page in the frame: another page's passage, or a host page's frame,
  // is not this page's to light (and the frame may be another site)
  if (!wasOpenHere && placed && listed && threadHere(thread) && !sessionData.hostUrl) {
    postToFrame({
      type: "review-surface:revealElement",
      selector: thread.anchor.selector,
      text: thread.anchor.text || "",
    });
  }
  syncFooterPanel();
  markThreadSeen(thread);
  renderThreads();
  void refreshChat(win);
  win.input.focus();
}

// "This page" keeps the CSS's fixed corner, bottom right above its own button; a side thread opens
// in the Threads window's place; phones keep the full-width placement from the CSS.
function phoneLayout() {
  return (window.innerWidth || 0) <= 860;
}

/** @param {ChatWindow} win */
function chatWindowOpen(win) {
  return Boolean(win.chat) && !win.el.hidden;
}

/** @param {ChatWindow} win @param {any} thread */
function placeChat(win, thread) {
  const style = win.el.style;
  if (style) {
    style.left = "";
    style.right = "";
    style.top = "";
    style.bottom = "";
    style.height = "";
    style.width = "";
    style.maxHeight = "";
  }
  win.el.classList.toggle("side", win.placement === "side");
  win.el.classList.toggle("anchored", win.placement === "anchored");
  win.back.hidden = win.placement === "page";
  // An anchored card waits unseen until the page says where its place is: it used to show for a
  // moment in the corner first (driver, 10 Dec 2026).
  win.el.classList.toggle("placing", win.placement === "anchored" && !phoneLayout());
  if (win.placement === "anchored") {
    locateAnchor(win, thread);
    const el = win.el;
    setTimeout(() => {
      el.classList.remove("placing");
      // A passage the page cannot find (rewritten since) leaves the card unplaced, in This session's
      // corner, over it once both are open: it opens where a thread from the list does (round 49).
      if (!el.style?.top && el.classList.contains("anchored")) el.classList.add("side");
    }, 800);
  }
}

// The anchored card: the page finds the passage (scrolling it into view), lights it, and says where
// it is; the card is placed just below it, or above when there is no room below.
let anchorRequest = 0;
/** @type {Map<number, ChatWindow>} which window asked the page where its passage is */
const anchorRequestWindows = new Map();
/** @param {ChatWindow} win @param {any} thread */
function locateAnchor(win, thread) {
  anchorRequest += 1;
  // the answer comes later: it places the window that asked
  anchorRequestWindows.set(anchorRequest, win);
  win.anchorRequest = anchorRequest;
  const { selector, text } = thread.anchor;
  postToFrame({
    type: "review-surface:locateAnchor",
    id: anchorRequest,
    selector,
    text: text || "",
    ...(thread.anchor.point ? { point: thread.anchor.point } : {}),
    ...(thread.anchor.center ? { center: thread.anchor.center } : {}),
  });
  // lit while the card is open, as an annotation's marker lights its own: the words it was started
  // on, or the element when it was started on the element (round 52)
  postToFrame({ type: "review-surface:outlineElement", selector, passage: text || "" });
}
function clearAnchorOutline() {
  postToFrame({ type: "review-surface:outlineElement", selector: "" });
}
// Where an anchored card goes, by the annotation box's own rules (artifact-sdk.js positionCard):
// beside the element on the click's side, else the other side; an element taller than what
// shows goes by the click; else below or above, by the click's half. All in the page frame's
// coordinates. A card the reader moved goes where they put it, relative to its anchor.
/**
 * @param {{ left: number, top: number, right: number, bottom: number }} rect
 * @param {{ x: number, y: number } | null} point
 * @param {{ width: number, height: number, viewTop: number, viewBottom: number, viewWidth: number }} box
 */
function annotationBoxPlace(rect, point, box) {
  const gap = 12;
  const { width, height, viewTop, viewBottom, viewWidth } = box;
  const clampLeft = (/** @type {number} */ x) => Math.min(Math.max(12, x), viewWidth - width - 12);
  const clampTop = (/** @type {number} */ y) => Math.max(viewTop + 12, Math.min(y, viewBottom - height - 12));
  const rectHeight = rect.bottom - rect.top;
  const rectWidth = rect.right - rect.left;
  const at = point || { x: rect.left + rectWidth / 2, y: rect.top + Math.min(rectHeight, 40) / 2 };
  const byClick = () => {
    const under = at.y + gap;
    return under + height <= viewBottom - 12 ? clampTop(under) : clampTop(at.y - gap - height);
  };
  const tallerThanShows = rectHeight >= viewBottom - viewTop;
  const fitsRight = rect.right + gap + width <= viewWidth - 12;
  const fitsLeft = rect.left - gap - width >= 12;
  const preferRight = at.x >= rect.left + rectWidth / 2;
  const sideTop = clampTop(Math.max(rect.top, at.y - 24));
  const fitsBelow = rect.bottom + gap + height <= viewBottom - 12;
  const fitsAbove = rect.top - gap - height >= viewTop + 12;
  const preferBelow = at.y >= rect.top + rectHeight / 2;
  const nearLeft = clampLeft(at.x - 40);
  if (tallerThanShows) return { left: nearLeft, top: byClick() };
  if (preferRight ? fitsRight : fitsLeft)
    return { left: preferRight ? rect.right + gap : rect.left - gap - width, top: sideTop };
  if (preferRight ? fitsLeft : fitsRight)
    return { left: preferRight ? rect.left - gap - width : rect.right + gap, top: sideTop };
  if (preferBelow ? fitsBelow : fitsAbove)
    return { left: nearLeft, top: preferBelow ? rect.bottom + gap : rect.top - gap - height };
  if (preferBelow ? fitsAbove : fitsBelow)
    return { left: nearLeft, top: preferBelow ? rect.top - gap - height : rect.bottom + gap };
  return {
    left: nearLeft,
    top:
      viewBottom - rect.bottom >= rect.top - viewTop ? clampTop(rect.bottom + gap) : clampTop(rect.top - gap - height),
  };
}

// A card over the element it is about moves off it, to the nearer side that fits, keeping a 12px
// gap; an element taller than what shows (the page as a whole) has no side to clear, so it stays.
/**
 * @param {{ left: number, top: number }} at
 * @param {{ left: number, top: number, right: number, bottom: number }} rect
 * @param {{ width: number, height: number, viewTop: number, viewBottom: number, viewWidth: number }} box
 */
function clearOfContent(at, rect, box) {
  const gap = 12;
  const { width, height, viewTop, viewBottom, viewWidth } = box;
  if (!rect || rect.bottom - rect.top >= viewBottom - viewTop) return at;
  const overlaps =
    at.left < rect.right + gap &&
    at.left + width > rect.left - gap &&
    at.top < rect.bottom + gap &&
    at.top + height > rect.top - gap;
  if (!overlaps) return at;
  const centreX = at.left + width / 2;
  const options = [
    {
      left: rect.right + gap,
      top: at.top,
      fits: rect.right + gap + width <= viewWidth - 12,
      cost: Math.abs(rect.right + gap - at.left),
    },
    {
      left: rect.left - gap - width,
      top: at.top,
      fits: rect.left - gap - width >= 12,
      cost: Math.abs(rect.left - gap - width - at.left),
    },
    {
      left: at.left,
      top: rect.bottom + gap,
      fits: rect.bottom + gap + height <= viewBottom - 12,
      cost: Math.abs(rect.bottom + gap - at.top),
    },
    {
      left: at.left,
      top: rect.top - gap - height,
      fits: rect.top - gap - height >= viewTop + 12,
      cost: Math.abs(rect.top - gap - height - at.top),
    },
  ].filter((option) => option.fits);
  if (!options.length) return at;
  // the side the card already leans to wins a tie
  options.sort((a, b) => a.cost - b.cost || Number(centreX < (rect.left + rect.right) / 2) - 0.5);
  return { left: options[0].left, top: Math.max(viewTop + 12, Math.min(options[0].top, viewBottom - height - 12)) };
}

// The page frame's edges light up for a moment: what an annotation on the whole page points at.
/** @type {HTMLDivElement | null} */
let pageEdgeFlash = null;
function flashPageEdges() {
  const area = frame.getBoundingClientRect?.();
  if (!area || !(area.width > 0)) return;
  if (!pageEdgeFlash) {
    pageEdgeFlash = document.createElement("div");
    pageEdgeFlash.className = "page-edge-flash";
    pageEdgeFlash.setAttribute("aria-hidden", "true");
    document.body.appendChild(pageEdgeFlash);
  }
  const visible = visibleChromeArea();
  const top = Math.max(area.top, visible.top);
  const bottom = Math.min(
    area.bottom,
    visible.bottom || area.bottom,
    threadsWrap.hidden ? area.bottom : threadsWrap.getBoundingClientRect().top,
  );
  Object.assign(pageEdgeFlash.style, {
    left: area.left + "px",
    top: top + "px",
    width: area.width + "px",
    height: Math.max(0, bottom - top) + "px",
  });
  pageEdgeFlash.classList.remove("on");
  void pageEdgeFlash.offsetWidth;
  pageEdgeFlash.classList.add("on");
}
/** @param {string} selector */
function wholePageSelector(selector) {
  return /^(html|body|html\s*>\s*body)$/i.test(String(selector || "").trim());
}

/** @param {any} msg */
function placeAnchoredCard(msg) {
  const asking = anchorRequestWindows.get(msg.id);
  anchorRequestWindows.delete(msg.id);
  if (!asking || asking.anchorRequest !== msg.id) return;
  placeAnchoredCardIn(asking, msg);
}
/** @param {ChatWindow} win @param {any} msg */
function placeAnchoredCardIn(win, msg) {
  if (win.placement !== "anchored" || win.el.hidden) return;
  // placed after all: it is a card at its passage, not the fallback beside the Threads list
  win.el.classList.remove("side");
  // On a phone every chat takes the full-width place above the footer (and above the keyboard
  // while typing); a card at its passage is a desktop thing. It placed a card off the screen.
  if (phoneLayout()) {
    win.el.classList.remove("placing");
    return;
  }
  const rect = msg.rect;
  const frameBox = frame.getBoundingClientRect?.();
  const style = win.el.style;
  if (!rect || !frameBox || !style) return;
  const viewW = window.innerWidth || 0;
  const width = Math.min(360, viewW - 24);
  const height = Math.min(400, win.el.offsetHeight || 400);
  // in the frame's coordinates, what shows of it: above the footer, below the bar
  const viewTop = Number(msg.view?.top) || 0;
  const viewBottom = Math.min(
    Number(msg.view?.bottom) || frameBox.height || 0,
    (window.innerHeight || 0) - 48 - frameBox.top,
  );
  const point = msg.point && Number.isFinite(msg.point.x) ? msg.point : null;
  let at;
  if (msg.center && Number.isFinite(msg.center.x)) {
    // the card takes the place of the annotation box it was started from: centred where that box's
    // centre was, kept inside what shows, and, being larger than the box, moved off the content it
    // is about by the box's own 12px gap (driver, 10 Dec 2026)
    const frameW = frameBox.width || viewW;
    at = {
      left: Math.max(12, Math.min(msg.center.x - width / 2, frameW - width - 12)),
      top: Math.max(viewTop + 12, Math.min(msg.center.y - height / 2, viewBottom - height - 12)),
    };
    // the element's markers sit on its top right corner: keep clear of them as well
    const withMarkers = { left: rect.left, top: rect.top - 12, right: rect.right + 14, bottom: rect.bottom };
    at = clearOfContent(at, withMarkers, { width, height, viewTop, viewBottom, viewWidth: frameW });
  } else {
    at = annotationBoxPlace(rect, point, { width, height, viewTop, viewBottom, viewWidth: frameBox.width || viewW });
  }
  // and clear of the content section the element is in, 12px out, where the card fits beside it
  // (driver, round 20: a card opened "a little too close to the element")
  // ...or, where the section leaves no room, clear of the element itself (the whole paragraph,
  // not only the words the thread was started on)
  const box = { width, height, viewTop, viewBottom, viewWidth: frameBox.width || viewW };
  /** @param {any} r */
  const over = (r, p) =>
    p.left < r.right + 12 && p.left + width > r.left - 12 && p.top < r.bottom + 12 && p.top + height > r.top - 12;
  for (const area of [msg.section, msg.element]) {
    if (!area || !Number.isFinite(area.left)) continue;
    const withMarkers = { left: area.left, top: area.top - 12, right: area.right + 14, bottom: area.bottom };
    if (!over(withMarkers, at)) break;
    const moved = clearOfContent(at, withMarkers, box);
    if (!over(withMarkers, moved)) {
      at = moved;
      break;
    }
  }
  // and clear of the other windows open, where there is a place clear of them and of the element
  // (driver, round 51); with none, it stays at its passage, in front
  const otherWindows = openChatWindows()
    .filter((other) => other !== win && !other.el.classList.contains("full"))
    .map((other) => other.el.getBoundingClientRect())
    .filter((r) => r.width > 0)
    .map((r) => ({
      left: r.left - frameBox.left,
      top: r.top - frameBox.top,
      right: r.right - frameBox.left,
      bottom: r.bottom - frameBox.top,
    }));
  if (otherWindows.length) {
    const content =
      msg.element && Number.isFinite(msg.element.left)
        ? [
            {
              left: msg.element.left,
              top: msg.element.top - 12,
              right: msg.element.right + 14,
              bottom: msg.element.bottom,
            },
          ]
        : [];
    at = clearOfBoxes(at, width, height, [...otherWindows, ...content], {
      left: 12,
      top: viewTop + 12,
      right: (frameBox.width || viewW) - 12,
      bottom: viewBottom - 12,
    });
  }
  style.left = Math.round(frameBox.left + at.left) + "px";
  style.top = Math.round(frameBox.top + at.top) + "px";
  style.height = Math.round(Math.min(height, Math.max(220, viewBottom - at.top - 8))) + "px";
  style.right = "auto";
  style.bottom = "auto";
  win.el.classList.remove("placing");
}
/**
 * Typing on a phone in `field`: the window it is in takes what shows above the keyboard. The
 * Threads panel sits inside the footer, which steps aside while typing, so typing in its box also
 * marks the body (`threads-typing`) for the footer to keep the panel (driver, round 37: its text
 * box sometimes brought no keyboard, and the panel did not fill the space above it).
 * @param {HTMLElement} field
 */
function watchTyping(field) {
  field.addEventListener("focus", () => {
    if ((window.innerWidth || 0) > 860) return;
    typingField = field;
    syncVisualViewport();
    resyncVisibleAreaSoon();
  });
  field.addEventListener("blur", () => stopTyping(field));
}
watchTyping(threadsNewText);
// A button pressed while its window's text box is being typed in keeps the box's focus. On a phone
// the press used to take the focus first, the keyboard started to close, the window shrank to its
// size without one, and the button moved out from under the finger before the tap landed, so Send,
// "‹ Threads" and Attach files each took two taps (driver, round 45). The tap still lands; the
// keyboard stays up, as in a chat app, until the box is left another way.
/** @param {HTMLElement} el */
function keepTypingFocusOnButtons(el) {
  /** @param {Event} event */
  const hold = (event) => {
    const target = /** @type {Element | null} */ (event.target);
    if (!typingField || !el.contains?.(typingField) || !target?.closest?.("button")) return;
    event.preventDefault();
  };
  el.addEventListener?.("pointerdown", hold);
  el.addEventListener?.("mousedown", hold);
}
keepTypingFocusOnButtons(threadsMenu);
/**
 * A window opening in its own place takes it: the windows in the way glide aside to the nearest
 * place that covers neither it nor another window, and glide back when it closes, unless they were
 * moved meanwhile (driver, round 49 for the Threads panel; round 52: "Threads in the way of the
 * this session window, should move out of the way like they do for the threads panel" and "The
 * permanent buttons in the footer should always open their windows in the default location").
 * Where there is no such place, a window the panel would hide entirely steps out from under it,
 * 28px past it, one step further for each window already stepped out there (rounds 53-54); one
 * only partly covered stays. This session is never moved: it keeps its corner. (Only This session,
 * Queued and the Threads panel call this since round 56; a thread window goes to a free place.)
 * @param {HTMLElement} el
 */
function makeRoomFor(el) {
  if (phoneLayout() || !el?.getBoundingClientRect) return;
  const target = el.getBoundingClientRect();
  if (!(target.width > 0)) return;
  const view = { left: DRAG_EDGE, top: dragTop(), right: (window.innerWidth || 0) - DRAG_EDGE, bottom: windowFloor() };
  /** @typedef {{ left: number, top: number, right: number, bottom: number }} Box */
  /** @type {Map<ChatWindow, Box>} where each window is, or is going */
  const at = new Map();
  for (const win of openChatWindows()) {
    if (win.el === el || win.el.classList.contains("full")) continue;
    const r = win.el.getBoundingClientRect();
    if (!(r.width > 0)) continue;
    // still gliding from an earlier push: counted where it is going
    const going = win.el.classList.contains("gliding") ? goingTo(win) : null;
    const left = going ? going.left : r.left;
    const top = going ? going.top : r.top;
    at.set(win, { left, top, right: left + r.width, bottom: top + r.height });
  }
  for (const [win, box] of at) {
    if (win === pageWindow) continue;
    const inTheWay =
      box.left < target.right && box.right > target.left && box.top < target.bottom && box.bottom > target.top;
    if (!inTheWay) continue;
    const width = box.right - box.left;
    const height = box.bottom - box.top;
    const others = [target, ...[...at].filter(([other]) => other !== win).map(([, b]) => b)];
    const from = { left: box.left, top: box.top };
    let spot = clearOfBoxes(from, width, height, others, view);
    // No place clear of everything: a window the new one would hide entirely steps out from under
    // it, by enough to show 28px past it, keeping its size: right and up where there is room,
    // otherwise left and down (driver, round 53)
    if (spot === from) {
      const peek = 28;
      const out = stepOutOffset(box, target, view, peek);
      if (!out) continue;
      const { dx, dy } = out;
      spot = { left: box.left + dx, top: box.top + dy };
      // A cascade with the newest in front: the window just covered takes the first step, and the
      // windows already stepped out there each move one step further, so every window lies behind
      // the one opened after it and none sits exactly on another (driver, rounds 54-55).
      const stepX = Math.sign(dx) * peek;
      const stepY = Math.sign(dy) * peek;
      const onStep = (/** @type {number} */ k) =>
        [...at].find(
          ([other, b]) =>
            other !== win &&
            Math.abs(b.left - (spot.left + (k - 1) * stepX)) < 6 &&
            Math.abs(b.top - (spot.top + (k - 1) * stepY)) < 6,
        );
      /** @type {[ChatWindow, Box][]} */
      const chain = [];
      for (let k = 1, found = onStep(k); found; k += 1, found = onStep(k)) chain.push(found);
      for (const [other, b] of chain.reverse()) {
        const next = { left: b.left + stepX, top: b.top + stepY };
        const w = b.right - b.left;
        const h = b.bottom - b.top;
        if (next.left < view.left || next.left + w > view.right || next.top < view.top || next.top + h > view.bottom)
          continue;
        nudge(other, el, next);
        at.set(other, { left: next.left, top: next.top, right: next.left + w, bottom: next.top + h });
      }
    }
    // pushed again before going back: it keeps the place it first came from
    const first = win.pushedBy;
    win.pushedBy = {
      by: el,
      left: first ? first.left : win.el.style.left,
      top: first ? first.top : win.el.style.top,
      right: first ? first.right : win.el.style.right,
      bottom: first ? first.bottom : win.el.style.bottom,
      steppedTo: { left: Math.round(spot.left), top: Math.round(spot.top) },
    };
    glide(win.el);
    win.el.style.left = Math.round(spot.left) + "px";
    win.el.style.top = Math.round(spot.top) + "px";
    win.el.style.right = "auto";
    win.el.style.bottom = "auto";
    at.set(win, { left: spot.left, top: spot.top, right: spot.left + width, bottom: spot.top + height });
  }
}
// A screen narrowed to a phone's width (a tablet turned, a browser made narrow) gives every window
// back to the phone's own full-width placement: a place, size or push set on the wider screen would
// leave it stranded there.
let wasPhoneLayout = phoneLayout();
window.addEventListener?.("resize", () => {
  const phone = phoneLayout();
  if (phone && !wasPhoneLayout) {
    for (const win of allChatWindows()) {
      for (const prop of ["left", "top", "right", "bottom", "width", "height", "maxHeight"]) win.el.style[prop] = "";
      win.pushedBy = null;
      win.nudges = [];
    }
  }
  wasPhoneLayout = phone;
});
/**
 * A window already stepped out moves one step further for `by`, and back when `by` closes.
 * @param {ChatWindow} win @param {HTMLElement} by @param {{ left: number, top: number }} to
 */
function nudge(win, by, to) {
  const back = { left: win.el.style.left, top: win.el.style.top };
  win.nudges = [...(win.nudges || []), { by, back, to: { left: Math.round(to.left), top: Math.round(to.top) } }];
  glide(win.el);
  win.el.style.left = Math.round(to.left) + "px";
  win.el.style.top = Math.round(to.top) + "px";
}
/** Where a window is going, while it glides there. @param {ChatWindow} win */
function goingTo(win) {
  const nudges = win.nudges || [];
  return nudges.length ? nudges[nudges.length - 1].to : win.pushedBy?.steppedTo || null;
}
/** The windows that stepped aside for `el` glide back, now it has closed. @param {HTMLElement} el */
function stepBackFrom(el) {
  for (const win of allChatWindows()) {
    const nudges = win.nudges || [];
    const mine = nudges.find((n) => n.by === el);
    if (mine) {
      win.nudges = nudges.filter((n) => n !== mine);
      const there =
        Math.round(parseFloat(win.el.style.left)) === mine.to.left &&
        Math.round(parseFloat(win.el.style.top)) === mine.to.top;
      if (there && !win.el.hidden) {
        glide(win.el);
        win.el.style.left = mine.back.left;
        win.el.style.top = mine.back.top;
      }
    }
  }
  for (const win of allChatWindows()) {
    const pushed = win.pushedBy;
    if (!pushed || pushed.by !== el) continue;
    win.pushedBy = null;
    if (win.el.hidden) continue;
    // moved by hand meanwhile: it stays where it was put
    if (
      Math.round(parseFloat(win.el.style.left)) !== pushed.steppedTo.left ||
      Math.round(parseFloat(win.el.style.top)) !== pushed.steppedTo.top
    )
      continue;
    glide(win.el);
    win.el.style.left = pushed.left;
    win.el.style.top = pushed.top;
    win.el.style.right = pushed.right;
    win.el.style.bottom = pushed.bottom;
  }
}
/** A window that moves by itself glides there, so the eye can follow it. @param {HTMLElement} el */
function glide(el) {
  el.classList?.add("gliding");
  setTimeout(() => el.classList?.remove("gliding"), 260);
}
/**
 * A thread window opens in the panel's place; when that place is taken, it is the new window that
 * goes elsewhere, never the ones already open (driver, round 56: "Maybe the latest opened one should
 * be the one sliding out"). It appears straight in the first free place, with no glide (round 58)
 * and no light (round 60: the rows make it plain where a new window goes). The free places are rows: the first row runs right
 * from the panel's place, side by side, 12px apart; when it is full the next row starts one
 * cascade step (28px) up and to the right of it and fills the same way, and so on (driver, round
 * 56: "cascade once, then start filling the next row"). With no free place left it stays in the
 * panel's place, in front.
 */
/** @param {ChatWindow} win */
function moveToFreePlace(win) {
  const el = win.el;
  if (phoneLayout() || !el.style || !el.getBoundingClientRect || el.classList?.contains("full")) return;
  // placeChat has just put it back in its usual place, so this is the panel's place, not where a
  // reused window last was
  const home = el.getBoundingClientRect();
  if (!(home.width > 0)) return;
  const others = openChatWindows()
    .filter((other) => other !== win && other.el.getBoundingClientRect && !other.el.classList?.contains("full"))
    .map((other) => ({ r: goingBox(other), fixed: other === pageWindow }))
    .filter(({ r }) => r.right > r.left);
  const slot = freePlace(home, others, {
    left: DRAG_EDGE,
    top: dragTop(),
    right: (window.innerWidth || 0) - DRAG_EDGE,
    bottom: windowFloor(),
  });
  if (!slot || (slot.left === Math.round(home.left) && slot.top === Math.round(home.top))) return;
  el.style.width = Math.round(home.width) + "px";
  el.style.height = Math.round(home.height) + "px";
  el.style.right = "auto";
  el.style.bottom = "auto";
  el.style.left = slot.left + "px";
  el.style.top = slot.top + "px";
}
/** Where a window is, or is gliding to. @param {ChatWindow} win */
function goingBox(win) {
  const r = win.el.getBoundingClientRect();
  const going = win.el.classList?.contains("gliding") ? goingTo(win) : null;
  const left = going ? going.left : r.left;
  const top = going ? going.top : r.top;
  return { left, top, right: left + r.width, bottom: top + r.height };
}
/** "‹ Threads" in a thread window. @param {ChatWindow} win */
function backToThreads(win) {
  // The Threads panel does not move: it opens in its own place and at its own size, whatever was
  // done to the thread window (round 48). A pinned window stays open beside it, the two side by
  // side (driver, round 49: "the <threads button should just open the threads panel as a
  // concurrent window").
  if (!pinnedChats.has(win.chat)) closeChat(win);
  setThreadsMenuOpen(true);
}
/** Puts `el` exactly where `box` is, as a resize leaves it. @param {HTMLElement} el @param {DOMRect} box */
function placeBox(el, box) {
  if (!el?.style) return;
  el.style.left = Math.round(box.left) + "px";
  el.style.top = Math.round(box.top) + "px";
  el.style.width = Math.round(box.width) + "px";
  el.style.height = Math.round(box.height) + "px";
  el.style.right = "auto";
  el.style.bottom = "auto";
  el.style.maxHeight = "none";
}

// The edges every window keeps clear of when resized: 12px from the sides and under the page frame's
// top, 4px above the footer.
const DRAG_EDGE = 12;
const DRAG_BOTTOM = 4;
/** The lowest a window may reach: 4px above the footer, or the window's bottom without one. */
function windowFloor() {
  const footer = threadsWrap && !threadsWrap.hidden ? Number(threadsWrap.getBoundingClientRect?.().top) || 0 : 0;
  return (footer > 0 ? footer : window.innerHeight || 0) - DRAG_BOTTOM;
}
/** The highest a window may be dragged: 12px under the top of the page frame, below the bar. */
function dragTop() {
  const frameTop = Number(frame.getBoundingClientRect?.().top) || 0;
  return Math.max(0, frameTop) + DRAG_EDGE;
}
// Only thread windows move, by their title bar; This session, Queued and the Threads panel stay where
// they open (driver, round 48: "I meant just the threads panel, individual thread windows must be
// mobile"). Where a thread window was moved does not last past its closing (round 43).
function makeDraggable(el, handle) {
  if (!handle?.addEventListener) return;
  // The handle takes the pointer for the drag (as the annotation box's heading does): moves and
  // the release reach it wherever the pointer goes, and nothing else on the page reacts meanwhile.
  /** @type {{ id: number, dx: number, dy: number } | null} */
  let drag = null;
  handle.addEventListener("pointerdown", (event) => {
    const target = /** @type {Element | null} */ (event.target);
    if (drag || event.button !== 0 || target?.closest?.("button, input, textarea, a")) return;
    // This session's window stays in its corner by design (it is given a handle, as every window
    // is made from its copy, but its handle does nothing); the panels are never made draggable
    if (el === pageWindow.el) return;
    const start = el.getBoundingClientRect();
    drag = { id: event.pointerId, dx: event.clientX - start.left, dy: event.clientY - start.top };
    handle.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  });
  handle.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    // a release the window never heard (let go over the page's frame): the drag is over
    if (event.buttons === 0) {
      drag = null;
      return;
    }
    // The annotation box's drag rules (driver, round 16): 12px from the sides and the top, and down
    // to 4px above what shows - here the footer, so no window covers its tabs.
    const box = el.getBoundingClientRect();
    const left = Math.max(
      DRAG_EDGE,
      Math.min(event.clientX - drag.dx, (window.innerWidth || 0) - box.width - DRAG_EDGE),
    );
    // and never over the bar above the page, as the annotation box stays inside the page (round 17)
    const top = Math.max(dragTop(), Math.min(event.clientY - drag.dy, windowFloor() - box.height));
    el.style.left = Math.round(left) + "px";
    el.style.top = Math.round(top) + "px";
    el.style.right = "auto";
    el.style.bottom = "auto";
  });
  const end = (/** @type {PointerEvent} */ event) => {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    handle.releasePointerCapture?.(event.pointerId);
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("lostpointercapture", end);
}

// Chat windows resize from any edge or corner, on a computer only (driver, round 42: "make those
// chat windows dynamically size-adjustable (via corner drag)"; round 43: "by all sides and
// corners"; a phone keeps its two sizes). Within the same edges as a drag: 12px from the sides,
// under the top bar, above the footer. The size lasts while the window is open (round 44).
const RESIZE_MIN_W = 280;
const RESIZE_MIN_H = 240;
// Windows remember neither where they were dragged (driver, round 43: "That feature has officially
// failed") nor their size (round 44); what builds between 11 and 13 Dec 2026 stored is cleared once.
// Safe to delete this block after the end of January 2027.
try {
  for (const old of ["window-position:side", "window-size:page", "window-size:side", "window-size:anchored"])
    window.localStorage?.removeItem?.("review-surface:" + old);
} catch {
  // storage unavailable: nothing to clear
}
// The eight grips: four edges and four corners, each moving the sides it names.
const RESIZE_GRIPS = ["n", "s", "e", "w", "nw", "ne", "sw", "se"];
/**
 * @param {HTMLElement} el
 * @param {ChatWindow} [win] the chat window it is, whose "More below" follows its size
 */
function makeResizable(el, win) {
  if (!el?.appendChild || typeof document.createElement !== "function") return;
  for (const sides of RESIZE_GRIPS) {
    const grip = document.createElement("span");
    grip.className = "chat-pop-grip " + sides;
    grip.setAttribute("aria-hidden", "true");
    el.appendChild(grip);
    /** @type {{ id: number, x: number, y: number, left: number, top: number, right: number, bottom: number } | null} */
    let size = null;
    const finish = () => {
      if (!size) return;
      const id = size.id;
      size = null;
      try {
        grip.releasePointerCapture?.(id);
      } catch {
        // nothing was captured
      }
    };
    grip.addEventListener("pointerdown", (/** @type {PointerEvent} */ event) => {
      if (size || event.button !== 0 || phoneLayout() || el.classList.contains("full")) return;
      const box = el.getBoundingClientRect();
      size = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
      };
      // from here the window is placed by its own box, as a drag places it; a panel placed inside
      // the footer (the Queued list) is taken out to the screen's coordinates for it
      if (window.getComputedStyle?.(el)?.position !== "fixed") el.style.position = "fixed";
      placeBox(el, box);
      // a pointer the browser no longer tracks throws here; the resize goes on without capture
      try {
        grip.setPointerCapture?.(event.pointerId);
      } catch {
        // resize without capture
      }
      event.preventDefault();
      event.stopPropagation?.();
    });
    grip.addEventListener("pointermove", (/** @type {PointerEvent} */ event) => {
      if (!size || event.pointerId !== size.id) return;
      // No button held: the release went somewhere this grip never heard (over the page's frame,
      // or outside the browser). Stop here, or every later hover over the grip resized the window
      // (driver, round 43: "uncontrolled fractional resizes").
      if (event.buttons === 0) {
        finish();
        return;
      }
      const dx = event.clientX - size.x;
      const dy = event.clientY - size.y;
      const floor = windowFloor();
      const viewRight = (window.innerWidth || 0) - DRAG_EDGE;
      let { left, top, right, bottom } = size;
      if (sides.includes("n")) top = Math.max(dragTop(), Math.min(size.top + dy, size.bottom - RESIZE_MIN_H));
      if (sides.includes("s")) bottom = Math.min(floor, Math.max(size.bottom + dy, size.top + RESIZE_MIN_H));
      if (sides.includes("w")) left = Math.max(DRAG_EDGE, Math.min(size.left + dx, size.right - RESIZE_MIN_W));
      if (sides.includes("e")) right = Math.min(viewRight, Math.max(size.right + dx, size.left + RESIZE_MIN_W));
      // whole pixels, so a still pointer never nudges the window by a fraction
      el.style.left = Math.round(left) + "px";
      el.style.top = Math.round(top) + "px";
      el.style.width = Math.round(right - left) + "px";
      el.style.height = Math.round(bottom - top) + "px";
      // a taller window may now show the end of the conversation
      if (win) showMoreBelow(win);
    });
    grip.addEventListener("pointerup", finish);
    grip.addEventListener("pointercancel", finish);
    grip.addEventListener("lostpointercapture", finish);
  }
}
// The Threads and Queued panels resize the same way, and open at their usual size again (round 46).
makeResizable(threadsMenu);
makeResizable(queueMenu);
/** A panel closed by hand goes back to its usual place and size. @param {HTMLElement} panel */
function resetPanelBox(panel) {
  if (!panel?.style) return;
  for (const prop of ["left", "top", "right", "bottom", "width", "height", "position", "maxHeight"])
    panel.style[prop] = "";
}

// The page frame keeps its own panels (annotation box, previews) clear of the chrome's windows over
// it: a thread's window and the annotation editor, in the frame's coordinates (driver, round 16).
let lastChromeBoxesJson = "[]";
function postChromeBoxes() {
  const area = frame.getBoundingClientRect?.() || { left: 0, top: 0 };
  const boxes = [];
  // the Threads and Queued panels too (driver, round 51: boxes and windows keep clear of each other)
  const panels = [threadsMenu, queueMenu].filter((panel) => panel && !panel.hidden);
  for (const win of [...openChatWindows().map((w) => w.el), ...panels, noteEditorOpen() ? noteEditor : null]) {
    const r = win?.getBoundingClientRect?.();
    if (!r || !(r.width > 0)) continue;
    boxes.push({
      left: Math.round(r.left - area.left),
      top: Math.round(r.top - area.top),
      right: Math.round(r.right - area.left),
      bottom: Math.round(r.bottom - area.top),
    });
  }
  const json = JSON.stringify(boxes);
  if (json === lastChromeBoxesJson) return;
  lastChromeBoxesJson = json;
  postToFrame({ type: "review-surface:chromeBoxes", boxes });
}
// the window moves, opens, closes, resizes and goes full screen in many places: watch it instead
/** @type {MutationObserver | null} */
let chromeBoxesWatch = null;
if (typeof window.MutationObserver === "function") {
  let queuedBoxes = false;
  chromeBoxesWatch = new window.MutationObserver(() => {
    if (queuedBoxes) return;
    queuedBoxes = true;
    (window.requestAnimationFrame || ((fn) => setTimeout(fn, 16)))(() => {
      queuedBoxes = false;
      postChromeBoxes();
    });
  });
  chromeBoxesWatch.observe(pageWindow.el, { attributes: true, attributeFilter: ["style", "hidden", "class"] });
  for (const panel of [threadsMenu, queueMenu])
    if (panel) chromeBoxesWatch.observe(panel, { attributes: true, attributeFilter: ["style", "hidden", "class"] });
}
/** Every window counts for the page's own panels, which keep clear of them. @param {HTMLElement} el */
function watchWindowBox(el) {
  chromeBoxesWatch?.observe(el, { attributes: true, attributeFilter: ["style", "hidden", "class"] });
}

// The page highlights the marker of the thread that is open, and holds its preview back meanwhile
// (driver, 12 Dec 2026).
/** The thread whose passage the page lights, if any. */
let litThread = "";
/** @param {string} threadKey */
function tellActiveThread(threadKey) {
  litThread = threadKey || "";
  postToFrame({ type: "review-surface:activeThread", key: litThread });
}

/**
 * Closes `win`. A pinned one does not close, whatever asks (its tab, its minimize button,
 * Escape): it flashes to show where it is, until it is unpinned (driver, round 50: "Nothing should
 * be able to close a pinned window until it is unpinned"). `force` is for the thread itself going
 * away (archived or ended) and for a phone's one window at a time.
 * @param {ChatWindow} win @param {unknown} [force]
 */
function closeChat(win, force) {
  const el = win.el;
  if (el.hidden) return;
  // a phone has no pin to undo (it is hidden there): a window pinned on a wider screen closes
  if (force !== true && pinnedChats.has(win.chat) && !phoneLayout()) {
    flashWindow(el);
    glintPin(win);
    return;
  }
  // the page lights one window's passage: only that window's closing puts the light out, and a
  // card still open at its passage (a pinned one) lights its own again
  const wasLit = litThread === win.chat;
  if (wasLit) {
    tellActiveThread("");
    if (win.placement === "anchored") clearAnchorOutline();
  }
  el.hidden = true;
  win.pushedBy = null;
  win.nudges = [];
  if (el.style && win !== pageWindow) el.style.zIndex = "";
  for (const [id, asking] of anchorRequestWindows) if (asking === win) anchorRequestWindows.delete(id);
  stepBackFrom(el);
  if (win.more) win.more.hidden = true;
  stopTyping(win.input);
  // the explanation closes with its window, so it opens again without it (driver, round 23)
  setChatInfoOpen(win, false);
  syncFooterPanel();
  setChatFull(win, false);
  stashChatDraft(win);
  win.chat = "";
  renderThreads();
  if (wasLit) relightOpenCard();
}

/** The front card still open at its passage, if any, lights its passage and marker again. */
function relightOpenCard() {
  const front = frontOf(openChatWindows().filter((win) => win.el.classList.contains("anchored")));
  if (!front) return;
  const thread = listedThreads().find((candidate) => candidate.key === front.chat);
  if (!thread?.anchor?.selector || !threadHere(thread) || sessionData.hostUrl) return;
  tellActiveThread(thread.key);
  postToFrame({
    type: "review-surface:outlineElement",
    selector: thread.anchor.selector,
    passage: thread.anchor.text || "",
  });
}

// ---- The chat window's transcript ----
// Who said what reads at a glance: each message carries a small label, and yours sits behind the
// thin bar the queue uses for a quote. The agent's thinking never piles up in the transcript:
// while it works, one live line shows its latest thought beside a working mark (the earlier ones
// fold under it); once it answers, that thinking folds into one closed "Thought" line above the
// answer, there to open and never in the way.

/** Whether the reader is at the newest message, so a refresh keeps them there (and only then). @param {ChatWindow} win */
function chatLogAtBottom(win) {
  const log = win.log;
  if (!log.children || log.children.length === 0) return true;
  return log.scrollHeight - log.scrollTop - (log.clientHeight || 0) < 48;
}

// Twice: now, and once the browser has laid the new lines out, so the window opens on the newest
// message and the reply box below it, never at the top of a long conversation.
/** @param {ChatWindow} win */
function scrollChatToBottom(win) {
  const log = win.log;
  log.scrollTop = log.scrollHeight;
  if (typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => {
      log.scrollTop = log.scrollHeight;
    });
  }
}

// A new reply opens with the message it answers at the top of the view and the reply from its first
// line under it, so a long answer is read from the top without scrolling back for its start
// (driver, rounds 45-46). A short exchange that fits simply ends at the bottom.
const REPLY_LEAD_PX = 64;
/** @type {Map<string, number>} how many agent replies each chat showed when last drawn */
const repliesDrawn = new Map();
/** @type {Map<string, number>} how many entries each chat showed when last drawn */
const linesDrawn = new Map();
/** @param {ChatWindow} win */
function scrollChatToNewestReply(win) {
  const log = win.log;
  const lines = log.children ? [...log.children] : [];
  let at = lines.length - 1;
  while (at >= 0 && !String(lines[at].className).includes("from-agent")) at -= 1;
  const reply = at >= 0 ? lines[at] : null;
  if (!reply?.getBoundingClientRect || !log.getBoundingClientRect) return scrollChatToBottom(win);
  // the message it answers: all of it when it is short, otherwise its last lines
  const asked = lines
    .slice(0, at)
    .reverse()
    .find((node) => String(node.className).includes("from-you"));
  const place = () => {
    // A redraw since may have replaced these lines; measuring a detached line reads zeros and threw
    // the view to a meaningless place (round 47, seen in This session, which redraws on several
    // events at once). The newer redraw places the view itself.
    if (reply.isConnected === false || (asked && asked.isConnected === false)) return;
    const logTop = log.getBoundingClientRect().top - log.scrollTop;
    const replyTop = reply.getBoundingClientRect().top - logTop;
    const askedTop = asked?.getBoundingClientRect ? asked.getBoundingClientRect().top - logTop : replyTop;
    // your message at the top of the view (driver, round 46); one taller than two thirds of the
    // window shows its end instead, so the reply still starts in view
    const room = ((log.clientHeight || 0) * 2) / 3;
    const target = replyTop - askedTop <= room ? askedTop - 8 : replyTop - REPLY_LEAD_PX;
    const bottom = log.scrollHeight - (log.clientHeight || 0);
    log.scrollTop = Math.max(0, Math.min(target, bottom));
  };
  place();
  if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(place);
}

// Under the last message of a thread you put away, a quiet line by "You": it was you, not an error
// or a timeout (driver, round 24).
/** @param {string} threadKey @param {any} conversation */
function threadStateNodes(threadKey, conversation) {
  if (threadKey === pageChatKey || threadKey.startsWith("feed:")) return [];
  const thread = threads.find((candidate) => candidate.key === threadKey);
  const ended = conversation?.status === "ended";
  const archived = !ended && (thread?.archived || conversation?.archived);
  if (!ended && !archived) return [];
  const line = chatMessageNode("you", ended ? "Ended this thread." : "Archived this thread.");
  line.classList.add("chat-pop-state");
  return [line];
}

/**
 * @param {string} role @param {string} text
 * @param {{ id: string, name?: string }[]} [attachments] files sent with the message
 * @param {string} [sessionKey] the session they were stored under
 */
function chatMessageNode(role, text, attachments = [], sessionKey = key) {
  const line = document.createElement("div");
  line.className = "chat-pop-line " + (role === "agent" ? "from-agent" : "from-you");
  const who = document.createElement("span");
  who.className = "chat-pop-who";
  who.textContent = role === "agent" ? "Agent" : "You";
  const body = document.createElement("span");
  body.className = "chat-pop-text";
  body.textContent = text;
  line.appendChild(who);
  line.appendChild(body);
  // The files sent with a message show under it, in every chat window: a picture as a small
  // thumbnail, any other file by its glyph and name; each opens in a new tab (driver, round 45).
  if (Array.isArray(attachments) && attachments.length) {
    const files = document.createElement("span");
    files.className = "chat-pop-files";
    for (const attachment of attachments) {
      if (!attachment?.id) continue;
      const name = String(attachment.name || "file");
      const link = document.createElement("a");
      link.className = "chat-pop-file";
      link.href = attachmentUrl(sessionKey, attachment.id);
      link.target = "_blank";
      link.rel = "noopener";
      link.title = name;
      if (isImageAttachment(attachment)) {
        const img = document.createElement("img");
        img.src = link.href;
        img.alt = name;
        // stored files are swept after their time (seven days by default): say so, rather than a
        // broken picture under an old message
        img.onerror = () => {
          link.removeAttribute?.("href");
          link.classList?.add("expired");
          link.title = name + " (no longer stored)";
          link.innerHTML = FILE_CHIP_ICON;
          const label = document.createElement("span");
          label.textContent = name;
          const gone = document.createElement("em");
          gone.className = "chat-pop-file-gone";
          gone.textContent = "no longer stored";
          link.append(label, gone);
        };
        link.appendChild(img);
      } else {
        link.innerHTML = FILE_CHIP_ICON;
        const label = document.createElement("span");
        label.textContent = name;
        link.appendChild(label);
      }
      files.appendChild(link);
    }
    line.appendChild(files);
  }
  line.dataset.text = text;
  return line;
}

/**
 * @param {string[]} thoughts
 * @param {number} [seconds] how long it thought, when the conversation's times say
 */
function thoughtFold(thoughts, seconds) {
  const fold = document.createElement("details");
  fold.className = "chat-pop-thought";
  const summary = document.createElement("summary");
  // "Thought for Ns", as Claude, ChatGPT and Cursor label it; a step count told the reader nothing
  // (driver, 5 Dec 2026).
  summary.textContent =
    seconds !== undefined && seconds >= 1 && seconds <= THOUGHT_TIMED_MAX_S
      ? `Thought for ${seconds < 60 ? Math.round(seconds) + "s" : Math.round(seconds / 60) + " min"}`
      : "Show thinking";
  fold.appendChild(summary);
  for (const thought of thoughts) {
    const line = document.createElement("div");
    line.className = "chat-pop-line from-thinking";
    line.textContent = thought;
    fold.appendChild(line);
  }
  return fold;
}

// While it works: one short phrase for the step it is on, beside the working mark, and its thinking
// behind "Show thinking", closed unless the reader opens it (driver, 6 Dec 2026, after Slack's
// "one short phrase per step"; a thought-by-thought ticker came and went too fast to read). Tool
// steps arrive as short lines ending in "…" ("Reading clinics.md…"); the phrase is the latest one.
// Whether that thinking is open is each window's own (`liveThinkingOpen`), kept across its redraws.
/** @param {ChatWindow} win @param {string[]} thoughts */
function workingNode(win, thoughts) {
  const box = document.createElement("div");
  box.className = "chat-pop-working";
  box.setAttribute("role", "status");
  const mark = document.createElement("span");
  mark.className = "chat-pop-working-mark";
  mark.setAttribute("aria-hidden", "true");
  const step = document.createElement("span");
  step.className = "chat-pop-step";
  step.textContent = [...thoughts].reverse().find((line) => /…$/.test(line.trim())) || "Thinking…";
  box.appendChild(mark);
  box.appendChild(step);
  if (thoughts.length) {
    const fold = thoughtFold(thoughts);
    if (win.liveThinkingOpen) fold.setAttribute("open", "");
    fold.addEventListener?.("toggle", () => {
      win.liveThinkingOpen = Boolean(/** @type {HTMLDetailsElement} */ (fold).open);
    });
    box.appendChild(fold);
  }
  return box;
}

// Thinking left from a turn that never answered here would be timed to a much later answer; past
// this, the fold says "Show thinking" instead of a meaningless duration.
const THOUGHT_TIMED_MAX_S = 30 * 60;
// Thinking at the end of the conversation reads as live only while it is recent. A page round's
// agent posts its thinking to This session and ends by rewriting the page, not with a reply, so
// its last thoughts used to stay "Thinking…" until the next message (driver, round 37: "gets
// stuck with a thinking... status unprompted"). An agent the server knows is working stays live.
const LIVE_THINKING_S = 5 * 60;
/**
 * Milliseconds trailing thinking still reads as live; 0 once old, untimed, or once the agent's turn
 * is said to have ended at or after it. The runner says so the moment a round's agent exits
 * (`POST /api/:key/agent-turn-ended`), so the five minutes are only a fallback (driver, round 39).
 * @param {any} entry @param {string | null | undefined} [turnEndedAt]
 */
function thinkingLiveLeftMs(entry, turnEndedAt) {
  const at = Date.parse(String(entry?.at || ""));
  if (!Number.isFinite(at)) return 0;
  const ended = Date.parse(String(turnEndedAt || ""));
  if (Number.isFinite(ended) && ended >= at) return 0;
  return Math.max(0, at + LIVE_THINKING_S * 1000 - Date.now());
}
/** Seconds between two conversation times, or undefined. @param {any} from @param {any} to */
function secondsBetween(from, to) {
  const a = Date.parse(String(from?.at || ""));
  const b = Date.parse(String(to?.at || ""));
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? (b - a) / 1000 : undefined;
}

/**
 * The conversation as the window shows it. `working`: the agent is answering now, so thinking at
 * the end of the conversation is live rather than folded.
 * @param {ChatWindow} win the window it is drawn in
 * @param {{ role: string, text: string, at?: string, attachments?: { id: string, name?: string }[] }[]} chat
 * @param {boolean} working
 * @param {string} [presence] the agent's presence, for what a message of yours waits on
 * @param {string | null} [turnEndedAt] when the agent's last turn ended, if the server knows
 * @param {string} [sessionKey] the session its files are stored under
 */
function chatEntryNodes(win, chat, working, presence = "", turnEndedAt = null, sessionKey = key) {
  /** @type {any[]} */
  const nodes = [];
  /** @type {string[]} */
  let thoughts = [];
  /** @type {any} */
  let firstThought = null;
  for (const entry of chat) {
    if (entry.role === "thinking") {
      if (!thoughts.length) firstThought = entry;
      thoughts.push(String(entry.text || ""));
      continue;
    }
    if (thoughts.length) nodes.push(thoughtFold(thoughts, secondsBetween(firstThought, entry)));
    thoughts = [];
    nodes.push(chatMessageNode(entry.role, String(entry.text || ""), entry.attachments, sessionKey));
  }
  const last = chat[chat.length - 1];
  if (working || thoughts.length) {
    // thinking after your last message with no answer yet is the agent still at it
    if (working || (last?.role === "thinking" && thinkingLiveLeftMs(last, turnEndedAt) > 0))
      nodes.push(workingNode(win, thoughts));
    else nodes.push(thoughtFold(thoughts));
  } else if (last && last.role !== "agent") {
    // Your message, not yet answered and not yet being worked on: say what it waits on.
    const status = document.createElement("div");
    status.className = "chat-pop-status";
    status.textContent =
      presence === "listening"
        ? "Delivered · the agent has it"
        : "Sent · waiting for the agent to pick it up (it may be busy or waking up)";
    nodes.push(status);
  }
  return nodes;
}

// What "This page" is, set against a side thread (whose own line its page gives): the page's own
// agent, which the page's round goes to (driver, 4 Dec 2026: "communicate the functional
// differences between the two").
// the driver's own words, verbatim (round 17)
const PAGE_CHAT_ABOUT =
  "Send a message in this chat to talk to the agent driving your session without ending the current round, request adjustments to the content and layout on this page, or ask questions about the context of the ongoing work.";

// A side thread's page says what its agent can do; one that says nothing gets this.
const THREAD_ABOUT =
  "Start a side conversation in a forked session to explore a separate idea or clarify something within the context of your ongoing work. The agent can read files, search the web, and explain, but it does not edit the page or any files it has access to. If something from this side conversation needs to be communicated back to the main session, ask the thread to add an annotation to the page's queue.";

// The (i) hovers in the window's top right corner, just under the title bar; the conversation's
// text stops short of it (the log's right padding), so nothing scrolls under it (driver, round 22).
/** @param {ChatWindow} win */
function placeInfoButton(win) {
  const head = win.head?.offsetHeight || 0;
  if (win.info.style && head > 0) win.info.style.top = head + 10 + "px";
}
/** @param {ChatWindow} win @param {boolean} open */
function setChatInfoOpen(win, open) {
  win.infoText.hidden = !open;
  win.info.setAttribute("aria-expanded", String(open));
  win.info.setAttribute("aria-label", open ? "Hide what this chat is" : "About this chat");
  win.info.classList.toggle("is-open", open);
}
const threadsInfo = /** @type {HTMLButtonElement | null} */ (document.getElementById("threadsInfo"));
const threadsInfoText = /** @type {HTMLParagraphElement | null} */ (document.getElementById("threadsInfoText"));
if (threadsInfo && threadsInfoText) {
  threadsInfoText.textContent = THREAD_ABOUT;
  threadsInfo.onclick = (event) => {
    event.stopPropagation();
    const open = threadsInfoText.hidden;
    threadsInfoText.hidden = !open;
    threadsInfo.setAttribute("aria-expanded", String(open));
    threadsInfo.classList.toggle("is-open", open);
  };
}

/**
 * The notes this thread sent to the page's queue, each opening the queue.
 * @param {ChatWindow} win the window they are shown in @param {string} threadKey
 */
function threadNoteNodes(win, threadKey) {
  if (threadKey === pageChatKey) return [];
  return queued
    .filter((prompt) => prompt.tag === "thread-note" && prompt.thread === threadKey)
    .map((prompt) => {
      const note = document.createElement("button");
      note.type = "button";
      note.className = "chat-pop-sent-note";
      const label = document.createElement("span");
      label.className = "chat-pop-who";
      label.textContent = "In this page's queue";
      const body = document.createElement("span");
      body.className = "chat-pop-text";
      body.textContent = String(prompt.prompt || "");
      note.appendChild(label);
      note.appendChild(body);
      note.title = "Open the queue to edit or remove it. It is sent with your review.";
      note.onclick = () => openQueueFromChat(win);
      return note;
    });
}

/** @param {ChatWindow} win */
function openQueueFromChat(win) {
  if (!pinnedChats.has(win.chat)) closeChat(win);
  setMenuOpen(queueOpen, queueMenu, true);
  syncFooterPanel();
}

// ---- Notes a side thread sends to this page ----
// The page server holds each until one tab claims it, so it lands in exactly one queue, and a note
// sent while no tab was open is there when one opens.
/** @type {Set<string>} */
const claimingNotes = new Set();
/** @param {{ id: string }[]} notes */
async function claimPushedNotes(notes) {
  const ids = notes.map((note) => note?.id).filter((id) => typeof id === "string" && !claimingNotes.has(id));
  if (ids.length === 0 || ended) return;
  for (const id of ids) claimingNotes.add(id);
  try {
    const response = await fetch("/api/" + key + "/queued-notes/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    if (!response.ok) return;
    const data = await response.json();
    for (const note of Array.isArray(data?.notes) ? data.notes : []) {
      if (note?.prompt && typeof note.prompt === "object") enqueuePrompt(note.prompt);
    }
    for (const win of openChatWindows()) if (win.chat !== pageChatKey) void refreshChat(win);
  } catch {
    // the next push, or the next page load, offers them again
  } finally {
    for (const id of ids) claimingNotes.delete(id);
  }
}

// Only the newest redraw draws. This session redraws on several events at once (a reply, the
// agent's presence, the round's end, the queue), and an older fetch answered after a newer one
// put an older conversation back over the new reply (round 47). Each window counts its own.
/** Redraws the chat `win` shows. @param {ChatWindow} win */
async function refreshChat(win) {
  const threadKey = win.chat;
  if (!threadKey) return;
  if (threadKey.startsWith("feed:")) {
    await refreshFeedChat(win, threadKey);
    return;
  }
  const seq = ++win.refreshSeq;
  let conversation;
  try {
    const response = await fetch("/api/" + chatSessionKey(threadKey) + "/conversation");
    if (!response.ok) return;
    conversation = await response.json();
  } catch {
    return;
  }
  drawConversation(win, conversation, seq, threadKey);
}
/** The rest of refreshChat. @param {ChatWindow} win @param {any} conversation @param {number} seq @param {string} threadKey */
function drawConversation(win, conversation, seq, threadKey) {
  // an older answer arriving after a newer one has drawn is dropped; one whose newer sibling
  // failed still draws
  if (seq < win.refreshDrawn) return;
  win.refreshDrawn = seq;
  if (threadKey !== win.chat) return;
  if (threadKey === pageChatKey) win.presence.textContent = threadPresenceLabel(pageChatThread());
  const thread = threads.find((candidate) => candidate.key === threadKey);
  win.seenUpdate = thread?.updated_at || "";
  win.seenPresence = thread?.presence || "";
  win.seenTurnEnded = thread?.turn_ended_at || "";
  win.title.textContent = conversation.title || thread?.title || "";
  // After you send, the window follows the conversation down to your message and its answer.
  const following = win.followNext;
  const stick = chatLogAtBottom(win) || following;
  win.followNext = false;
  // A redraw keeps where the reader was and which thinking they opened: replacing the lines
  // otherwise drops a reader scrolled up to read back onto the top of the conversation.
  const log = win.log;
  const keptScroll = log.scrollTop;
  const openFolds = new Set(
    (log.children ? [...log.children] : [])
      .map((node, index) =>
        node.className === "chat-pop-thought" && /** @type {HTMLDetailsElement} */ (node).open ? index : -1,
      )
      .filter((index) => index >= 0),
  );
  const working = threadKey === pageChatKey ? agentPresence === "working" : (thread?.presence || "") === "working";
  const presence = threadKey === pageChatKey ? agentPresence : thread?.presence || "";
  // Live thinking with nothing after it folds on its own once it is old: redraw then.
  if (win.thinkingTimer) clearTimeout(win.thinkingTimer);
  win.thinkingTimer = null;
  const lastEntry = (conversation.chat || []).at(-1);
  const liveLeft =
    !working && lastEntry?.role === "thinking" ? thinkingLiveLeftMs(lastEntry, conversation.turn_ended_at) : 0;
  if (liveLeft > 0)
    win.thinkingTimer = setTimeout(() => {
      win.thinkingTimer = null;
      if (win.chat === threadKey && !win.el.hidden) void refreshChat(win);
    }, liveLeft + 1000);
  log.replaceChildren(
    ...chatEntryNodes(
      win,
      conversation.chat || [],
      working,
      presence,
      conversation.turn_ended_at || null,
      chatSessionKey(threadKey),
    ),
    ...threadStateNodes(threadKey, conversation),
    ...threadNoteNodes(win, threadKey),
  );
  [...log.children].forEach((node, index) => {
    if (openFolds.has(index) && node.className === "chat-pop-thought") node.setAttribute("open", "");
  });
  showKeptNotesInPageChat(false);
  const chat = conversation.chat || [];
  const replies = chat.filter((entry) => entry.role === "agent").length;
  const drawnBefore = repliesDrawn.get(threadKey);
  const linesBefore = linesDrawn.get(threadKey);
  repliesDrawn.set(threadKey, replies);
  linesDrawn.set(threadKey, chat.length);
  // A redraw that brings nothing new leaves the view where it is. It used to follow the end
  // whenever the view was within 48px of it, which is where a reply placed with your message on
  // top often ends - so the next redraw (This session gets several at once) snapped it to the end
  // (round 48, seen on teal).
  const grew = linesBefore === undefined || chat.length !== linesBefore;
  if (stick && drawnBefore !== undefined && replies > drawnBefore) scrollChatToNewestReply(win);
  else if ((stick && grew) || following) scrollChatToBottom(win);
  else log.scrollTop = keptScroll;
  showMoreBelow(win);
  const ended = conversation.status === "ended";
  win.input.disabled = ended;
  if (ended) stopTyping(win.input);
  win.send.disabled = ended;
  win.attach.disabled = ended;
  // the box itself says so, rather than inviting a message (driver, round 23)
  if (ended && threadKey !== pageChatKey) win.input.placeholder = "This thread has ended.";
}

/** Sends what is written in `win`, with its files. @param {ChatWindow} win */
async function sendChat(win) {
  const text = win.input.value.trim();
  const threadKey = win.chat;
  if (!threadKey) return;
  if (threadKey.startsWith("feed:")) {
    if (text) await sendFeedChat(win, threadKey, text);
    return;
  }
  // the window's files go with its message, with or without words
  const files = windowFiles(win);
  if (files.blocksSend()) {
    files.noteSendBlocked();
    return;
  }
  const ready = files.collectReady();
  if (!text && !ready.length) return;
  /** @type {Record<string, any>} */
  const prompt = { uid: "", prompt: text, selector: "", tag: "message", text: "Freeform message" };
  // Send in This session talks to the agent without handing it the page; the queue's Send does that.
  if (threadKey === pageChatKey) prompt.channel = "chat";
  if (ready.length) prompt.attachments = ready;
  win.send.disabled = true;
  let sent;
  try {
    const response = await fetch("/api/" + chatSessionKey(threadKey) + "/prompts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompts: [prompt] }),
    });
    sent = response.ok;
  } catch {
    sent = false;
  }
  // the answer lands in the window it was sent from, which may no longer be the one in front
  afterChatSent(win, sent, threadKey, text, ready, files, prompt);
}

/**
 * @param {ChatWindow} win @param {boolean} sent @param {string} threadKey @param {string} text
 * @param {any[]} files @param {ReturnType<typeof windowFiles>} controller @param {Record<string, any>} prompt
 */
function afterChatSent(win, sent, threadKey, text, files, controller, prompt) {
  if (!sent) {
    win.hint.textContent = "The message could not be sent. Your text has been kept; please try again.";
    win.send.disabled = false;
    return;
  }
  win.send.disabled = false;
  clearChatDraft(threadKey);
  if (files.length) controller.reset();
  // Your message in the conversation says it went; the window adds no notice (driver, round 38).
  win.hint.textContent = "";
  win.followNext = true;
  if (threadKey === pageChatKey) {
    // The sidebar shows the same conversation; keep its transcript in step.
    const said = text || attachmentOnlyLabel(prompt);
    addChat("user", said);
    renderedChat.push({ role: "user", text: said });
  }
  void refreshChat(win);
}

// The host's message feed (REVIEW_SURFACE_MESSAGE_FEED; Cadre's runner serves it): agents' questions
// and notes from runs, kept in the host's own store. The footer is their messenger: each
// conversation waiting on you is a tab beside this page's threads, opened in the same chat window.
// The feed has no push, so it is re-read on a slow timer while the tab is visible, when the tab is
// shown again, and after you send - a plain GET, never a held connection.
const messageFeed = typeof sessionData.messageFeed === "string" ? sessionData.messageFeed : "";
const FEED_REFRESH_MS = 20000;
let feedTimer = /** @type {ReturnType<typeof setTimeout> | null} */ (null);

function listedThreads() {
  const listed = [...threads, ...feedThreads];
  if (pageChatOffered()) listed.unshift(pageChatThread());
  for (const [feedKey, kept] of feedKeep) {
    if (!feedThreads.some((thread) => thread.key === feedKey)) listed.push({ ...kept, feedUnread: false, asks: [] });
  }
  return listed;
}

// "This session" (`pageChat`): the page's own conversation with its agent - the main thread, whose
// context lasts across rounds. It has its own button at the right of the footer, apart from the
// side threads. Send or Enter there is a direct chat (`channel: "chat"`); the full page review goes
// from the footer's queue Send or the ⋮ menu's Send page and end.
function pageChatOffered() {
  return !embeddedThread && !sessionData.hostUrl;
}
function pageChatThread() {
  return {
    key: pageChatKey,
    pageChat: true,
    title: "This session",
    here: true,
    pages: [],
    status: ended ? "ended" : "open",
    presence: agentPresence,
    agent_replies: renderedChat.filter((entry) => entry.role === "agent").length,
    updated_at: "",
    last_agent_reply: null,
  };
}
/** The session a chat window reads and writes: the page's own for "This page". @param {string} threadKey */
function chatSessionKey(threadKey) {
  return threadKey === pageChatKey ? key : threadKey;
}
function refreshPageChat() {
  const open = openWindowOf(pageChatKey);
  if (open) void refreshChat(open);
  if (footerReady) renderThreads();
}

/** @param {any} entry one conversation from the host's feed */
function feedThread(entry) {
  const last = entry.latest_unread || entry.last || null;
  const at = Number(last?.at || 0);
  return {
    key: "feed:" + entry.conv,
    feed: true,
    conv: entry.conv,
    title: entry.title || entry.conv,
    here: Boolean(entry.page) && entry.page === sessionData.file,
    pages: [],
    status: "open",
    updated_at: at ? new Date(at * 1000).toISOString() : "",
    feedUnread: Number(entry.unread || 0) > 0 || (entry.asks || []).length > 0,
    asks: entry.asks || [],
    page: entry.page || "",
    last_agent_reply: last ? { text: String(last.text || "").slice(0, 240) } : null,
  };
}

async function refreshFeed() {
  feedTimer = null;
  if (!messageFeed || embeddedThread) return;
  try {
    const response = await fetch(messageFeed);
    if (response.ok) {
      const data = await response.json();
      feedThreads = (Array.isArray(data.conversations) ? data.conversations : []).map(feedThread);
      renderThreads();
    }
  } catch {
    // the host may not serve a feed on this address (a page opened without its proxy)
  }
  if (!document.hidden) feedTimer = setTimeout(() => void refreshFeed(), FEED_REFRESH_MS);
}

/** @param {ChatWindow} win @param {string} threadKey */
async function refreshFeedChat(win, threadKey) {
  const conv = threadKey.slice("feed:".length);
  let conversation;
  try {
    const response = await fetch(messageFeed + "/" + encodeURIComponent(conv));
    if (!response.ok) return;
    conversation = await response.json();
  } catch {
    return;
  }
  drawFeedChat(win, threadKey, conv, conversation);
}
/** @param {ChatWindow} win @param {string} threadKey @param {string} conv @param {any} conversation */
function drawFeedChat(win, threadKey, conv, conversation) {
  if (threadKey !== win.chat) return;
  const lines = (Array.isArray(conversation.lines) ? conversation.lines : []).filter((/** @type {any} */ line) =>
    ["question", "answer", "note", "message", "forward"].includes(line.kind),
  );
  const asks = conversation.summary?.asks || [];
  // A reply answers the oldest open question; with none open it is a message in the conversation.
  win.openQuestion = asks[0]?.ticket || "";
  win.title.textContent = conversation.title || conv;
  win.presence.textContent = asks.length ? "Needs you" : "Ready";
  win.log.replaceChildren(
    ...lines.map((/** @type {any} */ entry) => {
      const line = document.createElement("div");
      line.className = "chat-pop-line " + (entry.from === "driver" ? "from-you" : "from-agent");
      const suggestion =
        entry.kind === "question" && entry.recommendation ? "\nSuggested: " + entry.recommendation : "";
      line.textContent = (entry.kind === "question" ? "Question: " : "") + String(entry.text || "") + suggestion;
      return line;
    }),
  );
  scrollChatToBottom(win);
  showMoreBelow(win);
  win.input.disabled = false;
  win.send.disabled = false;
  win.hint.textContent = "";
  if (Number(conversation.summary?.unread || 0) > 0) {
    // Opening it is reading it; open questions stay open until answered.
    void fetch(messageFeed + "/" + encodeURIComponent(conv), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "seen" }),
    }).catch(() => {});
  }
}

/** @param {ChatWindow} win @param {string} threadKey @param {string} text */
async function sendFeedChat(win, threadKey, text) {
  const conv = threadKey.slice("feed:".length);
  const body = win.openQuestion
    ? { kind: "answer", refers_to: win.openQuestion, text, via: "footer" }
    : { kind: "message", text, page: sessionData.file, via: "footer" };
  win.send.disabled = true;
  let sent;
  try {
    const response = await fetch(messageFeed + "/" + encodeURIComponent(conv), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    sent = response.ok;
  } catch {
    sent = false;
  }
  win.send.disabled = false;
  if (!sent) win.hint.textContent = "The message could not be sent. Your text has been kept; please try again.";
  else clearChatDraft(threadKey);
  if (!sent) return;
  await refreshFeedChat(win, threadKey);
  void refreshFeed();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (feedTimer) clearTimeout(feedTimer);
    feedTimer = null;
  } else if (!feedTimer) {
    void refreshFeed();
  }
});
void refreshFeed();

// Full screen: the chat as a terminal session - the whole window, monospace, every line in order.
/** @param {ChatWindow} win @param {boolean} full */
function setChatFull(win, full) {
  win.el.classList.toggle("full", full);
  win.full.setAttribute("aria-pressed", String(full));
  win.full.setAttribute("aria-label", full ? "Back to the small window" : "Full screen");
  win.log.scrollTop = win.log.scrollHeight;
}
// The sidebar's Send & End, from the ⋮ menu beside End session, with This page's message and images.
if (usable(sendPageAndEndButton))
  sendPageAndEndButton.onclick = () => {
    closeMenus();
    sendQueued(true, pageChatOffered() ? pageChatComposer : sidebarComposer);
  };
/** @param {ChatWindow} win */
function togglePin(win) {
  if (pinnedChats.has(win.chat)) pinnedChats.delete(win.chat);
  else if (win.chat) pinnedChats.add(win.chat);
  showPin(win);
  // the page lets its clicks through while only pinned windows are open
  syncFooterPanel();
}

threadsNew.onsubmit = (event) => event.preventDefault();
void checkForThreads();
footerReady = true;
renderThreads();

queueSend.onclick = () => {
  setMenuOpen(queueOpen, queueMenu, false);
  sendQueued(false);
};
queueMenuSend.onclick = queueSend.onclick;
queueOpen.onclick = () => {
  const open = queueMenu.hidden;
  closeMenus();
  setThreadsMenuOpen(false);
  if (open) closePageChat();
  setMenuOpen(queueOpen, queueMenu, open);
  // It opens at the newest note, just above Send.
  if (open) queueList.scrollTop = queueList.scrollHeight;
  syncFooterPanel();
};

// This page's chat and the Queued drop-up close on a click anywhere outside them. In the chrome
// that is a mousedown here; in the page it is the page's next click, which the SDK spends on
// closing the panel and nothing else (review-surface:footerPanel tells it one is open).
function syncFooterPanel(force = false) {
  // Before the footer is wired the chat window does not exist yet, and nothing is open.
  if (!footerReady) return;
  // the page tells us of its clicks while a pinned window is open, for its pin to glint
  const pinned = openChatWindows().some((win) => pinnedChats.has(win.chat) && !win.el.classList.contains("full"));
  if (pinned !== pinnedWindowsPosted || force) {
    pinnedWindowsPosted = pinned;
    postToFrame({ type: "review-surface:pinnedWindows", open: pinned });
  }
  const open = footerPanelOpen();
  if (open === footerPanelPosted && !force) return;
  footerPanelPosted = open;
  postToFrame({ type: "review-surface:footerPanel", open });
}
// Every floating window behaves the same: a click anywhere outside it closes it, and a click in
// the page that closes one does nothing else. That is every chat window (This page's and a side
// thread's, since 4 Dec 2026), Queued, and the bar's
// menus (More, the threads list) and the layout-issues drawer. Looked up by id,
// so this works whichever of them is declared further down the file.
const POPOVER_MENUS = [
  ["moreButton", "moreMenu"],
  ["threadsButton", "threadsMenu"],
];
function popoverMenuOpen() {
  return POPOVER_MENUS.some(([, menu]) => {
    const el = document.getElementById(menu);
    return Boolean(el && !el.hidden);
  });
}
function footerPanelOpen() {
  return (
    footerReady &&
    // a pinned window is not something a click in the page closes: the page takes that click
    (openChatWindows().some((win) => !win.el.classList.contains("full") && !pinnedChats.has(win.chat)) ||
      !queueMenu.hidden ||
      popoverMenuOpen() ||
      warningsDrawerOpen ||
      noteEditorOpen())
  );
}
function closePageChat() {
  const open = openWindowOf(pageChatKey);
  if (open) closeChat(open);
}
/** Any chat window but a full-screen one, which has no outside to click. */
function closeUnpinnedChatWindows() {
  // every open window but a pinned one, which stays through any click outside (round 46), and a
  // full-screen one, which has no outside
  for (const win of openChatWindows()) {
    if (win.el.classList.contains("full")) continue;
    // a pinned one stays, and its pin glints to say why (driver, round 51)
    if (pinnedChats.has(win.chat)) glintPin(win);
    else closeChat(win);
  }
}
function closeFooterPanels() {
  closeNoteEditor(true);
  closeUnpinnedChatWindows();
  if (!queueMenu.hidden) setMenuOpen(queueOpen, queueMenu, false);
  for (const [buttonId, menuId] of POPOVER_MENUS) {
    const button = document.getElementById(buttonId);
    const menu = document.getElementById(menuId);
    if (!button || !menu || menu.hidden) continue;
    // A click away closes a window exactly as its own button does (driver, round 25: clicking out
    // of the Threads panel kept its place and its explanation; pressing Threads did not)
    if (menu === threadsMenu) setThreadsMenuOpen(false);
    else setMenuOpen(button, menu, false);
  }
  closeWarningsDrawer();
  syncFooterPanel();
}
/** Gives a window its handlers, each acting on that window. @param {ChatWindow} win */
function wireChatWindow(win) {
  // a press anywhere in it brings it in front
  win.el.addEventListener?.("pointerdown", () => raiseWindow(win), true);
  if (win.more) {
    const more = win.more;
    more.onclick = () => {
      scrollChatToBottom(win);
      more.hidden = true;
    };
  }
  // a scroll is worked out in its own window (a wheel over a window behind is still a scroll of
  // that window)
  win.log.addEventListener("scroll", () => showMoreBelow(win));
  watchTyping(win.input);
  keepTypingFocusOnButtons(win.el);
  win.back.onclick = () => backToThreads(win);
  makeDraggable(win.el, win.head);
  makeResizable(win.el, win);
  win.info.onclick = () => setChatInfoOpen(win, win.infoText.hidden);
  win.form.onsubmit = (event) => {
    event.preventDefault();
    void sendChat(win);
  };
  win.input.addEventListener("keydown", (event) => {
    if (enterSubmits(event)) {
      event.preventDefault();
      void sendChat(win);
    }
  });
  win.close.onclick = () => closeChat(win);
  win.full.onclick = () => setChatFull(win, !win.el.classList.contains("full"));
  if (win.pin) win.pin.onclick = () => togglePin(win);
  // "Open the thread with its page" is parked (round 47): the button stays hidden
  win.expand.onclick = () => {
    const threadKey = win.chat;
    closeChat(win);
    openThread(threadKey);
  };
  wireChatAttachments({
    controller: windowFilesFacade(win),
    textarea: win.input,
    dropZone: win.form,
    list: win.attachments,
    attachButton: win.attach,
    fileInput: win.attachInput,
    accepts: () => Boolean(win.chat) && !win.chat.startsWith("feed:"),
  });
}
// This session's window is wired as its copies are.
wireChatWindow(pageWindow);

document.addEventListener("mousedown", (event) => {
  const target = /** @type {Element | null} */ (event.target);
  if (!target || target.closest?.(".chat-pop")) return;
  // its own tab toggles it, and the threads list, a thread window and the queue open their own
  if (target.closest?.(".thread-tab, #threadsButton, #threadsMenu, #queueDock, .thread-modal")) return;
  // Every chat window folds on a click outside it, like the other panels (driver, 4 Dec 2026: "an
  // open thread can't be clicked out of"). It keeps its unsent text; its tab opens it again.
  closeUnpinnedChatWindows();
});

document.addEventListener("mousedown", (event) => {
  if (!queueMenu.hidden && !queueDock.contains(/** @type {Node} */ (event.target))) {
    setMenuOpen(queueOpen, queueMenu, false);
    syncFooterPanel();
  }
});

applySheetState();
render();
setChromeOutdated(false);
setWarningsDrawerOpen(false);
renderWarnings();
initialChat.forEach((item) => addChat(item.role, item.text));
retiredDrafts.forEach((entry) => {
  if (typeof entry === "string") {
    renderRetiredDraft(entry);
    return;
  }
  const prompt = sanitizeQueuedPrompt(entry.unsent);
  if (prompt) markPromptUnsent(prompt, null, entry);
});
setAgentPresence(sessionData.delivery === "push" ? "push" : "waiting");
// The session already ended before this page (re)loaded, so there is no future SSE `ended` event
// to wait for - start read-only instead of looking live until a Send gets silently refused.
if (sessionData.initialEnded) markSessionEnded();

// Reaching this line is the only proof that this file parsed and ran to completion. The page it
// bootstraps ships with the layout-gate overlay already covering the artifact, and only this
// script ever takes it down - so the inline failsafe in the page holds it up until here.
const chromeBootWindow = /** @type {Record<string, any>} */ (/** @type {unknown} */ (window));
chromeBootWindow.__reviewSurfaceChromeReady = true;
chromeBootWindow.__reviewSurfaceCancelChromeBootFailsafe?.();
