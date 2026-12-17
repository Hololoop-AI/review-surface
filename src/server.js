import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gzip } from "node:zlib";

import chokidar from "chokidar";
import express from "express";

import {
  classifySevereTextOverflow,
  classifyMaterialRectEscape,
  createArtifactSdk,
  deriveAttachmentNoticeState,
  deriveReviewSurfaceQueueKey,
  findStableLayoutFindings,
  isMaterialPageOverflow,
  isModeToggleHotkeyEvent,
  isNativeInteractiveControl,
  isNearTotalOcclusion,
  anchorWordsStillIn,
  isTrustedAttachmentResult,
  attachmentSizeError,
  acceptedImageTypes,
  classifyAttachmentBatch,
  planClipboardPaste,
  transferredFiles,
  MODE_TOGGLE_HOTKEY_KEY,
  ANNOTATION_ACTION_LIMIT,
  normalizeAnnotationActions,
  annotationActionPrompt,
} from "./artifact-sdk.js";
import {
  activeLayoutWarningCount,
  resolveDiagnosticViewportClasses,
  serializeLayoutWarnings,
} from "./layout-warnings.js";
import * as mermaidNode from "./mermaid-node.js";
import * as imageExpandHelpers from "./image-expand.js";
import * as tableCellHelpers from "./table-cell.js";
import * as queuedNotes from "./queued-notes.js";
import { cleanQueuedNote } from "./queued-notes.js";
import * as windowGeometry from "./window-geometry.js";
import { extractMermaidSources, mermaidSourceHash } from "./mermaid-source.js";
import {
  isValidDiagramIndex,
  isValidWhiteboardKey,
  loadWhiteboard,
  saveWhiteboard,
  writeWhiteboardFeedbackFiles,
} from "./whiteboard-store.js";
import {
  buildSelfContainedHtml,
  exportFileName,
  exportWarningSummaries,
  splitExportWarnings,
} from "./export-bundle.js";
import { EventLog, eventLogFile } from "./event-log.js";
import {
  buildGraph,
  checkLink,
  LinkError,
  isUnseen,
  LinkStore,
  linksFile,
  loadPageGraphInputs,
  loadSearchSources,
  derivePageState,
  newestReplacement,
  parsePageQuery,
  queryPages,
  readLinkRecords,
  readPageTitle,
  resolvePageRef,
  SEARCH_KINDS,
  searchEverything,
  allThreads,
} from "./page-graph.js";
import { publishToHtmlApp } from "./html-app.js";
import { HOLOLOOP_RING_SVG } from "./hololoop-ring.js";
import { injectReviewSurfaceSdk } from "./html-transform.js";
import {
  bindHost,
  extraAllowedHosts,
  frameAncestor as frameAncestorFromEnv,
  hostForUrl,
  IPV6_LOOPBACK_HOST,
  linkHost,
  LOOPBACK_HOST,
  stateDir,
} from "./paths.js";
import { canonicalFile, SessionStore, sessionKey } from "./session-store.js";
import {
  ACCEPTED_IMAGE_MIME,
  isValidAttachmentKey,
  removeAttachment,
  resolveAttachment,
  resolveAttachmentConfig,
  statAttachmentForServe,
  sweepAttachments,
  writeAttachment,
} from "./attachment-store.js";

const chromeClientUrl = new URL("./chrome-client.js", import.meta.url);
const chromeCssUrl = new URL("./chrome.css", import.meta.url);
const gzipAsync = promisify(gzip);

// Text answers go out gzipped to a browser that takes it. A review page is often read over a slow
// link (a phone on a tailnet), where the bytes are the cost: the chrome script alone is 190 KB as
// text and about a quarter of that gzipped. `gz` is the body already compressed, when the caller
// keeps one. Anything under GZIP_MIN_BYTES goes as it is; compressing it buys nothing.
const GZIP_MIN_BYTES = 1024;

async function sendText(req, res, type, body, gz = null) {
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.type(type);
  res.vary("Accept-Encoding");
  if (buffer.length >= GZIP_MIN_BYTES && req.acceptsEncodings("gzip", "identity") === "gzip") {
    res.set("Content-Encoding", "gzip");
    res.send(gz || (await gzipAsync(buffer)));
    return;
  }
  res.send(buffer);
}

// The chrome's own script and stylesheet: read again only when the file changes, kept with their
// gzip and a hash of their content. The chrome page names them by that hash
// (`/chrome-client.js?v=<hash>`), so a browser keeps them for good and fetches again only after
// they changed; a request without the current hash is answered no-cache, as before. The chrome's
// script is served with the window-geometry prelude ahead of it, which is fixed for the life of the
// process (see chromeClientPrelude), so the script's own file is all the cache has to watch.
const chromeAssets = new Map();

async function chromeAsset(url) {
  const info = await stat(url);
  const hit = chromeAssets.get(url.href);
  if (hit && hit.mtimeMs === info.mtimeMs && hit.size === info.size) return hit;
  const file = await readFile(url);
  const body = url.href === chromeClientUrl.href ? Buffer.concat([Buffer.from(chromeClientPrelude()), file]) : file;
  const asset = {
    mtimeMs: info.mtimeMs,
    size: info.size,
    body,
    gz: await gzipAsync(body, { level: 9 }),
    version: crypto.createHash("sha256").update(body).digest("hex").slice(0, 12),
  };
  chromeAssets.set(url.href, asset);
  return asset;
}

async function sendChromeAsset(req, res, url, type) {
  const asset = await chromeAsset(url);
  const current = req.query?.v === asset.version;
  res.set("Cache-Control", current ? "public, max-age=31536000, immutable" : "no-cache");
  await sendText(req, res, type, asset.body, asset.gz);
}

// A host app's theme: `theme.css` in the state directory, read on every page load so the host can
// rewrite it without a restart. It restyles the chrome and the annotation card by overriding their
// custom properties (selector `:root, :host`); a missing file means the built-in look. A theme
// never breaks a page: an unreadable one is reported and the built-in look is served.
export function hostThemeFile() {
  return path.join(stateDir(), "theme.css");
}

export async function readHostTheme(file = hostThemeFile()) {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT") {
      process.stderr.write(`review-surface: ignoring unreadable host theme ${file}: ${error}\n`);
    }
    return "";
  }
}
const designAssetUrls = {
  "daisyui.css": {
    packaged: new URL("./design/daisyui.css", import.meta.url),
    source: new URL("../node_modules/daisyui/daisyui.css", import.meta.url),
    type: "text/css",
  },
  "daisyui-themes.css": {
    packaged: new URL("./design/daisyui-themes.css", import.meta.url),
    source: new URL("../node_modules/daisyui/themes.css", import.meta.url),
    type: "text/css",
  },
  "tailwindcss-browser.js": {
    packaged: new URL("./design/tailwindcss-browser.js", import.meta.url),
    source: new URL("../node_modules/@tailwindcss/browser/dist/index.global.js", import.meta.url),
    type: "application/javascript",
  },
};

const WHITEBOARD_CHANNEL_TOKEN_TTL_MS = 5 * 60_000;
// An escaped popup can navigate to an artifact-owned HTML or SVG asset on the
// server origin. Keep every artifact response sandboxed at the response layer
// so active documents stay opaque-origin even when they are top-level.
const ARTIFACT_CONTENT_SECURITY_POLICY =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads";
// Sweep orphaned/expired attachments periodically, not just at startup: a
// detached server can run for days, and an upload whose /prompts follow-up never
// arrived would otherwise linger until the next restart.
const ATTACHMENT_SWEEP_INTERVAL_MS = 60 * 60_000;
// The reasons a caller may name for shutting this server down. Each one drives a different line
// in the chrome's outdated banner, so an unknown value is dropped rather than passed through to
// text the user would read as a fact.
const SHUTDOWN_REASONS = new Set(["upgrade", "local-build", "stop"]);

// Live-reload coalescing. A normal save is one reload after a short debounce. While a queued
// layout-warning batch is outstanding, the agent is applying several related edits, so widen the
// window: the user asked for one group of fixes and should get one artifact refresh for it.
export const RELOAD_DEBOUNCE_MS = 100;
export const BATCH_RELOAD_DEBOUNCE_MS = 900;

// The whiteboard frame bundle (Excalidraw + Mermaid converter + React) is
// produced by `scripts/build.js` into dist/whiteboard. Packaged runs find it
// next to the served bundle; source runs (node bin/review-surface.js) fall back to
// the repo's dist output, so `pnpm run build` must have run at least once.
// Feedback outbox: an append-only JSONL wake signal for consumers that tick
// instead of long-polling (e.g. a pipeline daemon). Each user "send" appends
// one line {ts, key, ended}; consumers then poll normally to consume. Path is
// REVIEW_SURFACE_OUTBOX or <state-dir>/outbox.jsonl. Best-effort by design.
export function outboxFile() {
  return process.env.REVIEW_SURFACE_OUTBOX || path.join(stateDir(), "outbox.jsonl");
}

