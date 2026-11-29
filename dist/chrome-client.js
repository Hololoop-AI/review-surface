/* global EventSource, Notification, document, location, window */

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
// Threaded from the server's single accepted-image list, which also drives the
// file picker's accept attribute, so the two can never disagree. An unwired
// list falls back to the same defaults as the SDK's acceptedImageTypes - an
// empty Set would refuse every image while the card in the same session
// accepts them, the exact divergence the single list exists to prevent.
const CHAT_ATTACHMENT_MIME = new Set(
  (Array.isArray(sessionData.attachmentAcceptedMime) && sessionData.attachmentAcceptedMime.length
    ? sessionData.attachmentAcceptedMime
    : ["image/png", "image/jpeg", "image/webp"]
  ).map(String),
);
// Named in the rejection copy, so the message can never tell the user to use a
// format this build does not accept.
const CHAT_ATTACHMENT_LABELS = (() => {
  const labels = [...CHAT_ATTACHMENT_MIME].map((mime) => mime.replace(/^image\//, "").toUpperCase());
  if (labels.length < 2) return labels.join("");
  return labels.slice(0, -1).join(", ") + (labels.length > 2 ? ", or " : " or ") + labels[labels.length - 1];
})();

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
    parts.push("images exceed the " + formatByteLimit(caps.maxPromptBytes) + " per-prompt limit");
  }
  if (reasons.has("too-many") && caps && caps.maxPerPrompt) {
    parts.push("more than " + caps.maxPerPrompt + " images on one prompt");
  }
  if (reasons.has("too-many-in-request")) {
    parts.push("too many images queued at once");
  }
  if (reasons.has("malformed")) {
    parts.push("an image attachment was malformed");
  }
  if (reasons.has("not-found")) {
    parts.push("an image is no longer available");
  }
  const detail = parts.length ? parts.join("; ") : "some attachments could not be delivered";
  return "Not sent — " + detail + ". Remove or fix the image, then send again.";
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
function sanitizeAttachmentRefs(value) {
  if (!Array.isArray(value)) return [];
  const refs = [];
  for (const ref of value) {
    if (!ref || typeof ref !== "object" || Array.isArray(ref)) continue;
    if (typeof ref.id !== "string" || !ref.id) continue;
    const projected = { id: ref.id };
    if (typeof ref.name === "string" && ref.name) projected.name = ref.name;
    refs.push(projected);
  }
  return refs;
}

function sanitizeQueuedPrompt(prompt) {
  if (!prompt || typeof prompt !== "object") return null;
  if (!("attachments" in prompt)) return prompt;
  const clean = { ...prompt };
  const refs = sanitizeAttachmentRefs(clean.attachments);
  if (refs.length) clean.attachments = refs;
  else delete clean.attachments;
  return clean;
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

function persistQueuedPrompts() {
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
        escapeHtml(
          prompt.prompt ||
            (attachmentCount(prompt) ? (prompt.tag === "message" ? "Image message" : "Image annotation") : ""),
        ) +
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
/** @param {boolean} [freshPage] the artifact just (re)loaded and has drawn none yet */
function postAnnotationMarkers(freshPage = false) {
  const markers = queued
    .map((prompt, index) => ({
      index,
      selector: String(prompt.selector || ""),
      text: String(prompt.prompt || ""),
      tag: prompt.tag,
    }))
    .filter((m) => m.selector && m.selector !== "html" && m.tag !== "message")
    .map(({ index, selector, text }) => ({ index, selector, text }));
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
  closeFooterPanels();
  outlineInPage(prompt);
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
  box.value = String(prompt.prompt || "");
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
  noteEditor.style.left = Math.round(Math.min(maxLeft, Math.max(minLeft, area.left + left))) + "px";
  noteEditor.style.top = Math.round(Math.min(maxTop, Math.max(minTop, area.top + top))) + "px";
  noteEditor.hidden = false;
  finishNoteEditor = (save) => {
    finishNoteEditor = null;
    if (noteEditor) noteEditor.hidden = true;
    outlineInPage(null);
    // focus goes back to the page rather than nowhere
    frame.focus?.();
    const at = queued.indexOf(prompt);
    if (save && !ended && at !== -1) {
      const next = box.value.trim();
      if (next || attachmentCount(prompt)) prompt.prompt = next;
      else queued.splice(at, 1);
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
  const holding = Boolean(removedNote) && !ended;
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
    text.textContent = prompt.prompt || (attachmentCount(prompt) ? "Image annotation" : "");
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
    if (prompt.selector && prompt.tag !== "message") {
      row.classList.add("can-reveal");
      row.title = "Show it on the page";
      row.onclick = (event) => {
        if (/** @type {Element | null} */ (event?.target)?.closest?.("button, textarea")) return;
        // a note being edited never sends the page scrolling: a click that lands on its row
        // (a press of Edit whose button moved, a browser that retargets it) stays in the editor
        if (rowHasEditor(row)) return;
        setMenuOpen(queueOpen, queueMenu, false);
        postToFrame({ type: "review-surface:revealElement", selector: prompt.selector });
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
  if (holding) rows.splice(Math.min(removedNote.index, rows.length), 0, removedRow());
  queueList.replaceChildren(...rows);
  if ((count === 0 && !holding) || ended) setMenuOpen(queueOpen, queueMenu, false);
  if (footerReady) {
    renderThreads();
    syncSendPageLabel();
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

// How many thumbnails the compact pill shows before the rest collapse into a badge.
const PILL_THUMBNAIL_LIMIT = 4;

// Thumbnails for a queued prompt's images, served straight from the same-origin
// attachment endpoint (the ids are already server-vetted at upload time). The pill
// has room for only a few, but the per-prompt cap is configurable
// (REVIEW_SURFACE_MAX_ATTACHMENTS_PER_PROMPT), so a prompt can legitimately carry more
// than fit: the remainder collapses into a +N badge rather than being dropped from
// the preview, which would make the queue look like it lost the extra images (W-A).
function pillAttachmentsHtml(prompt) {
  const count = attachmentCount(prompt);
  if (!count) return "";
  const hidden = count - PILL_THUMBNAIL_LIMIT;
  return (
    '<span class="pill-attachments">' +
    prompt.attachments
      .slice(0, PILL_THUMBNAIL_LIMIT)
      .map((attachment) => {
        const alt = escapeHtml(attachment.name || "image");
        return (
          '<img class="pill-attachment" src="/api/' +
          encodeURIComponent(key) +
          "/attachments/" +
          encodeURIComponent(attachment.id) +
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
        " more image" +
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
  menu.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  syncFooterPanel();
  // a hidden window restarts its animations when shown: redraw an Undo's countdown from the time
  // actually left, rather than from the full six seconds
  if (menu === queueMenu && open && removedNote) render();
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
function showKeptNotesInPageChat() {
  if (activeChat !== pageChatKey) return;
  for (const bubble of unsentBubbles) chatPopLog.appendChild(bubble);
  for (const note of retiredDraftNodes) chatPopLog.appendChild(note);
  chatPopLog.scrollTop = chatPopLog.scrollHeight;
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
// `composing`), one of this chrome's own (This page chat, a new thread, a queued note's editor), or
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

function syncVisualViewport() {
  const root = document.documentElement;
  if (!root || !root.style || typeof root.style.setProperty !== "function") return;
  const { top, bottom } = visibleChromeArea();
  const height = bottom - top;
  if (!(height > 0)) return;
  root.style.setProperty("--vv-height", Math.round(height) + "px");
  root.style.setProperty("--vv-top", Math.round(top) + "px");
  // What the bottom edge hides (a keyboard): the footer, its menus and the chat window ride above it.
  const layoutBottom = Number(window.innerHeight) || 0;
  root.style.setProperty("--vv-bottom-inset", Math.round(Math.max(0, layoutBottom - bottom)) + "px");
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
  box.value = String(prompt.prompt || "");
  box.setAttribute("aria-label", "Edit this queued note");
  text.replaceWith(box);
  outlineInPage(prompt);
  let done = false;
  /** @param {boolean} save @param {boolean} [inPlace] keep the rows: a click is about to land on one */
  const finish = (save, inPlace = false) => {
    if (done) return;
    done = true;
    outlineInPage(null);
    const at = queued.indexOf(prompt);
    const next = box.value.trim();
    const kept = Boolean(next || attachmentCount(prompt));
    if (save && at !== -1) {
      if (kept) prompt.prompt = next;
      else queued.splice(at, 1);
      persistQueuedPrompts();
    }
    // Leaving the box for a button in this list (Remove, another Edit): the rows must stay as
    // they are, or the click lands on a rebuilt row; that button's own handler redraws. A note
    // that was emptied away is removed all the same, and the list redrawn.
    if (inPlace && kept && at !== -1) {
      text.textContent = next || "Image annotation";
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
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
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
/** @type {{ prompt: any, index: number, at: number, timer: ReturnType<typeof setTimeout> } | null} */
let removedNote = null;

function forgetRemovedNote() {
  if (removedNote) clearTimeout(removedNote.timer);
  removedNote = null;
}

function removedRow() {
  const row = document.createElement("div");
  row.className = "queue-item queue-item-removed";
  row.setAttribute("role", "status");
  const said = document.createElement("span");
  said.className = "queue-item-text";
  said.textContent = "Note removed";
  const undo = document.createElement("button");
  undo.type = "button";
  undo.className = "queue-item-undo";
  undo.textContent = "Undo";
  undo.onclick = (event) => undoRemoveQueuedPrompt(event);
  row.appendChild(said);
  row.appendChild(undo);
  // a bar that runs down with the Undo's time; a redraw picks it up where it had got to
  const left = document.createElement("div");
  left.className = "queue-item-countdown";
  left.setAttribute("aria-hidden", "true");
  if (left.style) {
    left.style.animationDuration = UNDO_REMOVE_MS + "ms";
    left.style.animationDelay = -Math.min(UNDO_REMOVE_MS, Date.now() - (removedNote?.at || Date.now())) + "ms";
  }
  row.appendChild(left);
  return row;
}

function removeQueuedPrompt(index, event) {
  if (event) event.stopPropagation();
  const [prompt] = queued.splice(index, 1);
  forgetRemovedNote();
  if (prompt) {
    removedNote = {
      prompt,
      index,
      at: Date.now(),
      timer: setTimeout(() => {
        removedNote = null;
        // a note being edited in the list is not redrawn away mid-edit: only the Undo row goes
        if (queued.length && queueList.querySelector?.(".queue-item-input")) {
          queueList.querySelector?.(".queue-item-removed")?.remove?.();
          return;
        }
        render();
      }, UNDO_REMOVE_MS),
    };
  }
  persistQueuedPrompts();
  render();
  // the pressed button is gone with its row: keyboard focus goes to the Undo that took its place
  /** @type {HTMLElement | null} */ (queueList.querySelector?.(".queue-item-undo"))?.focus?.();
}

function undoRemoveQueuedPrompt(event) {
  if (event) event.stopPropagation();
  if (!removedNote || ended) return;
  const { prompt, index } = removedNote;
  forgetRemovedNote();
  queued.splice(Math.min(index, queued.length), 0, prompt);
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
  return clean;
}

/**
 * While a note is edited, the page outlines the element it is on, as it did while the note was
 * written; null clears the outline. A message has no element, so it outlines nothing.
 * @param {any} prompt
 */
function outlineInPage(prompt) {
  const selector = prompt && prompt.tag !== "message" && typeof prompt.selector === "string" ? prompt.selector : "";
  postToFrame({ type: "review-surface:outlineElement", selector });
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
// Conversation and the footer's This page chat) gets its own instance over its own chip list and
// notice, so neither can see or send the other's images.
// `onChange` runs after every render, so something that mirrors the chips (a button label) follows.
/** @param {{ list: HTMLElement, notice: HTMLElement, onChange?: () => void }} dom */
function createChatAttachmentsController({ list, notice, onChange = () => {} }) {
  const items = [];
  let nextId = 0;
  let capRejected = false;
  let sendBlocked = false;

  function currentImageCount() {
    return items.filter((item) => item.file && CHAT_ATTACHMENT_MIME.has(item.file.type)).length;
  }

  function renderAttachments() {
    list.innerHTML = items
      .map((item) => {
        const status = item.status === "uploading" ? "Uploading…" : item.status === "error" ? item.error : "";
        const preview = item.preview
          ? '<img class="chat-attachment-thumb" src="' + escapeHtml(item.preview) + '" alt="">'
          : "";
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
        ? "Waiting for an image to finish uploading…"
        : sendBlocked && errored
          ? "An image couldn't be attached. Retry or remove it before sending."
          : capRejected
            ? "You can attach up to " + attachmentMaxCount + " image" + (attachmentMaxCount === 1 ? "" : "s") + "."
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
        { localId: item.localId, bytes, mime: item.file.type },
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
      if (!CHAT_ATTACHMENT_MIME.has(String(file.type || ""))) continue;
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
        name: String(file.name || "image"),
        preview: tooLarge ? "" : URL.createObjectURL(file),
        status: tooLarge ? "error" : "uploading",
        error: tooLarge ? "Image is larger than the " + formatByteLimit(attachmentMaxBytes) + " limit" : "",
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

  function rejectUnsupported(files) {
    for (const file of Array.from(files || [])) {
      if (CHAT_ATTACHMENT_MIME.has(String(file.type || ""))) continue;
      items.push({
        localId: String(nextId++),
        file: null,
        name: String(file.name || "file"),
        preview: "",
        status: "error",
        error: "Unsupported file type. Use " + CHAT_ATTACHMENT_LABELS + ".",
        errorCode: "UNSUPPORTED_TYPE",
        id: "",
        abortController: /** @type {AbortController | null} */ (null),
      });
    }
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
    rejectUnsupported,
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
    showSendHint("Send or clear this message first - ending now would leave it behind.", 6000);
    // on a phone the conversation panel is not shown, so say it where the reader is
    if (!chatInput.offsetParent)
      chatPopHint.textContent =
        "A message typed in the conversation panel is waiting; open this page on a wider screen to send or clear it.";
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
      addChat("user", text || "Image message");
      if (text) renderedChat.push({ role: "user", text });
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
  const shouldEndSession = endAfterSubmit;
  const body = { prompts: prompts.map(stripInternalPromptFields), domSnapshot: pendingSnapshot };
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
  for (const prompt of prompts) {
    const index = queued.indexOf(prompt);
    if (index !== -1) queued.splice(index, 1);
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
async function uploadAttachment(message, reportResult = postToFrame, signal) {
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
      error: "Image is larger than the " + formatByteLimit(attachmentMaxBytes) + " limit",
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
    const response = await fetch("/api/" + key + "/attachments", {
      method: "POST",
      headers: { "content-type": String(message.mime || "application/octet-stream") },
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
// Both composers go through here, so the sidebar and the This page chat attach the same way.
/**
 * @param {{ controller: ReturnType<typeof createChatAttachmentsController>, textarea: HTMLTextAreaElement, dropZone: HTMLElement, list: HTMLElement, attachButton: HTMLButtonElement, fileInput: HTMLInputElement, accepts?: () => boolean }} parts
 * `accepts` says whether the composer takes images right now (a side thread's chat window does not).
 */
function wireChatAttachments({ controller, textarea, dropZone, list, attachButton, fileInput, accepts = () => true }) {
  attachButton.onclick = () => fileInput.click();
  fileInput.addEventListener("change", () => {
    controller.addFiles(fileInput.files);
    controller.rejectUnsupported(fileInput.files);
    fileInput.value = "";
  });
  textarea.addEventListener("paste", (event) => {
    if (!accepts()) return;
    const files = transferredFiles(event.clipboardData);
    // Images only: Office and macOS pastes expose stray non-image file flavors
    // beside their text, so unsupported entries raise no chip here (matching the
    // annotation card) - a chip would block sending for a perceived text paste.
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
    if (!files.length) {
      // A drag advertising Files with nothing enumerable: the default was already
      // consumed, so refuse visibly (like the card) instead of swallowing it.
      controller.rejectUnsupported([{ name: "file", type: "" }]);
      return;
    }
    controller.addFiles(files);
    controller.rejectUnsupported(files);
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
    } else if (activeChat) {
      closeChat();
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
  if (footerPanelOpen()) syncFooterPanel(true);
  else footerPanelPosted = false;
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
const threadsSummary = /** @type {HTMLSpanElement} */ (document.getElementById("threadsSummary"));
const threadsHereLabel = /** @type {HTMLDivElement} */ (document.getElementById("threadsHereLabel"));
const threadsOtherLabel = /** @type {HTMLDivElement} */ (document.getElementById("threadsOtherLabel"));
const threadsOtherList = /** @type {HTMLDivElement} */ (document.getElementById("threadsOtherList"));
const threadsNew = /** @type {HTMLFormElement} */ (document.getElementById("threadsNew"));
const threadsNewText = /** @type {HTMLTextAreaElement} */ (document.getElementById("threadsNewText"));
const threadsNewAgents = /** @type {HTMLDivElement} */ (document.getElementById("threadsNewAgents"));
const threadsTabs = /** @type {HTMLDivElement} */ (document.getElementById("threadsTabs"));
const threadsMore = /** @type {HTMLButtonElement} */ (document.getElementById("threadsMore"));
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
// The thread shown in the chat window, and the update it was last fetched at.
let activeChat = "";
// Each chat's unsent text while another chat (or none) has the shared chat box.
/** @type {Map<string, string>} */
const chatDrafts = new Map();
let chatSeenUpdate = "";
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
  return activeChat !== "" && !document.hidden;
}

function threadWindowShowing() {
  return !threadModal.hidden && !document.hidden;
}

/** @param {any} thread */
function threadUnread(thread) {
  if (thread.key === activeThread && threadWindowShowing()) return false;
  if (thread.key === activeChat && chatShowing()) return false;
  if (thread.feed) return Boolean(thread.feedUnread);
  return (thread.agent_replies || 0) > threadSeenCount(thread.key);
}

/** @param {any} thread */
function threadPresenceLabel(thread) {
  if (thread.pageChat) {
    if (thread.status === "ended") return "Ended";
    if (thread.presence === "working") return "Thinking…";
    if (thread.presence === "listening") return "Listening";
    if (thread.presence === "push") return "Main thread";
    return "Agent not listening";
  }
  if (thread.feed) return thread.asks?.length ? "Asks you" : thread.feedUnread ? "New message" : "Read";
  if (thread.status === "ended") return "Ended";
  if (thread.presence === "working") return "Thinking…";
  if (thread.presence === "listening") return "Listening";
  // Its engine is still writing the first answer, and only polls once that is sent.
  if (!thread.agent_replies) return "Starting…";
  // Whose turn it is, from what the thread recorded: true for a kept-awake Study agent and for an
  // agent that asked mid-run and reads the answer when it next checks.
  if (thread.state === "agent-working") return "Sent · waiting for the agent";
  return "Your turn";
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
  if (thread.status === "ended") return false;
  return thread.presence === "working" || thread.presence === "listening" || !thread.agent_replies;
}

/** @param {boolean} open */
function setThreadsMenuOpen(open) {
  setMenuOpen(threadsButton, threadsMenu, open);
}

/** @param {any} thread */
function threadItem(thread) {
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
  item.onclick = () => openChat(thread.key, threadsButton);
  row.appendChild(item);
  if (!threadHere(thread) && !embeddedThread && !thread.feed) {
    const carry = document.createElement("button");
    carry.type = "button";
    carry.className = "thread-continue";
    carry.textContent = "Continue here";
    carry.title = "List this thread on this page too and open it; it stays on the pages it is already on";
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
    (thread.key === activeThread || thread.key === activeChat ? " active" : "");
  tab.dataset.threadKey = thread.key;
  const started = Array.isArray(thread.pages) ? thread.pages[0] : null;
  tab.title =
    thread.title +
    (threadHere(thread) || !started ? "" : " - started on " + started.title) +
    " - " +
    threadPresenceLabel(thread);
  const title = document.createElement("span");
  title.className = "thread-tab-title";
  title.textContent = thread.title;
  tab.appendChild(title);
  // A second click on the open This page tab folds it away again, like the queue's button.
  tab.onclick = () =>
    thread.pageChat && activeChat === thread.key && !chatPop.hidden ? closeChat() : openChat(thread.key, tab);
  return tab;
}

function layoutThreadTabs() {
  const tabs = /** @type {HTMLElement[]} */ ([...threadsTabs.children]);
  for (const tab of tabs) tab.hidden = false;
  const room = threadsTabs.clientWidth;
  let hidden = 0;
  if (room > 0) {
    for (const tab of tabs) {
      if (tab.offsetLeft + tab.offsetWidth > room) {
        tab.hidden = true;
        hidden += 1;
      }
    }
  }
  threadsMore.hidden = hidden === 0;
  threadsMore.textContent = "+" + hidden;
  threadsMore.setAttribute("aria-label", hidden + " more threads");
  threadsWrap.classList.toggle("has-tabs", tabs.length > 0);
}

function renderThreads() {
  const offerNew = threadAgents.length > 0 && !ended;
  const listed = listedThreads();
  threadsWrap.hidden = embeddedThread || (listed.length === 0 && !offerNew && (queued.length === 0 || ended));
  document.body.classList.toggle("has-threads-footer", !threadsWrap.hidden);
  const unread = listed.filter(threadUnread);
  threadsCount.hidden = unread.length === 0;
  threadsCount.textContent = String(unread.length);
  threadsButton.classList.toggle("has-unread", unread.length > 0);
  threadsButton.setAttribute("aria-label", unread.length ? `Threads, ${unread.length} new` : "Threads");
  // This page's threads lead (the reader is here to talk about this page), then unread, then newest.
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
  threadsHereLabel.hidden = here.length === 0;
  threadsList.replaceChildren(...here.map(threadItem));
  threadsOtherLabel.hidden = elsewhere.length === 0;
  threadsOtherList.replaceChildren(...elsewhere.map(threadItem));
  threadsTabs.replaceChildren(...ordered.filter((thread) => !thread.pageChat).map(threadTab));
  threadsPageTab.replaceChildren(...ordered.filter((thread) => thread.pageChat).map(threadTab));
  layoutThreadTabs();
  threadsSummary.textContent =
    hereThreads.length + elsewhere.length === 0
      ? "No threads yet"
      : [
          hereThreads.length ? `${hereThreads.length} on this page` : "",
          elsewhere.length ? `${elsewhere.length} on other pages` : "",
        ]
          .filter(Boolean)
          .join(" · ");
  threadsNew.hidden = !offerNew;
  if (threadsNewAgents.children.length !== threadAgents.length) {
    threadsNewAgents.replaceChildren(
      ...threadAgents.map((agent) => {
        const start = document.createElement("button");
        start.type = "button";
        start.className = "button thread-agent";
        start.textContent = agent.label;
        start.title = agent.title || `Ask ${agent.label}`;
        start.dataset.agent = agent.id;
        start.onclick = () => void startThread(agent);
        return start;
      }),
    );
  }
  threadsNotify.hidden = !("Notification" in window) || Notification.permission !== "default";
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
async function startThread(agent) {
  const question = threadsNewText.value.trim();
  if (!question) {
    threadsNewText.focus();
    return;
  }
  const sent = await deliverPromptNow(
    { uid: "", prompt: (agent.prefix || "") + question, selector: "", tag: "thread", text: "" },
    null,
  );
  if (sent) {
    threadsNewText.value = "";
    setThreadsMenuOpen(false);
  }
}

/** @param {string} threadKey */
function openThread(threadKey) {
  const thread = threads.find((candidate) => candidate.key === threadKey);
  if (!thread) return;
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
  const chatting = next.find((thread) => thread.key === activeChat);
  if (chatting) {
    if (chatShowing()) markThreadSeen(chatting);
    // The open window's status follows the thread, so a reply being worked on reads "Thinking…"
    // rather than whatever it said when the window opened.
    chatPopPresence.textContent = threadPresenceLabel(chatting);
    if (chatting.updated_at !== chatSeenUpdate) void refreshChat();
  }
  renderThreads();
  if (next.length === 0 || (document.hidden && !next.some(threadHeldWhileHidden))) closeThreadsStream();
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
  setThreadsMenuOpen(open);
}
threadsButton.onclick = toggleThreadsMenu;
threadsMore.onclick = toggleThreadsMenu;
window.addEventListener("resize", () => {
  if (!threadsWrap.hidden) layoutThreadTabs();
});
threadsNotify.onclick = () => {
  Notification.requestPermission().then(() => renderThreads());
};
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
const chatPop = /** @type {HTMLDivElement} */ (document.getElementById("chatPop"));
const chatPopTitle = /** @type {HTMLSpanElement} */ (document.getElementById("chatPopTitle"));
const chatPopPresence = /** @type {HTMLSpanElement} */ (document.getElementById("chatPopPresence"));
const chatPopLog = /** @type {HTMLDivElement} */ (document.getElementById("chatPopLog"));
const chatPopForm = /** @type {HTMLFormElement} */ (document.getElementById("chatPopForm"));
const chatPopInput = /** @type {HTMLTextAreaElement} */ (document.getElementById("chatPopInput"));
const chatPopQuick = /** @type {HTMLInputElement} */ (document.getElementById("chatPopQuick"));
const chatPopHint = /** @type {HTMLSpanElement} */ (document.getElementById("chatPopHint"));
const chatPopSend = /** @type {HTMLButtonElement} */ (document.getElementById("chatPopSend"));
const chatPopExpand = /** @type {HTMLButtonElement} */ (document.getElementById("chatPopExpand"));
const chatPopClose = /** @type {HTMLButtonElement} */ (document.getElementById("chatPopClose"));
const chatPopFull = /** @type {HTMLButtonElement} */ (document.getElementById("chatPopFull"));
const chatPopSendPage = /** @type {HTMLButtonElement} */ (document.getElementById("chatPopSendPage"));
const chatPopAttachments = /** @type {HTMLDivElement} */ (document.getElementById("chatPopAttachments"));
const chatPopAttachBar = /** @type {HTMLDivElement} */ (document.getElementById("chatPopAttachBar"));
const chatPopAttach = /** @type {HTMLButtonElement} */ (document.getElementById("chatPopAttach"));
const chatPopAttachInput = /** @type {HTMLInputElement} */ (document.getElementById("chatPopAttachInput"));
const chatPopAttachmentNotice = /** @type {HTMLSpanElement} */ (document.getElementById("chatPopAttachmentNotice"));
const sendPageAndEndButton = /** @type {HTMLButtonElement} */ (document.getElementById("sendPageAndEnd"));
// This page's chat is where the round's own message is written now (the sidebar composer is the
// fallback): text in its box and its images go with Send page; Enter is a direct chat and carries
// neither images nor the queue.
const chatPopAttachmentController = createChatAttachmentsController({
  list: chatPopAttachments,
  notice: chatPopAttachmentNotice,
  onChange: () => syncSendPageLabel(),
});
/** @type {RoundComposer} */
const pageChatComposer = {
  text: pageChatDraft,
  clear: () => clearChatDraft(pageChatKey),
  attachments: chatPopAttachmentController,
  // Say it where the message was written; from the ⋮ menu the window may be shut, so open it.
  sendBlocked() {
    showPageChat();
    chatPopAttachmentController.noteSendBlocked();
  },
  nothingToSend() {
    showPageChat();
    chatPopHint.textContent = "Nothing queued to send yet.";
  },
  endHeld() {
    showPageChat();
    chatPopHint.textContent = "Send or clear this message first - ending now would leave it behind.";
  },
};
function pageChatDraft() {
  return (activeChat === pageChatKey ? chatPopInput.value : chatDrafts.get(pageChatKey) || "").trim();
}
function stashChatDraft() {
  if (activeChat) chatDrafts.set(activeChat, chatPopInput.value);
}
/** @param {string} threadKey */
function clearChatDraft(threadKey) {
  if (activeChat === threadKey) chatPopInput.value = "";
  chatDrafts.delete(threadKey);
  syncSendPageLabel();
}
function showPageChat() {
  if (activeChat !== pageChatKey || chatPop.hidden) openChat(pageChatKey);
}
wireChatAttachments({
  controller: chatPopAttachmentController,
  textarea: chatPopInput,
  dropZone: chatPopForm,
  list: chatPopAttachments,
  attachButton: chatPopAttach,
  fileInput: chatPopAttachInput,
  accepts: () => activeChat === pageChatKey,
});

// The Send page label tells you what it will send: your message once the box has one, and how
// many queued notes go with it.
function syncSendPageLabel() {
  const withMessage = Boolean(pageChatDraft()) || chatPopAttachmentController.hasItems();
  const label = withMessage ? "Send page with your message" : "Send page";
  chatPopSendPage.textContent = queued.length ? `${label} (${queued.length})` : label;
}

/**
 * @param {string} threadKey
 * @param {HTMLElement | null} [anchor] the tab that was clicked: a side thread opens right above it
 */
function openChat(threadKey, anchor = null) {
  placeChatAbove(threadKey === pageChatKey ? null : anchor || threadsButton);
  const thread = listedThreads().find((candidate) => candidate.key === threadKey);
  if (!thread) return;
  stashChatDraft();
  activeChat = threadKey;
  chatPopInput.value = chatDrafts.get(threadKey) || "";
  chatSeenUpdate = "";
  chatPopTitle.textContent = thread.title;
  chatPopPresence.textContent = threadPresenceLabel(thread);
  chatPopHint.textContent = "";
  chatPopLog.replaceChildren();
  showKeptNotesInPageChat();
  // The host's conversations carry no speed and have no page of their own to open.
  chatPopQuick.closest?.("label")?.toggleAttribute("hidden", Boolean(thread.feed));
  chatPopExpand.hidden = Boolean(thread.feed || thread.pageChat);
  chatPopSendPage.hidden = !thread.pageChat;
  // Images only ride on Send page, so only This page offers them; a host conversation has neither
  // images nor a speed, so its whole row goes.
  chatPopAttach.hidden = !thread.pageChat;
  chatPopAttachments.hidden = !thread.pageChat;
  chatPopAttachBar.hidden = Boolean(thread.feed);
  chatPop.classList.toggle("page-chat", Boolean(thread.pageChat));
  chatPopInput.placeholder = thread.pageChat
    ? isTouchScreen()
      ? "Message this page's agent. Send chats; Send page sends the review."
      : "Message this page's agent. Enter chats; Send page sends the review."
    : "Reply…";
  if (thread.feed) feedKeep.set(thread.key, thread);
  chatPop.hidden = false;
  setThreadsMenuOpen(false);
  // One footer popup at a time: the chat and the queue's drop-up share the corner above the footer.
  setMenuOpen(queueOpen, queueMenu, false);
  syncFooterPanel();
  markThreadSeen(thread);
  renderThreads();
  void refreshChat();
  chatPopInput.focus();
}

// "This page" keeps the CSS's fixed corner, bottom right above its own button; a side thread opens
// right above its tab, on that side of the footer. Phones keep the full-width placement from the CSS.
/** @param {HTMLElement | null} anchor */
function placeChatAbove(anchor) {
  const style = chatPop.style;
  if (!style) return;
  style.left = "";
  style.right = "";
  const rect = anchor?.getBoundingClientRect?.();
  const width = window.innerWidth || 0;
  if (!rect || !width || width <= 860) return;
  const popWidth = Math.min(360, width - 24);
  if (rect.left + rect.width / 2 > width / 2) {
    style.right = Math.max(12, Math.round(width - rect.right)) + "px";
    style.left = "auto";
  } else {
    style.left = Math.min(Math.max(12, Math.round(rect.left)), width - popWidth - 12) + "px";
    style.right = "auto";
  }
}

function closeChat() {
  if (chatPop.hidden) return;
  chatPop.hidden = true;
  syncFooterPanel();
  setChatFull(false);
  stashChatDraft();
  activeChat = "";
  renderThreads();
}

async function refreshChat() {
  const threadKey = activeChat;
  if (!threadKey) return;
  if (threadKey.startsWith("feed:")) {
    await refreshFeedChat(threadKey);
    return;
  }
  let conversation;
  try {
    const response = await fetch("/api/" + chatSessionKey(threadKey) + "/conversation");
    if (!response.ok) return;
    conversation = await response.json();
  } catch {
    return;
  }
  if (threadKey !== activeChat) return;
  if (threadKey === pageChatKey) chatPopPresence.textContent = threadPresenceLabel(pageChatThread());
  const thread = threads.find((candidate) => candidate.key === threadKey);
  chatSeenUpdate = thread?.updated_at || "";
  chatPopTitle.textContent = conversation.title || thread?.title || "";
  chatPopLog.replaceChildren(
    ...(conversation.chat || []).map((/** @type {{ role: string, text: string }} */ entry) => {
      const line = document.createElement("div");
      // Thinking shows as the agent works, dimmed, so you can see where it is going.
      line.className =
        "chat-pop-line " +
        (entry.role === "thinking" ? "from-thinking" : entry.role === "agent" ? "from-agent" : "from-you");
      line.textContent = entry.text;
      return line;
    }),
  );
  chatPopLog.scrollTop = chatPopLog.scrollHeight;
  showKeptNotesInPageChat();
  const ended = conversation.status === "ended";
  chatPopInput.disabled = ended;
  chatPopSend.disabled = ended;
  chatPopSendPage.disabled = ended;
  chatPopAttach.disabled = ended;
  syncSendPageLabel();
  if (ended) chatPopHint.textContent = "This thread has ended.";
}

async function sendChat() {
  const text = chatPopInput.value.trim();
  const threadKey = activeChat;
  if (!text || !threadKey) return;
  if (threadKey.startsWith("feed:")) {
    await sendFeedChat(threadKey, text);
    return;
  }
  /** @type {Record<string, string>} */
  const prompt = { uid: "", prompt: text, selector: "", tag: "message", text: "Freeform message" };
  if (chatPopQuick.checked) prompt.speed = "quick";
  // Enter in "This page" talks to the agent without handing it the page; Send page does that.
  if (threadKey === pageChatKey) prompt.channel = "chat";
  chatPopSend.disabled = true;
  try {
    const response = await fetch("/api/" + chatSessionKey(threadKey) + "/prompts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompts: [prompt] }),
    });
    if (!response.ok) throw new Error("refused");
  } catch {
    chatPopHint.textContent = "That didn't send. Your text is still here.";
    chatPopSend.disabled = false;
    return;
  }
  chatPopSend.disabled = false;
  clearChatDraft(threadKey);
  chatPopHint.textContent = chatPopQuick.checked ? "Sent - asked for a quick answer." : "Sent.";
  if (threadKey === pageChatKey) {
    // The sidebar shows the same conversation; keep its transcript in step.
    addChat("user", text);
    renderedChat.push({ role: "user", text });
  }
  void refreshChat();
}

// The host's message feed (REVIEW_SURFACE_MESSAGE_FEED; Cadre's runner serves it): agents' questions
// and notes from runs, kept in the host's own store. The footer is their messenger: each
// conversation waiting on you is a tab beside this page's threads, opened in the same chat window.
// The feed has no push, so it is re-read on a slow timer while the tab is visible, when the tab is
// shown again, and after you send - a plain GET, never a held connection.
const messageFeed = typeof sessionData.messageFeed === "string" ? sessionData.messageFeed : "";
const FEED_REFRESH_MS = 20000;
let feedTimer = /** @type {ReturnType<typeof setTimeout> | null} */ (null);
let chatOpenQuestion = "";

function listedThreads() {
  const listed = [...threads, ...feedThreads];
  if (pageChatOffered()) listed.unshift(pageChatThread());
  for (const [feedKey, kept] of feedKeep) {
    if (!feedThreads.some((thread) => thread.key === feedKey)) listed.push({ ...kept, feedUnread: false, asks: [] });
  }
  return listed;
}

// "This page": the page's own conversation with its agent - the main thread, whose context lasts
// across rounds. Always the first tab, marked apart from side threads. Enter there is a direct chat
// (`channel: "chat"`); only "Send page" hands the agent the full page review.
function pageChatOffered() {
  return !embeddedThread && !sessionData.hostUrl;
}
function pageChatThread() {
  return {
    key: pageChatKey,
    pageChat: true,
    title: "This page",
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
  if (activeChat === pageChatKey && !chatPop.hidden) void refreshChat();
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

/** @param {string} threadKey */
async function refreshFeedChat(threadKey) {
  const conv = threadKey.slice("feed:".length);
  let conversation;
  try {
    const response = await fetch(messageFeed + "/" + encodeURIComponent(conv));
    if (!response.ok) return;
    conversation = await response.json();
  } catch {
    return;
  }
  if (threadKey !== activeChat) return;
  const lines = (Array.isArray(conversation.lines) ? conversation.lines : []).filter((/** @type {any} */ line) =>
    ["question", "answer", "note", "message", "forward"].includes(line.kind),
  );
  const asks = conversation.summary?.asks || [];
  // A reply answers the oldest open question; with none open it is a message in the conversation.
  chatOpenQuestion = asks[0]?.ticket || "";
  chatPopTitle.textContent = conversation.title || conv;
  chatPopPresence.textContent = asks.length ? "Asks you" : "Your turn";
  chatPopLog.replaceChildren(
    ...lines.map((/** @type {any} */ entry) => {
      const line = document.createElement("div");
      line.className = "chat-pop-line " + (entry.from === "driver" ? "from-you" : "from-agent");
      const suggestion =
        entry.kind === "question" && entry.recommendation ? "\nSuggested: " + entry.recommendation : "";
      line.textContent = (entry.kind === "question" ? "Question: " : "") + String(entry.text || "") + suggestion;
      return line;
    }),
  );
  chatPopLog.scrollTop = chatPopLog.scrollHeight;
  chatPopInput.disabled = false;
  chatPopSend.disabled = false;
  chatPopHint.textContent = chatOpenQuestion ? "Your reply answers the question." : "";
  if (Number(conversation.summary?.unread || 0) > 0) {
    // Opening it is reading it; open questions stay open until answered.
    void fetch(messageFeed + "/" + encodeURIComponent(conv), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "seen" }),
    }).catch(() => {});
  }
}

/** @param {string} threadKey @param {string} text */
async function sendFeedChat(threadKey, text) {
  const conv = threadKey.slice("feed:".length);
  const body = chatOpenQuestion
    ? { kind: "answer", refers_to: chatOpenQuestion, text, via: "footer" }
    : { kind: "message", text, page: sessionData.file, via: "footer" };
  chatPopSend.disabled = true;
  try {
    const response = await fetch(messageFeed + "/" + encodeURIComponent(conv), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error("refused");
  } catch {
    chatPopHint.textContent = "That didn't send. Your text is still here.";
    chatPopSend.disabled = false;
    return;
  }
  chatPopSend.disabled = false;
  clearChatDraft(threadKey);
  await refreshFeedChat(threadKey);
  // After the refresh, which would otherwise overwrite it with the next open question's hint.
  chatPopHint.textContent = body.kind === "answer" ? "Answered - the run picks it up between steps." : "Sent.";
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

chatPopForm.onsubmit = (event) => {
  event.preventDefault();
  void sendChat();
};
chatPopInput.addEventListener("keydown", (event) => {
  if (enterSubmits(event)) {
    event.preventDefault();
    void sendChat();
  }
});
chatPopClose.onclick = closeChat;
// Full screen: the chat as a terminal session - the whole window, monospace, every line in order.
/** @param {boolean} full */
function setChatFull(full) {
  chatPop.classList.toggle("full", full);
  chatPopFull.setAttribute("aria-pressed", String(full));
  chatPopFull.title = full ? "Back to the small window" : "Full screen, like a terminal";
  chatPopLog.scrollTop = chatPopLog.scrollHeight;
}
chatPopFull.onclick = () => setChatFull(!chatPop.classList.contains("full"));
chatPopInput.addEventListener("input", syncSendPageLabel);
chatPopSendPage.onclick = () => {
  const held = chatPopAttachmentController.blocksSend();
  if (sendQueued(false, pageChatComposer) && !held) chatPopHint.textContent = "Page review sent.";
};
// The sidebar's Send & End, from the ⋮ menu beside End session, with This page's message and images.
if (usable(sendPageAndEndButton))
  sendPageAndEndButton.onclick = () => {
    closeMenus();
    sendQueued(true, pageChatOffered() ? pageChatComposer : sidebarComposer);
  };
chatPopExpand.onclick = () => {
  const threadKey = activeChat;
  closeChat();
  openThread(threadKey);
};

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
  const open = footerPanelOpen();
  if (open === footerPanelPosted && !force) return;
  footerPanelPosted = open;
  postToFrame({ type: "review-surface:footerPanel", open });
}
// Every floating window behaves the same: a click anywhere outside it closes it, and a click in
// the page that closes one does nothing else. That is This page's chat, Queued, and the bar's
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
    ((activeChat === pageChatKey && !chatPop.hidden) ||
      !queueMenu.hidden ||
      popoverMenuOpen() ||
      warningsDrawerOpen ||
      noteEditorOpen())
  );
}
function closePageChat() {
  if (activeChat === pageChatKey) closeChat();
}
function closeFooterPanels() {
  closeNoteEditor(true);
  closePageChat();
  if (!queueMenu.hidden) setMenuOpen(queueOpen, queueMenu, false);
  for (const [buttonId, menuId] of POPOVER_MENUS) {
    const button = document.getElementById(buttonId);
    const menu = document.getElementById(menuId);
    if (!button || !menu || menu.hidden) continue;
    setMenuOpen(button, menu, false);
  }
  closeWarningsDrawer();
  syncFooterPanel();
}
document.addEventListener("mousedown", (event) => {
  const target = /** @type {Element | null} */ (event.target);
  if (!target || chatPop.contains(target)) return;
  // its own tab toggles it, and the threads list, a thread window and the queue open their own
  if (target.closest?.(".thread-tab, #threadsButton, #threadsMenu, #queueDock, .thread-modal")) return;
  closePageChat();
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