async function appendOutboxSignal(key, ended) {
  try {
    const file = outboxFile();
    await mkdir(path.dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify({ ts: Date.now(), key, ended: Boolean(ended) })}\n`);
  } catch {
    // never let the outbox fail a send
  }
}

export function defaultWhiteboardAssetsDir() {
  const packaged = fileURLToPath(new URL("./whiteboard", import.meta.url));
  if (existsSync(packaged)) return packaged;
  return fileURLToPath(new URL("../dist/whiteboard", import.meta.url));
}

// Whiteboard scene saves carry full Excalidraw scenes (and, at queue time, a
// PNG preview data URL), which outgrow the default 2 MB JSON cap. Only the
// whiteboard write routes get the larger limit.
export function isWhiteboardWriteApiPath(pathname) {
  return /^\/api\/[0-9a-f]{16}\/whiteboard\/\d{1,3}(\/feedback-files)?$/.test(String(pathname || ""));
}

// The attachment upload carries raw image bytes, not JSON, so it bypasses both
// JSON body parsers and is read straight from the request stream by the route.
export function isAttachmentUploadApiPath(pathname) {
  return /^\/api\/[0-9a-f]{16}\/attachments$/.test(String(pathname || ""));
}

// Read the raw upload body, buffering at most `maxBytes` but always draining the
// stream to its end. If the body exceeds the cap it resolves `{ tooLarge: true }`
// (bytes discarded) rather than aborting mid-stream, so the caller can send a clean
// 413 the browser reliably receives even while it is still uploading a large file.
/** The name an upload was sent with (`x-attachment-name`, URI-encoded), or "" when absent. */
export function decodeAttachmentName(raw) {
  if (!raw) return "";
  try {
    return [...decodeURIComponent(String(raw))].slice(0, 240).join("");
  } catch {
    return "";
  }
}

export function readAttachmentUploadBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let overCap = false;
    let settled = false;
    const cleanup = () => {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      req.off("aborted", onAborted);
      req.off("close", onClose);
    };
    const onData = (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        // Stop buffering but keep consuming so the response is not sent while the
        // request body is still in flight.
        overCap = true;
        chunks.length = 0;
      } else {
        chunks.push(chunk);
      }
    };
    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(overCap ? { tooLarge: true, buffer: null } : { tooLarge: false, buffer: Buffer.concat(chunks) });
    };
    const onError = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onAborted = () => onError(new Error("attachment upload aborted"));
    // Safety net: if the socket closes before "end" (client aborted mid-upload),
    // reject rather than leaving the route awaiting a promise that never settles.
    const onClose = () => {
      if (!settled) onError(new Error("attachment upload connection closed"));
    };
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("aborted", onAborted);
    req.on("close", onClose);
  });
}

// The signed payload carries the session key, so a token is a capability for
// exactly one session. Without that binding any token - including one minted by
// a request that named no session - authenticated an arbitrary session's
// whiteboard channel. The wire format stays `${issuedAt}.${nonce}.${signature}`;
// the key is signed over, never transmitted in the token.
function whiteboardChannelPayload(issuedAt, nonce, sessionKey) {
  return `${issuedAt}.${nonce}.${sessionKey}`;
}

export function createWhiteboardChannelToken(secret, sessionKey, now = Date.now()) {
  const nonce = crypto.randomBytes(24).toString("base64url");
  const signature = crypto
    .createHmac("sha256", secret)
    .update(whiteboardChannelPayload(now, nonce, String(sessionKey || "")))
    .digest("base64url");
  return `${now}.${nonce}.${signature}`;
}

export function isValidWhiteboardChannelToken(token, secret, sessionKey, now = Date.now()) {
  if (!isValidWhiteboardKey(sessionKey)) return false;
  const [issuedAtText, nonce, signature, extra] = String(token || "").split(".");
  if (extra !== undefined || !/^\d{13}$/.test(issuedAtText) || !/^[A-Za-z0-9_-]{32}$/.test(nonce)) return false;
  const issuedAt = Number(issuedAtText);
  if (!Number.isSafeInteger(issuedAt) || issuedAt > now || now - issuedAt > WHITEBOARD_CHANNEL_TOKEN_TTL_MS)
    return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(whiteboardChannelPayload(issuedAtText, nonce, String(sessionKey)))
    .digest("base64url");
  const actualBuffer = Buffer.from(signature || "", "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

// Once started, the server stays up: it is the one server behind every review page, and host
// apps hold its event stream open to catch every response, so stepping down on its own - idle, or
// after the last page ends - would drop them until some later open restarted it. Upgrades and
// `review-surface stop` still replace or stop it. REVIEW_SURFACE_IDLE_TIMEOUT_MS=<ms> opts back
// into self-shutdown after that long with no browser chrome (SSE) or agent poll connected, and
// immediately when the last page ends with nothing connected; anything else means always on.
/**
 * The host's annotation-card actions, from REVIEW_SURFACE_ANNOTATION_ACTIONS: a JSON array
 * of `{ id, label, prefix?, deliver?, fallback?, title? }` (see normalizeAnnotationActions).
 * Malformed JSON is reported and ignored - a bad setting must never stop pages opening.
 * @param {Record<string, string | undefined>} [env]
 * @param {(message: string) => void} [log]
 */
export function resolveAnnotationActions(env = process.env, log = undefined) {
  const raw = String(env.REVIEW_SURFACE_ANNOTATION_ACTIONS || "").trim();
  if (!raw) return [];
  try {
    return normalizeAnnotationActions(JSON.parse(raw));
  } catch {
    log?.("REVIEW_SURFACE_ANNOTATION_ACTIONS is not valid JSON; no annotation actions added");
    return [];
  }
}

/** The ⋮ menu items a host may hide (REVIEW_SURFACE_MENU_HIDE) or disable (REVIEW_SURFACE_MENU_DISABLE). */
const HIDEABLE_MENU_ITEMS = new Set(["send-page-and-end", "publish-link", "end-session"]);

/**
 * The ⋮ menu items named by one of those variables (REVIEW_SURFACE_MENU_HIDE unless `variable`
 * says otherwise): a comma-separated list of names from HIDEABLE_MENU_ITEMS (a host whose own
 * flow closes a review, for one, hides send-page-and-end). Unknown names are reported and ignored.
 * @param {Record<string, string | undefined>} [env]
 * @param {(message: string) => void} [log]
 * @param {string} [variable]
 * @returns {Set<string>}
 */
export function resolveMenuItems(env = process.env, log = undefined, variable = "REVIEW_SURFACE_MENU_HIDE") {
  const names = String(env[variable] || "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  const unknown = names.filter((name) => !HIDEABLE_MENU_ITEMS.has(name));
  if (unknown.length) log?.(`${variable}: ignored ${unknown.join(", ")}`);
  return new Set(names.filter((name) => HIDEABLE_MENU_ITEMS.has(name)));
}

// Addresses this server answers itself. A host page may never be one of them: a host page is
// framed WITH same-origin rights, and an agent's artifact (or the chrome itself) must never be.
const HOST_PAGE_RESERVED = [
  "/api",
  "/artifact",
  "/chrome-client.js",
  "/chrome.css",
  "/design",
  "/events",
  "/favicon.ico",
  "/health",
  "/hololoop-ring.svg",
  "/host",
  "/open",
  "/sdk.js",
  "/session",
  "/shutdown",
  "/whiteboard",
];

/**
 * The host's own pages to show under the full frame, from REVIEW_SURFACE_HOST_PAGES: a JSON
 * array of `{ id, url, title? }`. `url` is a root-relative address the HOST serves on this same
 * origin (Cadre's fleet, through the proxy in front of this server) - trusted because the host
 * wrote it, which is why it is framed with same-origin rights and an agent's artifact never is.
 * Anything else is reported and dropped; malformed JSON adds none.
 * @param {Record<string, string | undefined>} [env]
 * @param {(message: string) => void} [log]
 * @returns {{ id: string, url: string, title: string }[]}
 */
export function resolveHostPages(env = process.env, log = undefined) {
  const raw = String(env.REVIEW_SURFACE_HOST_PAGES || "").trim();
  if (!raw) return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    log?.("REVIEW_SURFACE_HOST_PAGES is not valid JSON; no host pages added");
    return [];
  }
  const pages = [];
  for (const entry of Array.isArray(parsed) ? parsed : []) {
    const id = String(entry?.id || "");
    const url = String(entry?.url || "");
    const pathPart = url.split(/[?#]/)[0];
    const reserved = HOST_PAGE_RESERVED.some((prefix) => pathPart === prefix || pathPart.startsWith(prefix + "/"));
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id) || !/^\/(?![/\\])/.test(url) || reserved) {
      log?.(
        `REVIEW_SURFACE_HOST_PAGES: ignored ${JSON.stringify(entry)} - needs a lowercase id and a root-relative address this server does not route itself`,
      );
      continue;
    }
    pages.push({ id, url, title: String(entry?.title || id).slice(0, 80) });
  }
  return pages;
}

/**
 * The host's message feed, from REVIEW_SURFACE_MESSAGE_FEED: a root-relative address on this same
 * origin (Cadre's runner serves `/api/messages` through the proxy in front of this server) where
 * the footer lists the host's conversations and reads and posts into one. The page server holds
 * none of that data; it only tells the chrome where to look. Anything else is reported and dropped.
 * @param {Record<string, string | undefined>} [env]
 * @param {(message: string) => void} [log]
 */
export function resolveMessageFeed(env = process.env, log = undefined) {
  const raw = String(env.REVIEW_SURFACE_MESSAGE_FEED || "").trim();
  if (!raw) return "";
  if (!/^\/(?![/\\])[A-Za-z0-9/_.-]*$/.test(raw)) {
    log?.(`REVIEW_SURFACE_MESSAGE_FEED: ignored ${JSON.stringify(raw)} - needs a root-relative address on this origin`);
    return "";
  }
  return raw.replace(/\/+$/, "");
}

export function resolveIdleTimeoutMs(env = process.env) {
  const value = Number(env.REVIEW_SURFACE_IDLE_TIMEOUT_MS?.trim() || NaN);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** The artifact's last write time, or null when it cannot be read (gone, unreadable). */
async function fileModifiedMs(file) {
  try {
    return (await stat(file)).mtimeMs;
  } catch {
    return null;
  }
}

export async function serve({
  port,
  stateFile,
  version = "",
  debug = false,
  log = null,
  pollHeartbeatMs = 15_000,
  idleTimeoutMs = resolveIdleTimeoutMs(),
  host = bindHost(),
  linkHost: linkHostName = linkHost(),
  allowedHosts = extraAllowedHosts(),
  whiteboardAssetsDir = defaultWhiteboardAssetsDir(),
  frameAncestor = frameAncestorFromEnv(),
  eventLogPath = eventLogFile(stateFile),
  linksPath = linksFile(stateFile),
}) {
  const app = express();
  const store = new SessionStore(stateFile);
  const events = new EventEmitter();
  // How many times each page has been rewritten since this server started. A tab that closed its
  // live stream while hidden compares this on reconnect to learn it missed a rewrite.
  const reloadCounts = new Map();
  events.on("reload", (key) => reloadCounts.set(key, (reloadCounts.get(key) || 0) + 1));
  // The count restarts with the server, so it travels with this server's identity and version: a
  // tab that comes back to a different server cannot compare counts, and may be running an older
  // chrome than the one now serving it.
  const serverBoot = crypto.randomUUID();
  const reloadState = (key) => ({ boot: serverBoot, version, count: reloadCounts.get(key) || 0 });
  const eventLog = new EventLog(eventLogPath);
  const linkStore = new LinkStore(linksPath);
  const watchers = new Map();
  const activePolls = new Map();
  // key -> when the batch was handed to an agent, so "working" can expire.
  const deliveredFeedback = new Map();
  // Keyed by session so a version-driven shutdown can reload the one chrome whose artifact is
  // being reopened and leave every other open review page on screen.
  const sseClients = new Map();
  const whiteboardChannelSecret = crypto.randomBytes(32);
  // Sessions with at least one warning the user queued that has not been re-checked yet.
  const outstandingRepairBatches = new Set();
  const diagnosticViewportClasses = resolveDiagnosticViewportClasses();
  const verbose = debug || process.env.REVIEW_SURFACE_DEBUG === "1";
  const writeLog = typeof log === "function" ? log : (line) => process.stderr.write(`${line}\n`);
  const logEvent = verbose ? (line) => writeLog(`[review-surface] ${line}`) : null;
  let publicPort = port;

  // Append to the event log without holding up the route that caused it: the log is
  // best-effort, and the routes it observes must behave exactly as they did without it.
  function logPageEvent(type, session, data = {}) {
    if (session) void eventLog.append(type, session.key, { file: session.file, ...data });
  }
  // The one link write path. Every record it appends is also a `link.recorded` event, so a host
  // app sees the graph change on the same stream as everything else.
  async function recordLink(link) {
    const sessions = await store.listSessions();
    const result = await linkStore.record(sessions, link);
    const fileOf = (key) => sessions.find((session) => session.key === key)?.file;
    if (result.records.length > 0) events.emit("links", result.records);
    for (const record of result.records) {
      void eventLog.append("link.recorded", record.from, {
        file: fileOf(record.from),
        type: record.type,
        to: record.to,
        to_file: fileOf(record.to),
      });
    }
    return result;
  }
  function linkErrorStatus(error) {
    return error.code === "REFUSED" ? 409 : error.code === "NOT_FOUND" ? 404 : 400;
  }
  async function pageGraphInputs() {
    return loadPageGraphInputs({ store, linksPath, eventsPath: eventLogPath });
  }
  // The newest page in a replaced page's line of work, read from the same links file and page
  // titles /api/pages uses - but only the one page it names, since this runs on every chrome load.
  // Best-effort: the chrome page must open even if the links file cannot be read.
  async function newerPageFor(key) {
    try {
      const head = newestReplacement(buildGraph(await readLinkRecords(linksPath)).replacedBy, key);
      const newest = head ? await store.findByKey(head) : null;
      if (!newest) return null;
      return { key: newest.key, title: (await readPageTitle(newest.file)).title };
    } catch {
      return null;
    }
  }

  // An ended page is no longer under review, so its file watcher goes: a server that stays up
  // would otherwise hold one per page it ever served. Reopening a page watches it again.
  function unwatchSession(key) {
    const watcher = watchers.get(key);
    if (!watcher) return;
    watchers.delete(key);
    watcher.close().catch(() => {});
  }
  // A new page version is a debounced watcher change, which knows only the session key.
  events.on("reload", (key) => {
    // The rewritten page IS the agent's answer. Agents that reply through
    // /api/:key/agent-reply release the working marker there; one that answers
    // by rewriting its artifact - which is what a Cadre dialogue does - never
    // called that route, so presence reported "working" for as long as the
    // session stayed open. It sat on a finished page for two days and was read,
    // reasonably, as proof that a round was running.
    clearFeedbackDelivery(key, activePolls, deliveredFeedback, events);
    store
      .findByKey(key)
      .then((session) => logPageEvent("page.version", session))
      .catch(() => {});
  });

  function finishFeedbackDelivery(key, result) {
    if (result.status !== "feedback") return;
    const chat = result.chat;
    delete result.chat;
    markFeedbackDelivered(key, activePolls, deliveredFeedback, events);
    // A batch flagged `session_ended` is the last one this session will ever deliver, so no
    // later poll or agent reply can retire the working state markFeedbackDelivered just set:
    // release it here or presence reports an agent still working on a session that is over.
    if (result.session_ended) clearFeedbackDelivery(key, activePolls, deliveredFeedback, events);
    if (Array.isArray(chat)) events.emit("chat-sync", key, chat);
  }

  // `takeFeedback` is destructive: it clears the batch from `state.json` before anything is
  // written to the response. A client that disconnected while that take was in flight would
  // otherwise lose the feedback for good, so put it back verbatim through the store's `restore`
  // mode and leave delivery unmarked - nothing reached an agent. A restore that comes back short
  // is logged, so a batch that could not be put back whole is visible instead of silently gone.
  // A restore that THROWS (the state write failed) is the same loss with no return value to
  // inspect, and the caller is a socket the client already closed, so it is logged and swallowed
  // here rather than escaping into an error path that has no one left to tell.
  // The re-queued batch also has to be announced: another poll can take "waiting" in the window
  // between the destructive take and this restore, and it would then long-poll forever over
  // feedback that is sitting in `state.json`. Emitting wakes it exactly like a fresh `/prompts`.
  async function restoreClosedFeedback(key, result) {
    if (result.status !== "feedback") return;
    const prompts = Array.isArray(result.prompts) ? result.prompts : [];
    let session = null;
    let restoreError = null;
    try {
      session = await store.queuePrompts(
        key,
        {
          dom_snapshot: result.dom_snapshot || "",
          prompts,
          ...(Array.isArray(result.artifact_failures) ? { artifact_failures: result.artifact_failures } : {}),
        },
        {
          restore: true,
          resolveAttachment: (sessionKeyValue, id) => resolveAttachment(attachmentStateRoot, sessionKeyValue, id),
          maxPerPrompt: attachmentConfig.maxPerPrompt,
          maxPromptBytes: attachmentConfig.maxPromptBytes,
        },
      );
    } catch (error) {
      restoreError = error;
    }
    const restoredPrompts =
      prompts.length === 0
        ? []
        : session && !session.rejected && !session.conflict && Array.isArray(session.prompts)
          ? session.prompts.slice(0, prompts.length)
          : null;
    const restoredFailures = session && Array.isArray(session.artifact_failures) ? session.artifact_failures : null;
    const failuresRestored =
      !Array.isArray(result.artifact_failures) ||
      (Array.isArray(restoredFailures) &&
        result.artifact_failures.every((failure) =>
          restoredFailures.some((restoredFailure) => JSON.stringify(restoredFailure) === JSON.stringify(failure)),
        ));
    const persistedNothing = !session || Boolean(session.rejected) || Boolean(session.conflict);
    if (restoreError) {
      writeLog(
        `[review-surface] closed poll feedback restore failed; the batch was lost: ${restoreError?.message || restoreError}`,
      );
    } else if (persistedNothing) {
      writeLog(
        "[review-surface] closed poll feedback restore was refused; nothing was persisted and the batch was lost",
      );
    } else if (!restoredPrompts || JSON.stringify(restoredPrompts) !== JSON.stringify(prompts) || !failuresRestored) {
      writeLog("[review-surface] closed poll feedback restore was incomplete; delivery was not marked");
    }
    const pendingAfterRestore =
      (Array.isArray(restoredPrompts) && restoredPrompts.length > 0) ||
      (Array.isArray(restoredFailures) && restoredFailures.length > 0);
    if (pendingAfterRestore) events.emit("feedback", key);
  }
  // Whiteboard sidecar files live next to state.json, keyed by session + diagram.
  const whiteboardStateRoot = path.dirname(stateFile);

  // Framing opt-in (REVIEW_SURFACE_FRAME_ANCESTOR / `--frame-ancestor`). Resolved once at
  // startup so a malformed value fails loudly here instead of quietly leaving the chrome
  // unframable, and so the header path below stays a single branch.
  const frameAncestorOrigin = frameAncestor ? parseFrameAncestorOrigin(frameAncestor) : "";
  if (frameAncestor && !frameAncestorOrigin) {
    throw new Error(
      `Invalid frame ancestor origin: ${frameAncestor}. Expected a single http/https origin with an optional port, e.g. http://127.0.0.1:7481`,
    );
  }

  // DNS-rebinding guard. isSameOriginRequest (used on /share and the whiteboard
  // write routes) stops classic cross-origin CSRF but NOT DNS rebinding: a page
  // that rebinds its own domain to this loopback port sends that domain in both
  // Origin and Host, so the two still match. The robust defense is a Host-header
  // allowlist - a rebound browser carries the attacker's domain in Host, which is
  // never one of the hostnames this server answers to.
  //
  // Loopback names are always accepted. Binding to a concrete interface
  // (REVIEW_SURFACE_HOST) or naming a link host (REVIEW_SURFACE_LINK_HOST) adds that host,
  // so an operator who intentionally exposes the server on a specific interface
  // keeps rebinding protection while their chosen hostname works. Additional
  // names (a reverse-proxy hostname, extra interfaces) are an explicit opt-in via
  // REVIEW_SURFACE_ALLOWED_HOSTS; a lone "*" there disables the guard for operators
  // who front the server with their own authentication. When a reverse proxy sits
  // in front, X-Forwarded-Host is validated too (see isAllowedRequestHost).
  //
  // This guard is installed as the first middleware so every route - including the
  // attachment upload/fetch/remove endpoints below - is behind the Host allowlist.
  // The mutating-route origin/Referer guard is installed immediately after.
  const allowedHostnames = buildAllowedHostnames({ host, linkHost: linkHostName, allowedHosts });
  const allowAnyHostname = allowsAllHosts(allowedHosts);
  if (!allowAnyHostname) {
    app.use((req, res, next) => {
      const requestHost = { host: req.headers.host, forwardedHost: req.headers["x-forwarded-host"] };
      if (isAllowedRequestHost(requestHost, allowedHostnames)) {
        next();
        return;
      }
      logEvent?.(
        `rejected request with disallowed host host=${req.headers.host ?? ""} x-forwarded-host=${req.headers["x-forwarded-host"] ?? ""} path=${req.path}`,
      );
      res.status(403).json({ error: "forbidden host" });
    });
  }

  // CSRF defense-in-depth on top of the Host allowlist. A foreign page that
  // can reach 127.0.0.1 passes the Host check, but the browser attaches the
  // real Origin, so mutating requests with a present, non-matching Origin or
  // Referer are rejected. Header-less CLI control-channel requests have no
  // Origin and are allowed; the Host allowlist remains their gate. Routes that
  // already call isSameOriginRequest keep those checks - they also reject
  // header-less callers, and this middleware does not replace them.
  app.use((req, res, next) => {
    // Five GET routes are effectively mutating or state-revealing and get the same
    // guard: /api/poll performs a destructive takeFeedback (a cross-site GET could
    // blind-drain a session's feedback), /api/:key/export reads full artifact
    // state, and /api/events, /api/pages and /api/search list every artifact path.
    // CLI callers send no Origin/Referer and pass untouched; the Host allowlist
    // remains their gate.
    const guardedGet =
      req.method === "GET" &&
      (req.path === "/api/poll" ||
        req.path === "/api/events" ||
        req.path === "/api/pages" ||
        req.path === "/api/search" ||
        /^\/api\/[^/]+\/(export|threads|conversation)$/.test(req.path) ||
        /^\/events\/[^/]+\/threads$/.test(req.path));
    if (!guardedGet && (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS")) {
      next();
      return;
    }
    if (hasPresentOriginOrReferer(req) && !isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
      res.status(403).json({ error: "cross-origin request rejected" });
      return;
    }
    next();
  });

  const attachmentConfig = resolveAttachmentConfig();
  const annotationActions = resolveAnnotationActions(process.env, (line) => writeLog(`[review-surface] ${line}`));
  const menuHide = resolveMenuItems(process.env, (line) => writeLog(`[review-surface] ${line}`));
  // shown but greyed out, with a tooltip saying it is under revision
  const menuDisable = resolveMenuItems(
    process.env,
    (line) => writeLog(`[review-surface] ${line}`),
    "REVIEW_SURFACE_MENU_DISABLE",
  );
  const hostPages = resolveHostPages(process.env, (line) => writeLog(`[review-surface] ${line}`));
  const messageFeed = resolveMessageFeed(process.env, (line) => writeLog(`[review-surface] ${line}`));
  await mkdir(path.dirname(stateFile), { recursive: true });
  const stateRoot = await realpath(path.dirname(stateFile));
  const hostPagesDir = path.join(stateRoot, "host-pages");
  /** The host page a session stands for, or null: its placeholder file names it. */
  const hostPageOf = (session) =>
    path.dirname(session?.file || "") === hostPagesDir
      ? hostPages.find((page) => `${page.id}.html` === path.basename(session.file)) || null
      : null;
  // Attachment bytes are content-addressed on disk alongside the whiteboard sidecars.
  const attachmentStateRoot = path.dirname(stateFile);
  // The store owns the ONE shared lock covering BOTH state consistency AND the
  // attachment lifecycle. It serializes every state.json read-modify-write
  // internally (E1); the server routes its attachment disk sections - upload
  // finalize, delete, the reference-aware sweep - through the same lock via
  // `store.runExclusive`, so a reference can never be acquired in the window between
  // the sweeper's reference snapshot and its delete (D5), and `queuePrompts` cannot
  // interleave with a concurrent poll.

  const defaultJsonParser = express.json({ limit: "2mb" });
  const whiteboardJsonParser = express.json({ limit: "20mb" });
  app.use((req, res, next) => {
    // The attachment upload reads the raw request stream itself (see the route),
    // so no body parser runs for it - express.raw's limit aborts on Content-Length
    // WITHOUT draining the body, which leaves the browser's in-flight upload to be
    // reset mid-stream instead of receiving the 413.
    if (req.method === "POST" && isAttachmentUploadApiPath(req.path)) return next();
    if (isWhiteboardWriteApiPath(req.path)) return whiteboardJsonParser(req, res, next);
    return defaultJsonParser(req, res, next);
  });

  app.get("/health", (req, res) => {
    res.json({
      ok: true,
      app: "review-surface",
      version,
      ...(frameAncestorOrigin ? { frame_ancestor: frameAncestorOrigin } : {}),
    });
  });

  let shutdownResolve;
  const done = new Promise((resolve) => {
    shutdownResolve = resolve;
  });

  app.post("/shutdown", (req, res) => {
    // The caller names the session it is about to reopen, and only that session's chrome is
    // reloaded. A call that names none reloads nothing. It also names why it is shutting this
    // server down, because the banner every other chrome shows has to be true for that reason;
    // an unrecognized or absent reason claims nothing beyond "this server is gone".
    const reloadKey = String(req.body?.reload_key || "");
    const reason = SHUTDOWN_REASONS.has(String(req.body?.reason || "")) ? String(req.body.reason) : "";
    res.json({ status: "shutting-down" });
    // Defer until after the response flushes so the client gets confirmation.
    setImmediate(() => shutdown(reloadKey, reason));
  });

  app.post("/api/sessions", async (req, res, next) => {
    try {
      const file = await canonicalFile(req.body.file);
      const key = sessionKey(file);
      const reopen = Boolean(req.body.reopen);
      const existing = await store.findByKey(key);
      // A user-initiated end (ending or send-and-ending from the browser) means the human
      // deliberately closed the review surface. Silently reopening it on the next
      // `review-surface <file>` is the exact behavior this route exists to prevent - require an
      // explicit `reopen` opt-in instead of reviving it automatically. Agent-initiated ends
      // (`review-surface end`) keep reviving on the next open, same as before this change.
      if (existing?.status === "ended" && existing.ended_by === "user" && !reopen) {
        logEvent?.(`session open blocked (user-ended) key=${key} file=${file}`);
        res.json({ key, file, url: existing.url, status: "user-ended" });
        return;
      }
      const sessionUrl = `http://${hostForUrl(linkHostName)}:${publicPort}/session/${key}`;
      const url = shouldDisableLayoutGateOpen(req.body || {}) ? appendNoGateParam(sessionUrl) : sessionUrl;
      const session = await store.upsertSession(file, sessionUrl, { delivery: req.body.delivery });
      if (existing?.status === "ended") {
        clearFeedbackDelivery(key, activePolls, deliveredFeedback, events);
      }
      logEvent?.(`session opened key=${key} file=${file}`);
      logPageEvent("page.opened", session, { via: "cli", new: !existing });
      await syncOutstandingRepairs(key);
      await watchSession(session, watchers, events, logEvent, reloadDebounceMs);
      // A round page that continues an existing thread names its predecessor, and the open records
      // that it supersedes it. The open itself never fails on the link: a refusal is reported.
      let link;
      if (typeof req.body?.supersedes === "string" && req.body.supersedes.trim()) {
        try {
          const result = await recordLink({ type: "supersedes", from: key, to: req.body.supersedes });
          link = { status: result.status, ...result.link, records: result.records };
        } catch (error) {
          if (!(error instanceof LinkError)) throw error;
          link = { status: "refused", type: "supersedes", from: key, to: req.body.supersedes, error: error.message };
        }
      }
      res.json({ key, file, url, status: "opened", ...(link ? { link } : {}) });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/poll", async (req, res, next) => {
    // `close` is subscribed before the first `await` and re-checked after the listeners are armed,
    // because a client that disconnects while `takeFeedback` is in flight would otherwise arrive
    // too late for its own cleanup: the handler marks the poll active afterwards and nothing left
    // would clear it, leaving presence stuck on "listening" for an agent that is already gone.
    let requestClosed = Boolean(req.destroyed);
    let cleanupPoll = null;
    const onRequestClose = () => {
      requestClosed = true;
      cleanupPoll?.();
    };
    const detachRequestClose = () => req.off("close", onRequestClose);
    req.on("close", onRequestClose);
    try {
      const file = await canonicalFile(String(req.query.file || ""));
      const key = sessionKey(file);
      const timeoutMs =
        req.query.timeoutMs === undefined ? null : Math.max(0, Math.min(Number(req.query.timeoutMs || 0), 2147483647));
      const immediate = await store.takeFeedback(key);
      if (immediate.status !== "waiting") {
        if (requestClosed || req.destroyed || res.writableEnded) {
          await restoreClosedFeedback(key, immediate);
          detachRequestClose();
          return;
        }
        finishFeedbackDelivery(key, immediate);
        detachRequestClose();
        res.json(immediate);
        return;
      }
      if (requestClosed || req.destroyed || res.writableEnded) {
        detachRequestClose();
        return;
      }
      const streamHeartbeat = timeoutMs === null;
      let heartbeat = null;
      if (streamHeartbeat) {
        res.status(200).type("application/json");
        res.write(" ");
        heartbeat = setInterval(() => {
          if (!res.writableEnded) res.write(" ");
        }, pollHeartbeatMs);
        heartbeat.unref?.();
      }
      setPollActive(key, activePolls, deliveredFeedback, events, true);
      refreshIdleTimer();
      let timer = null;
      let cleaned = false;
      let responding = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (timer) clearTimeout(timer);
        if (heartbeat) clearInterval(heartbeat);
        events.off("feedback", onFeedback);
        events.off("ended", onFeedback);
        setPollActive(key, activePolls, deliveredFeedback, events, false);
        refreshIdleTimer();
        cleanupPoll = null;
        detachRequestClose();
      };
      const respond = async () => {
        if (responding || res.writableEnded) return;
        responding = true;
        try {
          const result = await store.takeFeedback(key);
          if (requestClosed || req.destroyed || res.writableEnded) {
            await restoreClosedFeedback(key, result);
            return;
          }
          finishFeedbackDelivery(key, result);
          if (streamHeartbeat) {
            res.end(JSON.stringify(result));
          } else {
            res.json(result);
          }
        } finally {
          cleanup();
        }
      };
      function handleRespondError(error) {
        if (streamHeartbeat) {
          cleanup();
          if (!res.writableEnded) res.destroy(error);
          return;
        }
        next(error);
      }
      const onFeedback = (changedKey) => {
        if (changedKey !== key || res.writableEnded) {
          return;
        }
        respond().catch(handleRespondError);
      };
      events.on("feedback", onFeedback);
      events.on("ended", onFeedback);
      cleanupPoll = cleanup;
      if (requestClosed || req.destroyed || res.writableEnded) {
        cleanup();
        return;
      }
      timer = timeoutMs === null ? null : setTimeout(() => respond().catch(handleRespondError), timeoutMs);
    } catch (error) {
      cleanupPoll?.();
      detachRequestClose();
      next(error);
    }
  });

  // The one route that puts words in the reviewer's mouth: whatever lands here
  // reaches the agent as the user's own instructions. The session key is derived
  // from the artifact path, not a secret, so knowing it must not be enough -
  // only this server's own chrome may queue prompts.
  app.post("/api/:key/prompts", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin prompt submission rejected" });
        return;
      }
      const shouldEndSession = Boolean(req.body?.endSession || req.body?.end_session);
      const hasLayoutWarningPrompt = Array.isArray(req.body?.prompts)
        ? req.body.prompts.some((prompt) => prompt?.tag === "layout-warnings")
        : false;
      const result = await store.queuePrompts(req.params.key, req.body || {}, {
        resolveAttachment: (sessionKeyValue, id) => resolveAttachment(attachmentStateRoot, sessionKeyValue, id),
        maxPerPrompt: attachmentConfig.maxPerPrompt,
        maxPromptBytes: attachmentConfig.maxPromptBytes,
      });
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      // The session was already ended by someone else before this batch arrived - no agent will
      // ever poll it again, so a 200 here would be a lie. Nothing was persisted; the chrome keeps
      // its queue and goes read-only itself in case it missed the SSE `ended` event.
      if (result.ended) {
        res.status(409).json({ status: "ended", error: "session already ended", ended_by: result.ended_by });
        return;
      }
      // Atomic attachment rejection (C4): the batch resolved-and-persisted nothing
      // because one or more images could not be honored. Return 400 with the
      // rejected refs and the caps so the chrome keeps its queue and can surface
      // exactly what to fix, instead of silently dropping the images.
      if (result.rejected) {
        res.status(400).json({
          error: "some attachments could not be delivered",
          rejected: result.rejected,
          caps: result.caps,
        });
        return;
      }
      const session = result;
      if (session.conflict) {
        res.status(409).json({
          status: "conflict",
          error: "a layout warning changed before it was sent; review the warning again",
          warning_ids: session.warning_ids,
          warnings: session.warnings,
        });
        return;
      }
      if (shouldEndSession) clearFeedbackDelivery(req.params.key, activePolls, deliveredFeedback, events);
      if (hasLayoutWarningPrompt) {
        await syncOutstandingRepairs(req.params.key);
        events.emit("layout-warnings", req.params.key, serializeLayoutWarnings(session.layout_warnings));
      }
      // The notes just sent leave the stored queue at once, not when the tab's next queue write
      // lands, so another device does not show them (and send them again); a note edited on
      // another device since this tab's copy stays, with its edit. The queue is its own
      // file, so this is a second write after the batch was accepted: best-effort, because failing
      // the send now would make the reader send an accepted batch twice, and the tab's next write
      // removes the notes anyway.
      let queueRevision;
      let queueDropped = false;
      const sentNotes = Array.isArray(req.body?.sent_notes)
        ? req.body.sent_notes.slice(0, MAX_QUEUED_NOTES).map(cleanQueuedNote).filter(Boolean)
        : [];
      if (sentNotes.length) {
        try {
          const dropped = await store.queueStore.dropSent(req.params.key, sentNotes);
          queueRevision = dropped.revision;
          queueDropped = dropped.changed;
          if (dropped.changed) events.emit("queue-changed", req.params.key, dropped.revision);
        } catch (error) {
          logEvent?.(`could not drop sent notes from the stored queue of ${req.params.key}: ${error}`);
        }
      }
      events.emit(shouldEndSession ? "ended" : "feedback", req.params.key, session.ended_by);
      // Durable wake signal for daemon consumers that cannot hold a long-poll
      // open (a pipeline daemon ticks; it does not wait). One JSONL line per
      // send; the consumer maps key -> its own session record and then runs an
      // ordinary short poll to consume the feedback, so delivery semantics are
      // unchanged. Best-effort: the outbox must never fail the send.
      void appendOutboxSignal(req.params.key, shouldEndSession);
      const promptCount = Array.isArray(req.body?.prompts) ? req.body.prompts.length : 0;
      if (promptCount > 0) logPageEvent("page.feedback_sent", session, { prompts: promptCount });
      if (shouldEndSession) logPageEvent("page.ended", session, { by: session.ended_by });
      res.json({
        status: "queued",
        pending_prompts: session.pending_prompts,
        queue_revision: queueRevision,
        queue_dropped: queueDropped,
      });
      if (shouldEndSession) {
        unwatchSession(req.params.key);
        await shutdownIfNoLiveSessions();
      }
    } catch (error) {
      next(error);
    }
  });

  // Passive detection. A diagnostic pass updates the warning inbox and notifies open browser
  // chromes - it never emits "feedback", so it can never make `review-surface poll` return and can
  // never wake an agent. Only the user's explicit "Queue selected fixes" does that, through the
  // ordinary prompt queue.
  app.post("/api/:key/layout-diagnostics", async (req, res, next) => {
    try {
      const result = await store.recordLayoutDiagnostics(req.params.key, req.body || {}, {
        viewportClasses: diagnosticViewportClasses,
      });
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const activeCount = activeLayoutWarningCount(result.session.layout_warnings);
      if (!result.stale) {
        await syncOutstandingRepairs(req.params.key);
        if (result.changed) events.emit("layout-warnings", req.params.key, result.warnings);
      }
      res.json({ status: result.stale ? "stale" : "recorded", active_count: activeCount, warnings: result.warnings });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/:key/layout-warnings", async (req, res, next) => {
    try {
      const result = await store.listLayoutWarnings(req.params.key);
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      res.json({ warnings: result.warnings, revision: result.revision });
    } catch (error) {
      next(error);
    }
  });

  // Read-only agent status for external dashboards (e.g. Cadre's fleet page):
  // what the agent is doing with this session right now and when it last
  // moved. Never consumes and never mutates — a dashboard must be able to
  // poll this on every render for free, which is exactly what GET /api/poll
  // can never offer (its delivery consumes the feedback).
  app.get("/api/:key/agent-status", async (req, res, next) => {
    try {
      const session = await store.findByKey(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const lastAgentReply = [...(session.chat || [])].reverse().find((message) => message.role === "agent");
      res.json({
        status: session.status,
        ended_by: session.ended_by || null,
        presence: computePresence(req.params.key, activePolls, deliveredFeedback),
        delivery: session.delivery === "push" ? "push" : "poll",
        pending_prompts: (session.prompts || []).length,
        updated_at: session.updated_at || null,
        last_agent_reply_at: lastAgentReply?.at || null,
        viewed_at: session.viewed_at || null,
        unseen: isUnseen(session, await fileModifiedMs(session.file)),
      });
    } catch (error) {
      next(error);
    }
  });

  // The threads footer: every thread, each its own session (`thread-of` links), marked whether it
  // is on this page. The footer follows the reader across pages, so another page's thread is
  // listed too - while it is live; an ended one stays only on the pages it is on. The summary
  // carries just enough to show what is new: the agent's reply count, its last reply, its
  // presence, and the pages it is on (the page it started on first).
  async function threadSummaries(pageKey) {
    const threadPages = allThreads(await linkStore.read());
    if (threadPages.length === 0) return [];
    const sessions = await store.listSessions();
    const now = Date.now();
    const heads = new Map();
    const headOf = async (key, file) => {
      if (!heads.has(key)) heads.set(key, await readPageTitle(file));
      return heads.get(key);
    };
    const out = [];
    for (const [threadKey, pageKeys] of threadPages) {
      const session = sessions.find((candidate) => candidate.key === threadKey);
      if (!session) continue;
      const here = pageKeys.includes(pageKey);
      if (!here && session.status === "ended") continue;
      const pages = [];
      for (const key of pageKeys) {
        const pageSession = sessions.find((candidate) => candidate.key === key);
        if (pageSession) pages.push({ key, title: (await headOf(key, pageSession.file)).title });
      }
      const chat = session.chat || [];
      const agentReplies = chat.filter((message) => message.role === "agent");
      const last = agentReplies[agentReplies.length - 1];
      const meta = await headOf(threadKey, session.file);
      out.push({
        key: threadKey,
        title: meta.title,
        about: meta.about || "",
        ...(meta.anchor
          ? {
              anchor: {
                selector: meta.anchor,
                text: meta.anchorText || "",
                ...(meta.anchorPoint ? { point: meta.anchorPoint } : {}),
                ...(meta.anchorCenter ? { center: meta.anchorCenter } : {}),
              },
            }
          : {}),
        url: `/session/${threadKey}`,
        here,
        pages,
        status: session.status,
        ...(session.archived ? { archived: true } : {}),
        state: derivePageState(session, now),
        presence: computePresence(threadKey, activePolls, deliveredFeedback),
        agent_replies: agentReplies.length,
        last_agent_reply: last ? { at: last.at || null, text: String(last.text || "").slice(0, 240) } : null,
        updated_at: session.updated_at || null,
        turn_ended_at: session.turn_ended_at || null,
      });
    }
    // This page's threads first, then the rest; most recently active first within each.
    return out.sort(
      (a, b) => Number(b.here) - Number(a.here) || String(b.updated_at).localeCompare(String(a.updated_at)),
    );
  }

  app.get("/api/:key/threads", async (req, res, next) => {
    try {
      res.json({ threads: await threadSummaries(req.params.key) });
    } catch (error) {
      next(error);
    }
  });

  // The thread list, pushed: a fresh snapshot whenever one of this page's threads moves (a reply, a
  // send, presence, an end, a rewrite) or a new thread is linked to it. Separate from
  // /events/:key, which a chrome closes while its tab is hidden - a chrome keeps this one open
  // while hidden only while one of its threads is live, so a reply that lands while the reader is
  // in another tab can still raise a desktop notification.
  app.get("/events/:key/threads", async (req, res, next) => {
    const pageKey = String(req.params.key || "");
    let known = new Set();
    let timer = null;
    let closed = false;
    const send = async () => {
      timer = null;
      if (closed) return;
      try {
        const threads = await threadSummaries(pageKey);
        known = new Set(threads.map((thread) => thread.key));
        if (!closed) res.write(`event: threads\ndata: ${JSON.stringify({ threads })}\n\n`);
      } catch (error) {
        logEvent?.(`threads stream failed key=${pageKey}: ${error}`);
      }
    };
    const schedule = () => {
      if (!closed && !timer) timer = setTimeout(send, 150);
    };
    const onSession = (changed) => {
      if (known.has(changed)) schedule();
    };
    const onLinks = (records) => {
      if (records.some((record) => record.type === "thread-of")) schedule();
    };
    const sessionEvents = [
      "agent-reply",
      "agent-thinking",
      "agent-presence",
      "ended",
      "chat-sync",
      "feedback",
      "reload",
    ];
    const cleanup = () => {
      closed = true;
      if (timer) clearTimeout(timer);
      for (const name of sessionEvents) events.off(name, onSession);
      events.off("links", onLinks);
    };
    try {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      res.write(": review-surface threads\n\n");
      for (const name of sessionEvents) events.on(name, onSession);
      events.on("links", onLinks);
      req.once("close", cleanup);
      await send();
    } catch (error) {
      cleanup();
      next(error);
    }
  });

  // Prepare the user's selected warnings. The prompt commits the repair request through
  // /api/:key/prompts with the rest of the ordinary feedback queue.
  app.post("/api/:key/layout-warnings/queue", async (req, res, next) => {
    try {
      const result = await store.prepareLayoutWarningFixes(req.params.key, req.body?.ids);
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      res.json({
        status: result.queued.length > 0 ? "prepared" : "unchanged",
        queued_count: result.queued.length,
        prompt: result.prompt,
        warnings: result.warnings,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/:key/layout-warnings/dismiss", async (req, res, next) => {
    try {
      const result = await store.dismissLayoutWarning(req.params.key, req.body?.id);
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      if (result.changed) events.emit("layout-warnings", req.params.key, result.warnings);
      res.json({ status: result.changed ? "dismissed" : "unchanged", warnings: result.warnings });
    } catch (error) {
      next(error);
    }
  });

  // The narrow fatal path: the artifact cannot be served, or one of its own local assets failed
  // to load. There is no usable review to triage from, so this still reaches the agent directly.
  app.post("/api/:key/artifact-failures", async (req, res, next) => {
    try {
      const result = await store.recordArtifactFailures(req.params.key, req.body || {});
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      if (result.stale) {
        res.status(409).json({ status: "stale" });
        return;
      }
      if (result.changed) events.emit("feedback", req.params.key);
      res.json({ status: "recorded" });
    } catch (error) {
      next(error);
    }
  });

  // Put a thread away or bring it back: `{ archived: true | false }`. Archived, its agent's poll
  // answers "archived" so it can stop; a later message clears the flag (driver, round 24).
  app.post("/api/:key/archive", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin archive rejected" });
        return;
      }
      // only a thread is put away: an archived session's poll answers at once, which a dialogue's
      // own agent would read as "poll again" (review, round 28)
      const records = await readLinkRecords(linksPath);
      if (!records.some((record) => record.type === "thread-of" && record.from === req.params.key)) {
        res.status(409).json({ error: "only a thread can be archived" });
        return;
      }
      const session = await store.setArchived(req.params.key, req.body?.archived === true);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      // a poll held open by the thread's agent answers now, with "archived"
      events.emit("feedback", req.params.key);
      res.json({ status: session.archived ? "archived" : "open" });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/:key/end", async (req, res, next) => {
    try {
      const session = await store.endSession(req.params.key, "user");
      clearFeedbackDelivery(req.params.key, activePolls, deliveredFeedback, events);
      events.emit("ended", req.params.key, session?.ended_by);
      logPageEvent("page.ended", session, { by: session?.ended_by });
      unwatchSession(session?.key);
      res.json({ status: "ended" });
      await shutdownIfNoLiveSessions();
    } catch (error) {
      next(error);
    }
  });

  // The agent's thinking while it works, for the chat window. Not a reply: it does not end the
  // working state, count as unread, or log a page event.
  app.post("/api/:key/agent-thinking", async (req, res, next) => {
    try {
      const text = String(req.body?.text || "").trim();
      if (!text) {
        res.status(400).json({ error: "thinking needs text" });
        return;
      }
      const session = await store.addAgentThinking(req.params.key, text.slice(0, 20000));
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      events.emit("agent-thinking", req.params.key);
      res.json({ status: "sent" });
    } catch (error) {
      next(error);
    }
  });

  // The agent's turn ended without a reply in the chat (a page round ends by rewriting the page).
  // Its trailing thinking then stops reading as live at once instead of after five minutes
  // (driver, round 39). Header-less agent callers pass the origin guard, as for agent-thinking.
  app.post("/api/:key/agent-turn-ended", async (req, res, next) => {
    try {
      const session = await store.endAgentTurn(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      // the page's chat refetches the conversation on this, and the threads stream pushes turn_ended_at
      events.emit("agent-thinking", req.params.key);
      res.json({ status: "ended" });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/:key/agent-reply", async (req, res, next) => {
    try {
      const text = String(req.body?.text || "");
      const session = await store.addAgentReply(req.params.key, text);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      events.emit("agent-reply", req.params.key, text);
      logPageEvent("page.agent_reply", session, { chars: text.length });
      // The reply concludes the delivered-feedback "working" state. Without this, a poll that
      // drains feedback and then releases leaves presence stuck on "working" even after the agent
      // answers. Human sends remain available while working because the server queues them for the
      // next poll. See "SSE agent-presence returns to waiting after an agent reply".
      clearFeedbackDelivery(req.params.key, activePolls, deliveredFeedback, events);
      res.json({ status: "sent" });
    } catch (error) {
      next(error);
    }
  });

  // A note a side thread's agent sends to this page's queue. The page's tabs are told at once
  // (`queued-notes` on /events/:key) and the first to claim it puts it in its queue, where the
  // reader sees, edits or removes it before they send. Until a tab claims it the server holds it,
  // so a note sent while no tab is open is there when one opens. Header-less agent callers pass
  // the origin guard; a browser on another origin does not.
  app.post("/api/:key/queued-notes", async (req, res, next) => {
    try {
      const raw = req.body?.prompt;
      const text = typeof raw?.prompt === "string" ? raw.prompt.trim() : "";
      if (!raw || typeof raw !== "object" || Array.isArray(raw) || !text) {
        res.status(400).json({ error: "a queued note needs a prompt with text" });
        return;
      }
      if (Buffer.byteLength(JSON.stringify(raw)) > 64 * 1024) {
        res.status(413).json({ error: "queued note too large" });
        return;
      }
      /** @type {Record<string, string>} */
      const prompt = { uid: "", prompt: text, selector: "", tag: "thread-note", text: "" };
      for (const field of ["text", "thread", "thread_title"]) {
        if (typeof raw[field] === "string") prompt[field] = raw[field].slice(0, 4000);
      }
      const note = await store.pushQueuedNote(req.params.key, prompt);
      if (!note) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      events.emit("queued-notes", req.params.key, await store.pendingPushedNotes(req.params.key));
      res.json({ status: "queued", id: note.id });
    } catch (error) {
      next(error);
    }
  });

  // A tab claims waiting notes: each goes to exactly one tab's queue. Same-origin only, like the
  // queue it feeds.
  app.post("/api/:key/queued-notes/claim", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin claim rejected" });
        return;
      }
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id) => typeof id === "string") : [];
      res.json({ notes: await store.claimPushedNotes(req.params.key, ids) });
    } catch (error) {
      next(error);
    }
  });

  // The reader's queued, unsent notes (src/queue-store.js): the tab writes the whole list with the
  // revision it last saw, and a stale write gets 409 with the stored list to merge into (syncQueue in
  // src/chrome-client.js). Same-origin only: the notes are the reader's own words. A browser sends
  // no Origin on a same-origin GET, so the read passes on its Referer: a Referrer-Policy of
  // no-referrer on the chrome page would stop every tab reading the queue.
  app.get("/api/:key/queue", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin queue read rejected" });
        return;
      }
      if (!(await store.findByKey(req.params.key))) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      res.json(await store.queueStore.read(req.params.key));
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/:key/queue", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin queue write rejected" });
        return;
      }
      const raw = req.body?.items;
      const items = Array.isArray(raw) && raw.length <= MAX_QUEUED_NOTES ? raw.map(cleanQueuedNote) : null;
      const base = req.body?.base_revision;
      if (!items || items.includes(null) || !Number.isInteger(base) || base < 0) {
        res.status(400).json({
          error: `a queue write needs items (at most ${MAX_QUEUED_NOTES} notes, each an object) and an integer base_revision`,
        });
        return;
      }
      if (Buffer.byteLength(JSON.stringify(items)) > MAX_QUEUED_NOTE_BYTES) {
        res.status(413).json({ error: "queued notes too large" });
        return;
      }
      if (!(await store.findByKey(req.params.key))) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const result = await store.queueStore.put(req.params.key, items, base);
      if (result.ok === false) {
        res.status(409).json({ status: "stale", items: result.items, revision: result.revision });
        return;
      }
      events.emit("queue-changed", req.params.key, result.revision);
      res.json({ status: "saved", revision: result.revision });
    } catch (error) {
      next(error);
    }
  });

  // Message threads: an agent's quick question is a message, not a report, so it needs no page
  // of its own. The thread is still a session - the same chat, poll, presence and footer every
  // thread has - backed by a small placeholder file the server writes under its state directory.
  // `{ page, title?, text }` starts one on a page; `{ thread, text }` adds to one. Header-less CLI
  // callers pass the origin guard; a browser on another origin does not.
  app.post("/api/conversations", async (req, res, next) => {
    try {
      const text = String(req.body?.text || "").trim();
      if (!text) {
        res.status(400).json({ error: "a message needs text" });
        return;
      }
      let threadKey = typeof req.body?.thread === "string" ? req.body.thread.trim() : "";
      if (threadKey) {
        threadKey = resolvePageRef(await store.listSessions(), threadKey);
      } else {
        const pageKey = resolvePageRef(await store.listSessions(), String(req.body?.page || ""));
        const title =
          String(req.body?.title || "")
            .trim()
            .slice(0, 120) || text.slice(0, 80);
        const dir = path.join(stateRoot, "conversations");
        const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(3).toString("hex")}.html`;
        checkLink(buildGraph(await readLinkRecords(linksPath)), "thread-of", sessionKey(path.join(dir, name)), pageKey);
        await mkdir(dir, { recursive: true });
        await writeFile(
          path.join(dir, name),
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>` +
            `<body><main><h1>${escapeHtml(title)}</h1><p>A message thread. The conversation is the thread; ` +
            `this page is only its placeholder.</p></main></body></html>\n`,
        );
        const file = await canonicalFile(path.join(dir, name));
        threadKey = sessionKey(file);
        const sessionUrl = `http://${hostForUrl(linkHostName)}:${publicPort}/session/${threadKey}`;
        const session = await store.upsertSession(file, sessionUrl);
        logPageEvent("page.opened", session, { via: "message", new: true });
        await recordLink({ type: "thread-of", from: threadKey, to: pageKey });
      }
      const session = await store.addAgentReply(threadKey, text);
      if (!session) {
        res.status(404).json({ error: "no such thread" });
        return;
      }
      events.emit("agent-reply", threadKey, text);
      logPageEvent("page.agent_reply", session, { chars: text.length });
      clearFeedbackDelivery(threadKey, activePolls, deliveredFeedback, events);
      res.json({ key: threadKey, file: session.file, url: `/session/${threadKey}` });
    } catch (error) {
      if (error instanceof LinkError) {
        res.status(linkErrorStatus(error)).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  // One thread's conversation, for the footer's chat window: the chat itself plus enough to label
  // it. Chat text is the reviewer's and the agent's words, so it is origin-guarded.
  app.get("/api/:key/conversation", async (req, res, next) => {
    try {
      const session = await store.findByKey(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      res.json({
        key: session.key,
        title: (await readPageTitle(session.file)).title,
        status: session.status,
        state: derivePageState(session, Date.now()),
        presence: computePresence(session.key, activePolls, deliveredFeedback),
        chat: (session.chat || []).map((entry) => ({
          role: entry.role,
          text: entry.text,
          at: entry.at || null,
          ...(Array.isArray(entry.attachments) && entry.attachments.length
            ? { attachments: entry.attachments.map((a) => ({ id: String(a?.id || ""), name: String(a?.name || "") })) }
            : {}),
        })),
        turn_ended_at: session.turn_ended_at || null,
      });
    } catch (error) {
      next(error);
    }
  });

  // Static export: inline the artifact's local assets into one portable HTML file the user can
  // open from disk or host anywhere, with no dependency on this server. Remote CDN/font URLs are
  // left as references for the browser to load, so the export needs network to render those.
  app.get("/api/:key/export", async (req, res, next) => {
    try {
      const session = await store.findByKey(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const source = await readFile(session.file, "utf8");
      const root = path.dirname(session.file);
      const { html, warnings } = await buildSelfContainedHtml(source, {
        baseDir: root,
        confineDir: root,
        resolveAbsolute: resolveDesignAssetPath,
      });
      const { unresolved, notices } = splitExportWarnings(warnings);
      // Although this response downloads in normal chrome usage, an escaped artifact popup can
      // navigate to it directly. Preserve the artifact's opaque-origin boundary if the browser
      // renders the exported HTML instead of saving it.
      res.setHeader("content-security-policy", ARTIFACT_CONTENT_SECURITY_POLICY);
      res.setHeader("content-disposition", exportContentDisposition(session.file));
      res.setHeader("x-review-surface-export-warning-count", String(unresolved.length));
      res.setHeader("x-review-surface-export-notice-count", String(notices.length));
      res.type("html").send(html);
    } catch (error) {
      next(error);
    }
  });

  // Hosted share: build the local-inlined artifact and publish it to ht-ml.app, a third-party
  // hosting service not part of Review Surface, returning the share URL. Publishing sends the artifact
  // to ht-ml.app's servers. Remote CDN/font references are left intact for the viewer's browser
  // to load.
  // Publishing creates a public third-party page unless a password is supplied, so this is gated
  // behind a same-origin check - a cross-origin page must not be able to drive a publish via the
  // loopback server.
  app.post("/api/:key/share", async (req, res, next) => {
    // Remote share is retired, not broken: artifacts never leave the machine
    // via a third-party host (security decision, 2026-08-23). 410 with a plain
    // reason instead of the 502 an unhandled publish throw would produce.
    res.status(410).json({ error: "remote share disabled: artifacts are served locally only" });
    return;
    // eslint-disable-next-line no-unreachable
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin share request rejected" });
        return;
      }
      const session = await store.findByKey(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const body = req.body || {};
      const source = await readFile(session.file, "utf8");
      const root = path.dirname(session.file);
      const { html, warnings } = await buildSelfContainedHtml(source, {
        baseDir: root,
        confineDir: root,
        resolveAbsolute: resolveDesignAssetPath,
      });
      let site;
      try {
        site = await publishToHtmlApp(html, { password: optionalBodyString(body.password) });
      } catch (error) {
        res.status(502).json({ error: error instanceof Error ? error.message : String(error) });
        return;
      }
      const { unresolved, notices } = splitExportWarnings(warnings);
      res.json({
        ...site,
        ...(warnings.length ? { warnings: exportWarningSummaries(warnings) } : {}),
        ...(unresolved.length ? { unresolved_local_assets: exportWarningSummaries(unresolved) } : {}),
        ...(notices.length ? { notices: exportWarningSummaries(notices) } : {}),
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/end", async (req, res, next) => {
    try {
      const file = await canonicalFile(req.body.file);
      const key = sessionKey(file);
      const session = await store.endSession(key, "agent");
      clearFeedbackDelivery(key, activePolls, deliveredFeedback, events);
      events.emit("ended", key, session?.ended_by);
      logPageEvent("page.ended", session, { by: session?.ended_by });
      unwatchSession(session?.key);
      res.json({ status: "ended" });
      await shutdownIfNoLiveSessions();
    } catch (error) {
      next(error);
    }
  });

  // Cross-surface links. An agent authoring an artifact knows the other
  // artifact's FILE path and never its session key, so it writes a plain
  // relative href - which, inside a page served at /session/<key>, resolves to
  // nothing. This route is the link target that works: hand it a path, get the
  // running session for it, opening or resuming one when needed. Trust
  // boundary is the same as POST /api/sessions (this server already serves
  // arbitrary local files by design); a user-ended session stays ended, so a
  // link click cannot revive a surface the human deliberately closed.
  app.get("/open", async (req, res, next) => {
    try {
      const raw = typeof req.query.file === "string" ? req.query.file : "";
      // The chrome asks for JSON when a link inside an artifact names another page: it navigates
      // itself to the answer instead of following a redirect a proxy might follow on its behalf.
      const wantsJson = req.accepts(["html", "json"]) === "json";
      if (!raw) {
        if (wantsJson) res.status(400).json({ error: "the link names no file." });
        else res.status(400).send("Usage: /open?file=<absolute path to an artifact>");
        return;
      }
      let file;
      try {
        file = await canonicalFile(raw);
      } catch {
        if (wantsJson) res.status(404).json({ error: "that file does not exist." });
        else res.status(404).send(`No such artifact: ${raw}`);
        return;
      }
      const key = sessionKey(file);
      const existing = await store.findByKey(key);
      if (!existing || existing.status !== "ended") {
        const sessionUrl = `http://${hostForUrl(linkHostName)}:${publicPort}/session/${key}`;
        const session = await store.upsertSession(file, sessionUrl);
        await watchSession(session, watchers, events, logEvent, reloadDebounceMs);
        logEvent?.(`session opened via link key=${key} file=${file}`);
        logPageEvent("page.opened", session, { via: "link", new: !existing });
      }
      if (wantsJson) res.json({ key, url: `/session/${key}` });
      else res.redirect(302, `/session/${key}`);
    } catch (error) {
      next(error);
    }
  });

  // A host page's stable address: its session is made on first visit (a placeholder file under
  // the state directory stands in for it, like a message thread's), then this redirects to it, so
  // the host can link "/host/fleet" without knowing a session key.
  app.get("/host/:id", async (req, res, next) => {
    try {
      const page = hostPages.find((candidate) => candidate.id === req.params.id);
      if (!page) {
        res.status(404).send("No such host page");
        return;
      }
      await mkdir(hostPagesDir, { recursive: true });
      const placeholder = path.join(hostPagesDir, `${page.id}.html`);
      // Written once: the session watches this file, and rewriting it on every visit would tell
      // every open frame on the host page that it changed and must reload.
      await writeFile(
        placeholder,
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(page.title)}</title></head>` +
          `<body><p>Host page placeholder for ${escapeHtml(page.url)}.</p></body></html>\n`,
        { flag: "wx" },
      ).catch((error) => {
        if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EEXIST") throw error;
      });
      const file = await canonicalFile(placeholder);
      const key = sessionKey(file);
      const existing = await store.findByKey(key);
      if (!existing || existing.status === "ended") {
        const sessionUrl = `http://${hostForUrl(linkHostName)}:${publicPort}/session/${key}`;
        await store.upsertSession(file, sessionUrl, { delivery: "push" });
      }
      res.redirect(302, `/session/${key}`);
    } catch (error) {
      next(error);
    }
  });

  app.get("/session/:key", async (req, res, next) => {
    try {
      const chromeLoad = await store.issueReviewerHandoff(req.params.key);
      if (!chromeLoad) {
        res.status(404).send("Session not found");
        return;
      }
      const session = chromeLoad.session;
      await watchSession(session, watchers, events, logEvent, reloadDebounceMs);
      const artifactHtml = await readFile(session.file, "utf8").catch(() => "");
      const { faviconTag, title } = extractArtifactHead(artifactHtml);
      const newerPage = await newerPageFor(session.key);
      // By default nothing legitimately frames the review chrome - it is the
      // top-level page, and shares/exports ship standalone HTML rather than
      // embedding it. Refusing to be framed denies an attacker page both a
      // window handle to this chrome and a clickjacking surface over Send.
      // Scoped to this route: /artifact/* is framed by this page and
      // /whiteboard-frame is framed by that artifact document, whose sandbox
      // gives it an opaque origin no frame-ancestors expression can name.
      //
      // An operator can name exactly one additional origin (a local host app
      // that embeds the review). Then CSP carries the whole policy and
      // X-Frame-Options is omitted: XFO has no single-origin form in modern
      // browsers (ALLOW-FROM is dead), and a DENY beside a permissive
      // frame-ancestors would be contradictory - CSP wins where both exist,
      // but only browsers that implement CSP would agree.
      //
      // A thread page shown in its parent page's thread window (`?embed=thread`) is framed by this
      // same server's chrome, so that load alone also admits 'self'. Artifacts cannot use it: they
      // run sandboxed with an opaque origin, which 'self' never matches.
      const embedded = req.query?.embed === "thread";
      if (frameAncestorOrigin) {
        res.setHeader("content-security-policy", `frame-ancestors 'self' ${frameAncestorOrigin}`);
      } else if (embedded) {
        res.setHeader("x-frame-options", "SAMEORIGIN");
        res.setHeader("content-security-policy", "frame-ancestors 'self'");
      } else {
        res.setHeader("x-frame-options", "DENY");
        res.setHeader("content-security-policy", "frame-ancestors 'none'");
      }
      const [client, css] = await Promise.all([chromeAsset(chromeClientUrl), chromeAsset(chromeCssUrl)]);
      await sendText(
        req,
        res,
        "html",
        createChromeHtml(session, {
          layoutGateEnabled: shouldEnableLayoutGate(req.query || {}) && !hostPageOf(session),
          faviconTag,
          title: title ? `${title} · Review Surface` : "Review Surface",
          artifactRevision: chromeLoad.artifact_revision,
          artifactLoadToken: chromeLoad.artifact_load_token,
          artifactLoadSequence: chromeLoad.artifact_load_sequence,
          chromeLoadToken: chromeLoad.chrome_load_token,
          attachmentMaxBytes: attachmentConfig.maxBytes,
          attachmentMaxCount: attachmentConfig.maxPerPrompt,
          reloadState: reloadState(session.key),
          embedded,
          newerPage,
          threadAgents: annotationActions,
          hostPage: hostPageOf(session),
          messageFeed,
          hostTheme: await readHostTheme(),
          menuHide,
          menuDisable,
          assetVersions: { client: client.version, css: css.version },
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  app.get("/artifact/:key", (req, res) => {
    res.redirect(`/artifact/${req.params.key}/index.html`);
  });

  app.post("/api/:key/chrome-loads/begin", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin chrome handoff rejected" });
        return;
      }
      const handoff = await store.issueReviewerHandoff(req.params.key);
      if (!handoff) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      res.json({
        chrome_load_token: handoff.chrome_load_token,
        artifact_revision: handoff.artifact_revision,
        artifact_load_token: handoff.artifact_load_token,
        artifact_load_sequence: handoff.artifact_load_sequence,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/:key/artifact-loads/begin", async (req, res, next) => {
    try {
      const result = await store.beginArtifactLoad(req.params.key, {
        requestId: req.body?.request_id,
        requestSequence: req.body?.request_sequence,
        handoffToken: req.body?.chrome_load_token,
      });
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      if (result.stale) {
        res.status(409).json({ status: result.stale });
        return;
      }
      res.json({ artifact_revision: result.artifact_revision, artifact_load_token: result.artifact_load_token });
    } catch (error) {
      next(error);
    }
  });

  app.get(/^\/artifact\/([^/]+)\/index\.html$/, async (req, res, next) => {
    try {
      res.setHeader("content-security-policy", ARTIFACT_CONTENT_SECURITY_POLICY);
      const key = req.params[0];
      const token = String(req.query.artifact_load_token || "");
      const revision = req.query.artifact_revision;
      const beforeRead = await store.verifyArtifactLoad(key, token, revision);
      if (!beforeRead) {
        res.status(404).send("Session not found");
        return;
      }
      if (!beforeRead.valid) {
        res
          .status(409)
          .type("html")
          .send(
            "<!doctype html><title>Artifact load expired</title><p>This artifact load is no longer current. Reload Review Surface to continue.</p>",
          );
        return;
      }
      const html = await readFile(beforeRead.session.file, "utf8");
      const verified = await store.verifyArtifactLoad(key, token, revision);
      if (!verified?.valid) {
        res
          .status(409)
          .type("html")
          .send(
            "<!doctype html><title>Artifact load expired</title><p>This artifact load is no longer current. Reload Review Surface to continue.</p>",
          );
        return;
      }
      await sendText(
        req,
        res,
        "html",
        injectReviewSurfaceSdk(html, key, verified.artifact_revision, verified.artifact_load_token),
      );
    } catch (error) {
      next(error);
    }
  });

  app.get(/^\/artifact\/([^/]+)\/(.+)$/, async (req, res, next) => {
    try {
      res.setHeader("content-security-policy", ARTIFACT_CONTENT_SECURITY_POLICY);
      const key = req.params[0];
      const assetPath = req.params[1];
      const session = await store.findByKey(key);
      if (!session) {
        res.status(404).send("Session not found");
        return;
      }
      const root = path.dirname(session.file);
      const file = await resolveArtifactAsset(root, assetPath);
      if (!file) {
        res.status(403).send("Forbidden");
        return;
      }
      res.sendFile(file, { dotfiles: "allow" });
    } catch (error) {
      next(error);
    }
  });

  // The link write path: one typed link between two known pages, checked against the graph's rules.
  app.post("/api/links", async (req, res, next) => {
    try {
      const { type, from, to } = req.body || {};
      const result = await recordLink({ type: String(type || ""), from: String(from || ""), to: String(to || "") });
      res.json(result);
    } catch (error) {
      if (error instanceof LinkError) {
        res.status(linkErrorStatus(error)).json({ status: "refused", error: error.message });
        return;
      }
      next(error);
    }
  });

  // Read-only page query and raw search for host apps. Both list artifact paths, so both are
  // origin-guarded like /api/events.
  app.get("/api/pages", async (req, res, next) => {
    try {
      const query = (name) => (typeof req.query[name] === "string" ? req.query[name] : undefined);
      const options = parsePageQuery({
        under: query("under"),
        depth: query("depth"),
        state: query("state"),
        text: query("text"),
        replaced: query("replaced"),
      });
      res.json({ pages: queryPages(await pageGraphInputs(), options) });
    } catch (error) {
      if (error instanceof LinkError) {
        res.status(linkErrorStatus(error)).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.get("/api/search", async (req, res, next) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q : "";
      const kindParam = typeof req.query.kind === "string" ? req.query.kind : "";
      const kinds = kindParam ? kindParam.split(",").filter((kind) => SEARCH_KINDS.includes(kind)) : undefined;
      res.json({ hits: searchEverything(await loadSearchSources(await pageGraphInputs()), q, { kinds }) });
    } catch (error) {
      next(error);
    }
  });

  // The event log, pushed. One stream for every session, so a host app attaches once and relays
  // what it wants. A subscriber resumes with the standard `Last-Event-ID` header (EventSource sends
  // it on reconnect) or `?after=<cursor>`; `?after=0` replays the whole log. The server stays up
  // once started, so the stream only closes on an upgrade or `review-surface stop`; the durable
  // log means a relay that reconnects to the replacement misses nothing.
  app.get("/api/events", async (req, res) => {
    const raw = req.get("last-event-id") ?? (typeof req.query.after === "string" ? req.query.after : "");
    const after = /^\d+$/.test(raw) ? Number(raw) : null;
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write(": review-surface events\n\n");
    let closed = false;
    let unsubscribe = () => {};
    req.on("close", () => {
      closed = true;
      unsubscribe();
    });
    const send = (event, cursor) => {
      if (!closed) res.write(`id: ${cursor}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    unsubscribe = await eventLog.subscribe(send, { after });
    if (closed) unsubscribe();
  });

  app.get("/events/:key", async (req, res, next) => {
    let cleanup = () => {};
    try {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      sseClients.set(res, String(req.params.key || ""));
      refreshIdleTimer();
      const sendReload = (key) => {
        if (key === req.params.key) {
          res.write(`event: reload\ndata: ${JSON.stringify(reloadState(key))}\n\n`);
        }
      };
      const sendAgentReply = (key, text) => {
        if (key === req.params.key) {
          res.write(`event: agent-reply\ndata: ${JSON.stringify({ text })}\n\n`);
        }
      };
      // A push-delivery session has no poller by design: its host collects sends on its own
      // clock. "Waiting" there means nothing is wrong, so the chrome is told "push" instead.
      let pushDelivery = false;
      const displayPresence = (state) => (state === "waiting" && pushDelivery ? "push" : state);
      const sendPresence = (key, state) => {
        if (key === req.params.key) {
          res.write(`event: agent-presence\ndata: ${JSON.stringify({ state: displayPresence(state) })}\n\n`);
        }
      };
      // Warning-inbox state lives on the server, so every attached chrome - including one that
      // just reconnected after a browser refresh - converges on the same list.
      const sendLayoutWarnings = (key, warnings) => {
        if (key === req.params.key) {
          res.write(`event: layout-warnings\ndata: ${JSON.stringify({ warnings })}\n\n`);
        }
      };
      // A session end (`review-surface end` or the browser's own End/Send & End) must reach every
      // attached chrome, not just a poll waiter - otherwise a tab left open keeps accepting Sends
      // nobody will ever poll (#171).
      const sendEnded = (key, endedBy) => {
        if (key === req.params.key) {
          res.write(`event: ended\ndata: ${JSON.stringify({ ended_by: endedBy || null })}\n\n`);
        }
      };
      // Listeners must be registered BEFORE the read below: an end that lands during that await
      // would otherwise fire "ended" while nothing here is listening yet, and this connection
      // would never learn the session ended (#171).
      // A chrome opens its thread-list stream only once a thread exists, so the link that makes
      // one is announced on every page's own stream - the footer lists threads from every page.
      // `here` says whether it was linked to this page, which is when the chrome pops it up.
      const sendThreadLinked = (records) => {
        const linked = records.filter((record) => record.type === "thread-of");
        if (linked.length > 0) {
          const here = linked.some((record) => record.to === req.params.key);
          res.write(`event: thread-linked\ndata: ${JSON.stringify({ here })}\n\n`);
        }
      };
      const sendQueuedNotes = (key, notes) => {
        if (key === req.params.key) res.write(`event: queued-notes\ndata: ${JSON.stringify({ notes })}\n\n`);
      };
      events.on("queued-notes", sendQueuedNotes);
      // Another tab or device changed this page's queued notes: this tab fetches and merges them.
      const sendQueueChanged = (key, revision) => {
        if (key === req.params.key) res.write(`event: queue-changed\ndata: ${JSON.stringify({ revision })}\n\n`);
      };
      events.on("queue-changed", sendQueueChanged);
      events.on("reload", sendReload);
      // The agent is thinking on this page: the chat window shows it. Bodiless; it refetches.
      const sendThinking = (key) => {
        if (key === req.params.key) res.write(`event: agent-thinking\ndata: {}\n\n`);
      };
      events.on("agent-thinking", sendThinking);
      events.on("links", sendThreadLinked);
      events.on("agent-reply", sendAgentReply);
      events.on("agent-presence", sendPresence);
      events.on("layout-warnings", sendLayoutWarnings);
      events.on("ended", sendEnded);
      let cleanedUp = false;
      cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        req.off("close", cleanup);
        sseClients.delete(res);
        events.off("queued-notes", sendQueuedNotes);
        events.off("queue-changed", sendQueueChanged);
        events.off("reload", sendReload);
        events.off("agent-thinking", sendThinking);
        events.off("links", sendThreadLinked);
        events.off("agent-reply", sendAgentReply);
        events.off("agent-presence", sendPresence);
        events.off("layout-warnings", sendLayoutWarnings);
        events.off("ended", sendEnded);
        refreshIdleTimer();
      };
      req.once("close", cleanup);
      const session = await store.findByKey(req.params.key);
      if (req.destroyed || res.writableEnded) {
        cleanup();
        return;
      }
      pushDelivery = session?.delivery === "push";
      res.write(`event: reload-count\ndata: ${JSON.stringify(reloadState(req.params.key))}\n\n`);
      res.write(`event: chat-sync\ndata: ${JSON.stringify({ chat: session?.chat || [] })}\n\n`);
      if (session?.pushed_notes?.length) {
        res.write(`event: queued-notes\ndata: ${JSON.stringify({ notes: session.pushed_notes })}\n\n`);
      }
      res.write(
        `event: agent-presence\ndata: ${JSON.stringify({ state: displayPresence(computePresence(req.params.key, activePolls, deliveredFeedback)) })}\n\n`,
      );
      // A connection that attaches (or reconnects) to a session already ended - including one
      // that misses the live "ended" event entirely by connecting after it fired - still needs to
      // learn that on its own; `markSessionEnded()` is idempotent, so a duplicate is harmless.
      if (session?.status === "ended") sendEnded(req.params.key, session.ended_by);
    } catch (error) {
      cleanup();
      next(error);
    }
  });

  app.get("/chrome-client.js", async (req, res, next) => {
    try {
      await sendChromeAsset(req, res, chromeClientUrl, "application/javascript");
    } catch (error) {
      next(error);
    }
  });

  app.get("/chrome.css", async (req, res, next) => {
    try {
      await sendChromeAsset(req, res, chromeCssUrl, "text/css");
    } catch (error) {
      next(error);
    }
  });

  // The chrome page declares its icon inline; this is the browser's fallback for pages on this
  // origin that declare none, such as a host app's wrapper that frames the chrome.
  app.get("/favicon.ico", (req, res) => {
    res.type("image/svg+xml").set("Cache-Control", "no-cache").send(HOLOLOOP_FAVICON_SVG);
  });

  // The loading ring the chrome shows while a page loads. A file, so it carries its own styles and
  // other Hololoop apps can use the same one.
  app.get("/hololoop-ring.svg", (req, res) => {
    res.type("image/svg+xml").set("Cache-Control", "no-cache").send(HOLOLOOP_RING_SVG);
  });

  app.get("/design/:asset", async (req, res, next) => {
    try {
      const asset = designAssetUrls[req.params.asset];
      if (!asset) {
        res.status(404).send("Not found");
        return;
      }
      await sendText(req, res, asset.type, await readDesignAsset(asset));
    } catch (error) {
      next(error);
    }
  });

  app.get("/sdk.js", async (req, res, next) => {
    try {
      const verified = await store.verifyArtifactLoad(
        String(req.query.key || ""),
        req.query.artifact_load_token,
        req.query.artifact_revision,
      );
      if (!verified) {
        res.status(404).send("Session not found");
        return;
      }
      if (!verified.valid) {
        res.status(409).json({ status: "stale" });
        return;
      }
      await sendText(
        req,
        res,
        "application/javascript",
        createSdkJs(String(req.query.key || ""), verified.artifact_revision, verified.artifact_load_token, {
          maxAttachmentCount: attachmentConfig.maxPerPrompt,
          maxAttachmentBytes: attachmentConfig.maxBytes,
          annotationActions,
          hostThemeCss: await readHostTheme(),
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  // The whiteboard frame page. Hosted by the chrome in a dedicated sandboxed
  // iframe (allow-scripts allow-popups, no allow-same-origin) so untrusted
  // Mermaid text renders - and the Excalidraw editor runs - inside an opaque
  // origin, matching the artifact iframe's trust posture. The chrome passes
  // the diagram source and saved scene over postMessage after the frame
  // reports ready.
  app.get("/whiteboard-frame", (req, res) => {
    res.setHeader("cache-control", "no-store");
    // The frame's channel token is minted for one session, so the caller must
    // name it. Both call sites (the chrome overlay and the artifact SDK's
    // inline embed) know their own key; a request without one could only
    // produce a token that authenticates nothing, so reject it outright.
    const sessionKey = String(req.query.key || "");
    if (!isValidWhiteboardKey(sessionKey)) {
      res.status(400).type("text/plain").send("Missing session key");
      return;
    }
    res.type("html").send(createWhiteboardFrameHtml(createWhiteboardChannelToken(whiteboardChannelSecret, sessionKey)));
  });

  // Whiteboard bundle, stylesheet, and vendored Excalidraw fonts. The frame
  // runs in an opaque origin, and font fetches from an opaque origin are
  // CORS-gated, so this static, public-content route must answer with
  // Access-Control-Allow-Origin: * or every canvas font falls back.
  app.get(/^\/whiteboard-assets\/(.+)$/, async (req, res, next) => {
    try {
      const file = await resolveArtifactAsset(whiteboardAssetsDir, req.params[0]);
      if (!file) {
        res.status(403).send("Forbidden");
        return;
      }
      if (!existsSync(file)) {
        res
          .status(404)
          .send(existsSync(whiteboardAssetsDir) ? "Not found" : "Whiteboard bundle missing - run `pnpm run build`");
        return;
      }
      res.setHeader("access-control-allow-origin", "*");
      // Revalidate on every use (304 via Last-Modified/ETag): the bundle URL
      // is unversioned, and a memory-cached stale bundle after an upgrade or
      // local rebuild is far worse than cheap loopback revalidations.
      res.setHeader("cache-control", "no-cache");
      // Traversal is already rejected by resolveArtifactAsset; "allow" keeps
      // dot components in the assets dir's own absolute path (e.g. a checkout
      // under a dot-directory) from 403ing every asset.
      res.sendFile(file, { dotfiles: "allow" });
    } catch (error) {
      next(error);
    }
  });

  // Mermaid sources for a session's artifact, extracted from the HTML on disk
  // in document order so `index` matches the browser's `.mermaid` element
  // order. The hash feeds whiteboard staleness detection.
  app.get("/api/:key/mermaid-sources", async (req, res, next) => {
    try {
      const session = await store.findByKey(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const html = await readFile(session.file, "utf8").catch(() => "");
      const sources = extractMermaidSources(html).map(({ index, source }) => ({
        index,
        source,
        hash: mermaidSourceHash(source),
      }));
      res.json({ sources });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/:key/whiteboard/:index", async (req, res, next) => {
    try {
      const session = await store.findByKey(req.params.key);
      if (!session || !isValidDiagramIndex(req.params.index)) {
        res.status(404).json({ error: "whiteboard not found" });
        return;
      }
      const whiteboard = await loadWhiteboard(whiteboardStateRoot, req.params.key, Number(req.params.index));
      res.json({ whiteboard });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/:key/whiteboard-channel", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin whiteboard channel request rejected" });
        return;
      }
      const session = await store.findByKey(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      if (!isValidWhiteboardChannelToken(req.body?.token, whiteboardChannelSecret, req.params.key)) {
        res.status(403).json({ error: "invalid whiteboard channel" });
        return;
      }
      res.json({ status: "authenticated" });
    } catch (error) {
      next(error);
    }
  });

  // Writing to the local state directory is a state-changing action, so both
  // whiteboard write routes are same-origin guarded like /share - a hostile
  // cross-origin page must not be able to fill the state dir through the
  // loopback server.
  app.put("/api/:key/whiteboard/:index", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin whiteboard write rejected" });
        return;
      }
      const session = await store.findByKey(req.params.key);
      if (!session || !isValidWhiteboardKey(req.params.key) || !isValidDiagramIndex(req.params.index)) {
        res.status(404).json({ error: "whiteboard not found" });
        return;
      }
      const body = req.body || {};
      await saveWhiteboard(whiteboardStateRoot, req.params.key, Number(req.params.index), {
        sourceHash: String(body.source_hash || body.sourceHash || ""),
        textMetricsVersion: Number(body.text_metrics_version || body.textMetricsVersion) || 0,
        scene: body.scene ?? null,
        baseline: body.baseline ?? null,
      });
      res.json({ status: "saved" });
    } catch (error) {
      next(error);
    }
  });

  // Publish the agent-facing feedback files (.excalidraw scene + PNG preview)
  // for a diagram, returning their absolute paths for the queued prompt's
  // target. Files stay on this machine; the prompt carries only the paths.
  app.post("/api/:key/whiteboard/:index/feedback-files", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin whiteboard write rejected" });
        return;
      }
      const session = await store.findByKey(req.params.key);
      if (!session || !isValidWhiteboardKey(req.params.key) || !isValidDiagramIndex(req.params.index)) {
        res.status(404).json({ error: "whiteboard not found" });
        return;
      }
      const body = req.body || {};
      const { scenePath, previewPath } = await writeWhiteboardFeedbackFiles(
        whiteboardStateRoot,
        req.params.key,
        Number(req.params.index),
        { scene: body.scene ?? null, pngDataUrl: String(body.pngDataUrl || body.png_data_url || "") },
      );
      res.json({ scene_path: scenePath, preview_path: previewPath });
    } catch (error) {
      next(error);
    }
  });

  // Annotation image attachments. Upload writes raw bytes to the state dir and
  // returns server-vetted metadata (content-hash id + absolute path); the prompt
  // later references the id and the server re-resolves it (see queuePrompts).
  // Upload and delete write/remove local files, so they are same-origin guarded
  // like the whiteboard writes - a hostile cross-origin page must not drive them.
  app.post("/api/:key/attachments", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin attachment upload rejected" });
        return;
      }
      if (!isValidAttachmentKey(req.params.key) || !(await store.findByKey(req.params.key))) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      // Read the raw stream ourselves, draining past the cap to end-of-body before
      // responding. That guarantees the browser receives the 413 for an over-cap
      // upload instead of a mid-stream connection reset (only the same-origin chrome
      // can reach this route, so draining a rejected body is bounded and trusted).
      const { tooLarge, buffer } = await readAttachmentUploadBody(req, attachmentConfig.maxBytes);
      if (tooLarge) {
        res.status(413).json({ error: `attachment exceeds the ${attachmentConfig.maxBytes} byte limit` });
        return;
      }
      // Finalize under the lifecycle lock so the dedup mtime refresh (B3), the dims
      // sidecar write, AND the disk-cap admission (reference snapshot + reclaim +
      // write) are one atomic critical section. Admission is a HARD cap: a new object
      // that can't fit after reclaiming unreferenced files is refused with 507, so
      // concurrent pages can never push committed storage past `maxDiskBytes` via
      // queued references (the sweep alone never evicts referenced files). The
      // eviction grace keeps a just-uploaded ready card off the reclaim list so it
      // survives until the user sends it.
      const attachment = await store.runExclusive(async () => {
        const referenced = await store.referencedAttachmentIds();
        return writeAttachment(attachmentStateRoot, req.params.key, buffer, {
          // a file other than an image keeps its name (and, through it, its kind)
          name: decodeAttachmentName(req.get("x-attachment-name")),
          maxBytes: attachmentConfig.maxBytes,
          maxDiskBytes: attachmentConfig.maxDiskBytes,
          maxObjects: attachmentConfig.maxObjects,
          ttlMs: attachmentConfig.ttlMs,
          referenced,
          evictionGraceMs: attachmentConfig.evictionGraceMs,
        });
      });
      res.json({ status: "stored", attachment });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/:key/attachments/:id", async (req, res, next) => {
    try {
      // D6: a render is one stat + one streamed read. `statAttachmentForServe`
      // confirms existence and derives the mime from the validated id extension
      // WITHOUT re-parsing the image to recover dimensions the route never uses.
      const serve = await statAttachmentForServe(attachmentStateRoot, req.params.key, req.params.id);
      if (!serve) {
        res.status(404).json({ error: "attachment not found" });
        return;
      }
      res.setHeader("cache-control", "private, max-age=300");
      res.setHeader("x-content-type-options", "nosniff");
      if (!serve.image) {
        // Any file other than the three image formats is only ever downloaded, never shown
        // on this origin: an HTML or SVG file served inline here could run as the page.
        res.setHeader("content-security-policy", "sandbox");
        res.attachment(serve.name || req.params.id);
        res.type("application/octet-stream");
      } else {
        res.type(serve.mime);
      }
      res.sendFile(serve.file, { dotfiles: "allow" });
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/:key/attachments/:id", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin attachment delete rejected" });
        return;
      }
      // Reference-counted delete under the lifecycle lock: a content-addressed file
      // shared by an already-queued prompt (the same image attached twice, deduped
      // to one id) must survive a chip removal, or the queued prompt's thumbnail and
      // path break. `referencedAttachmentIds` also covers attachments delivered
      // within the read grace, so a poll's images are not deletable out from under
      // the agent. The chrome never drives this route (see chrome-client's note on
      // the removed eager delete); it remains a same-origin-guarded server API.
      const status = await store.runExclusive(async () => {
        const referenced = await store.referencedAttachmentIds();
        if (referenced.has(`${req.params.key}/${req.params.id}`)) return "referenced";
        return (await removeAttachment(attachmentStateRoot, req.params.key, req.params.id)) ? "removed" : "absent";
      });
      res.json({ status });
    } catch (error) {
      next(error);
    }
  });

  app.use((error, req, res, _next) => {
    // Body-parser errors carry a meaningful HTTP status (413 payload-too-large,
    // 400 malformed JSON); surface it instead of flattening everything to 500.
    const status = Number(error?.statusCode || error?.status) || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : String(error) });
  });

  const httpServer = await new Promise((resolve, reject) => {
    const s = app.listen(port, host, () => {
      if (s.address()) resolve(s);
    });
    s.once("error", reject);
  });
  publicPort = httpServer.address().port;

  let shuttingDown = false;
  function shutdown(reloadKey = "", reason = "") {
    if (shuttingDown) return;
    shuttingDown = true;
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (attachmentSweepTimer) {
      clearInterval(attachmentSweepTimer);
      attachmentSweepTimer = null;
    }
    // Only the chrome whose artifact is being reopened is reloaded: the replacement server
    // adopts that session via state.json once it binds, and the caller named it. Every other
    // open review page is told why this server went away and left alone - a forced reload of a
    // page the user is reading or writing in is exactly what this avoids.
    // Both events carry the same reason: the reloaded page can end up showing a line from it too,
    // and two pages describing one shutdown differently is how a false claim gets in.
    const shutdownData = JSON.stringify({ reason });
    for (const [res, clientKey] of sseClients) {
      try {
        if (reloadKey && clientKey === reloadKey) {
          res.write(`event: chrome-reload\ndata: ${shutdownData}\n\n`);
        } else {
          res.write(`event: chrome-outdated\ndata: ${shutdownData}\n\n`);
        }
        res.end();
      } catch {
        // best effort
      }
    }
    sseClients.clear();
    for (const w of watchers.values()) {
      w.close().catch(() => {});
    }
    watchers.clear();
    httpServer.close(() => shutdownResolve());
    // Force-close keep-alive sockets so SSE / long-polls don't keep us alive.
    if (typeof httpServer.closeAllConnections === "function") {
      httpServer.closeAllConnections();
    }
  }

  // Idle self-shutdown: the timer only runs while nothing is connected. Any live SSE chrome or
  // active long-poll cancels it; losing the last connection (re)arms it.
  let idleTimer = null;
  function refreshIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (shuttingDown || idleTimeoutMs == null) return;
    if (sseClients.size > 0 || activePolls.size > 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!shuttingDown && sseClients.size === 0 && activePolls.size === 0) {
        logEvent?.(`idle for ${idleTimeoutMs}ms with no connections, shutting down`);
        shutdown();
      }
    }, idleTimeoutMs);
    idleTimer.unref?.();
  }

  // Only for a server that opted into self-shutdown: when the final open session ends with
  // nothing connected, there is nothing left to serve, so step down immediately rather than
  // waiting out the idle timeout. If a browser chrome or
  // poll is still attached (e.g. the user is about to reopen), leave the server up and let the
  // idle timer reap it once those connections drop. Best-effort: never let a read failure
  // block the end response.
  async function shutdownIfNoLiveSessions() {
    if (idleTimeoutMs == null || sseClients.size > 0 || activePolls.size > 0) return;
    try {
      const sessions = await store.listSessions();
      if (sessions.every((session) => session.status === "ended")) {
        logEvent?.("last open session ended with no live connections, shutting down");
        setImmediate(shutdown);
      }
    } catch {
      // ignore - the idle timer remains as a backstop
    }
  }

  // A queued repair batch is outstanding until a diagnostic pass re-checks it. While it is, the
  // agent's related saves coalesce into one artifact refresh for that group.
  async function syncOutstandingRepairs(key) {
    try {
      if (await store.hasOutstandingLayoutRepairs(key)) {
        outstandingRepairBatches.add(key);
      } else {
        outstandingRepairBatches.delete(key);
      }
    } catch {
      // Best effort - the normal debounce still applies.
    }
  }

  function reloadDebounceMs(key) {
    return outstandingRepairBatches.has(key) ? BATCH_RELOAD_DEBOUNCE_MS : RELOAD_DEBOUNCE_MS;
  }

  // Reference-aware attachment cleanup: reap files that are both past their TTL
  // and unreferenced, plus the optional disk-cap backstop. Runs once at startup
  // and then on a fixed interval; skipped entirely when neither a TTL nor a disk
  // cap is configured. Never touches attachments referenced by pending prompts.
  const attachmentSweepEnabled = attachmentConfig.ttlMs != null || attachmentConfig.maxDiskBytes != null;
  let attachmentSweepTimer = null;
  async function sweepAttachmentsNow() {
    try {
      // The reference snapshot AND the enumerate/delete run as one critical section
      // so a reference acquired mid-sweep (a concurrent upload finalize or /prompts
      // resolve) can never point at a file this sweep is about to remove (D5).
      const result = await store.runExclusive(async () => {
        const referenced = await store.referencedAttachmentIds();
        return sweepAttachments(attachmentStateRoot, {
          ttlMs: attachmentConfig.ttlMs,
          maxDiskBytes: attachmentConfig.maxDiskBytes,
          maxObjects: attachmentConfig.maxObjects,
          referenced,
          evictionGraceMs: attachmentConfig.evictionGraceMs,
        });
      });
      if (result.deleted > 0) {
        logEvent?.(`attachment sweep removed ${result.deleted} file(s), freed ${result.freedBytes} bytes`);
      }
    } catch (error) {
      logEvent?.(`attachment sweep failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (attachmentSweepEnabled) {
    sweepAttachmentsNow();
    attachmentSweepTimer = setInterval(() => {
      sweepAttachmentsNow();
    }, ATTACHMENT_SWEEP_INTERVAL_MS);
    attachmentSweepTimer.unref?.();
  }

  // Arm the idle timer for a server that is spawned but never opens a session.
  refreshIdleTimer();

  return {
    port: httpServer.address().port,
    close: async () => {
      shutdown();
      await done;
    },
    done,
  };
}

async function readDesignAsset(asset) {
  try {
    return await readFile(asset.packaged, "utf8");
  } catch (error) {
    if (error && error.code !== "ENOENT") throw error;
    return readFile(asset.source, "utf8");
  }
}

// Map a legacy root-absolute `/design/<asset>` reference to the packaged design file on disk
// (falling back to the node_modules source for source runs) so an export can inline it instead
// of pointing back at this server's `/design` route.
export function resolveDesignAssetPath(refPath) {
  const match = /^\/design\/([^/?#]+)(?:[?#].*)?$/.exec(refPath);
  if (!match) return null;
  const asset = designAssetUrls[match[1]];
  if (!asset) return null;
  const packaged = fileURLToPath(asset.packaged);
  if (existsSync(packaged)) return packaged;
  const source = fileURLToPath(asset.source);
  return existsSync(source) ? source : null;
}

export function exportContentDisposition(file) {
  const filename = exportFileName(file);
  return `attachment; filename="${sanitizeDispositionFilename(filename)}"; filename*=UTF-8''${encodeRfc5987Value(filename)}`;
}

function sanitizeDispositionFilename(filename) {
  const fallback = Array.from(String(filename || ""), (char) => {
    const codePoint = char.codePointAt(0) || 0;
    if (codePoint < 0x20 || codePoint > 0x7e || char === '"' || char === "\\") return "_";
    return char;
  }).join("");
  return fallback || "artifact.export.html";
}

function encodeRfc5987Value(value) {
  return encodeURIComponent(String(value)).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

// Wildcard bind addresses ("all interfaces") are not connectable hostnames, so
// they never belong in the Host allowlist - and "0.0.0.0" as a Host is a known
// loopback-reach trick, so it must stay rejected. Both the bare ("::") and
// bracketed ("[::]") IPv6 wildcard forms are excluded.
const WILDCARD_BIND_HOSTS = new Set(["0.0.0.0", "::", "[::]"]);

// The set of Host header hostnames this server answers to: loopback names plus
// the resolved bind and link host and any explicit REVIEW_SURFACE_ALLOWED_HOSTS
// extras, minus wildcard binds and the "*" sentinel. Lowercased for
// case-insensitive comparison against the incoming Host.
export function buildAllowedHostnames({ host, linkHost: linkHostName, allowedHosts = [] }) {
  return new Set(
    [LOOPBACK_HOST, IPV6_LOOPBACK_HOST, "localhost", host, linkHostName, ...allowedHosts]
      .map((value) =>
        String(value || "")
          .trim()
          .toLowerCase(),
      )
      .filter((value) => value && value !== "*" && !WILDCARD_BIND_HOSTS.has(value)),
  );
}

// A lone "*" in REVIEW_SURFACE_ALLOWED_HOSTS is an explicit opt-out of the Host
// allowlist, for operators who front the server with their own auth/proxy.
export function allowsAllHosts(allowedHosts = []) {
  return allowedHosts.some((value) => String(value).trim() === "*");
}

function parseHostAuthority(value) {
  const raw = String(value).trim();
  if (!raw || /[@/\\?#\s]/.test(raw)) return null;

  let hostname;
  let port;
  let bracketed = false;
  if (raw.startsWith("[")) {
    const match = /^\[([0-9A-Fa-f:.]+)\](?::(\d+))?$/.exec(raw);
    if (!match || isIP(match[1]) !== 6) return null;
    [, hostname, port = ""] = match;
    bracketed = true;
  } else {
    const match = /^([A-Za-z0-9._-]+)(?::(\d+))?$/.exec(raw);
    if (!match) return null;
    [, hostname, port = ""] = match;
  }
  if (port && Number(port) > 65535) return null;

  hostname = hostname.toLowerCase();
  const authority = `${bracketed ? `[${hostname}]` : hostname}${port ? `:${port}` : ""}`;
  try {
    const parsed = new URL(`http://${authority}`);
    if (!parsed.origin || parsed.origin === "null") return null;
  } catch {
    return null;
  }
  return { hostname, port, authority };
}

// The single origin an operator may allow to frame the review chrome, e.g. a thin local
// host app that embeds a session. Strict by construction: an http/https scheme, one host
// (loopback literal or hostname), an optional port, and nothing else - no credentials, no
// path, no query, no fragment, no wildcard, no scheme-less or list value. Returns the
// browser's origin serialization (default ports dropped) or null when the value cannot be
// an origin; the caller refuses to start on null rather than silently denying framing.
export function parseFrameAncestorOrigin(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.search || url.hash) return null;
  if (url.pathname !== "" && url.pathname !== "/") return null;
  // Hold the authority to the same shape the Host allowlist enforces, so an origin that
  // could never be a Host header this server answers to is rejected here too.
  if (!parseHostAuthority(url.host)) return null;
  return url.origin;
}

// Extract the hostname (without port) from a Host header value, honoring
// bracketed IPv6 literals ("[::1]:4387"). Returns null for a malformed authority.
export function hostnameFromHostHeader(value) {
  return parseHostAuthority(value)?.hostname ?? null;
}

// DNS-rebinding defense: a loopback-bound server answers only to its own known
// hostnames. A rebound browser carries the attacker's domain in Host and is
// rejected. Host is mandatory in HTTP/1.1 and every browser sends it, so a
// missing or blank value is never a legitimate client - reject it rather than
// fail open.
export function isAllowedHostHeader(hostHeader, allowedHostnames) {
  if (hostHeader === undefined || hostHeader === null) return false;
  const authority = parseHostAuthority(hostHeader);
  return authority !== null && allowedHostnames.has(authority.hostname);
}

// Validate a request's effective host for DNS-rebinding protection. The Host
// header is required and must be allowlisted. When an X-Forwarded-Host is present
// - a reverse proxy in front of the loopback server - its outermost (last) value
// must ALSO be allowlisted, so a proxy works once its public hostname is added to
// REVIEW_SURFACE_ALLOWED_HOSTS. This is an AND check: a client-spoofed forwarded host
// can only narrow access (Host is still checked), never widen it into a bypass. A
// blank forwarded host is treated as absent, matching how proxies omit it.
/**
 * @param {{ host?: string|undefined|null, forwardedHost?: string|undefined|null }} headers
 * @param {Set<string>} allowedHostnames
 */
export function isAllowedRequestHost({ host, forwardedHost }, allowedHostnames) {
  if (!isAllowedHostHeader(host, allowedHostnames)) return false;
  const forwarded = forwardedHost === undefined || forwardedHost === null ? "" : String(forwardedHost).trim();
  if (forwarded === "") return true;
  return isAllowedHostHeader(forwarded.split(",").pop(), allowedHostnames);
}

function hasPresentOriginOrReferer(req) {
  return Boolean(req.get("origin") || req.get("referer"));
}

// Bounds on the queued notes one page keeps (src/queue-store.js): 200 notes of ordinary length with
// their attachment refs fit well inside them.
const MAX_QUEUED_NOTES = 200;
const MAX_QUEUED_NOTE_BYTES = 256 * 1024;

// Guard state-changing, outward-facing routes (publishing to a third-party host) against CSRF: a
// browser attaches an Origin/Referer that must match this server's own origin. The global
// mutating-route middleware reuses this helper so forwarded Host/Proto stay in lockstep; that
// middleware is lenient (absent headers pass) while per-route callers still reject header-less
// requests.
function isSameOriginRequest(req, allowedHostnames, allowAnyHostname = false) {
  const host = parseHostAuthority(req.headers.host);
  if (!host) return false;

  let protocol = req.protocol;
  let authority = host;
  const forwardedHost = String(req.get("x-forwarded-host") || "")
    .split(",")
    .pop()
    .trim();
  if (forwardedHost) {
    const forwardedAuthority = parseHostAuthority(forwardedHost);
    if (
      !forwardedAuthority ||
      (!allowAnyHostname &&
        (!allowedHostnames.has(host.hostname) || !allowedHostnames.has(forwardedAuthority.hostname)))
    )
      return false;
    protocol = String(req.get("x-forwarded-proto") || req.protocol)
      .split(",")
      .pop()
      .trim()
      .toLowerCase();
    if (protocol !== "http" && protocol !== "https") return false;
    authority = forwardedAuthority;
  }
  const expectedOrigin = normalizeOrigin(`${protocol}://${authority.authority}`);
  if (!expectedOrigin) return false;
  const origin = req.get("origin");
  if (origin) {
    return normalizeOrigin(origin) === expectedOrigin;
  }
  const referer = req.get("referer");
  return Boolean(referer) && normalizeOrigin(referer) === expectedOrigin;
}

function normalizeOrigin(value) {
  try {
    return new URL(value).origin;
  } catch {
    return "";
  }
}

function optionalBodyString(value) {
  const trimmed = String(value ?? "").trim();
  return trimmed || undefined;
}

// Confines an asset request lexically first, then - like export-bundle.js's guardedRead -
// resolves the real (symlink-followed) path and refuses anything that escapes the artifact
// directory, so a symlink placed beside the artifact can't make this route serve an outside
// file (e.g. ~/.ssh/id_rsa).
export async function resolveArtifactAsset(root, assetPath) {
  const file = path.resolve(root, assetPath);
  const relative = path.relative(root, file);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }
  let real;
  try {
    real = await realpath(file);
  } catch (error) {
    // Nonexistent path (e.g. an asset that hasn't been built yet): nothing to read, so the
    // lexical confinement above is enough - the caller's existsSync/sendFile handles the 404.
    // Every other realpath failure fails closed, like guardedRead.
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      return file;
    }
    throw error;
  }
  let realRoot;
  try {
    realRoot = await realpath(root);
  } catch {
    realRoot = path.resolve(root);
  }
  const relativeReal = path.relative(realRoot, real);
  if (relativeReal === ".." || relativeReal.startsWith(`..${path.sep}`) || path.isAbsolute(relativeReal)) {
    return null;
  }
  // Hand back the resolved path, not the requested one: a real path contains no symlinks, so
  // sendFile re-opening it cannot be redirected by a link swapped in after this check.
  return real;
}

/**
 * @param {(key: string) => number} reloadDebounceMs
 */
async function watchSession(session, watchers, events, logEvent, reloadDebounceMs = () => RELOAD_DEBOUNCE_MS) {
  if (watchers.has(session.key)) {
    return;
  }
  const target = await resolveWatchTarget(session);
  if (watchers.has(session.key)) {
    return;
  }
  logEvent?.(`watch session=${session.key} scope=${target.scope} path=${target.path}`);
  const watcher = chokidar.watch(target.path, target.options);
  let timer = null;
  watcher.on("all", (event, file) => {
    logEvent?.(`watch event=${event} session=${session.key} file=${file ?? ""}`);
    clearTimeout(timer);
    timer = setTimeout(() => events.emit("reload", session.key), reloadDebounceMs(session.key));
  });
  watcher.on("error", (error) => {
    const message = error instanceof Error ? error.message : String(error);
    logEvent?.(`watch error session=${session.key} message=${message}`);
  });
  watchers.set(session.key, watcher);
}

// Watching the artifact's parent directory recursively can stall the event loop when the
// artifact lives in a large tree (e.g. ~/Downloads). Default to watching only the artifact
// itself; an artifact opts back into directory-wide live reload via either a
// `data-review-surface-live-reload-root` attribute on its root element or
// `<meta name="review-surface-live-reload" content="root">`.
export async function resolveWatchTarget(session) {
  const baseOptions = {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 50 },
  };
  try {
    const html = await readFile(session.file, "utf8");
    if (hasLiveReloadRootOptIn(html)) {
      return {
        path: path.dirname(session.file),
        scope: "directory",
        options: {
          ...baseOptions,
          ignored: /(^|[/\\])(\.git|node_modules|dist|build|\.review-surface)([/\\]|$)/,
        },
      };
    }
  } catch {
    // Fall through to file-only watching when the artifact can't be read.
  }
  return { path: session.file, scope: "file", options: baseOptions };
}

export function hasLiveReloadRootOptIn(html) {
  if (typeof html !== "string") return false;
  const searchableHtml = html.replace(/<!--[\s\S]*?-->/g, "");
  if (/<html\b[^>]*\sdata-review-surface-live-reload-root(?:[\s=>/]|$)[^>]*>/i.test(searchableHtml)) return true;
  return /<meta\b(?=[^>]*name=["']review-surface-live-reload["'])(?=[^>]*content=["']root["'])[^>]*>/i.test(
    searchableHtml,
  );
}

function setPollActive(key, activePolls, deliveredFeedback, events, active) {
  const previousPresence = computePresence(key, activePolls, deliveredFeedback);
  const count = activePolls.get(key) || 0;
  const nextCount = active ? count + 1 : Math.max(0, count - 1);
  if (nextCount === count) return;
  if (nextCount === 0) {
    activePolls.delete(key);
  } else {
    activePolls.set(key, nextCount);
    deliveredFeedback.delete(key);
  }
  const nextPresence = computePresence(key, activePolls, deliveredFeedback);
  if (nextPresence !== previousPresence) events.emit("agent-presence", key, nextPresence);
}

function markFeedbackDelivered(key, activePolls, deliveredFeedback, events) {
  const previousPresence = computePresence(key, activePolls, deliveredFeedback);
  deliveredFeedback.set(key, Date.now());
  const nextPresence = computePresence(key, activePolls, deliveredFeedback);
  if (nextPresence !== previousPresence) {
    events.emit("agent-presence", key, nextPresence);
  }
}

function clearFeedbackDelivery(key, activePolls, deliveredFeedback, events) {
  const previousPresence = computePresence(key, activePolls, deliveredFeedback);
  deliveredFeedback.delete(key);
  const nextPresence = computePresence(key, activePolls, deliveredFeedback);
  if (nextPresence !== previousPresence) {
    events.emit("agent-presence", key, nextPresence);
  }
}

//: How long a delivered batch may claim "working" with nothing else to go on.
//: Clearing on the page rewrite covers the normal case; this covers the turn
//: that dies, or finishes without writing anything, and would otherwise leave
//: the marker set until the server restarts. Matched to the runner's own
//: two-hour ceiling on a turn: past that, no honest agent is still on it.
export const WORKING_MARKER_TTL_MS = 2 * 60 * 60 * 1000;

export function computePresence(key, activePolls, deliveredFeedback, env = process.env, now = Date.now()) {
  if (activePolls.has(key)) return "listening";
  if (deliveredFeedback.has(key)) {
    // A Map carries when delivery happened; a bare Set (what this used to be)
    // cannot tell a batch handed over a minute ago from one handed over on
    // Friday, so every marker looked equally current.
    const at = typeof deliveredFeedback.get === "function" ? deliveredFeedback.get(key) : 0;
    if (!at || now - at < WORKING_MARKER_TTL_MS) return "working";
  }
  // Tick-consumer deployments (a pipeline daemon reading the feedback outbox
  // on its own clock) have no long poll attached between sends, but feedback
  // IS being collected — "not listening" would tell the driver a lie.
  if (env.REVIEW_SURFACE_TICK_CONSUMER) return "listening";
  return "waiting";
}

function chromeIcon(paths, size = 16, strokeWidth = 1.7) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

// The report toggle's bug, drawn again small at the start of report mode's strip.
const BUG_ICON_PATHS =
  '<rect x="6.5" y="6.5" width="11" height="15" rx="5.5"/><path d="M12 11v10.5M9 6.8l-1.5-3M15 6.8l1.5-3M6.5 12H3M6.5 16.5H3.5M17.5 12H21M17.5 16.5h3"/>';

const chromeIcons = {
  bell: chromeIcon(
    '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    16,
  ),
  bug: chromeIcon(BUG_ICON_PATHS, 18),
  bugSmall: chromeIcon(BUG_ICON_PATHS, 14),
  chat: chromeIcon('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>', 13),
  // the two bubbles the page's thread markers wear (artifact-sdk.js THREAD_MARKER_ICON)
  threads: chromeIcon(
    '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
    14,
    2,
  ),
  annotate: chromeIcon('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>', 16),
  fullscreen: chromeIcon(
    '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
    14,
  ),
  info: chromeIcon(
    '<circle cx="12" cy="12" r="10"/><line x1="12" y1="11" x2="12" y2="16"/><line x1="12" y1="7.5" x2="12" y2="7.5"/>',
    14,
  ),
  minimize: chromeIcon('<line x1="5" y1="12" x2="19" y2="12"/>', 14),
  // a thread window that stays open through a click outside (round 46)
  pin: chromeIcon(
    '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
    14,
  ),
  external: chromeIcon(
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    14,
  ),
  more: chromeIcon(
    '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  ),
  file: chromeIcon(
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
    13,
  ),
  copy: chromeIcon(
    '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    12,
  ),
  check: chromeIcon('<polyline points="20 6 9 17 4 12"/>', 12),
  refresh: chromeIcon(
    '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>',
    15,
  ),
  camera: chromeIcon(
    '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>',
    15,
  ),
  download: chromeIcon(
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
    15,
  ),
  globe: chromeIcon(
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14.5 14.5 0 0 1 0 18a14.5 14.5 0 0 1 0-18z"/>',
    15,
  ),
  exit: chromeIcon(
    '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
    15,
  ),
  warning: chromeIcon(
    '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    16,
  ),
  reveal: chromeIcon('<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/>', 13),
  dismiss: chromeIcon('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', 13),
  // The mobile conversation sheet's only chevron: CSS rotates it when the sheet is open.
  chevronUp: chromeIcon('<polyline points="6 15 12 9 18 15"/>', 18, 2),
};

// Display the path with the home directory shortened to "~", split so the directory part can
// ellipsize in the menu while the file name itself always stays visible.
export function displayPathParts(file, home = homedir()) {
  const normalizedFile = file.replaceAll("\\", "/");
  const normalizedHome = home.replaceAll("\\", "/");
  const display =
    normalizedHome && normalizedFile.startsWith(`${normalizedHome}/`)
      ? `~/${normalizedFile.slice(normalizedHome.length + 1)}`
      : normalizedFile;
  const tailStart = display.lastIndexOf("/") + 1;
  return { head: display.slice(0, tailStart), tail: display.slice(tailStart) };
}

export function shouldEnableLayoutGate(query = {}) {
  const noGate = query["no-gate"] ?? query.noGate ?? query.no_gate;
  if (isTruthyFlag(noGate)) return false;

  const gate = query.gate ?? query.layoutGate ?? query.layout_gate;
  if (isFalseyFlag(gate)) return false;

  return true;
}

function shouldDisableLayoutGateOpen(body = {}) {
  const noGate = body["no-gate"] ?? body.noGate ?? body.no_gate;
  if (isTruthyFlag(noGate)) return true;

  const gate = body.gate ?? body.layoutGate ?? body.layout_gate;
  return isFalseyFlag(gate);
}

function appendNoGateParam(url) {
  const parsed = new URL(url);
  parsed.searchParams.set("no-gate", "1");
  return parsed.toString();
}

function isTruthyFlag(value) {
  const normalized = normalizeFlagValue(value);
  return normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on";
}

function isFalseyFlag(value) {
  const normalized = normalizeFlagValue(value);
  return normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off";
}

function normalizeFlagValue(value) {
  if (Array.isArray(value)) return normalizeFlagValue(value[0]);
  return value === undefined || value === null ? "" : String(value).trim().toLowerCase();
}

// The Hololoop ring mark, copied from hololoop-site's public/favicon.svg. It
// recolors with the viewer's system theme: deep amber on light, neon amber on
// dark. Base64 keeps the `#` colors from ending the data URI as a fragment.
const HOLOLOOP_FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <style>
    circle { fill: none; stroke: #b4530f; stroke-width: 2.8; }
    @media (prefers-color-scheme: dark) {
      circle { stroke: #f0a02a; }
    }
  </style>
  <circle cx="16" cy="16" r="12.6"/>
  <circle cx="16" cy="16" r="6" stroke-opacity="0.55"/>
</svg>`;

// The marker tells CHROME_THEME_FAVICON_JS this is our icon to recolor; an artifact's own icon
// carries none and is left alone.
const LAVISH_DEFAULT_FAVICON = `<link rel="icon" data-review-surface-theme-icon href="data:image/svg+xml;base64,${Buffer.from(HOLOLOOP_FAVICON_SVG).toString("base64")}">`;

// The tab icon in the host theme's accent, the way Cadre's fleet app does it (cadre-runner
// web/src/ui/favicon.ts, followThemeFavicon). A favicon is a separate image that cannot read the
// page's CSS, so the mark is redrawn from the root element's --accent whenever the theme could
// have changed: the root's style, class or data-theme; a stylesheet added, removed, re-pointed or
// rewritten in the head; one finishing loading (capture, since load does not bubble); or the
// system light/dark setting. It recolors only while the host theme's style block is on the page:
// chrome.css always defines a built-in --accent, so without that block (or with no --accent) the
// static icon above stays. Inline and before chrome-client.js so it needs nothing else on the
// page to work.
export const CHROME_THEME_FAVICON_JS = `(function(){
var link=document.querySelector("link[rel~=icon][data-review-surface-theme-icon]");
if(!link)return;
var last=null;
function draw(){
if(!document.getElementById("review-surface-host-theme"))return;
var accent=getComputedStyle(document.documentElement).getPropertyValue("--accent").trim().replace(/['"<>&]/g,"");
if(!accent||accent===last)return;
last=accent;
link.href="data:image/svg+xml,"+encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32' fill='none' stroke='"+accent+"' stroke-width='2.8'><circle cx='16' cy='16' r='12.6'/><circle cx='16' cy='16' r='6' stroke-opacity='0.55'/></svg>");
}
draw();
var watch=new MutationObserver(draw);
watch.observe(document.documentElement,{attributes:true,attributeFilter:["style","class","data-theme"]});
watch.observe(document.head,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:["href","media","disabled"]});
document.addEventListener("load",draw,true);
if(typeof matchMedia==="function"){var m=matchMedia("(prefers-color-scheme: dark)");if(m&&m.addEventListener)m.addEventListener("change",draw);}
})();`;

function readTagAttr(tag, name) {
  // Tokenize real attributes rather than searching for the bare name anywhere in
  // the tag: a `\b`-anchored name matches attribute-name suffixes (e.g. `href`
  // inside `data-href`) and names that appear inside another attribute's quoted
  // value (e.g. `href=` inside a `title="... href=x"`), both of which would make
  // us adopt the wrong href. Walking whole `name="value"` pairs consumes each
  // value as one unit, so only genuine attribute names are matched.
  const attrRe = /([a-z][\w:-]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  const target = name.toLowerCase();
  let match;
  while ((match = attrRe.exec(tag)) !== null) {
    if (match[1].toLowerCase() === target) {
      return (match[3] ?? match[4] ?? match[5] ?? "").trim();
    }
  }
  return "";
}

// Pull a tab favicon + title out of the artifact's own <head>. Review Surface renders the
// artifact in a sandboxed iframe, so the artifact's own <link rel="icon"> and
// <title> never reach the browser tab; surfacing them here makes a wall of Review Surface
// tabs identifiable. Falls back to the Review Surface default favicon. Only data: and
// absolute (http/https/protocol-relative) icon hrefs are adopted verbatim;
// artifact-relative hrefs would not resolve against the chrome page, so they fall
// back to the default.
export function extractArtifactHead(html) {
  const head = String(html || "").slice(0, 10000);
  let faviconTag = LAVISH_DEFAULT_FAVICON;
  const linkTags = head.match(/<link\b(?:"[^"]*"|'[^']*'|[^"'>])*>/gi) || [];
  const iconTag = linkTags.find((tag) => /(^|\s)icon(\s|$)/i.test(readTagAttr(tag, "rel")));
  const iconHref = iconTag ? readTagAttr(iconTag, "href") : "";
  if (iconHref && /^(data:|https?:|\/\/)/i.test(iconHref)) {
    const safeHref = iconHref.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    faviconTag = `<link rel="icon" href="${safeHref}">`;
  }
  let title = "";
  const titleMatch = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) title = titleMatch[1].replace(/\s+/g, " ").trim();
  return { faviconTag, title };
}

// The chrome page ships with the layout-gate overlay already covering the artifact area, and
// only `chrome-client.js` ever takes it down - the "Show anyway" button's handler is wired by
// that same script. So when the script never runs (the shared server shut down between serving
// this page and serving the script, which is exactly what a version-driven restart does), the
// page is stuck on a spinner with nothing to click and no way back. This inline failsafe is
// armed before the script tag, so it survives even a request that hangs instead of erroring,
// and `chrome-client.js` cancels it once it has run to completion.
export const CHROME_BOOT_FAILSAFE_MS = 15000;
// The failsafe's button is the only control on a page whose client script is dead, so its own
// probe is bounded too: a port that accepts and never answers must not disable it for good.
const CHROME_BOOT_FAILSAFE_PROBE_TIMEOUT_MS = 4000;
const CHROME_BOOT_FAILSAFE_JS = `(function(){
var t=setTimeout(fail,${CHROME_BOOT_FAILSAFE_MS});
var o,h,c,a;
window.__reviewSurfaceCancelChromeBootFailsafe=function(){clearTimeout(t);};
window.__reviewSurfaceChromeBootFailed=function(){clearTimeout(t);fail();};
function fail(){
if(window.__reviewSurfaceChromeReady)return;
o=document.getElementById("layoutGateOverlay");
h=document.getElementById("layoutGateTitle");
c=document.getElementById("layoutGateCopy");
a=document.getElementById("layoutGateAction");
if(h)h.textContent="Review Surface could not finish loading.";
if(c)c.textContent="The Review Surface editor script did not load. The server usually restarted while this page was opening. Check and reload to reconnect.";
if(a){a.textContent="Check and reload";a.disabled=false;a.onclick=check;}
if(o){o.dataset.state="failure";o.hidden=false;}
if(document.body)document.body.classList.add("layout-gate-active");
}
function check(){
if(a)a.disabled=true;
var ctl=new AbortController();
var pt=setTimeout(function(){ctl.abort();},${CHROME_BOOT_FAILSAFE_PROBE_TIMEOUT_MS});
fetch("/health",{cache:"no-store",signal:ctl.signal}).then(function(r){return r&&r.ok?"running":"not-running";},function(){return ctl.signal.aborted?"no-answer":"not-running";}).then(function(outcome){
clearTimeout(pt);
if(outcome==="running"){location.reload();return;}
if(a)a.disabled=false;
if(c)c.textContent=outcome==="no-answer"?"Review Surface did not answer the check, so this page cannot tell whether it is running. Try again in a moment.":"Review Surface is still not running. Start it again with your agent, then use Check and reload.";
});
}
})();`;

export function createChromeHtml(
  session,
  {
    layoutGateEnabled = true,
    faviconTag = LAVISH_DEFAULT_FAVICON,
    title = "Review Surface",
    artifactRevision = 0,
    artifactLoadToken = "",
    artifactLoadSequence = 0,
    chromeLoadToken = "",
    attachmentMaxBytes = 0,
    attachmentMaxCount = 0,
    attachmentAcceptedMime = ACCEPTED_IMAGE_MIME,
    reloadState = null,
    embedded = false,
    newerPage = null,
    threadAgents = [],
    hostPage = null,
    messageFeed = "",
    hostTheme = "",
    assetVersions = { client: "", css: "" },
    menuHide = new Set(),
    menuDisable = new Set(),
  } = {},
) {
  // a menu item the host hides is not drawn at all; the chrome finds it missing and skips it
  // and one it disables stays in the menu, greyed out, saying why
  const shown = (/** @type {string} */ name, /** @type {string} */ html) =>
    menuHide.has(name)
      ? ""
      : menuDisable.has(name)
        ? html
            .replace(/^(<button\b[^>]*?)\s+title="[^"]*"/, "$1")
            .replace(/^<button /, '<button aria-disabled="true" title="This feature is under revision" ')
        : html;
  const versioned = (file, version) => (version ? `${file}?v=${encodeURIComponent(version)}` : file);
  // Inline, after chrome.css, so it wins; `</style` is the one sequence that could end it early.
  const hostThemeTag = hostTheme
    ? `\n<style id="review-surface-host-theme">${String(hostTheme).replace(/<\/style/gi, "<\\/style")}</style>`
    : "";
  const newerPageHref = newerPage ? `/session/${encodeURIComponent(newerPage.key)}` : "";
  const newerPageLink = newerPage
    ? `<a class="newer-page-link" href="${escapeHtml(newerPageHref)}">${escapeHtml(newerPage.title || newerPage.key)} <span aria-hidden="true">→</span></a>`
    : "";
  const newerPageBar = newerPage
    ? `<nav class="newer-page-bar" id="newerPageBar" aria-label="Newer page"><span>This is an older page. The newest in this line of work is</span>${newerPageLink}</nav>`
    : "";
  const endedNewerPage = newerPage ? `<p class="ended-newer">Newest page: ${newerPageLink}</p>` : "";
  const acceptedMime = attachmentAcceptedMime.map(String);
  const sessionJson = jsonScript({
    key: session.key,
    file: session.file,
    // A page loaded (or reloaded) after the session already ended has no future SSE `ended`
    // event to wait for - it must start read-only instead of looking live until the user tries
    // to send and gets refused (#171).
    initialEnded: session.status === "ended",
    initialEndedBy: session.ended_by || null,
    // The rewrite count this page was served at, so a tab opened in the background and shown
    // later knows whether it missed a rewrite before its first live stream.
    initialReloadState: reloadState,
    delivery: session.delivery === "push" ? "push" : "poll",
    initialChat: session.chat || [],
    // Bootstrapping the inbox from the server is what makes it survive a browser refresh or a
    // reconnect: the chrome never owns warning state, it only renders it.
    initialLayoutWarnings: serializeLayoutWarnings(session.layout_warnings),
    initialArtifactRevision: artifactRevision,
    initialArtifactLoadToken: artifactLoadToken,
    initialArtifactLoadSequence: artifactLoadSequence,
    chromeLoadToken,
    layoutGateEnabled,
    modeToggleHotkeyKey: MODE_TOGGLE_HOTKEY_KEY,
    attachmentMaxBytes,
    attachmentMaxCount,
    attachmentAcceptedMime: acceptedMime,
    // Shown inside another page's thread window: that page owns the footer.
    embedded,
    // Who can answer a thread started from the footer: the host's declared annotation actions
    // that deliver now (Cadre's Study). The chrome sends `prefix + question` through the same
    // send-now path the annotation card uses; the host decides what that starts.
    // A host page: the host's own live page under this frame, not an agent's artifact.
    hostUrl: hostPage ? hostPage.url : null,
    // Where the host keeps agent messages (see resolveMessageFeed); "" when it keeps none.
    messageFeed,
    threadAgents: normalizeAnnotationActions(threadAgents)
      .filter((action) => action.deliver === "now")
      .map(({ id, label, title, prefix }) => ({ id, label, title, prefix })),
  });
  const { head: pathHead, tail: pathTail } = displayPathParts(session.file);
  const bodyClass =
    (layoutGateEnabled ? "review-surface layout-gate-active" : "review-surface") +
    (embedded ? " embedded-thread" : "") +
    (hostPage ? " host-page" : "");
  // An agent's artifact runs in an opaque-origin sandbox and loads through the token handshake. A
  // host page is the host's own live page: same-origin, so its forms and cookies keep working, and
  // loaded straight from its address. resolveHostPages is what keeps the two from ever mixing.
  const artifactFrame = hostPage
    ? `<iframe id="artifact" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads" allow="fullscreen" src="${escapeHtml(hostPage.url)}" title="${escapeHtml(hostPage.title)}"></iframe>`
    : `<iframe id="artifact" sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads" allow="fullscreen" data-artifact-src="/artifact/${session.key}/index.html"></iframe>`;
  const layoutGateHidden = layoutGateEnabled ? "" : " hidden";
  const modeHotkeyUpper = MODE_TOGGLE_HOTKEY_KEY.toUpperCase();
  const modeToggleHint = `Toggle annotate/explore mode (⌘${modeHotkeyUpper} / Ctrl+${modeHotkeyUpper})`;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="theme-color" content="#0f1115">
<title>${escapeHtml(title)}</title>
${faviconTag}
<link rel="stylesheet" href="${versioned("/chrome.css", assetVersions.css)}">${hostThemeTag}
</head>
<body class="${bodyClass}">
<div class="bar"><div class="brand"><span class="brand-mark">Cadre</span></div><div class="spacer" aria-hidden="true"></div><div class="warnings-wrap" id="warningsWrap" hidden><button class="warnings-button" id="warningsButton" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="warningsDrawer">${chromeIcons.warning}<span class="warnings-count" id="warningsCount">0</span></button><div class="menu warnings-drawer" id="warningsDrawer" role="dialog" aria-labelledby="warningsTitle" aria-describedby="warningsSummary" hidden><div class="warnings-head"><h2 class="warnings-title" id="warningsTitle">Layout issues</h2><p class="warnings-summary" id="warningsSummary"></p></div><div class="warnings-toolbar"><label class="warnings-selectall"><input type="checkbox" id="warningsSelectAll"><span>Select all</span></label><span class="warnings-selected" id="warningsSelected" role="status" aria-live="polite"></span></div><div class="warnings-list" id="warningsList"></div><div class="warnings-foot"><p class="warnings-note">Queueing sends a repair request with your next feedback. An issue is marked resolved only after a newer artifact load and a complete check at the same viewport no longer finds it.</p><button class="button" id="warningsQueueButton" type="button" disabled>Queue selected fixes</button></div></div></div><button class="annotate-toggle report-toggle" id="hostReport" type="button" hidden aria-pressed="false" aria-label="Report">${chromeIcons.bug}</button><button class="more-button host-bell" id="hostBell" type="button" hidden aria-haspopup="menu" aria-expanded="false" aria-label="Notifications" title="Notifications">${chromeIcons.bell}<span class="host-bell-count" id="hostBellCount" hidden></span></button><button class="annotate-toggle" id="annotation" type="button" aria-pressed="true" aria-label="Annotate" title="${escapeHtml(modeToggleHint)}">${chromeIcons.annotate}</button><div class="more-wrap" id="moreWrap"><button class="more-button" id="moreButton" type="button" title="More" aria-haspopup="menu" aria-expanded="false">${chromeIcons.more}</button><div class="menu more-menu" id="moreMenu" hidden><div class="menu-head"><div class="menu-label">Page file location</div><button class="menu-file" id="copyPath" type="button" title="Copy where this page is saved · ${escapeHtml(session.file)}">${chromeIcons.file}<span class="menu-file-text"><span class="path-head">${escapeHtml(pathHead)}</span><span class="path-tail">${escapeHtml(pathTail)}</span></span><span class="copy-hint" id="copyHint"><span class="icon-copy">${chromeIcons.copy}</span><span class="icon-check">${chromeIcons.check}</span><span id="copyHintText">Copy</span></span></button></div><div class="menu-rule"></div><button class="menu-item" id="reloadArtifact" type="button">${chromeIcons.refresh}<span>Reload artifact</span></button><button class="menu-item" id="exportArtifact" type="button">${chromeIcons.download}<span>Download page</span></button>${shown("publish-link", `<button class="menu-item" id="shareArtifact" type="button">${chromeIcons.globe}<span>Publish link</span></button>`)}<div class="menu-rule"></div>${shown("send-page-and-end", `<button class="menu-item danger" id="sendPageAndEnd" type="button" title="Send the page review with This session&#39;s message and files, then end the session">${chromeIcons.exit}<span>Send page and end</span></button>`)}${shown("end-session", `<button class="menu-item danger" id="end" type="button">${chromeIcons.exit}<span>End session</span></button>`)}</div></div></div>
<div class="layout"><div class="frame"><div class="report-banner" id="reportBanner" role="status" hidden>${chromeIcons.bugSmall}<span class="report-banner-text" id="reportBannerText"></span></div>${newerPageBar}${artifactFrame}<div class="chrome-notices" id="chromeNotices"><div class="presence-banner handoff-banner" id="handoffBanner" hidden><span>This review is open in another Review Surface tab.</span><button class="handoff-takeover" id="handoffTakeover" type="button">Take over here</button></div><div class="presence-banner handoff-banner" id="outdatedBanner" hidden><span id="outdatedText">The Review Surface server this page was connected to is no longer running. Reloading will work once it is running again.</span><span class="outdated-actions"><button class="handoff-takeover" id="outdatedReload" type="button">Check and reload</button><button class="handoff-takeover" id="outdatedDismiss" type="button">Dismiss</button></span></div></div></div><div class="panel-scrim" id="panelScrim"></div><aside class="panel" id="panel"><div class="panel-head" id="panelHead"><span class="panel-handle" aria-hidden="true"></span><div class="panel-head-row"><h2>Conversation</h2><span class="panel-summary" id="panelSummary" role="status" aria-live="polite"></span><button class="panel-toggle" id="panelToggle" type="button" aria-expanded="false" aria-controls="panel" aria-label="Show conversation">${chromeIcons.chevronUp}</button></div></div><div class="panel-scroll" id="panelScroll"><div class="chat" id="chatLog"></div><div class="annotation-pills" id="annotationPills"></div></div><div class="composer" id="chatComposer"><div class="presence-banner" id="presenceBanner" hidden>Your agent is not listening. If this persists, ask your agent to poll for updates from Review Surface.</div><textarea id="chatInput" placeholder="Write a message for the agent..."></textarea><div class="chat-attachments" id="chatAttachments"></div><div class="chat-attachment-toolbar"><button class="chat-attach" id="chatAttach" type="button">Attach files</button><input id="chatAttachInput" type="file" multiple hidden><span class="chat-attachment-notice" id="chatAttachmentNotice" role="status"></span></div><div class="send-hint" id="sendHint" hidden>Write a message or annotate an element first.</div><div class="actions" id="sendActions">${shown("send-page-and-end", `<button class="button button-danger" id="sendAndEnd" type="button">${chromeIcons.exit}<span>Send &amp; End</span></button>`)}<button class="button" id="send">Send to Agent</button></div></div></aside></div>
<footer class="threads-footer" id="threadsWrap" hidden><button class="threads-button" id="threadsButton" type="button" title="All threads on this page" aria-haspopup="menu" aria-expanded="false" aria-controls="threadsMenu">${chromeIcons.threads}<span>Threads</span><span class="threads-count" id="threadsCount" hidden>0</span></button><button class="threads-scroll" id="threadsPrev" type="button" aria-label="Earlier tabs" hidden>‹</button><div class="threads-tabs" id="threadsTabs"></div><button class="threads-scroll" id="threadsNext" type="button" aria-label="Later tabs" hidden>›</button><button class="threads-more" id="threadsMore" type="button" hidden>+0</button><div class="footer-home" id="footerHome"><div class="threads-page-tab" id="threadsPageTab"></div><div class="queue-dock" id="queueDock" hidden><button class="queue-open" id="queueOpen" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="queueMenu">Queued <span class="queue-count" id="queueCount">0</span></button><button class="queue-send" id="queueSend" type="button" title="Send everything queued to this page&#39;s agent now">Send</button><div class="menu queue-menu" id="queueMenu" role="menu" aria-label="Queued for this page" hidden><div class="menu-label">Queued for this page&#39;s agent</div><div class="queue-list" id="queueList"></div><div class="queue-menu-actions"><button class="button" id="queueMenuSend" type="button" title="Send everything queued to this page&#39;s agent now">Send</button></div></div></div></div><div class="menu threads-menu" id="threadsMenu" role="menu" aria-label="Threads" hidden><div class="threads-menu-head" id="threadsMenuHead"><span class="threads-menu-title">Threads</span><button class="chat-pop-info-toggle" id="threadsInfo" type="button" aria-expanded="false" aria-controls="threadsInfoText" aria-label="About this chat" title="About this chat">${chromeIcons.info}</button></div><p class="chat-pop-info chat-pop-info-top threads-info" id="threadsInfoText" hidden></p><div class="threads-menu-body"><div class="threads-list" id="threadsList"></div><div class="menu-label" id="threadsOtherLabel" hidden>On other pages</div><div class="threads-list" id="threadsOtherList"></div><div class="menu-label threads-archived-label" id="threadsArchivedLabel" hidden>Archived</div><div class="threads-list threads-archived" id="threadsArchivedList"></div></div><form class="threads-new" id="threadsNew" hidden><div class="menu-label">Start a thread on this page</div><textarea id="threadsNewText" rows="1" placeholder="Explore a side idea or clarify something..."></textarea><div class="chat-attachments threads-new-attachments" id="threadsNewAttachments"></div><div class="threads-new-attach-row"><button class="threads-new-attach" id="threadsNewAttach" type="button"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/></svg><span>Attach files</span></button><input id="threadsNewAttachInput" type="file" multiple hidden><span class="chat-attachment-notice" id="threadsNewAttachmentNotice" role="status"></span></div><div class="chat-pop-tip"><span>Forks from this session · does not edit the page</span></div><div class="threads-new-agents" id="threadsNewAgents"></div></form><div class="menu-rule"></div><button class="menu-item" id="threadsNotify" type="button" hidden>${chromeIcons.bell}<span>Notify me of replies while I am in another tab</span></button></div></footer>
<div class="chat-pop" id="chatPop" role="dialog" aria-modal="false" aria-labelledby="chatPopTitle" hidden><div class="chat-pop-head" id="chatPopHead"><button class="chat-pop-back" id="chatPopBack" type="button" hidden>‹ Threads</button><span class="chat-pop-title" id="chatPopTitle"></span><span class="thread-presence" id="chatPopPresence" role="status" aria-live="polite"></span><button class="thread-action" id="chatPopFull" type="button" aria-label="Full screen" aria-pressed="false">${chromeIcons.fullscreen}</button><button class="thread-action" id="chatPopPin" type="button" aria-label="Pin: keep this window open when clicking outside it" aria-pressed="false" title="Pin: keep this window open when clicking outside it">${chromeIcons.pin}</button><button class="thread-action" id="chatPopClose" type="button" aria-label="Minimize">${chromeIcons.minimize}</button></div><button class="chat-pop-info-toggle chat-pop-info-float" id="chatPopInfo" type="button" aria-expanded="false" aria-controls="chatPopInfoText" aria-label="About this chat" title="About this chat">${chromeIcons.info}</button><p class="chat-pop-info chat-pop-info-top" id="chatPopInfoText" hidden></p><button class="chat-pop-info-link" id="chatPopExpand" type="button" hidden>Open the thread with its page</button><div class="chat-pop-log" id="chatPopLog" role="log" aria-live="polite"></div><div class="chat-pop-more-wrap"><button class="chat-pop-info-toggle chat-pop-more" id="chatPopMore" type="button" aria-label="More below: go to the end" title="More below" hidden><svg width="10" height="6" viewBox="0 0 10 6" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 1l4 4 4-4"/></svg></button></div><form class="chat-pop-compose" id="chatPopForm"><textarea id="chatPopInput" rows="1" placeholder="Message this thread..."></textarea><div class="chat-attachments chat-pop-attachments" id="chatPopAttachments"></div><div class="chat-attachment-toolbar chat-pop-attach-bar" id="chatPopAttachBar"><button class="chat-attach chat-pop-attach-text" id="chatPopAttach" type="button">Attach files</button><input id="chatPopAttachInput" type="file" multiple hidden><span class="chat-attachment-notice" id="chatPopAttachmentNotice" role="status"></span></div><div class="chat-pop-actions"><span class="chat-pop-hint" id="chatPopHint" role="status"></span><button class="button" type="submit" id="chatPopSend">Send</button></div></form></div>
<div class="thread-modal" id="threadModal" role="dialog" aria-modal="false" aria-labelledby="threadModalTitle" hidden><div class="thread-scrim" id="threadScrim"></div><div class="thread-window"><div class="thread-head"><h2 class="thread-title" id="threadModalTitle"></h2><span class="thread-presence" id="threadModalPresence" role="status" aria-live="polite"></span><a class="thread-action" id="threadOpenTab" href="#" target="_blank" rel="noopener" title="Open in its own tab">${chromeIcons.external}</a><button class="thread-action" id="threadMinimize" type="button" title="Minimize - it keeps running, and its tab in the footer tells you when it answers" aria-label="Minimize thread">${chromeIcons.minimize}</button></div><div class="thread-frames" id="threadFrames"></div></div></div>
<div class="share-overlay" id="shareDialog" role="dialog" aria-modal="true" aria-labelledby="shareTitleText" hidden><form class="share-card" id="shareForm"><div class="share-head"><div><div class="share-kicker">Publish to <a class="share-link" href="https://ht-ml.app" target="_blank" rel="noopener noreferrer">ht-ml.app</a></div><h2 id="shareTitleText">Publish artifact</h2></div><button class="share-close" id="shareClose" type="button" aria-label="Close publish dialog"><svg width="14" height="14" viewBox="0 0 10 10" fill="none" aria-hidden="true" focusable="false"><path d="M1 1L9 9M9 1L1 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div><p class="share-note">ht-ml.app is a separate, third-party hosting service, not part of Review Surface. Publishing sends this artifact to its servers.</p><p class="share-copy">This uploads this artifact to ht-ml.app with local assets inlined. Without a password, the page is PUBLIC and anyone with the link can open it. With a password, the page is PRIVATE and viewers must supply the password to view.</p><p class="share-note">Do not publish secrets. The Review Surface annotation SDK is not included.</p><div class="share-grid"><label>Password (optional)<input id="sharePassword" name="password" type="password" autocomplete="new-password" placeholder="Leave blank for a public page"></label></div><div class="share-status" id="shareStatus" role="status"></div><div class="share-result" id="shareResult" hidden><label>Share URL<div class="share-copy-row"><input id="shareUrl" readonly><button class="share-copy-btn" id="copyShareUrl" type="button">Copy URL</button></div></label><label>Update key (secret)<div class="share-copy-row"><input id="shareUpdateKey" readonly><button class="share-copy-btn" id="copyUpdateKey" type="button">Copy key</button></div></label><p class="share-note">Keep the update key private. ht-ml.app returns it once and it is the only way to update or delete this page later.</p></div><div class="share-actions"><button class="share-cancel" id="shareCancel" type="button">Cancel</button><button class="button" id="sharePublish" type="submit">Publish</button></div></form></div>
<div class="ended-overlay layout-gate-overlay" id="layoutGateOverlay"${layoutGateHidden} data-state="checking"><img class="layout-gate-ring" src="/hololoop-ring.svg" alt=""><div class="ended-card"><div class="ended-title" id="layoutGateTitle">Checking layout.<br>One moment.</div><p class="ended-copy" id="layoutGateCopy">Review Surface is waiting for fonts and final geometry before revealing this artifact.</p><button class="button ended-action" id="layoutGateAction" type="button">Show anyway</button></div></div>
<div class="ended-overlay" id="endedOverlay" hidden><div class="ended-card"><div class="ended-title">Session ended. Read-only. <br>Return to your agent to continue.</div><p class="ended-copy">${escapeHtml(session.file)}</p>${endedNewerPage}</div></div>
<div class="whiteboard-overlay" id="whiteboardOverlay" hidden><div class="whiteboard-shell"><div class="whiteboard-error" id="whiteboardError" hidden></div><button class="whiteboard-close" id="whiteboardClose" type="button" aria-label="Close whiteboard"><svg width="14" height="14" viewBox="0 0 10 10" fill="none" aria-hidden="true" focusable="false"><path d="M1 1L9 9M9 1L1 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button><iframe id="whiteboardFrame" title="Excalidraw whiteboard" sandbox="allow-scripts allow-popups"></iframe></div></div>
<script id="review-surface-session" type="application/json">${sessionJson}</script>
<script>${CHROME_THEME_FAVICON_JS}</script>
<script>${CHROME_BOOT_FAILSAFE_JS}</script>
<script src="${versioned("/chrome-client.js", assetVersions.client)}" onerror="window.__reviewSurfaceChromeBootFailed()"></script>
</body>
</html>`;
}

export function createWhiteboardFrameHtml(channelToken = "") {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review Surface Whiteboard</title>
<link rel="stylesheet" href="/whiteboard-assets/whiteboard.css">
</head>
<body>
<script>window.__reviewSurfaceWhiteboardChannelToken=${JSON.stringify(channelToken)};</script>
<script src="/whiteboard-assets/whiteboard.js"></script>
</body>
</html>`;
}

// The window geometry the chrome's script and the page script share (src/window-geometry.js),
// serialized once, from the module as this process imported it: an edit to that file is served
// after the server restarts, like any other server module.
const windowGeometryHelpers = serializeModuleHelpers(windowGeometry);
// How a tab merges its queued notes into the server's (src/queued-notes.js), served the same way.
const queuedNotesHelpers = serializeModuleHelpers(queuedNotes);

/**
 * What the chrome's script is served with ahead of its own source: the window geometry it shares
 * with the page script (src/window-geometry.js), as top-level consts.
 */
export function chromeClientPrelude() {
  return windowGeometryHelpers.declarations + "\n" + queuedNotesHelpers.declarations + "\n";
}

// Serialize every helper a shared module exports as a same-scope const so cross-helper calls
// (e.g. mermaidNodeFrom → mermaidNodeElement) resolve in the browser. Deriving these from the
// module's exports — rather than a hand-kept list — means adding a helper can never silently
// ReferenceError at runtime.
// Only functions survive `toString()` round-tripping: a Set, Map, or RegExp would serialize to a
// valid-looking `{}` and reach the browser semantically empty, which is far harder to find than
// this throw. A shared module must therefore export nothing but helpers.
function serializeModuleHelpers(module) {
  const entries = Object.entries(module);
  const unsupported = entries.filter(([, value]) => typeof value !== "function").map(([name]) => name);
  if (unsupported.length > 0) {
    throw new TypeError(
      `Cannot serialize non-function SDK helper export(s) into the artifact bundle: ${unsupported.join(", ")}`,
    );
  }
  return {
    declarations: entries.map(([name, fn]) => `const ${name}=${fn.toString()};`).join("\n"),
    names: entries.map(([name]) => name),
  };
}

/**
 * @param {string} key
 * @param {number} [artifactRevision]
 * @param {string} [artifactLoadToken]
 * @param {{ maxAttachmentCount?: number, maxAttachmentBytes?: number, acceptedImageMime?: string[], annotationActions?: unknown[], hostThemeCss?: string }} [options]
 */
export function createSdkJs(
  key,
  artifactRevision = 0,
  artifactLoadToken = "",
  {
    maxAttachmentCount,
    maxAttachmentBytes,
    acceptedImageMime = ACCEPTED_IMAGE_MIME,
    annotationActions = [],
    hostThemeCss = "",
  } = {},
) {
  const mermaidHelperSource = serializeModuleHelpers(mermaidNode);
  const tableHelperSource = serializeModuleHelpers(tableCellHelpers);
  const imageExpandHelperSource = serializeModuleHelpers(imageExpandHelpers);
  const revisionNumber = Number(artifactRevision);
  const revision = Number.isFinite(revisionNumber) && revisionNumber >= 0 ? Math.trunc(revisionNumber) : 0;
  const loadToken = String(artifactLoadToken || "").slice(0, 200);
  // The per-prompt attachment cap is authoritative on the server (attachment-store.js);
  // pass it to the SDK so the annotation card's local count guard matches the server
  // limit instead of a hardcoded literal (W1). The card is still only a UX guide - the
  // server re-enforces the cap on /prompts and rejects the whole batch on a mismatch.
  const sdkOptions = {
    maxAttachmentCount: Number.isFinite(maxAttachmentCount) ? maxAttachmentCount : undefined,
    maxAttachmentBytes: Number.isFinite(maxAttachmentBytes) ? maxAttachmentBytes : undefined,
    acceptedImageMime: acceptedImageMime.map(String),
    annotationActions: normalizeAnnotationActions(annotationActions),
    hostThemeCss: String(hostThemeCss || ""),
  };
  return `(() => {
const key=${JSON.stringify(key)};
const artifactRevision=${revision};
const artifactLoadToken=${JSON.stringify(loadToken)};
const deriveQueueKey=${deriveReviewSurfaceQueueKey.toString()};
const isNativeInteractiveControl=${isNativeInteractiveControl.toString()};
const MODE_TOGGLE_HOTKEY_KEY=${JSON.stringify(MODE_TOGGLE_HOTKEY_KEY)};
const isModeToggleHotkeyEvent=${isModeToggleHotkeyEvent.toString()};
const classifySevereTextOverflow=${classifySevereTextOverflow.toString()};
const classifyMaterialRectEscape=${classifyMaterialRectEscape.toString()};
const isMaterialPageOverflow=${isMaterialPageOverflow.toString()};
const findStableLayoutFindings=${findStableLayoutFindings.toString()};
const isNearTotalOcclusion=${isNearTotalOcclusion.toString()};
const anchorWordsStillIn=${anchorWordsStillIn.toString()};
const attachmentSizeError=${attachmentSizeError.toString()};
const classifyAttachmentBatch=${classifyAttachmentBatch.toString()};
const transferredFiles=${transferredFiles.toString()};
const planClipboardPaste=${planClipboardPaste.toString()};
const acceptedImageTypes=${acceptedImageTypes.toString()};
const isTrustedAttachmentResult=${isTrustedAttachmentResult.toString()};
const deriveAttachmentNoticeState=${deriveAttachmentNoticeState.toString()};
const ANNOTATION_ACTION_LIMIT=${ANNOTATION_ACTION_LIMIT};
const normalizeAnnotationActions=${normalizeAnnotationActions.toString()};
const annotationActionPrompt=${annotationActionPrompt.toString()};
${mermaidHelperSource.declarations}
const mermaidHelpers={ ${mermaidHelperSource.names.join(", ")} };
${tableHelperSource.declarations}
const clearOfBoxes=${windowGeometry.clearOfBoxes.toString()};
${imageExpandHelperSource.declarations}
(${createArtifactSdk.toString()})(deriveQueueKey, isNativeInteractiveControl, mermaidHelpers, artifactRevision, artifactLoadToken, key, ${JSON.stringify(sdkOptions)});
})();`;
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

function jsonScript(value) {
  return JSON.stringify(value)
    .replace(/&/g, "\\u0026")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
