/* global CSS, Element, MutationObserver, NodeFilter, ResizeObserver, document, getComputedStyle, parent, window */

import * as mermaidHelpers from "./mermaid-node.js";
import { expandButtonPosition, imageLinkUrl, isExpandableImage } from "./image-expand.js";
import { tableCellTarget } from "./table-cell.js";

export const LAVISH_INTERNAL_QUEUE_KEY = "_reviewSurfaceQueueKey";

export const MODE_TOGGLE_HOTKEY_KEY = "i";

export function isModeToggleHotkeyEvent(event) {
  if (event.shiftKey || event.altKey) return false;
  return Boolean(event.metaKey || event.ctrlKey) && String(event.key || "").toLowerCase() === MODE_TOGGLE_HOTKEY_KEY;
}

// Derive the browser-only replacement key used to collapse unsent updates for the same input.
// The key is stripped by the chrome before prompts are sent to the server or returned by poll.
export function deriveReviewSurfaceQueueKey(element, options = {}) {
  function stringValue(value) {
    return value === null || value === undefined ? "" : String(value);
  }

  function attributeValue(el, name) {
    if (!el) return "";
    if (el.getAttribute) {
      const value = el.getAttribute(name);
      if (value !== null && value !== undefined) return value;
    }
    return el[name] || "";
  }

  function tagName(el) {
    return stringValue(el?.tagName || el?.nodeName).toLowerCase();
  }

  function closestElementMatching(el, selector) {
    return el && el.closest ? el.closest(selector) : null;
  }

  function elementPath(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 6) {
      let part = tagName(node) || "element";
      const id = stringValue(attributeValue(node, "id") || node.id).trim();
      if (id) {
        part += `#${id}`;
        parts.unshift(part);
        break;
      }

      const parent = node.parentElement;
      if (parent && parent.children) {
        const siblings = [...parent.children].filter((child) => tagName(child) === tagName(node));
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(" > ");
  }

  function scopeKey(el) {
    const scope = closestElementMatching(el, "form,fieldset") || el?.parentElement || el;
    const tag = tagName(scope) || "scope";
    const explicit = stringValue(
      attributeValue(scope, "data-review-surface-question") ||
        attributeValue(scope, "id") ||
        attributeValue(scope, "name"),
    ).trim();
    if (explicit) return `${tag}:${explicit}`;
    return elementPath(scope) || tag;
  }

  function controlIdentity(el) {
    const identity = stringValue(attributeValue(el, "name") || attributeValue(el, "id") || el?.name).trim();
    if (identity) return identity;
    return elementPath(el);
  }

  function isKeyedInputType(type) {
    return !new Set(["button", "submit", "reset", "file", "image", "hidden", "radio", "checkbox"]).has(type);
  }

  if (Object.hasOwn(options, "queueKey")) {
    return stringValue(options.queueKey).trim();
  }

  const question = closestElementMatching(element, "[data-review-surface-question]");
  const questionKey = stringValue(attributeValue(question, "data-review-surface-question")).trim();
  if (questionKey) return `question:${questionKey}`;

  const tag = tagName(element);
  const type = stringValue(attributeValue(element, "type") || element?.type).toLowerCase();
  const scope = scopeKey(element);

  if (tag === "input" && type === "radio") {
    const name = stringValue(attributeValue(element, "name") || element?.name).trim();
    if (name) return `radio:${scope}:${name}`;
    return "";
  }

  if (tag === "input" && type === "checkbox") {
    const identity = controlIdentity(element);
    const explicitValue = stringValue(element?.getAttribute ? element.getAttribute("value") : "").trim();
    const option = explicitValue || stringValue(attributeValue(element, "id") || elementPath(element)).trim();
    if (identity) return `checkbox:${scope}:${identity}:${option}`;
    return "";
  }

  if (tag === "select" || tag === "textarea" || (tag === "input" && isKeyedInputType(type))) {
    const identity = controlIdentity(element);
    if (identity) return `field:${scope}:${identity}`;
  }

  return "";
}

export function isNativeInteractiveControl(el) {
  return !!(
    el &&
    el.closest &&
    el.closest(
      "button,input,select,textarea,option,optgroup,label,summary,[contenteditable]:not([contenteditable='false'])",
    )
  );
}

// A severe text failure needs rendered-fragment proof. Scroll dimensions include harmless font
// ink, masks, transforms, and offscreen carousel content, so they are never sufficient. A line is
// severe only when a material portion of a real text fragment crosses its own clipping boundary,
// or a wrapped line spills substantially outside its own visible box. Explicit truncation and
// standard accessibility hiding are author intent and stay silent.
export function classifySevereTextOverflow({
  fragments,
  box,
  overflowX,
  overflowY,
  isTruncated = false,
  isVisuallyHidden = false,
  minOutsideRatio = 0.2,
  epsilon = 1,
}) {
  function overflowOf(fragment, boundary, axis) {
    const start = Number(axis === "horizontal" ? fragment.left : fragment.top);
    const end = Number(axis === "horizontal" ? fragment.right : fragment.bottom);
    const boxStart = Number(axis === "horizontal" ? boundary.left : boundary.top);
    const boxEnd = Number(axis === "horizontal" ? boundary.right : boundary.bottom);
    const explicitSize = Number(axis === "horizontal" ? fragment.width : fragment.height);
    const size = Number.isFinite(explicitSize) ? Math.max(0, explicitSize) : Math.max(0, end - start);
    if (![start, end, boxStart, boxEnd, size].every(Number.isFinite) || size <= 0) {
      return { overflowPx: 0, outsideRatio: 0, centerOutside: false };
    }
    const before = Math.max(0, boxStart - start);
    const after = Math.max(0, end - boxEnd);
    const center = start + size / 2;
    return {
      overflowPx: Math.max(before, after),
      outsideRatio: Math.min(1, (before + after) / size),
      centerOutside: center < boxStart || center > boxEnd,
    };
  }

  if (isTruncated || isVisuallyHidden || !box || !Array.isArray(fragments) || fragments.length === 0) return null;

  const clipsX = overflowX === "hidden" || overflowX === "clip";
  const clipsY = overflowY === "hidden" || overflowY === "clip";
  const spillsY = overflowY === "visible";
  const scrollsX = overflowX === "auto" || overflowX === "scroll";
  const scrollsY = overflowY === "auto" || overflowY === "scroll";
  let strongest = null;

  for (const fragment of fragments) {
    const horizontal = overflowOf(fragment, box, "horizontal");
    const vertical = overflowOf(fragment, box, "vertical");
    const severeX =
      clipsX &&
      !scrollsX &&
      horizontal.overflowPx > epsilon &&
      (horizontal.centerOutside || horizontal.outsideRatio >= minOutsideRatio);
    const severeY = (clipsY || spillsY) && !scrollsY && vertical.overflowPx > epsilon && vertical.centerOutside;
    const candidates = [
      severeX ? { axis: "horizontal", kind: "clipped-text", overflowPx: horizontal.overflowPx } : null,
      severeY ? { axis: "vertical", kind: "clipped-text", overflowPx: vertical.overflowPx } : null,
    ];
    for (const candidate of candidates) {
      if (candidate && (!strongest || candidate.overflowPx > strongest.overflowPx)) strongest = candidate;
    }
  }

  return strongest;
}

export function classifyMaterialRectEscape({
  rect,
  boundary,
  axes = ["horizontal", "vertical"],
  minOutsidePx = 4,
  minOutsideRatio = 0.2,
}) {
  let strongest = null;
  for (const axis of axes) {
    const start = Number(axis === "horizontal" ? rect?.left : rect?.top);
    const end = Number(axis === "horizontal" ? rect?.right : rect?.bottom);
    const boundaryStart = Number(axis === "horizontal" ? boundary?.left : boundary?.top);
    const boundaryEnd = Number(axis === "horizontal" ? boundary?.right : boundary?.bottom);
    const explicitSize = Number(axis === "horizontal" ? rect?.width : rect?.height);
    const size = Number.isFinite(explicitSize) ? Math.max(0, explicitSize) : Math.max(0, end - start);
    if (![start, end, boundaryStart, boundaryEnd, size].every(Number.isFinite) || size <= 0) continue;
    const before = Math.max(0, boundaryStart - start);
    const after = Math.max(0, end - boundaryEnd);
    const outsidePx = Math.max(before, after);
    const outsideRatio = Math.min(1, (before + after) / size);
    const center = start + size / 2;
    const centerOutside = center < boundaryStart || center > boundaryEnd;
    if (outsidePx < minOutsidePx || (!centerOutside && outsideRatio < minOutsideRatio)) continue;
    const candidate = {
      axis,
      side: before >= after ? "start" : "end",
      overflowPx: outsidePx,
    };
    if (!strongest || candidate.overflowPx > strongest.overflowPx) strongest = candidate;
  }
  return strongest;
}

// Tiny document deltas are cosmetic. A page failure becomes reportable only when meaningful
// content materially escapes the usable viewport; callers establish that content evidence from
// actual visible element bounds.
export function isMaterialPageOverflow({ overflowPx, viewportWidth, hasEscapedContent }) {
  const overflow = Number(overflowPx);
  const width = Number(viewportWidth);
  const materialThreshold = Math.max(24, Number.isFinite(width) ? width * 0.05 : 24);
  return Boolean(hasEscapedContent) && Number.isFinite(overflow) && overflow >= materialThreshold;
}

export function findStableLayoutFindings(first, second) {
  const key = (finding) => `${finding.kind}:${finding.selector}:${finding.axis || ""}`;
  const firstKeys = new Set(
    (Array.isArray(first) ? first : []).filter((finding) => finding?.severity === "error").map(key),
  );
  return (Array.isArray(second) ? second : []).filter(
    (finding) => finding?.severity === "error" && firstKeys.has(key(finding)),
  );
}

/**
 * Whether an element's text still holds the words a thread was started on (round 46: a page
 * rewritten in a later round must not inherit an old thread's marker). Compared without any
 * whitespace: the words were captured with a space between blocks (innerText), while textContent
 * runs adjacent blocks together ("<li>a</li><li>b</li>" is "ab"), so with spaces a valid thread's
 * marker could vanish from an unchanged page. A trailing ellipsis from a shortened capture is
 * dropped, and only the first 60 letters are compared, as a shortened capture may end anywhere.
 * No words at all (an older thread) always matches.
 * @param {string | null | undefined} elementText @param {string | null | undefined} anchorText
 */
export function anchorWordsStillIn(elementText, anchorText) {
  const letters = (/** @type {any} */ s) =>
    String(s || "")
      .replace(/(\u2026|\.\.\.)\s*$/, "")
      .replace(/\s+/g, "")
      .toLowerCase();
  const wanted = letters(anchorText).slice(0, 60);
  return !wanted || letters(elementText).includes(wanted);
}

export function isNearTotalOcclusion({ occludedSamples, totalSamples, minSamples = 5, minRatio = 0.9 }) {
  const occluded = Number(occludedSamples);
  const total = Number(totalSamples);
  return Number.isFinite(occluded) && Number.isFinite(total) && total >= minSamples && occluded / total >= minRatio;
}

/**
 * Whether a picked/dropped/pasted file is within the client-side byte limit, and
 * the message to show if not. Returns "" when the file is acceptable.
 *
 * @param {number} size the file's byte length (`File.size`)
 * @param {number} maxBytes the limit; <= 0 or non-finite means "no client limit"
 * @returns {string} "" if acceptable, else a human-readable error
 */
export function attachmentSizeError(size, maxBytes) {
  const cap = Number(maxBytes);
  if (!Number.isFinite(cap) || cap <= 0) return "";
  const n = Number(size);
  if (!Number.isFinite(n) || n <= cap) return "";
  // Inlined formatter: a serialized SDK helper may reference only its own args and
  // browser globals, never a non-exported sibling.
  const limit = cap >= 1024 * 1024 ? Math.round(cap / (1024 * 1024)) + " MB" : Math.round(cap / 1024) + " KB";
  return "File is larger than the " + limit + " limit";
}

/**
 * Decide the fate of a whole batch of picked/dropped files in ONE pass, so the card
 * can apply them and render once instead of re-rendering the entire chip DOM per file
 * (O(N²) on a large multi-drop, D7). Each decision is `skip` (no file), `error`
 * (over the size limit, with the message), `cap` (would exceed the per-prompt count),
 * or `accept` (carry the file forward to upload). The count cap is honored ACROSS the
 * batch, not reset per file.
 *
 * @param {ArrayLike<any>} files
 * @param {{ currentCount?: number, maxCount?: number, maxBytes?: number }} options
 * @returns {Array<{ kind: string, file?: any, error?: string }>}
 */
export function classifyAttachmentBatch(files, options = {}) {
  const { currentCount = 0, maxCount = Infinity, maxBytes = 0 } = options;
  const decisions = [];
  let count = currentCount;
  for (const file of Array.from(files || [])) {
    if (!file) {
      decisions.push({ kind: "skip" });
      continue;
    }
    const error = attachmentSizeError(file.size, maxBytes);
    if (error) {
      // the chip that says so is named after the file it refused
      decisions.push({ kind: "error", error, file });
      continue;
    }
    if (count >= maxCount) {
      decisions.push({ kind: "cap" });
      continue;
    }
    count += 1;
    decisions.push({ kind: "accept", file });
  }
  return decisions;
}

/**
 * The files a drop or paste carries. Pasted screenshots arrive as items, not files, in some
 * browsers, so `.files` alone would attach nothing there.
 *
 * @param {{ files?: ArrayLike<any>, items?: ArrayLike<any> }|null|undefined} dataTransfer
 * @returns {any[]}
 */
export function transferredFiles(dataTransfer) {
  if (!dataTransfer) return [];
  const files = Array.from(dataTransfer.files || []).filter(Boolean);
  if (files.length) return files;
  return Array.from(dataTransfer.items || [])
    .filter((item) => item && item.kind === "file")
    .map((item) => item.getAsFile())
    .filter(Boolean);
}

/**
 * Build the image lookup the annotation card needs from the server's `ACCEPTED_IMAGE_MIME` list,
 * threaded in by `createSdkJs`: any file can be attached, and these are the types whose chip
 * shows a picture. The literal is only the unwired fallback (a direct `createArtifactSdk` call
 * in a unit test), matching how the count and byte caps behave.
 *
 * @param {string[]|null|undefined} list
 * @returns {{ mimes: string[], accepted: Record<string, boolean> }}
 */
export function acceptedImageTypes(list) {
  const named = (Array.isArray(list) ? list : []).map(String).filter(Boolean);
  const mimes = named.length ? named : ["image/png", "image/jpeg", "image/webp"];
  /** @type {Record<string, boolean>} */
  const accepted = {};
  for (const mime of mimes) accepted[mime] = true;
  return { mimes, accepted };
}

/**
 * Split a paste over the annotation textarea into the files it can attach and
 * whether the browser's own text paste must be preserved.
 *
 * A screenshot pasted alone should not also drop its (usually empty or
 * placeholder) text into the textarea, so that paste is consumed. A paste that
 * carries real text alongside an image is a mixed paste: the image attaches AND
 * the text must still land, so the default is left intact.
 *
 * Placeholder text includes the pasted files' own names: Finder/Explorer file
 * copies put the file's name or full path in text/plain, and keeping it would
 * silently paste a filesystem path beside the attached file. Text is kept
 * only when at least one line is not a pasted file's name or path.
 *
 * @param {{ files?: ArrayLike<any>, items?: ArrayLike<any>, getData?: (type: string) => string }|null|undefined} clipboardData
 * @returns {{ files: any[], keepTextPaste: boolean }}
 */
export function planClipboardPaste(clipboardData) {
  const files = transferredFiles(clipboardData);
  const text = clipboardData && clipboardData.getData ? clipboardData.getData("text/plain") : "";
  const lines = String(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const names = files.map((file) => String((file && file.name) || "")).filter(Boolean);
  const keepTextPaste =
    lines.length > 0 &&
    !(
      names.length > 0 &&
      lines.every((line) =>
        names.some((name) => line === name || line.endsWith("/" + name) || line.endsWith("\\" + name)),
      )
    );
  return { files, keepTextPaste };
}

/**
 * Decide whether an incoming `review-surface:attachmentResult` may be applied to this
 * document's chips. Two independent conditions, both required:
 *
 * 1. It came from the chrome (`event.source === parent`). The SDK's listener is on
 *    `window`, so without this the artifact can post to ITSELF and hand its own
 *    chips any server id - the upload mediation the chrome performs is bypassed.
 * 2. It carries THIS document's upload nonce. Chip ids (`att-1`, `att-2`, ...)
 *    restart on every document load, so a result still in flight across an iframe
 *    reload would otherwise match a brand-new chip by id alone and mark it ready
 *    with the previous document's image. The nonce is minted per document, so a
 *    pre-reload result can never match.
 *
 * The nonce is compared by exact string identity - no coercion, no truthiness -
 * so a hostile `{nonce: true}` or `{nonce: [realNonce]}` cannot pass.
 *
 * @param {{ source?: unknown, data?: { nonce?: unknown } }} event the message event
 * @param {{ parentWindow?: unknown, nonce?: string }} context this document's upload identity
 * @returns {boolean}
 */
export function isTrustedAttachmentResult(event, context = {}) {
  if (!event || !context.parentWindow || event.source !== context.parentWindow) return false;
  const expected = context.nonce;
  if (typeof expected !== "string" || !expected) return false;
  const actual = (event.data || {}).nonce;
  return typeof actual === "string" && actual === expected;
}

/**
 * @param {{ itemCount?: number, maxCount?: number, capRejected?: boolean, queueBlocked?: boolean, hasPending?: boolean, hasErrors?: boolean }} [state]
 * @returns {string}
 */
export function deriveAttachmentNoticeState(state = {}) {
  const itemCount = Number(state.itemCount) || 0;
  const maxCount = Number(state.maxCount) || 0;
  if (state.queueBlocked && state.hasPending) return "Waiting for a file to finish uploading…";
  if (state.queueBlocked && state.hasErrors) return "A file couldn't be attached. Retry or remove it before queuing.";
  if (state.capRejected && maxCount > 0 && itemCount >= maxCount)
    return "You can attach up to " + maxCount + " file" + (maxCount === 1 ? "" : "s") + ".";
  return "";
}

// Annotation actions: extra buttons on the annotation card, beside Queue. A host
// declares them as data (REVIEW_SURFACE_ANNOTATION_ACTIONS, delivered through
// createSdkJs) and a page adds its own as functions (reviewSurface.addAnnotationAction).
// The data form is kept deliberately small - a label, a prefix for the note, and
// whether the note goes now or into the queue - because it is the one that crosses
// from server config into every artifact.
export const ANNOTATION_ACTION_LIMIT = 4;

/**
 * Keep only well-formed declarative actions: `{ id, label, prefix?, deliver?, fallback?, title? }`.
 * `deliver` is "now" (sent alone, at once, leaving the queue as it was) or "queue" (the default).
 * `fallback` stands in for an empty note; without one an empty note does nothing.
 * @param {unknown} list
 * @returns {{ id: string, label: string, title: string, prefix: string, deliver: "now" | "queue", fallback: string }[]}
 */
export function normalizeAnnotationActions(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const id = String(raw.id || "").trim();
    const label = String(raw.label || "").trim();
    if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id) || !label || label.length > 24 || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      label,
      title: String(raw.title || "").slice(0, 160),
      prefix: String(raw.prefix || "").slice(0, 60),
      deliver: /** @type {"now" | "queue"} */ (raw.deliver === "now" ? "now" : "queue"),
      fallback: String(raw.fallback || "")
        .trim()
        .slice(0, 200),
    });
    if (out.length >= ANNOTATION_ACTION_LIMIT) break;
  }
  return out;
}

/**
 * The prompt a declarative action sends for the note the reviewer typed, or "" when
 * there is nothing to send (an empty note and no fallback).
 * @param {{ prefix?: string, fallback?: string }} action
 * @param {string} note
 */
export function annotationActionPrompt(action, note) {
  const body = String(note || "").trim() || String(action?.fallback || "").trim();
  return body ? String(action?.prefix || "") + body : "";
}

/**
 * @param {*} deriveQueueKey
 * @param {*} [isNativeInteractive]
 * @param {*} [mermaid]
 * @param {number} [artifactRevision]
 * @param {string} [artifactLoadToken]
 * @param {string} [sessionKey]
 * @param {{ maxAttachmentCount?: number, maxAttachmentBytes?: number, acceptedImageMime?: string[], annotationActions?: unknown[], hostThemeCss?: string }} [options]
 */
export function createArtifactSdk(
  deriveQueueKey,
  isNativeInteractive = isNativeInteractiveControl,
  mermaid = mermaidHelpers,
  artifactRevision = 0,
  artifactLoadToken = "",
  sessionKey = "",
  options = {},
) {
  const { isMermaidSvg, mermaidNodeFrom, mermaidNodeElement } = mermaid;
  function postArtifactMessage(type, payload = {}) {
    parent.postMessage({ type, ...payload, artifact_load_token: String(artifactLoadToken || "") }, "*");
  }
  let annotationMode = true;
  // A framing host's report mode (the chrome's setReportMode): its wording, colour and choices
  // while it is on, null while it is off.
  /** @type {{ label: string, color: string, question: string, choices: { id: string, label: string, says: string }[], send: string, picture: boolean } | null} */
  let reportConfig = null;
  let hovered = null;
  let selected = null;
  let ignoreNextClick = false;
  let shadow = null;
  let counter = 0;
  const ids = new WeakMap();

  // Image attachments for the open annotation card. These are UX guides only - the
  // server re-validates size and enforces the per-prompt count/byte caps at queue
  // time (see attachment-store.js), rejecting the entire send batch on a mismatch
  // so the chrome can preserve the queue and surface the correction to the user.
  // The count cap mirrors the server's REVIEW_SURFACE_MAX_ATTACHMENTS_PER_PROMPT, passed
  // in via createSdkJs (W1); the literal 4 is only the fallback when the SDK runs
  // without that wiring (e.g. a unit-test call to createArtifactSdk).
  const ATTACHMENT_MAX_COUNT =
    Number.isFinite(options.maxAttachmentCount) && options.maxAttachmentCount > 0 ? options.maxAttachmentCount : 4;
  // The per-image byte limit, threaded from the server via createSdkJs. 0 means "no
  // client-side gate" (the server still enforces its own cap); it is the fallback
  // when the SDK runs unwired, e.g. a direct createArtifactSdk unit call. Checking
  // it in add() BEFORE reading the file is what stops a multi-GB drop from being
  // allocated and structured-cloned into the chrome ahead of any rejection.
  const ATTACHMENT_MAX_BYTES =
    Number.isFinite(options.maxAttachmentBytes) && options.maxAttachmentBytes > 0 ? options.maxAttachmentBytes : 0;
  const ATTACHMENT_IMAGE_TYPES = acceptedImageTypes(options.acceptedImageMime);
  // Any file may be attached (driver, round 23); only images get a picture on their chip.
  const FILE_GLYPH =
    '<span class="review-surface-attachment-thumb review-surface-attachment-file" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg></span>';
  // Minted once per document load and stamped on every upload, so a result the
  // chrome posts back can be tied to the exact document that asked for it. Chip
  // ids restart at att-1 on each load, so they cannot do this on their own: an
  // upload still in flight across a live-reload would otherwise land on a new
  // document's first chip. `randomUUID` needs a secure context, which the
  // sandboxed artifact frame is not guaranteed to be, hence the fallback - this
  // value only has to be unique per document, never unguessable.
  const ATTACHMENT_NONCE =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : "n" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  let attachmentLocalCounter = 0;
  // The controller for the currently open card, so upload results routed from the
  // chrome reach the right chips. Only one card is ever open at a time.
  let activeAttachments = null;

  // A clean, self-contained close glyph: the SVG path is inlined directly (no
  // <use>/sprite/symbol/CSS-mask reference), so it paints inside the sandboxed
  // annotation-card iframe where any external symbol reference would resolve to
  // nothing. The X sits inside a 14-unit viewBox with even margins so it is
  // optically centered in the round button.
  const REMOVE_ICON =
    '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

  function attachmentChipHtml(item, index) {
    const name = escapeAnnotationText(item.name || "file");
    const thumb = item.url
      ? '<img class="review-surface-attachment-thumb" src="' + escapeAnnotationText(item.url) + '" alt="">'
      : FILE_GLYPH;
    let status = "";
    if (item.status === "uploading") status = '<span class="review-surface-attachment-status">Uploading…</span>';
    else if (item.status === "error")
      status =
        '<span class="review-surface-attachment-status review-surface-attachment-status-error">' +
        escapeAnnotationText(item.error || "Upload failed") +
        "</span>";
    // Only a real (retryable) upload gets a Retry button; a rejected non-image has no file.
    const retry =
      item.status === "error" && item.file
        ? '<button type="button" class="review-surface-attachment-retry" data-attachment-retry="' +
          index +
          '">Retry</button>'
        : "";
    return (
      '<div class="review-surface-attachment-chip' +
      (item.status === "error" ? " is-error" : "") +
      '">' +
      thumb +
      '<span class="review-surface-attachment-body"><span class="review-surface-attachment-name" title="' +
      name +
      '">' +
      name +
      "</span>" +
      status +
      "</span>" +
      retry +
      '<button type="button" class="review-surface-attachment-remove" data-attachment-remove="' +
      index +
      '" aria-label="Remove ' +
      name +
      '" title="Remove ' +
      name +
      '">' +
      REMOVE_ICON +
      "</button></div>"
    );
  }

  // Per-card image attachment state. Captures files, renders chips, drives uploads
  // through the chrome (which owns the same-origin server round trip), and reports
  // which uploads are ready to ride along with the queued prompt.
  /**
   * @param {HTMLElement} listEl
   * @param {{ notify?: (message: string) => void, onLayout?: () => void }} [config]
   */
  function makeAttachmentsController(listEl, { notify = () => {}, onLayout = () => {} } = {}) {
    const items = [];
    let capRejected = false;
    let queueBlocked = false;

    function render() {
      if (items.length < ATTACHMENT_MAX_COUNT) capRejected = false;
      if (!hasPending() && !hasErrors()) queueBlocked = false;
      notify(
        deriveAttachmentNoticeState({
          itemCount: items.length,
          maxCount: ATTACHMENT_MAX_COUNT,
          capRejected,
          queueBlocked,
          hasPending: hasPending(),
          hasErrors: hasErrors(),
        }),
      );
      listEl.innerHTML = items.map((item, index) => attachmentChipHtml(item, index)).join("");
      listEl.hidden = items.length === 0;
      for (const button of listEl.querySelectorAll("[data-attachment-remove]")) {
        button.addEventListener("click", () => removeAt(Number(button.getAttribute("data-attachment-remove"))));
      }
      for (const button of listEl.querySelectorAll("[data-attachment-retry]")) {
        button.addEventListener("click", () => retryAt(Number(button.getAttribute("data-attachment-retry"))));
      }
      // Chip rows change the card's height, so let the card re-clamp itself back
      // inside the viewport (W3) - otherwise a grown card can push Queue/Cancel off
      // the bottom of the frame.
      onLayout();
    }

    function upload(item) {
      item.status = "uploading";
      item.error = "";
      render();
      item.file
        .arrayBuffer()
        .then((bytes) => {
          if (!items.includes(item)) return;
          // Route through postArtifactMessage so the message carries the current
          // artifact_load_token - the chrome drops any artifact message without it
          // before the upload handler ever runs.
          postArtifactMessage("review-surface:uploadAttachment", {
            nonce: ATTACHMENT_NONCE,
            localId: item.localId,
            name: item.name,
            mime: item.mime,
            bytes,
          });
        })
        .catch(() => {
          if (!items.includes(item)) return;
          item.status = "error";
          item.error = "Could not read file";
          render();
        });
    }

    // Append the chips for a whole batch, then render ONCE and start the uploads. The
    // per-file decision (mime / size / count cap) is made by classifyAttachmentBatch;
    // this only materializes chips + object URLs. A size error becomes a dismissible
    // chip (the oversized file is never read - see round-7 (a)); a cap rejection sets
    // the notice; accepted files upload. Uploads are count-capped (<= ATTACHMENT_MAX_COUNT),
    // so the render-per-upload they trigger is bounded, not O(N).
    function addFiles(fileList) {
      const files = [...(fileList || [])];
      const decisions = classifyAttachmentBatch(files, {
        currentCount: items.length,
        maxCount: ATTACHMENT_MAX_COUNT,
        maxBytes: ATTACHMENT_MAX_BYTES,
      });
      const toUpload = [];
      let added = false;
      for (const decision of decisions) {
        if (decision.kind === "cap") {
          capRejected = true;
        } else if (decision.kind === "error") {
          items.push({
            localId: "att-" + ++attachmentLocalCounter,
            file: null,
            name: decision.file?.name || "file",
            mime: "",
            status: "error",
            id: "",
            error: decision.error,
            url: "",
          });
        } else if (decision.kind === "accept") {
          const item = {
            localId: "att-" + ++attachmentLocalCounter,
            file: decision.file,
            name: decision.file.name || "file",
            mime: decision.file.type || "application/octet-stream",
            status: "uploading",
            id: "",
            error: "",
            // a picture only for an image; another file shows its name beside a file glyph
            url: ATTACHMENT_IMAGE_TYPES.accepted[decision.file.type] ? URL.createObjectURL(decision.file) : "",
          };
          items.push(item);
          toUpload.push(item);
          added = true;
        }
      }
      render();
      for (const item of toUpload) upload(item);
      return added;
    }

    function removeAt(index) {
      const item = items[index];
      if (!item) return;
      if (item.url) URL.revokeObjectURL(item.url);
      items.splice(index, 1);
      render();
    }

    function retryAt(index) {
      if (items[index] && items[index].file) upload(items[index]);
    }

    // A drop the card could read nothing from becomes a dismissible UNSUPPORTED_TYPE error chip
    // (no file, so no thumbnail and no retry) instead of vanishing.
    function rejectUnsupported(name) {
      items.push({
        localId: "att-" + ++attachmentLocalCounter,
        file: null,
        name: name || "file",
        mime: "",
        status: "error",
        id: "",
        error: "UNSUPPORTED_TYPE",
        url: "",
      });
      render();
    }

    function handleResult(localId, ok, id, error) {
      const item = items.find((entry) => entry.localId === localId);
      if (item) {
        if (ok && id) {
          item.status = "ready";
          item.id = String(id);
          item.error = "";
        } else {
          item.status = "error";
          item.error = String(error || "Upload failed");
        }
        render();
      }
    }

    function collectReady() {
      return items
        .filter((item) => item.status === "ready" && item.id)
        .map((item) => ({ id: item.id, name: item.name }));
    }

    function hasReady() {
      return items.some((item) => item.status === "ready" && item.id);
    }

    // Any chip still mid-flight. Queuing while one is uploading would silently drop
    // it (collectReady excludes it, and closeCard destroys the controller), so the
    // send path gates on this (R2.4).
    function hasPending() {
      return items.some((item) => item.status === "uploading");
    }

    // Any chip in the error state - a failed upload (retryable) or a rejected
    // non-image. collectReady drops these and closeCard destroys the card, so queuing
    // while one is present would silently discard the failed attachment along with its
    // retry/remove UI; the send path gates on this and keeps the card open (W2).
    function hasErrors() {
      return items.some((item) => item.status === "error");
    }

    function setQueueBlocked(value) {
      queueBlocked = Boolean(value);
      render();
    }

    function destroy() {
      for (const item of items) if (item.url) URL.revokeObjectURL(item.url);
      items.length = 0;
    }

    render();
    return {
      addFiles,
      rejectUnsupported,
      handleResult,
      collectReady,
      hasReady,
      hasPending,
      hasErrors,
      setQueueBlocked,
      destroy,
    };
  }

  function uid(el) {
    if (!ids.has(el)) ids.set(el, String(++counter));
    return ids.get(el);
  }

  // What a clicked element is, in a reader's words, for the note box's placeholder ("this
  // paragraph", "this link"); an element with no plainer name is "this element".
  const ELEMENT_NOUNS = {
    p: "paragraph",
    h1: "heading",
    h2: "heading",
    h3: "heading",
    h4: "heading",
    h5: "heading",
    h6: "heading",
    li: "list item",
    ul: "list",
    ol: "list",
    dl: "list",
    dt: "term",
    dd: "description",
    a: "link",
    button: "button",
    img: "image",
    picture: "image",
    svg: "drawing",
    figure: "figure",
    figcaption: "caption",
    video: "video",
    audio: "audio",
    canvas: "drawing",
    pre: "code block",
    code: "code",
    kbd: "key",
    blockquote: "quote",
    q: "quote",
    table: "table",
    thead: "table header",
    tbody: "table",
    tr: "table row",
    th: "table cell",
    td: "table cell",
    caption: "caption",
    form: "form",
    label: "label",
    input: "field",
    textarea: "field",
    select: "menu",
    option: "option",
    details: "section",
    summary: "summary",
    section: "section",
    article: "article",
    aside: "aside",
    nav: "navigation",
    header: "header",
    footer: "footer",
    main: "page",
    strong: "highlighted text",
    b: "highlighted text",
    em: "highlighted text",
    i: "highlighted text",
    mark: "highlighted text",
    small: "small print",
    time: "date",
    abbr: "abbreviation",
    hr: "divider",
  };
  function elementNoun(tag) {
    return ELEMENT_NOUNS[String(tag || "").toLowerCase()] || "element";
  }

  function escapeAnnotationText(value) {
    return String(value).replace(
      /[&<>"']/g,
      (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
    );
  }

  function selector(el) {
    if (!el || !el.tagName) return "";

    // Short where it can be: five levels, and more only while the path still matches some other
    // element too, since the first match of an ambiguous path is often an earlier block.
    const parts = [];
    let node = el;
    // at most 12 levels: each level past five costs a query over the whole page
    while (
      node &&
      node.nodeType === 1 &&
      parts.length < 12 &&
      (parts.length < 5 || !selectorIsUnique(parts.join(" > ")))
    ) {
      let part = node.tagName.toLowerCase();
      if (node.id) {
        part += "#" + CSS.escape(node.id);
        parts.unshift(part);
        break;
      }

      const parent = node.parentElement;
      if (parent) {
        const same = [...parent.children].filter((x) => x.tagName === node.tagName);
        if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(node) + 1) + ")";
      }
      parts.unshift(part);
      node = parent;
    }

    return parts.join(" > ");
  }

  function selectorIsUnique(text) {
    try {
      return document.querySelectorAll(text).length <= 1;
    } catch {
      return true;
    }
  }

  // `table` is opt-in because resolving a cell's row and column walks the whole table, while
  // `snapshot()` calls this for every element in the document and reads only uid/tag/text.
  // How much of an element's own text the page sends with a note or a Thread (`context`). A thread's
  // passage that is the start of its element's text cut here was started on the whole element
  // (passageRange): the one length serves both.
  const ELEMENT_TEXT_CUT = 240;
  function context(el, { table = false } = {}) {
    const base = {
      uid: uid(el),
      selector: selector(el),
      tag: (el.tagName || "").toLowerCase(),
      text: (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, ELEMENT_TEXT_CUT),
    };

    // Semantic table coordinates are extra context, never a replacement identity: the highlight
    // outlines the element the reviewer clicked, so its selector, tag, and text must keep
    // describing that exact element rather than being coarsened up to the enclosing cell.
    const tableTarget = table ? tableCellTarget(el, selector) : null;
    if (tableTarget) base.target = tableTarget;

    const mermaidNode = mermaidNodeFrom(el, selector);
    if (mermaidNode) {
      base.tag = "mermaid-node";
      base.text = mermaidNode.label || base.text;
      base.target = mermaidNode;
    }

    return base;
  }

  // Hover and click must outline the exact element they annotate. Clicking inside
  // a Mermaid diagram annotates the whole <g> node, so resolve a raw event target
  // up to that node before highlighting; every other element annotates itself.
  function annotationTargetEl(el) {
    return mermaidNodeElement(el) || el;
  }

  // ---------------------------------------------------------------------------
  // Mermaid diagram enhancement: pan/zoom in explore mode, freeze in annotate
  // mode. All of this operates on the rendered SVG only; the saved artifact is
  // never modified, so a diagram still renders identically when opened directly.
  // Node identity/label extraction lives in the injected `mermaid` helpers so it
  // can be unit tested and shared with the server-side target validator.
  // ---------------------------------------------------------------------------

  const mermaidViewports = new WeakMap();

  function findMermaidSvgs() {
    const svgs = new Set();
    for (const svg of document.querySelectorAll("svg")) {
      if (isMermaidSvg(svg)) svgs.add(svg);
    }
    return [...svgs];
  }

  // A minimal, dependency-free viewBox-based pan/zoom. Kept small on purpose:
  // "nodes only" annotation plus freeze-on-annotate means we do not need
  // momentum, gestures, or a full pan/zoom library here. svg-pan-zoom is a
  // documented drop-in upgrade if richer interaction is wanted later.
  function createViewport(svg) {
    const bbox = svg.getBBox ? safeBBox(svg) : null;
    const initial = readViewBox(svg) || (bbox ? { x: bbox.x, y: bbox.y, w: bbox.width, h: bbox.height } : null);
    if (!initial) return null;
    svg.setAttribute("viewBox", `${initial.x} ${initial.y} ${initial.w} ${initial.h}`);

    const view = { ...initial };
    let frozen = false;
    let panning = null;

    function apply() {
      svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
    }
    function reset() {
      Object.assign(view, initial);
      apply();
    }
    function zoomAt(clientX, clientY, factor) {
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = (clientX - rect.left) / rect.width;
      const py = (clientY - rect.top) / rect.height;
      const fx = view.x + view.w * px;
      const fy = view.y + view.h * py;
      const next = Math.min(Math.max(view.w * factor, initial.w / 40), initial.w * 8);
      const scale = next / view.w;
      view.w = next;
      view.h *= scale;
      view.x = fx - (fx - view.x) * scale;
      view.y = fy - (fy - view.y) * scale;
      apply();
    }

    function onWheel(event) {
      if (frozen) return;
      event.preventDefault();
      zoomAt(event.clientX, event.clientY, event.deltaY > 0 ? 1.15 : 1 / 1.15);
    }
    function onPointerDown(event) {
      if (frozen || event.button !== 0) return;
      panning = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };
      svg.setPointerCapture?.(event.pointerId);
      svg.style.cursor = "grabbing";
    }
    function onPointerMove(event) {
      if (!panning) return;
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      view.x = panning.vx - ((event.clientX - panning.x) / rect.width) * view.w;
      view.y = panning.vy - ((event.clientY - panning.y) / rect.height) * view.h;
      apply();
    }
    function onPointerUp(event) {
      panning = null;
      svg.releasePointerCapture?.(event.pointerId);
      svg.style.cursor = frozen ? "" : "grab";
    }

    svg.addEventListener("wheel", onWheel, { passive: false });
    svg.addEventListener("pointerdown", onPointerDown);
    svg.addEventListener("pointermove", onPointerMove);
    svg.addEventListener("pointerup", onPointerUp);
    svg.addEventListener("pointercancel", onPointerUp);

    function setFrozen(next) {
      frozen = !!next;
      panning = null;
      svg.style.cursor = frozen ? "" : "grab";
      svg.style.touchAction = frozen ? "" : "none";
    }
    setFrozen(false);

    return { reset, setFrozen };
  }

  function safeBBox(svg) {
    try {
      return svg.getBBox();
    } catch {
      return null;
    }
  }

  function readViewBox(svg) {
    const raw = svg.getAttribute?.("viewBox");
    if (!raw) return null;
    const parts = raw
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
    return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
  }

  // Inline whiteboard embedding. Each rendered diagram inside a `.mermaid`
  // container is replaced, at view time only, by a nested sandboxed iframe
  // hosting the Excalidraw whiteboard frame - the artifact file keeps its
  // Mermaid source and still renders plain diagrams when opened standalone or
  // exported. The index of the container among `.mermaid` elements in document
  // order is the diagram's identity; the server recovers the matching source
  // from the artifact file. This SDK owns their lifecycle during fullscreen
  // transitions.
  const whiteboardEmbeds = new Map(); // container -> { iframe, index }

  function mermaidContainerIndex(container) {
    return [...document.querySelectorAll(".mermaid")].indexOf(container);
  }

  function whiteboardEmbedHeightPx(svgRect) {
    const headerPx = 96;
    const min = 360;
    const max = Math.max(min, Math.round((window.innerHeight || 800) * 0.8));
    return Math.max(min, Math.min(Math.round(svgRect.height) + headerPx, max));
  }

  function embedWhiteboard(svg) {
    const container = svg.closest(".mermaid");
    if (!container) return;
    const existing = whiteboardEmbeds.get(container);
    if (existing && existing.iframe.isConnected) {
      existing.index = mermaidContainerIndex(container);
      return;
    }
    const index = mermaidContainerIndex(container);
    if (index < 0) return;
    const rect = svg.getBoundingClientRect();
    // Mermaid renders asynchronously; a zero-ish rect means this svg has not
    // been laid out yet. Skip it and retry shortly - layout completion does
    // not necessarily mutate the DOM again, so the observer alone is not a
    // guaranteed wake-up.
    if (rect.height < 40) {
      window.setTimeout(scheduleMermaidEnhance, 150);
      return;
    }
    const iframe = document.createElement("iframe");
    iframe.setAttribute("data-review-surface-ui", "whiteboard-inline");
    iframe.setAttribute("title", "Excalidraw whiteboard");
    // Stricter than (and independent of) this artifact frame's own sandbox.
    iframe.setAttribute("sandbox", "allow-scripts allow-popups");
    iframe.src = whiteboardFrameSrc({ index, diagramId: svg.id || "" });
    iframe.style.cssText =
      `display:block;width:100%;height:${whiteboardEmbedHeightPx(rect)}px;border:1px solid rgba(128,128,128,.35);` +
      "border-radius:12px;background:transparent";
    // The design snippet re-renders Mermaid inside the container on theme
    // changes, so the frame lives as a sibling: re-renders stay harmless
    // inside the hidden container instead of destroying the editor.
    container.style.display = "none";
    container.insertAdjacentElement("afterend", iframe);
    whiteboardEmbeds.set(container, { iframe, index, diagramId: svg.id || "" });
  }

  function whiteboardEmbedEntries() {
    return [...whiteboardEmbeds.values()].filter((entry) => entry.iframe.isConnected);
  }

  function whiteboardEntryByIndex(index) {
    return whiteboardEmbedEntries().find((entry) => entry.index === Number(index)) || null;
  }

  function whiteboardFrameSrc(entry) {
    const params = new URLSearchParams({
      diagramIndex: String(entry.index),
      diagramId: String(entry.diagramId || ""),
      // Names this frame's placement so it can address the chrome window directly
      // (its grandparent here) instead of assuming the chrome is the top window.
      host: "artifact",
      // The frame's channel token is bound to this session, so the frame page
      // must be told which session it belongs to.
      key: String(sessionKey || ""),
    });
    return `/whiteboard-frame?${params}`;
  }

  window.addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const msg = event.data || {};
    // While the chrome overlay edits a diagram fullscreen, its inline frame is
    // parked on about:blank so two editors never autosave the same sidecar;
    // resume reboots the frame, which re-inits from the latest saved scene.
    if (msg.type === "review-surface:suspendWhiteboard") {
      const target = whiteboardEntryByIndex(msg.diagramIndex);
      if (target) target.iframe.src = "about:blank";
    }
    if (msg.type === "review-surface:resumeWhiteboard") {
      const target = whiteboardEntryByIndex(msg.diagramIndex);
      if (target) target.iframe.src = whiteboardFrameSrc(target);
    }
  });

  function enhanceMermaid() {
    for (const svg of findMermaidSvgs()) {
      embedWhiteboard(svg);
      if (mermaidViewports.has(svg)) continue;
      const viewport = createViewport(svg);
      if (viewport) {
        viewport.setFrozen(annotationMode);
        mermaidViewports.set(svg, viewport);
      }
    }
  }

  let mermaidEnhanceScheduled = false;
  function scheduleMermaidEnhance() {
    if (mermaidEnhanceScheduled) return;
    mermaidEnhanceScheduled = true;
    const run = () => {
      mermaidEnhanceScheduled = false;
      enhanceMermaid();
    };
    if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(run);
    else window.setTimeout(run, 50);
  }

  function setMermaidFrozen(frozen) {
    for (const svg of findMermaidSvgs()) {
      mermaidViewports.get(svg)?.setFrozen(frozen);
    }
  }

  function closestElement(node) {
    if (!node) return document.body;
    if (node.nodeType === 1) return node;
    return node.parentElement || document.body;
  }

  function nodePath(node, root) {
    const path = [];
    let current = node;
    while (current && current !== root) {
      const parentNode = current.parentNode;
      if (!parentNode) break;
      path.unshift([...parentNode.childNodes].indexOf(current));
      current = parentNode;
    }
    return path;
  }

  function rangeBoundary(node, offset) {
    const el = closestElement(node);
    return {
      selector: selector(el),
      path: nodePath(node, el),
      offset: Number(offset) || 0,
    };
  }

  function textSelectionContext(selection) {
    if (!selection || selection.rangeCount === 0) return null;

    const range = selection.getRangeAt(0);
    const text = selection.toString().trim().replace(/\s+/g, " ");
    if (range.collapsed || !text) return null;

    const ancestor = closestElement(range.commonAncestorContainer);
    if (isReviewSurfaceUi(ancestor) || isReviewSurfaceAction(ancestor) || isInteractiveControl(ancestor)) return null;

    const commonAncestorSelector = selector(ancestor);
    const target = {
      type: "text-range",
      text,
      selector: commonAncestorSelector,
      commonAncestorSelector,
      start: rangeBoundary(range.startContainer, range.startOffset),
      end: rangeBoundary(range.endContainer, range.endOffset),
    };

    return {
      uid: "",
      selector: commonAncestorSelector,
      tag: "text",
      text: text.slice(0, 240),
      target,
      element: ancestor,
      range: range.cloneRange(),
    };
  }

  function isReviewSurfaceUi(el) {
    return !!(el && el.closest && el.closest("[data-review-surface-ui]"));
  }

  function isReviewSurfaceAction(el) {
    return !!(el && el.closest && el.closest("[data-review-surface-action]"));
  }

  // Native interactive controls (radios, checkboxes, inputs, selects, buttons,
  // labels, disclosure summaries, editable regions) should toggle/focus/type
  // natively instead of triggering annotation, just like elements marked with
  // data-review-surface-action.
  function isInteractiveControl(el) {
    return isNativeInteractive(el);
  }

  // A link is navigation even in annotate mode: clicking it follows it, and the element it sits
  // in stays annotatable everywhere else. Selecting a link's text still annotates it.
  function isNavigationLink(el) {
    const href = el?.closest?.("a")?.getAttribute?.("href");
    return typeof href === "string" && !/^\s*javascript:/i.test(href);
  }

  function highlightElement(el) {
    if (!el) return;
    // report mode outlines in the host's colour, so the page says which box a click opens
    if (reportConfig) el.style.outline = "2px solid " + reportConfig.color;
    else el.style.outline = "var(--review-surface-annotate-outline,2px solid #f4c95d)";
    el.style.outlineOffset = "var(--review-surface-annotate-offset,2px)";
  }

  function clearHighlight(el) {
    if (!el) return;
    el.style.outline = "";
    // a pinned or edited note keeps its element outlined after the pointer passes over it
    if (el === noteOutlined) highlightElement(el);
  }

  // The element of the note being read (its preview pinned) or edited is outlined, as it was
  // while the note was written. One at a time; null clears it.
  /** @type {Element | null} */
  let noteOutlined = null;
  // A note on a text selection lights up that passage, as while it was written, not only the
  // element around it (driver, 6 Dec 2026: "highlight on existing annotation doesn't work on
  // annotated text"). Redrawn on scroll, since the marks sit at the passage's screen position.
  /** @type {Range | null} */
  let noteRange = null;
  function outlineNoteTarget(el, textTarget = null, givenRange = null) {
    const range = givenRange || rangeFromTarget(textTarget);
    if (noteOutlined === el && !range && !noteRange) return;
    const was = noteOutlined;
    // With its passage found, only the words light up, not the box around them (driver, 8 Dec
    // 2026); a note on an element, or a passage that cannot be found, outlines the element.
    noteOutlined = el instanceof Element && !range ? el : null;
    clearHighlight(was);
    highlightElement(noteOutlined);
    noteRange = range;
    drawNoteRange();
  }

  // The passage's marks sit in the page's own marker layer, placed in page coordinates, so they
  // move with the page as it scrolls instead of being redrawn after it (driver, 8 Dec 2026: the
  // highlight "scrolls with the screen"). A scroll inside a scrolling box redraws them.
  function drawNoteRange() {
    const layer = ensureMarkerRoot();
    for (const el of [...layer.querySelectorAll(".review-surface-note-range")]) el.remove();
    if (!noteRange) return;
    const dx = window.scrollX || 0;
    const dy = window.scrollY || 0;
    for (const rect of [...noteRange.getClientRects()]) {
      if (rect.width <= 0 || rect.height <= 0) continue;
      const mark = document.createElement("div");
      mark.className = "review-surface-text-highlight review-surface-note-range";
      mark.style.position = "absolute";
      mark.style.left = rect.left + dx + "px";
      mark.style.top = rect.top + dy + "px";
      mark.style.width = rect.width + "px";
      mark.style.height = rect.height + "px";
      layer.appendChild(mark);
    }
  }

  /** The passage a text note was written on, as a Range, or null when it cannot be found. */
  function rangeFromTarget(target) {
    if (!target || target.type !== "text-range") return null;
    try {
      const at = (boundary) => {
        const root = boundary && boundary.selector ? safeQuerySelector(boundary.selector) : null;
        if (!(root instanceof Element)) return null;
        /** @type {Node | null} */
        let node = root;
        for (const index of Array.isArray(boundary.path) ? boundary.path : []) {
          node = node && node.childNodes ? node.childNodes[index] : null;
        }
        if (!node) return null;
        const max = node.nodeType === 3 ? node.textContent.length : node.childNodes.length;
        return { node, offset: Math.min(Math.max(0, Number(boundary.offset) || 0), max) };
      };
      const start = at(target.start);
      const end = at(target.end);
      if (start && end) {
        const range = document.createRange();
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
        const said = range.toString().trim().replace(/\s+/g, " ");
        if (!range.collapsed && (!target.text || said === target.text)) return range;
      }
      // The page changed since: find the words again inside the element they were in.
      return findTextRange(safeQuerySelector(target.commonAncestorSelector || target.selector), target.text);
    } catch {
      return null;
    }
  }

  /**
   * A thread's passage as a Range: the words it was started on. Null when it was started on the
   * element as a whole (its passage is then the start of the element's own text, cut where the
   * Thread button cuts it) or the words cannot be found: the element is shown instead, as for a
   * note on an element (driver, round 52: "the exact element that was selected ... be it text or
   * the frame around it").
   */
  function passageRange(el, text) {
    if (!(el instanceof Element) || !text) return null;
    const flat = (/** @type {string} */ s) =>
      String(s || "")
        .trim()
        .replace(/\s+/g, " ");
    const own = flat(/** @type {HTMLElement} */ (el).innerText || el.textContent || "");
    const said = flat(text);
    // the element's own text is sent cut at ELEMENT_TEXT_CUT (context()); the runner flattens its
    // spaces, so a few characters of slack
    if (own.startsWith(said) && said.length >= Math.min(own.length, ELEMENT_TEXT_CUT - 5)) return null;
    return findTextRange(el, said);
  }

  /** The first place `text` appears inside one text node of `root`. */
  function findTextRange(root, text) {
    if (!(root instanceof Element) || !text) return null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent.indexOf(text);
      if (at === -1) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      return range;
    }
    return null;
  }

  function clearTextHighlight() {
    if (!shadow) return;
    for (const el of [...shadow.querySelectorAll(".review-surface-text-highlight")]) el.remove();
  }

  function highlightTextRange(range) {
    clearTextHighlight();
    const root = ensureShadow();
    for (const rect of [...range.getClientRects()]) {
      if (rect.width <= 0 || rect.height <= 0) continue;
      const mark = document.createElement("div");
      mark.className = "review-surface-text-highlight";
      mark.style.left = rect.left + "px";
      mark.style.top = rect.top + "px";
      mark.style.width = rect.width + "px";
      mark.style.height = rect.height + "px";
      root.appendChild(mark);
    }
  }

  function setAnnotationMode(enabled) {
    annotationMode = !!enabled;
    let style = document.getElementById("review-surface-cursor-style");
    if (annotationMode && !style) {
      style = document.createElement("style");
      style.id = "review-surface-cursor-style";
      style.textContent =
        ":where(:root){--review-surface-accent:#f4c95d;--review-surface-annotate-outline:2px solid var(--review-surface-accent);--review-surface-annotate-offset:2px}*{cursor:default!important}[data-review-surface-action],[data-review-surface-action] *{cursor:pointer!important}input,textarea,[contenteditable]:not([contenteditable='false']){cursor:text!important}button,select,label,option,input[type='button'],input[type='submit'],input[type='reset'],input[type='checkbox'],input[type='radio'],input[type='file'],input[type='color'],input[type='range'],input[type='image']{cursor:pointer!important}";
      document.head.appendChild(style);
    }
    if (!annotationMode && style) style.remove();
    if (!annotationMode) closeCard();

    // Freeze Mermaid pan/zoom while annotating so nodes sit at stable screen
    // positions and a click resolves cleanly to one node instead of panning.
    setMermaidFrozen(annotationMode);
  }

  function queuePrompt(prompt, options = {}) {
    postArtifactMessage("review-surface:queuePrompt", { prompt: promptItem(prompt, options) });
  }

  // Deliver one prompt now, on its own: the chrome posts it straight to the agent and
  // leaves the queue exactly as it was, so the reviewer's other drafted annotations
  // still go when they press Send. For an action that must not wait for - or flush -
  // the rest of the review (a "Study" button that starts something beside it).
  function sendPrompt(prompt, options = {}) {
    postArtifactMessage("review-surface:sendPrompt", { prompt: promptItem(prompt, options) });
  }

  function promptItem(prompt, options = {}) {
    const originElement = options.element || document.activeElement || document.body;
    /** @type {{ uid: string, prompt: string, selector: string, tag: string, text: string, target?: unknown, attachments?: Array<{ id: string, name?: string }>, _reviewSurfaceQueueKey?: string, action?: string, point?: { x: number, y: number }, center?: { x: number, y: number } }} */
    const item = {
      ...context(originElement),
      prompt: String(prompt || ""),
    };
    const queueKey = typeof deriveQueueKey === "function" ? deriveQueueKey(originElement, options) : "";
    if (queueKey) item._reviewSurfaceQueueKey = String(queueKey);

    if (options.uid) item.uid = String(options.uid);
    if (options.selector) item.selector = String(options.selector);
    if (options.tag) item.tag = String(options.tag);
    if (options.text) item.text = String(options.text);
    if (options.target) item.target = options.target;
    if (options.action) item.action = String(options.action);
    if (options.point) item.point = options.point;
    if (options.center) item.center = options.center;
    if (options.data) item.prompt += "\n\nContext data:\n" + JSON.stringify(options.data, null, 2);
    // Attach only the client-controllable fields (server-vetted id + display name);
    // the chrome forwards these and the server re-resolves each id (see queuePrompts).
    if (Array.isArray(options.attachments) && options.attachments.length) {
      const attachments = options.attachments
        .filter((attachment) => attachment && attachment.id)
        .map((attachment) =>
          attachment.name
            ? { id: String(attachment.id), name: String(attachment.name) }
            : { id: String(attachment.id) },
        );
      if (attachments.length) item.attachments = attachments;
    }
    return item;
  }

  function sendQueuedPrompts() {
    postArtifactMessage("review-surface:sendQueuedPrompts");
  }

  // The card's extra buttons, in order: the host's declared actions first, then any
  // the page added. Each is `{ id, label, title?, run(context) }`; `run` returning
  // false keeps the card open (e.g. it asked for a note first), anything else closes it.
  /** @type {{ id: string, label: string, title: string, run: (context: any) => unknown }[]} */
  const annotationActions = normalizeAnnotationActions(options.annotationActions).map((action) => ({
    id: action.id,
    label: action.label,
    title: action.title,
    run: (context) => {
      const text = annotationActionPrompt(action, context.note);
      if (!text) {
        context.notify("Write a note first.");
        return false;
      }
      if (action.deliver === "now") context.send(text);
      else context.queue(text);
      return true;
    },
  }));

  function addAnnotationAction(action) {
    const id = String(action?.id || "").trim();
    const label = String(action?.label || "").trim();
    if (!id || !label || typeof action?.run !== "function") {
      throw new TypeError("an annotation action needs an id, a label and a run function");
    }
    const entry = { id, label, title: String(action.title || ""), run: action.run };
    const index = annotationActions.findIndex((existing) => existing.id === id);
    if (index !== -1) annotationActions[index] = entry;
    else annotationActions.push(entry);
    return () => {
      const at = annotationActions.indexOf(entry);
      if (at !== -1) annotationActions.splice(at, 1);
    };
  }

  function endSession() {
    postArtifactMessage("review-surface:endSession");
  }

  const NON_TEXT_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"]);

  // The first `limit` characters of an element's text, read from the DOM without layout. innerText
  // lays out every element it is asked about, and the copy asks about every element, which made it
  // take about a second on a large page. Text nodes are joined with a space so table cells and
  // blocks do not run together; script and style bodies are not page text. Unlike innerText this
  // keeps text the page hides (a closed <details>, say), which a fresh agent can use.
  function leadingText(el, limit) {
    if (NON_TEXT_TAGS.has(el.tagName)) return "";
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.nodeType !== 1
          ? NodeFilter.FILTER_ACCEPT
          : NON_TEXT_TAGS.has(/** @type {Element} */ (node).tagName) || isReviewSurfaceUi(node)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP,
    });
    let text = "";
    while (walker.nextNode()) {
      text += " " + walker.currentNode.nodeValue;
      if (text.length >= limit && text.replace(/\s+/g, " ").trim().length >= limit) break;
    }
    return text.replace(/\s+/g, " ").trim().slice(0, limit);
  }

  // The outline only needs each element's uid, tag and leading text. `context()` also builds a
  // selector, which compares every sibling at every level - quadratic on a long table - so it is
  // kept for diagram nodes, whose tag and label it resolves.
  function snapshotEntry(el) {
    if (el.closest?.(".mermaid")) return context(el);
    return { uid: uid(el), tag: (el.tagName || "").toLowerCase(), text: leadingText(el, 80) };
  }

  function snapshot() {
    const lines = [];

    function walk(el, depth) {
      if (!(el instanceof Element) || depth > 6 || isReviewSurfaceUi(el)) return;

      const c = snapshotEntry(el);
      const name = c.text ? ' "' + c.text.slice(0, 80).replace(/"/g, "'") + '"' : "";
      lines.push("  ".repeat(depth) + "uid=" + c.uid + " " + c.tag + name);
      for (const child of el.children) walk(child, depth + 1);
    }

    walk(document.body, 0);
    return lines.join("\n");
  }

  const layoutAuditSettleMs = 180;
  const layoutAuditMaxWaitMs = 2000;
  const layoutAuditAnimationMaxWaitMs = 4000;
  const layoutAuditStableSampleMs = 120;
  let layoutAuditTimer = 0;
  let layoutAuditRun = 0;
  let lastLayoutAuditSignature = null;
  let layoutAuditPassSequence = 0;
  // One audit pass only reads layout; nothing writes the DOM between its reads, so an element's
  // style, box and ancestor verdicts cannot change under it. They are computed once per pass and
  // shared by every check and every descendant that asks, instead of each check re-walking each
  // element's ancestors (elements x depth x checks style reads). Outside a pass nothing is cached.
  let auditPass = null;

  function styleOf(el) {
    if (!auditPass) return getComputedStyle(el);
    let style = auditPass.style.get(el);
    if (!style) auditPass.style.set(el, (style = getComputedStyle(el)));
    return style;
  }

  function rectOf(el) {
    if (!auditPass) return el.getBoundingClientRect();
    let rect = auditPass.rect.get(el);
    if (!rect) auditPass.rect.set(el, (rect = el.getBoundingClientRect()));
    return rect;
  }

  function memoized(name, el, compute) {
    if (!auditPass) return compute();
    const cache = auditPass[name] || (auditPass[name] = new Map());
    if (cache.has(el)) return cache.get(el);
    const value = compute();
    cache.set(el, value);
    return value;
  }

  function isAuditRoot(node) {
    return !node || node === document.body || node === document.documentElement;
  }

  function toPixelNumber(value) {
    const parsed = Number.parseFloat(String(value || "0"));
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function roundedOverflowPx(value) {
    return Math.round(Math.max(0, value) * 10) / 10;
  }

  function elementText(el) {
    return String(el?.innerText || el?.textContent || "")
      .trim()
      .replace(/\s+/g, " ");
  }

  function directText(el) {
    return [...(el?.childNodes || [])]
      .filter((node) => node.nodeType === 3)
      .map((node) => String(node.textContent || ""))
      .join(" ")
      .trim()
      .replace(/\s+/g, " ");
  }

  function isRequiredControl(el) {
    if (!el?.matches?.("button,input,select,textarea,a[href],summary,[data-review-surface-action],[role]"))
      return false;
    if (el.matches("input[type='hidden'],[disabled],[aria-disabled='true']")) return false;
    if (!el.hasAttribute("role")) return true;
    return new Set(["button", "link", "checkbox", "radio", "switch", "textbox", "combobox"]).has(
      String(el.getAttribute("role") || "").toLowerCase(),
    );
  }

  function isSemanticTextBoundary(el) {
    return Boolean(
      el?.matches?.(
        "p,h1,h2,h3,h4,h5,h6,button,label,a[href],li,dt,dd,th,td,legend,figcaption,summary,[role='button'],[role='link'],[role='alert'],[role='status']",
      ),
    );
  }

  function hasSemanticTextBoundaryAncestor(el) {
    return semanticTextBoundaryUpFrom(el?.parentElement);
  }

  function semanticTextBoundaryUpFrom(node) {
    if (isAuditRoot(node)) return false;
    return memoized(
      "semanticBoundary",
      node,
      () => isSemanticTextBoundary(node) || semanticTextBoundaryUpFrom(node.parentElement),
    );
  }

  function auditedText(el) {
    return isSemanticTextBoundary(el) ? elementText(el) : directText(el);
  }

  function rectArea(rect) {
    return Math.max(0, rect.width) * Math.max(0, rect.height);
  }

  function isVisibleForLayoutAudit(el, rect = rectOf(el)) {
    if (!el || isReviewSurfaceUi(el) || rect.width <= 0 || rect.height <= 0) return false;
    return chainIsShown(el);
  }

  function chainIsShown(node) {
    if (!node || node.nodeType !== 1) return true;
    return memoized("shown", node, () => {
      const style = styleOf(node);
      const opacity = Number.parseFloat(style.opacity || "1");
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.contentVisibility === "hidden" ||
        (Number.isFinite(opacity) && opacity <= 0.01)
      ) {
        return false;
      }
      return chainIsShown(node.parentElement);
    });
  }

  function isIntentionalHorizontalScroller(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    const overflowX = styleOf(el).overflowX;
    return overflowX === "auto" || overflowX === "scroll";
  }

  function isIntentionalVerticalScroller(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    const overflowY = styleOf(el).overflowY;
    return overflowY === "auto" || overflowY === "scroll";
  }

  function hasIntentionalHorizontalScrollerAncestor(el) {
    if (!el || el.nodeType !== 1 || isAuditRoot(el)) return false;
    return memoized(
      "hScroller",
      el,
      () => isIntentionalHorizontalScroller(el) || hasIntentionalHorizontalScrollerAncestor(el.parentElement),
    );
  }

  function hasReachableVerticalScrollerAncestor(el) {
    return reachableVerticalScrollerUpFrom(el?.parentElement);
  }

  function reachableVerticalScrollerUpFrom(node) {
    if (isAuditRoot(node)) return false;
    return memoized("vScroller", node, () => {
      if (isIntentionalVerticalScroller(node)) {
        const rect = rectOf(node);
        if (rect.bottom > 0 && rect.top < (window.innerHeight || 0)) return true;
      }
      return reachableVerticalScrollerUpFrom(node.parentElement);
    });
  }

  function rootVerticalScrollLocked() {
    const values = [document.documentElement, document.body].filter(Boolean).map((node) => styleOf(node).overflowY);
    return values.some((value) => value === "hidden" || value === "clip");
  }

  function paddingBoxRect(el) {
    const rect = rectOf(el);
    const style = styleOf(el);
    return {
      left: rect.left + toPixelNumber(style.borderLeftWidth),
      right: rect.right - toPixelNumber(style.borderRightWidth),
      top: rect.top + toPixelNumber(style.borderTopWidth),
      bottom: rect.bottom - toPixelNumber(style.borderBottomWidth),
    };
  }

  function textNodesForAudit(el) {
    const descendants = isSemanticTextBoundary(el);
    const nodes = [];
    const pending = [...(el?.childNodes || [])];
    while (pending.length > 0) {
      const node = pending.shift();
      if (!node) continue;
      if (node.nodeType === 3) {
        if (String(node.textContent || "").trim()) nodes.push(node);
      } else if (descendants && node.nodeType === 1) {
        pending.unshift(...(node.childNodes || []));
      }
    }
    return nodes;
  }

  function textFragmentsForAudit(el) {
    const fragments = [];
    for (const textNode of textNodesForAudit(el)) {
      const range = document.createRange();
      range.selectNodeContents(textNode);
      fragments.push(...[...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0));
      range.detach?.();
    }
    return fragments;
  }

  function isIntentionalTextTruncation(style) {
    return style.textOverflow === "ellipsis" || Number.parseInt(style.webkitLineClamp || "0", 10) > 0;
  }

  function hasVisualMask(style) {
    const maskImage = String(style.maskImage || style.webkitMaskImage || "none").toLowerCase();
    const clipPath = String(style.clipPath || "none").toLowerCase();
    return (maskImage !== "none" && maskImage !== "") || (clipPath !== "none" && clipPath !== "");
  }

  function isRoundedOverflowMask(style) {
    const clips =
      style.overflowX === "hidden" ||
      style.overflowX === "clip" ||
      style.overflowY === "hidden" ||
      style.overflowY === "clip";
    if (!clips) return false;
    return [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomRightRadius,
      style.borderBottomLeftRadius,
    ].some((value) => toPixelNumber(value) > 0);
  }

  function isDiagramLayoutElement(el) {
    return Boolean(el?.closest?.(".mermaid,svg,[data-review-surface-ui]"));
  }

  function hasVisualMaskAncestor(el) {
    if (!el || el.nodeType !== 1) return false;
    return memoized("mask", el, () => {
      const style = styleOf(el);
      return hasVisualMask(style) || isRoundedOverflowMask(style) || hasVisualMaskAncestor(el.parentElement);
    });
  }

  // Nearest clipping ancestor first. The list is shared between descendants within a pass, so
  // callers only read it.
  function clippingBoundariesFor(el) {
    return clippingBoundariesUpFrom(el?.parentElement);
  }

  function clippingBoundariesUpFrom(node) {
    if (isAuditRoot(node)) return [];
    return memoized("clipping", node, () => {
      const style = styleOf(node);
      const axes = [];
      if (style.overflowX === "hidden" || style.overflowX === "clip") axes.push("horizontal");
      if (style.overflowY === "hidden" || style.overflowY === "clip") axes.push("vertical");
      const above = clippingBoundariesUpFrom(node.parentElement);
      if (axes.length > 0 && !hasVisualMask(style) && !isRoundedOverflowMask(style)) {
        return [{ el: node, box: paddingBoxRect(node), axes }, ...above];
      }
      return above;
    });
  }

  function isStandardVisuallyHidden(el, style, rect) {
    const positioned = style.position === "absolute" || style.position === "fixed";
    const clipped = style.overflowX === "hidden" || style.overflowX === "clip";
    const legacyClip = String(style.clip || "").toLowerCase();
    const clipPath = String(style.clipPath || "").toLowerCase();
    const hasClip = legacyClip !== "auto" || (clipPath !== "none" && clipPath !== "");
    return positioned && clipped && rect.width <= 2 && rect.height <= 2 && (style.whiteSpace === "nowrap" || hasClip);
  }

  function hasStandardVisuallyHiddenAncestor(el) {
    if (!el || el.nodeType !== 1) return false;
    return memoized(
      "visuallyHidden",
      el,
      () =>
        isStandardVisuallyHidden(el, styleOf(el), rectOf(el)) || hasStandardVisuallyHiddenAncestor(el.parentElement),
    );
  }

  function isExcludedLayoutAuditElement(el) {
    return isDiagramLayoutElement(el) || hasVisualMaskAncestor(el) || hasStandardVisuallyHiddenAncestor(el);
  }

  // A pass reads every checked element's geometry and text, about 45 ms per 1,000 elements in
  // Chromium, and blocks the page while it runs. Past the cap only controls are checked: they are
  // few and cheap, so a broken button anywhere on a large page is still found while the long tail
  // of text goes unchecked.
  const layoutAuditElementCap = 2000;

  function collectLayoutAuditElements() {
    const elements = [...(document.body?.querySelectorAll("*") || [])].filter(
      (el) => el instanceof Element && !isReviewSurfaceUi(el),
    );
    if (elements.length <= layoutAuditElementCap) return elements;
    return elements
      .slice(0, layoutAuditElementCap)
      .concat(elements.slice(layoutAuditElementCap).filter((el) => isRequiredControl(el)));
  }

  function pushLayoutFinding(findings, seen, finding) {
    if (finding.severity !== "error") return;
    const selectorValue = finding.selector || "";
    const axis = finding.axis === "vertical" ? "vertical" : "horizontal";
    const key = `${finding.kind}:${selectorValue}:${axis}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({
      selector: selectorValue,
      kind: String(finding.kind || "layout-failure"),
      axis,
      overflowPx: roundedOverflowPx(finding.overflowPx),
      viewportWidth: Math.round(Number(finding.viewportWidth) || window.innerWidth || 0),
      severity: "error",
    });
  }

  function auditSevereTextOverflow(el, viewportWidth, findings, seen, animationTargets, failedRoots) {
    if (el === document.body || el === document.documentElement) return;
    if (isExcludedLayoutAuditElement(el)) return;
    if (!auditedText(el)) return;
    if (!isSemanticTextBoundary(el) && hasSemanticTextBoundaryAncestor(el)) return;
    if (failedRoots.some((root) => root.contains(el))) return;
    if (isAnimationAssociatedWithElement(el, animationTargets)) return;

    const rect = rectOf(el);
    if (!isVisibleForLayoutAudit(el, rect)) return;
    const style = styleOf(el);
    const fragments = textFragmentsForAudit(el);
    let severe = classifySevereTextOverflow({
      fragments,
      box: paddingBoxRect(el),
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      isTruncated: isIntentionalTextTruncation(style),
      isVisuallyHidden: false,
    });
    let failureRoot = el;
    for (const boundary of clippingBoundariesFor(el)) {
      const ancestorFailure = classifySevereTextOverflow({
        fragments,
        box: boundary.box,
        overflowX: boundary.axes.includes("horizontal") ? "hidden" : "auto",
        overflowY: boundary.axes.includes("vertical") ? "hidden" : "auto",
        isTruncated: isIntentionalTextTruncation(style),
        isVisuallyHidden: false,
      });
      if (ancestorFailure && (!severe || ancestorFailure.overflowPx > severe.overflowPx)) {
        severe = ancestorFailure;
        failureRoot = boundary.el;
      }
    }
    if (!severe) return;

    failedRoots.push(failureRoot);
    pushLayoutFinding(findings, seen, {
      selector: selector(failureRoot),
      kind: severe.kind,
      axis: severe.axis,
      overflowPx: severe.overflowPx,
      viewportWidth,
      severity: "error",
    });
  }

  function materiallyEscapesViewport(rect, viewportWidth, minOutsidePx) {
    return classifyMaterialRectEscape({
      rect,
      boundary: { left: 0, right: viewportWidth, top: 0, bottom: window.innerHeight || 0 },
      axes: ["horizontal"],
      minOutsidePx,
    });
  }

  function elementHasMaterialViewportEscape(el, viewportWidth, animationTargets) {
    if (hasIntentionalHorizontalScrollerAncestor(el)) return false;
    if (isAnimationAssociatedWithElement(el, animationTargets)) return false;
    if (isExcludedLayoutAuditElement(el)) return false;
    if (!isSemanticTextBoundary(el) && hasSemanticTextBoundaryAncestor(el)) return false;

    const rect = rectOf(el);
    if (!isVisibleForLayoutAudit(el, rect)) return false;
    const style = styleOf(el);
    const positioned = style.position === "absolute" || style.position === "fixed" || style.position === "sticky";
    if (positioned && !isRequiredControl(el)) return false;
    if (isRequiredControl(el)) {
      return materiallyEscapesViewport(rect, viewportWidth, 4)?.side === "end";
    }
    if (!auditedText(el)) return false;
    const materialPx = Math.max(24, viewportWidth * 0.05);
    return textFragmentsForAudit(el).some(
      (fragment) => materiallyEscapesViewport(fragment, viewportWidth, materialPx)?.side === "end",
    );
  }

  function auditUnreachableLeftText(el, viewportWidth, findings, seen, animationTargets) {
    if (hasIntentionalHorizontalScrollerAncestor(el)) return;
    if (isAnimationAssociatedWithElement(el, animationTargets)) return;
    if (isExcludedLayoutAuditElement(el)) return;
    if (!isSemanticTextBoundary(el) && hasSemanticTextBoundaryAncestor(el)) return;
    if (!auditedText(el)) return;
    const rect = rectOf(el);
    if (!isVisibleForLayoutAudit(el, rect)) return;
    const style = styleOf(el);
    if (["absolute", "fixed", "sticky"].includes(style.position) && !isRequiredControl(el)) return;
    const materialPx = Math.max(24, viewportWidth * 0.05);
    let escape = null;
    for (const fragment of textFragmentsForAudit(el)) {
      const candidate = materiallyEscapesViewport(fragment, viewportWidth, materialPx);
      if (candidate?.side === "start" && (!escape || candidate.overflowPx > escape.overflowPx)) escape = candidate;
    }
    if (!escape) return;
    pushLayoutFinding(findings, seen, {
      selector: selector(el),
      kind: "viewport-unreachable-content",
      axis: "horizontal",
      overflowPx: escape.overflowPx,
      viewportWidth,
      severity: "error",
    });
  }

  function auditRequiredControlBounds(el, viewportWidth, findings, seen, animationTargets, failedRoots) {
    if (!isRequiredControl(el) || isExcludedLayoutAuditElement(el)) return;
    if (isAnimationAssociatedWithElement(el, animationTargets)) return;
    const rect = rectOf(el);
    if (!isVisibleForLayoutAudit(el, rect)) return;

    let clipped = null;
    for (const boundary of clippingBoundariesFor(el)) {
      const escape = classifyMaterialRectEscape({ rect, boundary: boundary.box, axes: boundary.axes });
      if (escape && (!clipped || escape.overflowPx > clipped.escape.overflowPx)) clipped = { boundary, escape };
    }
    if (clipped && !failedRoots.some((root) => root === clipped.boundary.el || root.contains(clipped.boundary.el))) {
      failedRoots.push(clipped.boundary.el);
      pushLayoutFinding(findings, seen, {
        selector: selector(clipped.boundary.el),
        kind: "clipped-control",
        axis: clipped.escape.axis,
        overflowPx: clipped.escape.overflowPx,
        viewportWidth,
        severity: "error",
      });
    }

    const horizontal = hasIntentionalHorizontalScrollerAncestor(el)
      ? null
      : materiallyEscapesViewport(rect, viewportWidth, 4);
    if (horizontal?.side === "start") {
      pushLayoutFinding(findings, seen, {
        selector: selector(el),
        kind: "viewport-unreachable-control",
        axis: "horizontal",
        overflowPx: horizontal.overflowPx,
        viewportWidth,
        severity: "error",
      });
    }

    const style = styleOf(el);
    const fixedToViewport = style.position === "fixed" || style.position === "sticky";
    const lockedToViewport = rootVerticalScrollLocked() && !hasReachableVerticalScrollerAncestor(el);
    const scrollY = Number(window.scrollY || window.pageYOffset || 0);
    const verticalRect =
      fixedToViewport || lockedToViewport
        ? rect
        : {
            top: rect.top + scrollY,
            bottom: rect.bottom + scrollY,
            height: rect.height,
          };
    const verticalBoundary =
      fixedToViewport || lockedToViewport
        ? { top: 0, bottom: window.innerHeight || 0 }
        : { top: 0, bottom: document.documentElement.scrollHeight };
    const vertical = classifyMaterialRectEscape({
      rect: verticalRect,
      boundary: verticalBoundary,
      axes: ["vertical"],
    });
    if (vertical) {
      pushLayoutFinding(findings, seen, {
        selector: selector(el),
        kind: "viewport-unreachable-control",
        axis: "vertical",
        overflowPx: vertical.overflowPx,
        viewportWidth,
        severity: "error",
      });
    }
  }

  function backgroundIsOpaque(el) {
    const style = styleOf(el);
    if (Number.parseFloat(style.opacity || "1") < 0.95) return false;
    const color = String(style.backgroundColor || "")
      .trim()
      .toLowerCase();
    if (!color || color === "transparent") return false;
    const rgba = color.match(/^rgba?\(([^)]+)\)$/);
    if (!rgba) return false;
    const parts = rgba[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 4) return true;
    const alpha = Number(parts[3]);
    return Number.isFinite(alpha) && alpha >= 0.95;
  }

  function effectiveOpacityTo(node, stopParent) {
    let opacity = 1;
    let current = node;
    while (current && current !== stopParent) {
      const value = Number.parseFloat(styleOf(current).opacity || "1");
      if (Number.isFinite(value)) opacity *= value;
      current = current.parentElement;
    }
    return opacity;
  }

  function opaqueSiblingBlocker(el, point, animationTargets) {
    const top = document.elementFromPoint(point.x, point.y);
    if (!(top instanceof Element) || top === el || el.contains(top) || top.contains(el) || isReviewSurfaceUi(top))
      return null;

    const targetAncestors = [];
    let targetNode = el;
    while (targetNode && targetNode !== document.body && targetNode !== document.documentElement) {
      targetAncestors.push(targetNode);
      targetNode = targetNode.parentElement;
    }

    let node = top;
    let foundOpaqueSurface = false;
    while (node && node !== document.body && node !== document.documentElement) {
      if (isAnimationAssociatedWithElement(node, animationTargets)) return null;
      if (backgroundIsOpaque(node)) foundOpaqueSurface = true;
      const siblingOf = targetAncestors.find((target) => target.parentElement === node.parentElement);
      if (siblingOf && foundOpaqueSurface && effectiveOpacityTo(top, node.parentElement) >= 0.95) return node;
      node = node.parentElement;
    }
    return null;
  }

  function fragmentSamplePoints(fragment) {
    const xs = [0.2, 0.5, 0.8];
    const ys = [0.2, 0.5, 0.8];
    return xs.flatMap((xRatio) =>
      ys.map((yRatio) => ({
        x: fragment.left + fragment.width * xRatio,
        y: fragment.top + fragment.height * yRatio,
      })),
    );
  }

  function auditSevereTextOcclusion(elements, viewportWidth, findings, seen, animationTargets) {
    const candidates = elements
      .filter((el) => !isExcludedLayoutAuditElement(el))
      .filter((el) => {
        const text = auditedText(el);
        return text.length >= 8 || (text.length > 0 && isRequiredControl(el));
      })
      .filter((el) => isSemanticTextBoundary(el) || !hasSemanticTextBoundaryAncestor(el))
      .filter((el) => isVisibleForLayoutAudit(el))
      .filter((el) => styleOf(el).position === "static")
      .filter((el) => !isAnimationAssociatedWithElement(el, animationTargets))
      .slice(0, 200);
    const failedRoots = [];

    for (const el of candidates) {
      if (failedRoots.some((root) => root.contains(el))) continue;
      const blockers = new Map();
      let totalSamples = 0;
      for (const fragment of textFragmentsForAudit(el)) {
        if (rectArea(fragment) < 16) continue;
        for (const point of fragmentSamplePoints(fragment)) {
          if (point.x < 0 || point.y < 0 || point.x > viewportWidth || point.y > window.innerHeight) continue;
          totalSamples += 1;
          const blocker = opaqueSiblingBlocker(el, point, animationTargets);
          if (blocker) blockers.set(blocker, (blockers.get(blocker) || 0) + 1);
        }
      }
      const occludedSamples = Math.max(0, ...blockers.values());
      if (!isNearTotalOcclusion({ occludedSamples, totalSamples })) continue;
      failedRoots.push(el);
      pushLayoutFinding(findings, seen, {
        selector: selector(el),
        kind: "overlapping-text",
        axis: "horizontal",
        overflowPx: 0,
        viewportWidth,
        severity: "error",
      });
    }
  }

  function auditLayout() {
    auditPass = { style: new Map(), rect: new Map() };
    try {
      return auditLayoutPass();
    } finally {
      auditPass = null;
    }
  }

  function auditLayoutPass() {
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const findings = [];
    const seen = new Set();
    const elements = collectLayoutAuditElements();
    const animationTargets = activeAnimationTargets();
    const pageOverflowPx = document.documentElement.scrollWidth - viewportWidth;
    const escapedContent = elements.some((el) => elementHasMaterialViewportEscape(el, viewportWidth, animationTargets));
    if (isMaterialPageOverflow({ overflowPx: pageOverflowPx, viewportWidth, hasEscapedContent: escapedContent })) {
      pushLayoutFinding(findings, seen, {
        selector: "html",
        kind: "page-horizontal-overflow",
        axis: "horizontal",
        overflowPx: pageOverflowPx,
        viewportWidth,
        severity: "error",
      });
    }

    const failedClippingRoots = [];
    for (const el of elements) {
      auditRequiredControlBounds(el, viewportWidth, findings, seen, animationTargets, failedClippingRoots);
    }
    for (const el of elements) {
      auditUnreachableLeftText(el, viewportWidth, findings, seen, animationTargets);
    }
    for (const el of elements) {
      auditSevereTextOverflow(el, viewportWidth, findings, seen, animationTargets, failedClippingRoots);
    }
    auditSevereTextOcclusion(elements, viewportWidth, findings, seen, animationTargets);
    return findings;
  }

  function waitForDocumentFontsReady() {
    try {
      if (document.fonts?.ready) return document.fonts.ready.catch(() => {});
    } catch {
      // Ignore font readiness failures. The ResizeObserver settle below is still a safety net.
    }
    return Promise.resolve();
  }

  function waitForAnimationFrames(count) {
    return new Promise((resolve) => {
      function step(remaining) {
        if (remaining <= 0) {
          resolve();
          return;
        }
        const next = () => step(remaining - 1);
        if (window.requestAnimationFrame) {
          window.requestAnimationFrame(next);
        } else {
          window.setTimeout(next, 16);
        }
      }
      step(count);
    });
  }

  function waitForResizeObserverSettle() {
    return new Promise((resolve) => {
      let observer = null;
      let settleTimer = 0;
      let maxTimer = 0;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (settleTimer) window.clearTimeout(settleTimer);
        if (maxTimer) window.clearTimeout(maxTimer);
        if (observer) observer.disconnect();
        resolve();
      };
      const scheduleFinish = () => {
        if (settleTimer) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(finish, layoutAuditSettleMs);
      };

      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(scheduleFinish);
        const observed = [document.documentElement, document.body, ...[...(document.body?.querySelectorAll("*") || [])]]
          .filter(Boolean)
          .slice(0, 800);
        for (const el of observed) observer.observe(el);
      }

      scheduleFinish();
      maxTimer = window.setTimeout(finish, layoutAuditMaxWaitMs);
    });
  }

  function waitForDomHydrationQuiescence() {
    return new Promise((resolve) => {
      if (typeof MutationObserver === "undefined" || !document.documentElement) {
        resolve(false);
        return;
      }
      let observer = null;
      let settleTimer = 0;
      let maxTimer = 0;
      let done = false;
      const finish = (quiescent) => {
        if (done) return;
        done = true;
        if (settleTimer) window.clearTimeout(settleTimer);
        if (maxTimer) window.clearTimeout(maxTimer);
        observer?.disconnect();
        resolve(quiescent);
      };
      const scheduleFinish = () => {
        if (settleTimer) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => finish(true), layoutAuditSettleMs);
      };

      observer = new MutationObserver(scheduleFinish);
      observer.observe(document.documentElement, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
      scheduleFinish();
      maxTimer = window.setTimeout(() => finish(false), layoutAuditMaxWaitMs);
    });
  }

  function animationTarget(animation) {
    const target = /** @type {any} */ (animation.effect)?.target;
    if (target instanceof Element) return target;
    return target?.element instanceof Element ? target.element : null;
  }

  function activeDocumentAnimations() {
    if (typeof document.getAnimations !== "function") return [];
    return document
      .getAnimations()
      .filter((animation) => ["running", "pending"].includes(String(animation.playState)))
      .filter((animation) => !isReviewSurfaceUi(animationTarget(animation)));
  }

  function activeAnimationTargets() {
    return activeDocumentAnimations().map(animationTarget).filter(Boolean);
  }

  function isAnimationAssociatedWithElement(el, targets) {
    return targets.some((target) => target === el || target.contains(el) || el.contains(target));
  }

  async function waitForFiniteAnimationsSettle() {
    const finite = activeDocumentAnimations().filter((animation) => {
      const endTime = Number(animation.effect?.getComputedTiming?.().endTime);
      return Number.isFinite(endTime);
    });
    // Infinite animations are allowed to continue while the audit reports stable findings that
    // are unrelated to their targets. Completeness only waits for finite animations to settle;
    // active animation targets are still used by the audit to suppress motion-associated noise.
    if (finite.length === 0) return true;

    let settled = false;
    await Promise.race([
      Promise.all(finite.map((animation) => animation.finished.catch(() => {}))).then(() => {
        settled = true;
      }),
      new Promise((resolve) => window.setTimeout(resolve, layoutAuditAnimationMaxWaitMs)),
    ]);
    if (!settled) {
      for (const animation of finite) animation.finished.then(scheduleLayoutAudit, scheduleLayoutAudit);
    }
    return settled;
  }

  // A diagnostic pass reports its own completeness. An incomplete pass is uncertainty, never
  // evidence that a previously detected failure is gone - the inbox preserves prior warnings as
  // `unverified` instead of clearing them.
  function publishLayoutAudit(findings, complete, targetPresenceComplete = false) {
    const severe = findings.filter((finding) => finding?.severity === "error");
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const signature = JSON.stringify({ complete, targetPresenceComplete, viewportWidth, severe });
    if (signature === lastLayoutAuditSignature) return;
    lastLayoutAuditSignature = signature;
    postArtifactMessage("review-surface:layoutDiagnostics", {
      complete,
      artifact_revision: artifactRevision,
      artifact_pass_sequence: ++layoutAuditPassSequence,
      target_presence_complete: targetPresenceComplete === true,
      viewport_width: viewportWidth,
      findings: severe,
    });
  }

  async function runLayoutAudit(runId) {
    await waitForDocumentFontsReady();
    await waitForResizeObserverSettle();
    const animationsSettled = await waitForFiniteAnimationsSettle();
    await waitForAnimationFrames(2);
    if (runId !== layoutAuditRun) return;

    const first = auditLayout();
    await new Promise((resolve) => window.setTimeout(resolve, layoutAuditStableSampleMs));
    await waitForAnimationFrames(2);
    if (runId !== layoutAuditRun) return;
    const second = auditLayout();
    const domHydrationQuiescent = await waitForDomHydrationQuiescence();
    if (runId !== layoutAuditRun) return;
    // Only findings seen in two passes are reported, so an empty second pass already decides the
    // result: the third pass would be intersected with nothing.
    const final = domHydrationQuiescent && second.length > 0 ? auditLayout() : second;
    const targetPresenceComplete = document.readyState === "complete" && domHydrationQuiescent;
    publishLayoutAudit(
      findStableLayoutFindings(domHydrationQuiescent ? second : first, final),
      animationsSettled && targetPresenceComplete,
      targetPresenceComplete,
    );
  }

  function scheduleLayoutAudit() {
    if (layoutAuditTimer) window.clearTimeout(layoutAuditTimer);
    const runId = ++layoutAuditRun;
    layoutAuditTimer = window.setTimeout(() => {
      runLayoutAudit(runId).catch(() => {
        if (runId === layoutAuditRun) publishLayoutAudit([], false);
      });
    }, 50);
  }

  // What would still visibly change once the page is shown: subresources and scripts finishing (the
  // load event), web fonts swapping in, and Mermaid diagrams replacing their source text. The chrome
  // reveals on this signal; it does not wait for the layout audit, which only feeds the inbox.
  const readyToShowMaxWaitMs = 3000;

  function waitForDocumentLoad() {
    if (document.readyState === "complete") return Promise.resolve();
    return new Promise((resolve) => window.addEventListener("load", () => resolve(), { once: true }));
  }

  function diagramsDrawn() {
    return [...document.querySelectorAll(".mermaid")].every((el) => el.querySelector("svg"));
  }

  function waitForDiagrams(gaveUp) {
    return new Promise((resolve) => {
      const check = () => (gaveUp() || diagramsDrawn() ? resolve() : window.setTimeout(check, 30));
      check();
    });
  }

  async function announceReadyToShow() {
    let timedOut = false;
    await Promise.race([
      Promise.all([waitForDocumentLoad(), waitForDocumentFontsReady()]).then(() => waitForDiagrams(() => timedOut)),
      new Promise((resolve) =>
        window.setTimeout(() => {
          timedOut = true;
          resolve();
        }, readyToShowMaxWaitMs),
      ),
    ]);
    await waitForAnimationFrames(2);
    postArtifactMessage("review-surface:readyToShow", { artifact_revision: artifactRevision });
  }

  function startLayoutAudit() {
    announceReadyToShow().catch(() => {});
    scheduleLayoutAudit();
    window.addEventListener("load", scheduleLayoutAudit, { once: true });
    window.addEventListener("resize", scheduleLayoutAudit, { passive: true });
    window.addEventListener("animationend", scheduleLayoutAudit, { passive: true });
    window.addEventListener("transitionend", scheduleLayoutAudit, { passive: true });
  }

  // The narrow fatal path. A local subresource the artifact declares but the server cannot serve
  // makes the review unusable rather than merely mislaid, so it bypasses the passive inbox. Only
  // same-document (relative or /artifact/-rooted) references count; a remote CDN outage is the
  // viewer's network, not a defect in the artifact.
  function reportLocalAssetFailure(event) {
    const el = event.target;
    if (!(el instanceof Element) || isReviewSurfaceUi(el)) return;
    const tag = String(el.tagName || "").toLowerCase();
    if (!["img", "script", "link", "source", "video", "audio", "iframe"].includes(tag)) return;
    const raw = String(el.getAttribute("src") || el.getAttribute("href") || "");
    if (!raw) return;
    let resolved;
    try {
      resolved = new URL(raw, document.baseURI);
    } catch {
      return;
    }
    if (resolved.origin !== window.location.origin) return;
    postArtifactMessage("review-surface:artifactAssetFailure", {
      detail: "<" + tag + "> could not load " + resolved.pathname,
    });
  }

  window.addEventListener("error", reportLocalAssetFailure, true);

  // ---------------------------------------------------------------------------
  // Review-context preservation. A live reload replaces this document wholesale, so anything the
  // user typed or answered inside it is lost unless the chrome replays it. Review Surface only ever
  // replays state it owns: an open annotation card, and controls inside a `data-review-surface-question`
  // scope (the documented Review Surface input contract). Application-owned form state is left alone
  // because Review Surface cannot tell an intentional reset from a preserved answer.
  // ---------------------------------------------------------------------------

  let activeCardContext = null;
  // Where the visible part of this frame starts and ends, in frame coordinates, as the chrome last
  // reported it. A phone keyboard covers the frame without resizing it on iOS, and focusing a text
  // field pans the top window, so nothing inside the frame can measure either; null until the
  // chrome says otherwise.
  let hostVisibleTop = null;
  let hostVisibleBottom = null;
  // Re-places the open annotation card; null when no card is open.
  let repositionActiveCard = null;
  // The open note or report box itself, or null.
  /** @type {HTMLElement | null} */
  let activeCardBox = null;
  let reviewStateTimer = 0;
  let draftRestoreTimer = 0;
  const REVIEW_DRAFT_ANCHOR_SETTLE_MS = 1500;

  // A card the user opened ends the pending late restore for good, not just for the instant the
  // settle timer happens to fire: closing that card reports `card: null`, which retires the stored
  // draft, so a restore landing afterwards would put text the chrome no longer holds back on
  // screen and back into persistence over a card the user already dismissed.
  function cancelPendingDraftRestore() {
    if (!draftRestoreTimer) return;
    window.clearTimeout(draftRestoreTimer);
    draftRestoreTimer = 0;
  }

  function safeQuerySelector(selector) {
    try {
      return document.querySelector(String(selector || ""));
    } catch {
      return null;
    }
  }

  function reviewSurfaceQuestionControls() {
    const entries = [];
    for (const scope of document.querySelectorAll("[data-review-surface-question]")) {
      const question = String(scope.getAttribute("data-review-surface-question") || "");
      const controls = [...scope.querySelectorAll("input,select,textarea")];
      controls.forEach((el, index) => {
        const control = /** @type {any} */ (el);
        const type = String(control.getAttribute("type") || control.type || "text").toLowerCase();
        if (["button", "submit", "reset", "file", "image", "password"].includes(type)) return;
        if (entries.length >= 200) return;
        entries.push({
          el: control,
          key: [
            question,
            String(control.getAttribute("name") || control.id || ""),
            type,
            String(control.getAttribute("value") || ""),
          ]
            .join("|")
            .slice(0, 300),
          index,
          question,
          type,
        });
      });
    }
    return entries;
  }

  function collectReviewState() {
    const card = shadow ? shadow.querySelector(".review-surface-annotation-card") : null;
    const textarea = card ? card.querySelector("textarea") : null;
    const text = textarea ? String(textarea.value || "") : "";
    return {
      // A text-range card is anchored to a live Range, which a reload invalidates - restoring it
      // could point the annotation at different text, so only element cards come back.
      card:
        activeCardContext && !activeReport && activeCardContext.tag !== "text" && text.trim()
          ? { selector: String(activeCardContext.selector || ""), text: text.slice(0, 4000) }
          : null,
      fields: reviewSurfaceQuestionControls().map((entry) => ({
        key: entry.key,
        index: entry.index,
        question: entry.question,
        type: entry.type,
        value: String(entry.el.value === undefined || entry.el.value === null ? "" : entry.el.value).slice(0, 2000),
        checked: entry.type === "checkbox" || entry.type === "radio" ? Boolean(entry.el.checked) : null,
      })),
    };
  }

  function scheduleReviewStateReport() {
    if (reviewStateTimer) window.clearTimeout(reviewStateTimer);
    reviewStateTimer = window.setTimeout(() => {
      reviewStateTimer = 0;
      postArtifactMessage("review-surface:reviewState", { state: collectReviewState() });
    }, 120);
  }

  function restoreReviewState(state) {
    if (!state || typeof state !== "object") return;
    const fields = Array.isArray(state.fields) ? state.fields : [];
    if (fields.length) {
      const entries = reviewSurfaceQuestionControls();
      for (const field of fields) {
        const match =
          entries.find((entry) => entry.key === field.key) ||
          entries.find((entry) => entry.question === field.question && entry.index === field.index);
        if (!match) continue;
        // No synthetic change/input events: the artifact's own handlers queue prompts, and
        // replaying them would silently re-queue answers the user already sent.
        if (field.checked === null) match.el.value = String(field.value ?? "");
        else match.el.checked = Boolean(field.checked);
      }
    }
    const card = state.card;
    if (!card || !card.selector || !String(card.text || "").trim()) return;
    const target = safeQuerySelector(card.selector);
    if (!target) {
      // The load event says the document parsed, not that it finished rendering: a section this
      // page builds in script, or a Mermaid diagram, arrives later. Ask again once it has had
      // time to appear, and restore the card if it did. Only then is the anchor's absence an
      // answer worth reporting - the chrome cannot see into this document, and a draft it is
      // never told about is retried against every later load.
      cancelPendingDraftRestore();
      draftRestoreTimer = window.setTimeout(() => {
        draftRestoreTimer = 0;
        // The user may have opened a card of their own inside the settle window, and
        // `showAnnotationCard` closes whatever is open before it draws. Restoring over live
        // typing destroys text nothing has carried to the chrome yet, so a card on screen ends
        // this attempt: the draft is still stored, and the next load tries again.
        if (activeCardContext) return;
        const late = safeQuerySelector(card.selector);
        if (late) {
          showAnnotationCard(late, { restoreText: String(card.text) });
          return;
        }
        postArtifactMessage("review-surface:reviewDraftUnrestorable", { selector: String(card.selector) });
      }, REVIEW_DRAFT_ANCHOR_SETTLE_MS);
      return;
    }
    showAnnotationCard(target, { restoreText: String(card.text) });
  }

  document.addEventListener("change", (event) => {
    const el = event.target;
    if (el instanceof Element && el.closest("[data-review-surface-question]")) scheduleReviewStateReport();
  });
  document.addEventListener("input", (event) => {
    const el = event.target;
    if (el instanceof Element && el.closest("[data-review-surface-question]")) scheduleReviewStateReport();
  });

  function ensureShadow() {
    if (shadow) return shadow;

    const host = document.createElement("div");
    host.className = "review-surface-annotation-root";
    host.setAttribute("data-review-surface-ui", "annotation-root");
    document.documentElement.appendChild(host);

    shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `:host{all:initial;position:fixed;z-index:2147483647;left:0;top:0;color-scheme:dark;--ink-900:#0f1115;--ink-800:#11141a;--ink-700:#171a21;--ink-600:#1c212b;--steel-700:#2a2f3a;--steel-600:#303745;--steel-500:#3c4557;--steel-400:#8c96aa;--steel-300:#aeb6c6;--steel-200:#b9c0cf;--steel-100:#d8deea;--cream-50:#fffbf3;--cream-100:#f7f3ea;--cream-200:#e8e1cf;--brass-500:#f4c95d;--brass-400:#ffd877;--brass-ink:#17130a;--bg:var(--ink-900);--bg-panel:var(--ink-800);--bg-elevated:var(--ink-600);--fg:var(--cream-100);--fg-faint:var(--steel-300);--border:var(--steel-600);--accent:#f4c95d;--accent-hover:#ffd877;--font-sans:Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--font-mono:"Geist Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--radius-md:10px;--radius-xl:14px;--shadow-floating:0 20px 70px rgba(0,0,0,.35);font-family:var(--font-sans)}*{box-sizing:border-box}:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.review-surface-text-highlight{position:fixed;pointer-events:none;background:color-mix(in srgb,var(--accent) 28%,transparent);border-radius:2px;box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 45%,transparent)}.review-surface-annotation-card{position:fixed;display:flex;flex-direction:column;width:min(320px,calc(100vw - 24px));padding:12px;border-radius:var(--radius-xl);background:var(--bg-panel);color:var(--fg);border:1px solid var(--accent);box-shadow:var(--shadow-floating);font:14px/1.4 var(--font-sans)}.review-surface-annotation-card>*,.review-surface-card-fields>*{flex:0 0 auto}.review-surface-heading{font-weight:700;margin-bottom:6px;cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none}.review-surface-annotation-card.is-dragging,.review-surface-annotation-card.is-dragging .review-surface-heading{cursor:grabbing}.review-surface-card-fields{flex:0 1 auto;min-height:0;display:flex;flex-direction:column;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;margin:-4px;padding:4px}.review-surface-report-body,.review-surface-report-done{flex:0 1 auto;min-height:0;display:flex;flex-direction:column}.review-surface-report-notice{min-height:0;overflow-y:auto}.review-surface-annotation-card textarea{width:100%;height:86px;min-height:44px;max-height:min(40vh,260px);resize:vertical;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--fg) 28%,transparent) transparent;border-radius:var(--radius-md);border:1px solid var(--border);background:var(--bg);color:var(--fg);padding:9px;font:inherit;font-family:var(--font-sans)}.review-surface-card-fields textarea{flex:0 1000 auto}.review-surface-annotation-card textarea::-webkit-scrollbar{width:6px}.review-surface-annotation-card textarea::-webkit-scrollbar-thumb{border-radius:3px;background:color-mix(in srgb,var(--fg) 28%,transparent)}.review-surface-annotation-card textarea::placeholder{color:var(--fg-faint)}.review-surface-annotation-card .review-surface-hint{margin-top:8px;font-size:11px;color:var(--fg-faint)}.review-surface-annotation-card .review-surface-hint-alert{color:var(--danger-fg,#ff9d7a);font-weight:700}.review-surface-annotation-card .review-surface-row{display:flex;gap:8px;justify-content:flex-end;margin-top:8px}.review-surface-annotation-card button{border:0;border-radius:var(--radius-md);padding:8px 10px;font-family:var(--font-sans);font-size:13px;font-weight:700;cursor:pointer}.review-surface-annotation-card button:active{opacity:.85}.review-surface-annotation-card .review-surface-send{background:var(--accent);color:var(--brass-ink)}.review-surface-annotation-card .review-surface-send:hover{background:var(--accent-hover)}.review-surface-annotation-card .review-surface-cancel{background:var(--steel-700);color:var(--fg)}.review-surface-annotation-card .review-surface-action{background:var(--steel-700);color:var(--accent)}.review-surface-annotation-card .review-surface-action:hover{background:var(--steel-600)}.review-surface-annotation-card.is-dropping{outline:2px dashed var(--accent);outline-offset:3px}.review-surface-attachments{display:flex;flex-direction:column;gap:6px;margin-top:8px;max-height:176px;overflow-y:auto}.review-surface-card-fields .review-surface-attachments{flex:0 1 auto;min-height:26px}.review-surface-attachments[hidden]{display:none}.review-surface-attachment-chip{display:flex;align-items:center;gap:8px;padding:2px 0;font-size:12px}.review-surface-attachment-thumb{width:22px;height:22px;border-radius:5px;object-fit:cover;flex:0 0 auto}.review-surface-attachment-file{width:16px;height:16px;margin-left:-2px;display:grid;place-items:center;color:var(--fg-faint)}.review-surface-attachment-body{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1 1 auto}.review-surface-attachment-name{font-size:12px;font-weight:400;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.review-surface-attachment-status{font-size:11px;color:var(--fg-faint)}.review-surface-attachment-status-error{color:var(--danger-fg,#ff9d7a)}.review-surface-attachment-retry{flex:0 0 auto;padding:4px 8px;font-size:11px;font-weight:700;border-radius:8px;background:var(--steel-700);color:var(--fg);cursor:pointer;border:0}.review-surface-attachment-remove{flex:0 0 auto;margin-left:auto;display:flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0!important;background:transparent!important;color:var(--fg-faint);cursor:pointer;border:0}.review-surface-attachment-remove:hover{color:var(--fg)}.review-surface-attach-row{margin-top:8px}.review-surface-attachments[hidden]+.review-surface-attach-row{margin-top:14px}.review-surface-attach{display:inline-flex;align-items:center;gap:6px;padding:6px 9px!important;background:var(--steel-700)!important;color:var(--fg)!important;font-size:12px!important}.review-surface-attach:hover{background:var(--steel-600)!important}.review-surface-reveal-marker{position:fixed;pointer-events:none;border:1px solid var(--accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--accent) 35%,transparent);opacity:0;animation:review-surface-reveal-light 1.5s ease-out forwards}@keyframes review-surface-reveal-light{0%{opacity:0}12%{opacity:1}38%{opacity:1}100%{opacity:0}}@media (prefers-reduced-motion:reduce){.review-surface-reveal-marker{animation:review-surface-reveal-still 1.5s steps(1,end) forwards}@keyframes review-surface-reveal-still{0%{opacity:1}100%{opacity:0}}}.review-surface-image-expand{position:fixed;width:32px;height:32px;display:flex;align-items:center;justify-content:center;padding:0;border:1px solid var(--border);border-radius:var(--radius-md);background:color-mix(in srgb,var(--bg-panel) 88%,transparent);color:var(--fg);cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.35)}.review-surface-image-expand:hover{color:var(--accent);border-color:var(--accent)}.review-surface-image-expand[hidden],.review-surface-lightbox[hidden]{display:none}.review-surface-lightbox{position:fixed;left:0;top:0;width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;padding:2vmin;background:rgba(0,0,0,.86);cursor:zoom-out;overscroll-behavior:contain;touch-action:pinch-zoom}.review-surface-lightbox img{width:100%;height:100%;object-fit:contain;border-radius:4px;box-shadow:var(--shadow-floating)}.review-surface-annotation-card.is-nudged{animation:review-surface-nudge .32s ease-out}@keyframes review-surface-nudge{0%,100%{transform:translateX(0)}25%{transform:translateX(-5px)}75%{transform:translateX(5px)}}.review-surface-note-marker{position:absolute;width:14px;height:14px;padding:0;display:flex;align-items:center;justify-content:center;border:0;background:transparent;color:var(--accent);cursor:pointer;filter:drop-shadow(0 1px 2px rgba(0,0,0,.6));opacity:.9}.review-surface-note-marker:hover,.review-surface-note-marker[aria-expanded=true],.review-surface-note-marker.is-active{opacity:1;transform:scale(1.15)}.review-surface-note-preview{position:fixed;width:min(300px,calc(100vw - 24px));max-height:min(320px,calc(100vh - 24px));overflow:auto;padding:8px;border-radius:var(--radius-md);background:var(--bg-panel);color:var(--fg);border:1px solid var(--accent);box-shadow:var(--shadow-floating);font:13px/1.4 var(--font-sans)}.review-surface-note-preview[hidden],.review-surface-note-marker[hidden]{display:none}.review-surface-note-row{display:block;padding:4px 2px}.review-surface-note-row+.review-surface-note-row{border-top:1px solid var(--border)}.review-surface-note-text{white-space:pre-wrap;overflow-wrap:anywhere}.review-surface-note-row{position:relative;padding-right:22px;cursor:pointer;border-radius:6px}.review-surface-note-row:hover{background:color-mix(in srgb,var(--fg) 6%,transparent)}.review-surface-note-row .review-surface-note-edit{position:absolute;top:3px;right:0;width:20px;height:20px;display:grid;place-items:center;border:0;border-radius:5px;padding:0;background:transparent;color:var(--fg-faint);cursor:pointer}.review-surface-note-row .review-surface-note-edit:hover,.review-surface-note-row .review-surface-note-edit:focus-visible{color:var(--accent)}.review-surface-report-card{--accent:var(--report);--accent-hover:var(--report);border-color:var(--report);overflow:hidden}.review-surface-report-card :focus-visible{outline:2px solid var(--report);outline-offset:2px}.review-surface-report-card textarea:focus{outline:none;border-color:color-mix(in srgb,var(--report) 60%,var(--border))}.review-surface-report-heading{display:flex;align-items:center;gap:7px;min-width:0}.review-surface-report-icon{display:flex;flex:0 0 auto;color:var(--report)}.review-surface-report-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.review-surface-report-question{margin-top:10px;font-size:10px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--fg-faint)}.review-surface-report-choices{display:inline-flex;align-self:flex-start;max-width:100%;margin-top:5px;border:1px solid var(--border);border-radius:8px;overflow:hidden}.review-surface-annotation-card .review-surface-report-choice{flex:0 1 auto;min-width:0;margin:0;padding:5px 12px;border:0;border-radius:0;background:transparent;color:var(--fg);font-size:12.5px;font-weight:400;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.review-surface-annotation-card .review-surface-report-choice+.review-surface-report-choice{border-left:1px solid var(--border)}.review-surface-annotation-card .review-surface-report-choice:hover{background:color-mix(in srgb,var(--fg) 6%,transparent)}.review-surface-annotation-card .review-surface-report-choice[aria-checked=true]{background:color-mix(in srgb,var(--report) 14%,transparent);color:var(--report);font-weight:600}.review-surface-annotation-card .review-surface-report-choice:focus-visible{outline:2px solid var(--report);outline-offset:-2px}.review-surface-report-says{margin-top:4px;font-size:11px;color:var(--fg-faint)}.review-surface-report-says[hidden]{display:none}.review-surface-report-picture{display:flex;align-items:center;gap:7px;margin-top:9px;font-size:12px;cursor:pointer}.review-surface-report-picture input{margin:0;accent-color:var(--report)}.review-surface-report-foot,.review-surface-report-row{display:flex;align-items:center;gap:8px;margin-top:10px}.review-surface-report-foot{flex-wrap:wrap;row-gap:6px}.review-surface-report-row{justify-content:flex-end}.review-surface-report-hint{flex:1 1 auto;min-width:0;font-size:11px;color:var(--fg-faint)}.review-surface-annotation-card .review-surface-report-foot .review-surface-report-plain{margin-left:auto}.review-surface-report-hint.is-error{color:var(--danger-fg,#ff9d7a);font-weight:700}.review-surface-annotation-card .review-surface-report-send,.review-surface-annotation-card .review-surface-report-main,.review-surface-annotation-card .review-surface-report-plain{flex:0 0 auto;display:inline-block;margin:0;border-radius:8px;padding:6px 12px;font-family:var(--font-sans);font-size:13px;line-height:1.4;text-decoration:none;cursor:pointer}.review-surface-annotation-card .review-surface-report-send,.review-surface-annotation-card .review-surface-report-main{padding:6px 14px;font-weight:600;border:1px solid var(--report);background:color-mix(in srgb,var(--report) 14%,transparent);color:var(--report)}.review-surface-annotation-card .review-surface-report-send:hover:not(:disabled),.review-surface-annotation-card .review-surface-report-main:hover{background:color-mix(in srgb,var(--report) 22%,transparent)}.review-surface-annotation-card .review-surface-report-send:disabled{opacity:.45;cursor:not-allowed}.review-surface-annotation-card .review-surface-report-plain{font-weight:400;border:1px solid var(--border);background:transparent;color:var(--fg)}.review-surface-annotation-card .review-surface-report-plain:hover{border-color:var(--fg-faint)}.review-surface-report-notice{margin-top:2px;font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}.review-surface-report-countdown{position:absolute;left:0;right:0;bottom:0;height:3px;background:var(--report);transform-origin:left center;animation:review-surface-report-countdown var(--report-countdown,8s) linear forwards;transition:translate .18s ease}.review-surface-report-countdown.is-held{animation-play-state:paused;translate:0 100%}@media (prefers-reduced-motion:reduce){.review-surface-report-countdown{transition:none}.review-surface-report-countdown.is-held{translate:none}}@keyframes review-surface-report-countdown{from{transform:scaleX(1)}to{transform:scaleX(0)}}`;
    // The host's theme (createSdkJs's hostThemeCss) comes last so its custom properties win.
    style.textContent += String(options.hostThemeCss || "");
    shadow.appendChild(style);
    return shadow;
  }

  // The lowest y, in frame coordinates, that the driver can actually see: the frame's own
  // bottom, narrowed by its visual viewport (Android, where the keyboard resizes the page) and
  // by what the chrome reports (iOS, where the keyboard covers the frame and only the chrome's
  // visual viewport shrinks).
  function visibleFrameBottom() {
    let bottom = window.innerHeight;
    const viewport = window.visualViewport;
    if (viewport && viewport.height > 0) bottom = Math.min(bottom, viewport.offsetTop + viewport.height);
    if (typeof hostVisibleBottom === "number" && hostVisibleBottom > 0) bottom = Math.min(bottom, hostVisibleBottom);
    return bottom;
  }

  // The highest y, in frame coordinates, that the driver can see: the frame's visual viewport
  // top (always 0 inside an iframe), lowered by what the chrome reports (iOS, where focusing a
  // field pans the top window and the frame's top scrolls out of sight).
  function visibleFrameTop() {
    let top = window.visualViewport ? Math.max(0, window.visualViewport.offsetTop || 0) : 0;
    if (typeof hostVisibleTop === "number") top = Math.max(top, hostVisibleTop);
    // a top at or under the bottom would leave nothing to show a box in: the frame's own stands
    return top < visibleFrameBottom() ? top : 0;
  }

  window.addEventListener("resize", () => repositionActiveCard?.());
  if (window.visualViewport && typeof window.visualViewport.addEventListener === "function") {
    window.visualViewport.addEventListener("resize", () => repositionActiveCard?.());
    window.visualViewport.addEventListener("scroll", () => repositionActiveCard?.());
  }

  // The open card's text box, so a click outside it can tell whether anything was typed.
  let activeCardTextarea = null;
  // The open report box (report mode's card), or null: what it does with the host's answer.
  /** @type {{ sending: boolean, answered: boolean, answer: (msg: any) => void, timer: any } | null} */
  let activeReport = null;

  /** The open card holds nothing yet: no text and no image. */
  function activeCardIsEmpty() {
    // a report box showing the host's answer has nothing left to lose: a click away closes it
    if (activeReport?.answered) return true;
    if (!activeCardTextarea) return false;
    return !activeCardTextarea.value.trim() && !(activeAttachments?.hasReady?.() || activeAttachments?.hasPending?.());
  }

  /** The open card holds something the reader wrote: it stays until Cancel, Escape or Queue. */
  function activeCardHasWork() {
    return Boolean(activeCardTextarea) && !activeCardIsEmpty();
  }

  /** A click away from a card with work in it: shake the card and hand the cursor back to it. */
  function nudgeActiveCard() {
    const card = activeCardTextarea?.closest?.(".review-surface-annotation-card");
    if (card) {
      card.classList.remove("is-nudged");
      void card.offsetWidth;
      card.classList.add("is-nudged");
    }
    activeCardTextarea?.focus?.();
  }

  // Whether the open box's text field has focus. The chrome counts a framing host's lowered
  // viewport (a phone keyboard) only while a field is typed in, so it hears every change.
  let cardFieldFocused = false;

  /** Tells the chrome whether a box is open, and whether its text field has focus. */
  function postComposing(open) {
    if (!open) cardFieldFocused = false;
    postArtifactMessage("review-surface:composing", { open, typing: open && cardFieldFocused });
  }

  function closeCard() {
    if (activeCardTextarea || activeReport) postComposing(false);
    clearTimeout(activeReport?.timer);
    activeCardTextarea = null;
    activeReport = null;
    activeCardContext = null;
    repositionActiveCard = null;
    activeCardBox = null;
    if (activeAttachments) {
      activeAttachments.destroy();
      activeAttachments = null;
    }
    if (shadow) {
      for (const el of [...shadow.querySelectorAll(".review-surface-annotation-card")]) el.remove();
    }
    clearHighlight(hovered);
    clearHighlight(selected);
    hovered = null;
    clearTextHighlight();
    selected = null;
    scheduleReviewStateReport();
  }

  // Where a card (a note box or a report box) goes. The anchor `rect` is captured once; only the
  // card's size and the visible area vary between calls. On a wide screen, beside the element,
  // on the side nearer the click, with a small margin (else the far side, else below or above -
  // nearer the click first - and only overlapping when nothing fits). A phone keeps its own
  // placement: below the element, kept inside what shows. An element as tall as what shows is
  // the exception on both: once no side fits (always, on a phone) the box goes by the click.
  function cardPositioner(card, rect, clickPoint) {
    const point = clickPoint && Number.isFinite(clickPoint.x) ? clickPoint : null;
    // The chrome hears when the box's text field gains or loses focus: a phone keyboard comes
    // with the focus and goes with it, and the chrome re-measures what shows while it animates.
    let focusedHere = false;
    // a box already closed (or replaced) has said so: a blur as it is removed adds nothing
    const isOpenBox = () =>
      Boolean(activeCardTextarea) && (typeof card.contains !== "function" || card.contains(activeCardTextarea));
    card.addEventListener("focusin", (/** @type {FocusEvent} */ event) => {
      if (/** @type {any} */ (event.target)?.tagName !== "TEXTAREA") return;
      focusedHere = true;
      if (cardFieldFocused || !isOpenBox()) return;
      cardFieldFocused = true;
      postComposing(true);
    });
    card.addEventListener("focusout", (/** @type {FocusEvent} */ event) => {
      if (/** @type {any} */ (event.target)?.tagName !== "TEXTAREA" || !focusedHere) return;
      focusedHere = false;
      if (!isOpenBox()) return;
      cardFieldFocused = false;
      postComposing(true);
    });
    // Where the reader dragged the box to, or null while it has not been dragged: a dragged box
    // stays there, only kept inside what shows (a keyboard opening pushes it up, and closing lets
    // it back down), and never goes back under its element.
    // `below`: the room the person left under it, which a later push by the keyboard keeps when
    // it is less than the usual margin (null while it is being dragged)
    /** @type {{ left: number, top: number, below: number | null } | null} */
    let draggedTo = null;
    // how close to the bottom of what shows (a phone's keyboard) a box dragged by hand may go
    const DRAGGED_EDGE = 4;
    wireCardDrag();
    // Where the box was last placed, so a box growing with what is typed grows from there (down, or
    // up when it sits above its element) instead of being placed afresh: placed afresh, it jumped
    // to another side once it no longer fitted where it was (driver, round 52).
    /** @type {{ left: number, top: number, height: number, growsUp: boolean } | null} */
    let placed = null;
    return positionCard;

    // The box is dragged by its heading, with a mouse or a finger. Its fields and buttons are
    // left alone, so typing, selecting and tapping work as before; a file dragged onto the box
    // is an HTML drag, not a pointer one, and still attaches.
    function wireCardDrag() {
      const heading = card.querySelector(".review-surface-heading");
      if (!heading) return;
      const onHeading = (/** @type {any} */ el) =>
        Boolean(el) &&
        (el === heading || (typeof heading.contains === "function" && heading.contains(el))) &&
        !(typeof el.closest === "function" && el.closest("button,textarea,input,select,a"));
      /** @type {{ id: number, x: number, y: number, left: number, top: number } | null} */
      let drag = null;
      // pressing the heading must not take focus from the text field (a phone's keyboard stays)
      card.addEventListener("mousedown", (/** @type {MouseEvent} */ event) => {
        if (onHeading(event.target)) event.preventDefault();
      });
      card.addEventListener("pointerdown", (/** @type {PointerEvent} */ event) => {
        if (drag || (event.button !== undefined && event.button !== 0) || !onHeading(event.target)) return;
        event.preventDefault();
        drag = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          left: parseFloat(card.style.left) || 0,
          top: parseFloat(card.style.top) || 0,
        };
        if (typeof card.setPointerCapture === "function") {
          try {
            card.setPointerCapture(event.pointerId);
          } catch {
            // a pointer already gone cannot be captured: the move and up still reach the box
          }
        }
        card.classList.add("is-dragging");
      });
      card.addEventListener("pointermove", (/** @type {PointerEvent} */ event) => {
        if (!drag || event.pointerId !== drag.id) return;
        // a mouse let go outside the box (where its release never reached it) ends the drag
        if (event.pointerType === "mouse" && event.buttons === 0) {
          endDrag(event);
          return;
        }
        event.preventDefault();
        draggedTo = { left: drag.left + event.clientX - drag.x, top: drag.top + event.clientY - drag.y, below: null };
        positionCard();
        draggedTo.below = visibleFrameBottom() - (parseFloat(card.style.top) || 0) - card.offsetHeight;
      });
      const endDrag = (/** @type {PointerEvent} */ event) => {
        if (!drag || event.pointerId !== drag.id) return;
        drag = null;
        card.classList.remove("is-dragging");
        if (typeof card.releasePointerCapture === "function") {
          try {
            card.releasePointerCapture(event.pointerId);
          } catch {
            // already released
          }
        }
      };
      card.addEventListener("pointerup", endDrag);
      card.addEventListener("pointercancel", endDrag);
      card.addEventListener("lostpointercapture", endDrag);
    }

    function positionCard(how = {}) {
      const gap = 12;
      const viewBottom = visibleFrameBottom();
      const viewTop = visibleFrameTop();
      // the box never stands taller than what shows: with a phone's keyboard open only a strip
      // of the page is left, and a taller box would put its bottom (and Send) under the keyboard.
      // The box is a column: its text field gives up height first, and its button row never
      // scrolls away (only the fields above it scroll, when even a minimal box cannot fit).
      // On a phone the box keeps a wider margin above the bottom of what shows (the keyboard).
      const viewWidth = window.innerWidth;
      const bottomMargin = viewWidth < 640 ? 30 : 12;
      card.style.maxHeight = Math.max(120, viewBottom - viewTop - 12 - bottomMargin) + "px";
      const width = card.offsetWidth;
      const height = card.offsetHeight;
      const clampLeft = (/** @type {number} */ x) => Math.min(Math.max(12, x), viewWidth - width - 12);
      // the margin is where a box starts; one dragged by hand may go down to the edge of what shows
      const clampTop = (/** @type {number} */ y, below = bottomMargin) =>
        Math.max(viewTop + 12, Math.min(y, viewBottom - height - below));
      const at = point || { x: rect.left + rect.width / 2, y: rect.top + Math.min(rect.height, 40) / 2 };
      // an element as tall as what shows (the page's body, a long section) has its edges a screen
      // away from the click: the box goes by the click instead, under it or else above it
      const byClick = () => {
        const under = at.y + gap;
        return under + height <= viewBottom - bottomMargin ? clampTop(under) : clampTop(at.y - gap - height);
      };
      const tallerThanShows = rect.height >= viewBottom - viewTop;
      let left;
      let top;
      if (draggedTo) {
        left = clampLeft(draggedTo.left);
        // by hand it may go down to the edge; pushed by the keyboard it keeps the usual margin,
        // or the smaller room the person chose
        const below = draggedTo.below === null ? DRAGGED_EDGE : Math.min(bottomMargin, draggedTo.below);
        top = clampTop(draggedTo.top, Math.max(DRAGGED_EDGE, below));
      } else if (viewWidth < 640) {
        // a phone keeps the placement it had: under the element, kept inside what shows (so
        // above the keyboard once it opens), never scrolling the page
        left = clampLeft(rect.left);
        top = tallerThanShows ? byClick() : clampTop(rect.bottom + 8);
      } else {
        const fitsRight = rect.right + gap + width <= viewWidth - 12;
        const fitsLeft = rect.left - gap - width >= 12;
        const preferRight = at.x >= rect.left + rect.width / 2;
        const sideTop = clampTop(Math.max(rect.top, at.y - 24));
        const fitsBelow = rect.bottom + gap + height <= viewBottom - 12;
        const fitsAbove = rect.top - gap - height >= viewTop + 12;
        const preferBelow = at.y >= rect.top + rect.height / 2;
        const nearLeft = clampLeft(at.x - 40);
        if (preferRight ? fitsRight : fitsLeft) {
          left = preferRight ? rect.right + gap : rect.left - gap - width;
          top = sideTop;
        } else if (preferRight ? fitsLeft : fitsRight) {
          left = preferRight ? rect.left - gap - width : rect.right + gap;
          top = sideTop;
        } else if (tallerThanShows) {
          // an edge of it may be on screen with room past it, but that edge can be a screen away
          // from the click: the click wins
          left = nearLeft;
          top = byClick();
        } else if (preferBelow ? fitsBelow : fitsAbove) {
          left = nearLeft;
          top = preferBelow ? rect.bottom + gap : rect.top - gap - height;
        } else if (preferBelow ? fitsAbove : fitsBelow) {
          left = nearLeft;
          top = preferBelow ? rect.top - gap - height : rect.bottom + gap;
        } else {
          left = nearLeft;
          top =
            viewBottom - rect.bottom >= rect.top - viewTop
              ? clampTop(rect.bottom + gap)
              : clampTop(rect.top - gap - height);
        }
      }
      if (how.keep && placed && !draggedTo) {
        left = placed.left;
        top = clampTop(placed.growsUp ? placed.top + placed.height - height : placed.top);
      } else if (!draggedTo && viewWidth >= 640) {
        const clear = clearOfBoxes({ left, top }, width, height, chromeBoxes, {
          left: 12,
          top: viewTop + 12,
          right: viewWidth - 12,
          bottom: viewBottom - bottomMargin,
        });
        left = clear.left;
        top = clear.top;
      }
      card.style.left = left + "px";
      card.style.top = top + "px";
      placed = { left, top, height, growsUp: placed && how.keep ? placed.growsUp : top + height <= rect.top + 1 };
      replaceOpenNotePreview();
    }
  }

  // The content section an element sits in: its nearest ancestor drawn as a box of its own (a
  // border, a background, or a section, article, aside, figure, table or details) that is not the
  // whole page. A thread's card keeps clear of it, as the annotation box keeps clear of its content
  // (driver, round 20). Null when there is none.
  function sectionRectOf(el) {
    const pageWidth = document.documentElement.clientWidth || window.innerWidth;
    for (
      let node = el.parentElement;
      node && node !== document.body && node !== document.documentElement;
      node = node.parentElement
    ) {
      const r = node.getBoundingClientRect();
      if (r.width >= pageWidth * 0.9) break;
      const cs = window.getComputedStyle(node);
      const boxed =
        /^(SECTION|ARTICLE|ASIDE|FIGURE|TABLE|DETAILS)$/.test(node.tagName) ||
        parseFloat(cs.borderTopWidth) > 0 ||
        parseFloat(cs.borderLeftWidth) > 0 ||
        (cs.backgroundColor && !/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor));
      if (boxed) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    }
    return null;
  }

  // Text panels never cover one another (driver, round 16). The chrome's own windows over this
  // frame - a thread's window, the annotation editor - in this frame's coordinates, as the chrome
  // last reported them.
  /** @type {{ left: number, top: number, right: number, bottom: number }[]} */
  let chromeBoxes = [];
  function setChromeBoxes(list) {
    chromeBoxes = (Array.isArray(list) ? list : [])
      .map((b) => ({ left: Number(b?.left), top: Number(b?.top), right: Number(b?.right), bottom: Number(b?.bottom) }))
      .filter((b) => [b.left, b.top, b.right, b.bottom].every(Number.isFinite) && b.right > b.left && b.bottom > b.top)
      .slice(0, 16);
    repositionActiveCard?.();
    replaceOpenNotePreview();
    replaceOpenThreadPreview();
  }
  // The nearest place for a panel of this size that covers none of the boxes (12px apart) and
  // stays inside the view; where it already covers none, where it is. With no such place, it
  // stays where it was.
  function clearOfBoxes(at, width, height, boxes, view) {
    const gap = 12;
    const hits = (/** @type {{ left: number, top: number }} */ p) =>
      boxes.some(
        (b) =>
          p.left < b.right + gap &&
          p.left + width > b.left - gap &&
          p.top < b.bottom + gap &&
          p.top + height > b.top - gap,
      );
    if (!boxes.length || !hits(at)) return at;
    const inView = (/** @type {{ left: number, top: number }} */ p) =>
      p.left >= view.left && p.left + width <= view.right && p.top >= view.top && p.top + height <= view.bottom;
    const spots = boxes.flatMap((b) => [
      { left: b.right + gap, top: at.top },
      { left: b.left - gap - width, top: at.top },
      { left: at.left, top: b.bottom + gap },
      { left: at.left, top: b.top - gap - height },
      { left: b.right + gap, top: Math.max(view.top, Math.min(at.top, view.bottom - height)) },
      { left: b.left - gap - width, top: Math.max(view.top, Math.min(at.top, view.bottom - height)) },
    ]);
    let best = null;
    for (const p of spots) {
      if (!inView(p) || hits(p)) continue;
      if (!best || Math.hypot(p.left - at.left, p.top - at.top) < Math.hypot(best.left - at.left, best.top - at.top))
        best = p;
    }
    return best || at;
  }

  // What a card calls the thing it is about: "<p>", "text", "cell: Row → Column", "node: Label".
  // The annotation targets the element that was clicked, which inside a table cell is often a
  // nested badge or code span. Say "cell" only when the cell itself was clicked; otherwise name
  // the clicked element and place it at the cell's coordinates. An unlabelled table names
  // nothing, so it falls back to the plain element name rather than a dangling "cell: ".
  function annotationTargetName(c) {
    if (c.tag === "text") return "text";
    const isTableCell = c.target?.type === "table-cell";
    const isCellItself = isTableCell && (c.tag === "td" || c.tag === "th");
    const tableLabel = isTableCell ? [c.target?.rowLabel, c.target?.columnLabel].filter(Boolean).join(" → ") : "";
    if (tableLabel) return isCellItself ? "cell: " + tableLabel : "<" + c.tag + "> in " + tableLabel;
    if (c.tag === "mermaid-node") {
      const nodeLabel = c.target?.label || c.text || "";
      return "node" + (nodeLabel ? ": " + nodeLabel : "");
    }
    return "<" + c.tag + ">";
  }

  // A touch screen (a phone, a tablet): Enter in a note box is a new line there, and the buttons
  // queue and send.
  function isTouchScreen() {
    return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)")?.matches === true;
  }

  // A card's text field at the height of what is typed: never under its resting 86 px (the CSS
  // caps it above). Measured from 0 rather than "auto", so a field the card had squeezed (it gives
  // up height first, down to 44 px) does not stay squeezed once there is room again.
  function fitCardTextarea(textarea) {
    textarea.style.height = "0px";
    textarea.style.height = Math.max(86, textarea.scrollHeight + 2) + "px";
  }

  function showAnnotationCard(target, options = {}) {
    cancelPendingDraftRestore();
    const root = ensureShadow();
    closeCard();

    const c = options.context || context(target, { table: true });
    activeCardContext = c;
    let anchor = target;
    if (options.range) {
      highlightTextRange(options.range);
    } else {
      anchor = annotationTargetEl(target);
      selected = anchor;
      highlightElement(selected);
    }

    const rect = options.range ? options.range.getBoundingClientRect() : anchor.getBoundingClientRect();
    const card = document.createElement("div");
    card.className = "review-surface-annotation-card";
    const isCellItself = c.target?.type === "table-cell" && (c.tag === "td" || c.tag === "th");
    const heading = "Annotate " + escapeAnnotationText(annotationTargetName(c));
    const placeholder =
      c.tag === "text"
        ? "Tell the agent what to do about this text..."
        : isCellItself
          ? "Tell the agent what to do about this table cell..."
          : c.tag === "mermaid-node"
            ? "Tell the agent what to do about this diagram node..."
            : "Tell the agent what to do about this " + elementNoun(c.tag) + "...";
    const sendNowHint = /Mac|iP(hone|ad|od)/.test(navigator.platform) ? "⌘" : "Ctrl";
    const touch = isTouchScreen();
    card.innerHTML =
      '<div class="review-surface-heading">' +
      heading +
      '</div><div class="review-surface-card-fields"><textarea placeholder="' +
      placeholder +
      '"></textarea><div class="review-surface-attachments" data-attachments hidden></div>' +
      '<div class="review-surface-attach-row"><button class="review-surface-attach" type="button">' +
      // the fleet's New work paperclip, and words that say any file goes (driver, round 23)
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/></svg><span>Attach files</span>' +
      "</button>" +
      '<input class="review-surface-attach-input" type="file" multiple hidden></div></div>' +
      '<div class="review-surface-hint"></div><div class="review-surface-row"><button class="review-surface-cancel" type="button">Cancel</button>' +
      annotationActions
        .map(
          (action, index) =>
            '<button class="review-surface-action" type="button" data-action-index="' +
            index +
            '"' +
            (action.title ? ' title="' + escapeAnnotationText(action.title) + '"' : "") +
            ">" +
            escapeAnnotationText(action.label) +
            "</button>",
        )
        .join("") +
      '<button class="review-surface-send" type="button">Queue</button></div>';
    root.appendChild(card);

    // Clamp the card fully inside the visible part of the frame. Called again whenever its
    // height changes (attachment chip rows are added/removed) so a grown card never pushes
    // its Queue/Cancel buttons off the bottom of the frame (W3), and whenever the visible
    // area changes - a phone keyboard opening is the case that matters: without it the
    // textarea sat under the keyboard while the driver typed.
    activeCardBox = card;
    const positionCard = cardPositioner(card, rect, options.point);
    positionCard();
    repositionActiveCard = positionCard;

    const textarea = /** @type {HTMLTextAreaElement | null} */ (card.querySelector("textarea"));
    const cancelButton = /** @type {HTMLButtonElement | null} */ (card.querySelector(".review-surface-cancel"));
    const sendButton = /** @type {HTMLButtonElement | null} */ (card.querySelector(".review-surface-send"));
    const attachmentsList = /** @type {HTMLDivElement | null} */ (card.querySelector("[data-attachments]"));
    const attachButton = /** @type {HTMLButtonElement | null} */ (card.querySelector(".review-surface-attach"));
    const attachInput = /** @type {HTMLInputElement | null} */ (card.querySelector(".review-surface-attach-input"));
    const attachNotice = /** @type {HTMLDivElement | null} */ (card.querySelector(".review-surface-hint"));
    if (!textarea || !cancelButton || !sendButton || !attachmentsList || !attachButton || !attachInput) return;
    activeCardTextarea = textarea;

    // The card has one notice line, shared by the neutral keyboard hint and by
    // attachment problems (the count cap, a stalled upload, a failed one). A rejected
    // drop is an error, so it must not inherit the hint's passive gray - it renders in
    // the error color until cleared, and clearing restores the hint rather than
    // leaving stale red text behind.
    // A touch screen's Enter is a new line: its hint says what the buttons do instead (Send is
    // the footer's, under the page). Pasting or dropping an image works without being named.
    const defaultHintHtml = touch
      ? "Queue to save &middot; send all annotations at once below"
      : "Enter to queue &middot; " + sendNowHint + "+Enter to send";
    if (attachNotice) attachNotice.innerHTML = defaultHintHtml;
    const notify = (message) => {
      if (!attachNotice) return;
      if (message) {
        attachNotice.textContent = message;
        attachNotice.classList.add("review-surface-hint-alert");
      } else {
        attachNotice.innerHTML = defaultHintHtml;
        attachNotice.classList.remove("review-surface-hint-alert");
      }
      positionCard();
    };
    const attachments = makeAttachmentsController(attachmentsList, { notify, onLayout: positionCard });
    activeAttachments = attachments;

    attachButton.onclick = () => attachInput.click();
    attachInput.addEventListener("change", () => {
      attachments.addFiles(attachInput.files);
      attachInput.value = "";
    });
    textarea.addEventListener("paste", (event) => {
      const { files, keepTextPaste } = planClipboardPaste(event.clipboardData);
      if (files.length && attachments.addFiles(files) && !keepTextPaste) event.preventDefault();
    });
    card.addEventListener("dragover", (event) => {
      // Accept ANY file drag so the drop lands on the card (and is preventable)
      // instead of the browser navigating to the dropped file.
      if (dataTransferHasFiles(event.dataTransfer)) {
        event.preventDefault();
        card.classList.add("is-dropping");
      }
    });
    card.addEventListener("dragleave", (event) => {
      if (event.target === card) card.classList.remove("is-dropping");
    });
    card.addEventListener("drop", (event) => {
      // Intercept every drop over the card so a dropped file can never navigate the frame away.
      event.preventDefault();
      card.classList.remove("is-dropping");
      const files = transferredFiles(event.dataTransfer);
      if (files.length) attachments.addFiles(files);
      // Some drags expose no enumerable files or items (only a "Files" type hint),
      // so there is nothing to attach; still tell the user the drop was refused.
      else if (dataTransferHasFiles(event.dataTransfer)) attachments.rejectUnsupported("file");
    });

    // Try to queue the card. Returns true only if a prompt was actually queued, so
    // the caller knows whether a follow-up "send now" should fire. Gates on any
    // still-uploading attachment (R2.4): queuing then would silently drop it, so we
    // keep the card open and tell the user to wait instead. Also gates on any errored
    // attachment (W2): collectReady drops errors and closeCard tears down the card, so
    // queuing would discard the failed image and its retry/remove UI - keep the card
    // open so the user can retry or explicitly remove it first.
    function tryQueue() {
      if (attachments.hasPending()) {
        attachments.setQueueBlocked(true);
        return false;
      }
      if (attachments.hasErrors()) {
        attachments.setQueueBlocked(true);
        return false;
      }
      attachments.setQueueBlocked(false);
      const prompt = textarea.value.trim();
      const readyAttachments = attachments.collectReady();
      // Allow an image-only annotation (the element/target still identifies what it
      // refers to), but never queue an empty card.
      if (prompt || readyAttachments.length) {
        queuePrompt(prompt, { ...c, queueKey: "", attachments: readyAttachments });
      }
      closeCard();
      return true;
    }

    cancelButton.onclick = closeCard;
    sendButton.onclick = () => {
      tryQueue();
    };
    // Snapshot the actions the card was drawn with: one added or removed while the card
    // is open must not shift which button runs which action.
    const cardActions = annotationActions.slice();
    cardActions.forEach((action, index) => {
      const button = /** @type {HTMLButtonElement | null} */ (
        card.querySelector('.review-surface-action[data-action-index="' + index + '"]')
      );
      if (button) button.onclick = () => runAnnotationAction(action);
    });

    // An action carries the card's target and its ready images like Queue does, and is
    // held back by the same upload gates - running it mid-upload would drop the image.
    function runAnnotationAction(action) {
      if (attachments.hasPending() || attachments.hasErrors()) {
        attachments.setQueueBlocked(true);
        return;
      }
      attachments.setQueueBlocked(false);
      const ready = attachments.collectReady();
      // where the reader clicked, in page coordinates: a thread started here opens at that spot,
      // as this box did (driver, 8 Dec 2026)
      const clicked =
        options.point && Number.isFinite(options.point.x)
          ? {
              x: Math.round(options.point.x + (window.scrollX || 0)),
              y: Math.round(options.point.y + (window.scrollY || 0)),
            }
          : null;
      // and where this box sits: the thread's card opens centred on it, taking the box's place
      // (driver, 9 Dec 2026)
      const own = card.getBoundingClientRect();
      const center = {
        x: Math.round(own.left + own.width / 2 + (window.scrollX || 0)),
        y: Math.round(own.top + own.height / 2 + (window.scrollY || 0)),
      };
      const targetOptions = {
        ...c,
        queueKey: "",
        attachments: ready,
        action: action.id || "",
        point: clicked,
        center,
      };
      let result;
      try {
        result = action.run({
          note: textarea.value.trim(),
          target: { uid: c.uid || "", selector: c.selector || "", tag: c.tag || "", text: c.text || "" },
          queue: (text) => queuePrompt(text, targetOptions),
          send: (text) => sendPrompt(text, targetOptions),
          sendQueued: sendQueuedPrompts,
          notify,
        });
      } catch (error) {
        notify(String(error?.message || error || "That action failed."));
        return;
      }
      if (result !== false) closeCard();
    }
    textarea.addEventListener("keydown", (event) => {
      // Escape is Cancel, as on the button: the card closes and nothing is queued.
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        closeCard();
        return;
      }
      // On a touch screen Enter is a new line, and the buttons queue; Ctrl/⌘+Enter still sends.
      const sendKey = event.ctrlKey || event.metaKey;
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing && (!touch || sendKey)) {
        event.preventDefault();
        const sendNow = (event.ctrlKey || event.metaKey) && (!!textarea.value.trim() || attachments.hasReady());
        const queued = tryQueue();
        // postMessage delivery is ordered, so the queued prompt lands before the send.
        if (queued && sendNow) sendQueuedPrompts();
      }
    });
    // Unsent annotation text is review context Review Surface owns, so it is reported to the chrome and
    // replayed after a live reload.
    textarea.addEventListener("input", scheduleReviewStateReport);
    // grows with what is typed (up to its max-height) instead of scrolling a line at a time
    const fitTextarea = () => {
      fitCardTextarea(textarea);
      repositionActiveCard?.({ keep: true });
    };
    textarea.addEventListener("input", fitTextarea);
    if (typeof options.restoreText === "string") {
      textarea.value = options.restoreText;
      fitTextarea();
      // Re-report immediately so restored text survives a second reload too, rather than only
      // living until the next keystroke.
      scheduleReviewStateReport();
    }
    // Focused inside the tap or click itself: a phone only opens its keyboard for a focus the
    // user's own gesture asked for, and a later timer no longer counts as one
    postComposing(true);
    textarea.focus({ preventScroll: true });
    if (shadow && shadow.activeElement !== textarea) setTimeout(() => textarea.focus({ preventScroll: true }), 0);
  }

  // The bug drawing of a host's report mode, as on the chrome's toggle.
  // How long a sent report's confirmation stays, and how long once the pointer or focus leaves it.
  const REPORT_CLOSE_MS = 8000;
  const REPORT_ICON =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="15" rx="5.5"/><path d="M12 11v10.5M9 6.8l-1.5-3M15 6.8l1.5-3M6.5 12H3M6.5 16.5H3.5M17.5 12H21M17.5 16.5h3"/></svg>';

  function reportNode(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function squashedText(value, max) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
  }

  // The heading a report's element sits under: the heading it is in, else the first one inside
  // it, else the last one before it in the page.
  function nearestHeadingText(el) {
    const headings = "h1,h2,h3,h4,h5,h6";
    let heading = el?.closest?.(headings) || null;
    if (!heading && el && typeof el.compareDocumentPosition === "function") {
      for (const candidate of document.querySelectorAll(headings)) {
        if (el.contains?.(candidate)) {
          heading = candidate;
          break;
        }
        const position = el.compareDocumentPosition(candidate);
        if (position & 2) heading = candidate;
        else if (position & 4) break;
      }
    }
    return heading ? squashedText(heading.textContent, 120) : "";
  }

  // Report mode's box: placed like a note box, in the host's colour, and sent to the host (through
  // the chrome) rather than queued for the agent. It lives in the same shadow root as the note
  // box, inside `.review-surface-annotation-root`, so a host taking its own picture of the page
  // can leave it out.
  //
  // One open box is one `ReportBoxState`, passed between the parts below: buildReportBox draws
  // it, wireReportBox gives its controls and keys their work, renderReportBox keeps it in step
  // with what is typed and chosen, sendReportBox sends it, answerReportBox shows the host's
  // answer and startReportCountdown closes the confirmation later.
  /**
   * @typedef {ReturnType<typeof buildReportBox>} ReportBoxDom
   * @typedef {{ sending: boolean, answered: boolean, answer: (msg: any) => void, timer: any }} ActiveReport
   * @typedef {{
   *   config: any,
   *   dom: ReportBoxDom,
   *   element: { selector: string, tag: string, text: string, heading: string },
   *   report: ActiveReport,
   *   chosen: string,
   *   focusAfterSend: boolean,
   *   held: { pointer: boolean, focus: boolean },
   *   onHold: (() => void) | null,
   *   positionCard: () => void,
   * }} ReportBoxState
   */
  function showReportCard(target, options = {}) {
    const config = reportConfig;
    if (!config) return;
    cancelPendingDraftRestore();
    const root = ensureShadow();
    closeCard();

    const c = options.context || context(target, { table: true });
    activeCardContext = c;
    let anchor = target;
    if (options.range) {
      highlightTextRange(options.range);
    } else {
      anchor = annotationTargetEl(target);
      selected = anchor;
      highlightElement(selected);
    }
    const rect = options.range ? options.range.getBoundingClientRect() : anchor.getBoundingClientRect();

    const dom = buildReportBox(config, config.label + " · " + annotationTargetName(c));
    root.appendChild(dom.card);
    /** @type {ReportBoxState} */
    const state = {
      config,
      dom,
      element: {
        selector: String(c.selector || ""),
        tag: String(c.tag || ""),
        text: squashedText(c.text, 200),
        heading: nearestHeadingText(options.range ? c.element : anchor),
      },
      report: { sending: false, answered: false, answer: (msg) => answerReportBox(state, msg), timer: 0 },
      chosen: "",
      // whether the box was sent from the keyboard, so the answer keeps the keyboard in the box
      focusAfterSend: false,
      // Whether the pointer is over the box and whether focus is in it, kept from the start: the
      // pointer that clicked Send is usually still over the box when the answer comes.
      held: { pointer: false, focus: false },
      onHold: null,
      positionCard: () => {},
    };
    activeReport = state.report;
    activeCardTextarea = dom.textarea;
    wireReportBox(state);

    activeCardBox = dom.card;
    state.positionCard = cardPositioner(dom.card, rect, options.point);
    renderReportBox(state);
    repositionActiveCard = state.positionCard;
    postComposing(true);
    dom.textarea.focus({ preventScroll: true });
    if (shadow && shadow.activeElement !== dom.textarea) {
      setTimeout(() => dom.textarea.focus({ preventScroll: true }), 0);
    }
  }

  // The box's elements, before anything is wired to them: a heading, then a body that is a
  // column of the fields (which give up height first) above the button row.
  function buildReportBox(config, title) {
    const card = reportNode("div", "review-surface-annotation-card review-surface-report-card");
    card.setAttribute("style", "--report:" + config.color);
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", config.label);
    const heading = reportNode("div", "review-surface-heading review-surface-report-heading");
    const icon = reportNode("span", "review-surface-report-icon");
    icon.innerHTML = REPORT_ICON;
    heading.appendChild(icon);
    heading.appendChild(reportNode("span", "review-surface-report-title", title));
    card.appendChild(heading);

    const body = reportNode("div", "review-surface-report-body");
    const fields = reportNode("div", "review-surface-card-fields");
    body.appendChild(fields);
    const textarea = /** @type {HTMLTextAreaElement} */ (reportNode("textarea", "review-surface-report-text"));
    textarea.setAttribute("placeholder", "What's wrong here?");
    textarea.setAttribute("aria-label", config.label);
    fields.appendChild(textarea);
    if (config.question) fields.appendChild(reportNode("div", "review-surface-report-question", config.question));
    const group = reportNode("div", "review-surface-report-choices");
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", config.question || config.label);
    fields.appendChild(group);
    const pills = config.choices.map((choice) => {
      const pill = /** @type {HTMLButtonElement} */ (
        reportNode("button", "review-surface-report-choice", choice.label)
      );
      pill.setAttribute("type", "button");
      pill.setAttribute("role", "radio");
      group.appendChild(pill);
      return pill;
    });
    const says = reportNode("div", "review-surface-report-says");
    says.hidden = true;
    fields.appendChild(says);
    /** @type {HTMLInputElement | null} */
    let pictureInput = null;
    if (config.picture) {
      const pictureRow = reportNode("label", "review-surface-report-picture");
      pictureInput = /** @type {HTMLInputElement} */ (reportNode("input", ""));
      pictureInput.setAttribute("type", "checkbox");
      pictureInput.type = "checkbox";
      pictureInput.checked = true;
      pictureRow.appendChild(pictureInput);
      pictureRow.appendChild(reportNode("span", "", "Include a picture of the page"));
      fields.appendChild(pictureRow);
    }
    const foot = reportNode("div", "review-surface-report-foot");
    const hint = reportNode("div", "review-surface-report-hint");
    hint.setAttribute("aria-live", "polite");
    const send = /** @type {HTMLButtonElement} */ (reportNode("button", "review-surface-report-send", config.send));
    send.setAttribute("type", "button");
    const cancel = /** @type {HTMLButtonElement} */ (reportNode("button", "review-surface-report-plain", "Cancel"));
    cancel.setAttribute("type", "button");
    foot.appendChild(hint);
    foot.appendChild(cancel);
    foot.appendChild(send);
    body.appendChild(foot);
    card.appendChild(body);
    return { card, body, textarea, group, pills, says, pictureInput, hint, send, cancel };
  }

  // What the box's controls and keys do, and the pointer and focus that hold its confirmation.
  /** @param {ReportBoxState} state */
  function wireReportBox(state) {
    const { config, dom } = state;
    const { card, group, pills, textarea, send, cancel } = dom;
    config.choices.forEach((choice, index) => {
      pills[index].onclick = () => chooseReportChoice(state, choice.id, false);
    });
    // Cancel drops the words and the choice: the box closes and nothing is sent
    cancel.onclick = closeCard;

    const hold = (kind, on) => {
      const was = state.held.pointer || state.held.focus;
      state.held[kind] = on;
      if ((state.held.pointer || state.held.focus) !== was) state.onHold?.();
    };
    card.addEventListener("pointerenter", () => hold("pointer", true));
    card.addEventListener("pointerleave", () => hold("pointer", false));
    card.addEventListener("focusin", () => hold("focus", true));
    card.addEventListener("focusout", (event) => {
      if (!card.contains?.(event.relatedTarget)) hold("focus", false);
    });

    group.addEventListener("keydown", (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const count = config.choices.length;
      const at = config.choices.findIndex((choice) => choice.id === state.chosen);
      const next = at < 0 ? (step > 0 ? 0 : count - 1) : (at + step + count) % count;
      chooseReportChoice(state, config.choices[next].id, true);
    });
    card.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeCard();
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        sendReportBox(state, true);
      }
    });
    // a click from the keyboard (Enter or Space on the button) has no pointer: detail 0
    send.onclick = (event) => sendReportBox(state, event?.detail === 0);
    // grows with what is typed (up to its max-height), as the note box does
    textarea.addEventListener("input", () => {
      fitCardTextarea(textarea);
      renderReportBox(state);
    });
  }

  // Brings the box in step with its words and choice: the checked pill, what the choice says,
  // the hint (or a problem to show) and whether Send can be pressed.
  /** @param {ReportBoxState} state */
  function renderReportBox(state, problem = "") {
    const { config, dom, report, chosen } = state;
    const text = dom.textarea.value.trim();
    config.choices.forEach((choice, index) => {
      const on = choice.id === chosen;
      dom.pills[index].setAttribute("aria-checked", String(on));
      // one stop on the row: the chosen pill, else the first
      dom.pills[index].setAttribute("tabindex", on || (!chosen && index === 0) ? "0" : "-1");
    });
    const picked = config.choices.find((choice) => choice.id === chosen);
    dom.says.textContent = picked ? picked.says : "";
    dom.says.hidden = !picked || !picked.says;
    dom.hint.className = "review-surface-report-hint" + (problem ? " is-error" : "");
    dom.hint.textContent =
      problem ||
      (report.sending ? "Sending…" : !text ? "Say what is wrong" : !chosen ? "Choose what should happen" : "");
    dom.send.disabled = report.sending || !text || !chosen;
    state.positionCard();
  }

  /** @param {ReportBoxState} state */
  function chooseReportChoice(state, id, focus) {
    if (state.report.sending) return;
    state.chosen = id;
    renderReportBox(state);
    if (focus) state.dom.pills[state.config.choices.findIndex((choice) => choice.id === id)]?.focus();
  }

  /** @param {ReportBoxState} state */
  function sendReportBox(state, byKeyboard = false) {
    const { dom, report } = state;
    if (report.sending || !dom.textarea.value.trim() || !state.chosen) return;
    report.sending = true;
    state.focusAfterSend = byKeyboard;
    renderReportBox(state);
    postArtifactMessage("review-surface:report", {
      choice: state.chosen,
      text: dom.textarea.value.trim(),
      picture: dom.pictureInput ? dom.pictureInput.checked === true : false,
      element: state.element,
    });
  }

  // The host's answer: a failure keeps the words to send again; a success shows the host's
  // notice and its link, and the box is done.
  /** @param {ReportBoxState} state */
  function answerReportBox(state, msg) {
    const { dom, report } = state;
    if (!report.sending) return;
    report.sending = false;
    const notice = squashedText(msg.notice, 300);
    if (msg.ok !== true) {
      renderReportBox(state, notice || "That did not send.");
      return;
    }
    report.answered = true;
    activeCardTextarea = null;
    dom.body.remove();
    const done = reportNode("div", "review-surface-report-done");
    const noticeEl = reportNode("div", "review-surface-report-notice", notice);
    noticeEl.setAttribute("role", "status");
    done.appendChild(noticeEl);
    const row = reportNode("div", "review-surface-report-row");
    const close = /** @type {HTMLButtonElement} */ (reportNode("button", "review-surface-report-plain", "Close"));
    close.setAttribute("type", "button");
    close.onclick = closeCard;
    row.appendChild(close);
    const href = typeof msg.href === "string" ? msg.href : "";
    if (/^https?:\/\//i.test(href)) {
      // the host's link is the main button, last in the row as Send was
      const link = /** @type {HTMLAnchorElement} */ (
        reportNode("a", "review-surface-report-main", squashedText(msg.linkLabel, 60) || "Open")
      );
      link.setAttribute("href", href);
      link.setAttribute("target", "_top");
      link.setAttribute("rel", "noopener");
      // The sandboxed frame may not navigate the top window, so a plain click asks the chrome
      // to, and it opens the link it was given. A modified click opens a tab as usual.
      link.onclick = (event) => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        postArtifactMessage("review-surface:reportOpenLink");
      };
      row.appendChild(link);
    }
    done.appendChild(row);
    dom.card.appendChild(done);
    state.positionCard();
    // The answer replaced the text box focus was in. A keyboard send keeps the keyboard in the
    // box, on Close; after a pointer send focus is not in the box until the reader puts it there.
    state.held.focus = false;
    if (state.focusAfterSend) {
      close.focus?.({ preventScroll: true });
      state.held.focus = true;
    }
    startReportCountdown(state);
  }

  // The confirmation closes itself after 8 s, while report mode stays on. The pointer over the
  // box or focus inside it pauses that clock; once both have left, it carries on from where it
  // was. A thin bar along the box's foot shrinks over the time left, and slides out of sight
  // below the box while it is held.
  /** @param {ReportBoxState} state */
  function startReportCountdown(state) {
    const { dom, report, held } = state;
    // One clock for the whole 8 s: holding the box pauses it where it is (the bar stops
    // shrinking), leaving resumes it from there; it never starts over.
    const countdown = reportNode("div", "review-surface-report-countdown");
    countdown.setAttribute("aria-hidden", "true");
    countdown.setAttribute("style", "--report-countdown:" + REPORT_CLOSE_MS + "ms");
    dom.card.appendChild(countdown);
    let left = REPORT_CLOSE_MS;
    let since = Date.now();
    const run = () => {
      since = Date.now();
      countdown.className = "review-surface-report-countdown";
      report.timer = setTimeout(() => {
        if (activeReport === report) closeCard();
      }, left);
    };
    const pause = () => {
      clearTimeout(report.timer);
      left = Math.max(0, left - (Date.now() - since));
      countdown.className = "review-surface-report-countdown is-held";
    };
    state.onHold = () => {
      if (activeReport !== report) return;
      if (held.pointer || held.focus) pause();
      else run();
    };
    run();
    if (held.pointer || held.focus) pause();
  }

  function setReportMode(msg) {
    const color = typeof msg.color === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(msg.color) ? msg.color : "";
    const choices = Array.isArray(msg.choices)
      ? msg.choices
          .filter((choice) => choice && typeof choice.id === "string" && choice.id)
          .map((choice) => ({ id: choice.id, label: String(choice.label || ""), says: String(choice.says || "") }))
      : [];
    const next =
      msg.enabled === true && color && choices.length
        ? {
            label: String(msg.label || ""),
            color,
            question: String(msg.question || ""),
            choices,
            send: String(msg.send || ""),
            picture: msg.picture === true,
          }
        : null;
    // a box drawn for the other mode, or in the old wording, goes; a note with words in it stays
    if (activeReport || activeCardIsEmpty()) closeCard();
    clearHighlight(hovered);
    hovered = null;
    reportConfig = next;
  }

  function dataTransferHasFiles(dataTransfer) {
    if (!dataTransfer) return false;
    if ((dataTransfer.files || []).length) return true;
    for (const item of dataTransfer.items || []) {
      if (item.kind === "file") return true;
    }
    return (dataTransfer.types || []).includes?.("Files");
  }

  /** @type {Window & { reviewSurface?: unknown }} */ (window).reviewSurface = {
    queuePrompt,
    sendPrompt,
    addAnnotationAction,
    sendQueuedPrompts,
    endSession,
    getQueuedPrompts: () => [],
    setStatus: (message) => postArtifactMessage("review-surface:status", { message: String(message) }),
    snapshot,
  };

  // A footer panel (This page, Queued) is open in the chrome around this page: the next click in
  // the page only closes it, and does nothing else - no annotation card, no link, no button.
  let footerPanelOpen = false;
  // a pinned chat window is open over this page: a click here is told to the chrome, whose pins
  // glint ("this is why it stays", driver, round 51); the click itself goes on as usual
  let pinnedWindowsOpen = false;

  window.addEventListener("message", (event) => {
    // The chrome is the only legitimate sender. This listener is on `window`, so
    // without the source check the artifact could post to itself and drive the SDK.
    if (event.source !== parent) return;
    const msg = event.data || {};
    if (msg.type === "review-surface:setAnnotationMode") {
      setAnnotationMode(msg.enabled);
      if (activeCardTextarea) postComposing(true);
    }
    if (msg.type === "review-surface:setReportMode") setReportMode(msg);
    if (msg.type === "review-surface:reportDone") activeReport?.answer(msg);
    if (msg.type === "review-surface:attachmentResult") {
      if (!isTrustedAttachmentResult(event, { parentWindow: parent, nonce: ATTACHMENT_NONCE })) return;
      activeAttachments?.handleResult(msg.localId, msg.ok, msg.id, msg.error);
    }
    if (msg.type === "review-surface:requestSnapshot") {
      postArtifactMessage("review-surface:snapshot", { snapshot: snapshot() });
    }
    if (msg.type === "review-surface:restoreScroll") {
      window.scrollTo(Number(msg.x) || 0, Number(msg.y) || 0);
    }
    if (msg.type === "review-surface:restoreReviewState") restoreReviewState(msg.state);
    if (msg.type === "review-surface:revealElement") revealElement(msg.selector, { text: String(msg.text || "") });
    if (msg.type === "review-surface:outlineElement") {
      const el = msg.selector ? safeQuerySelector(msg.selector) : null;
      // a thread's passage: its words, or its element when it was started on the element
      if (typeof msg.passage === "string") outlineNoteTarget(el, null, passageRange(el, msg.passage));
      else outlineNoteTarget(el, msg.target || null);
    }
    if (msg.type === "review-surface:annotationMarkers") setNoteMarkers(msg.markers);
    if (msg.type === "review-surface:threadMarkers") setThreadMarkers(msg.markers);
    if (msg.type === "review-surface:activeThread") setActiveThread(String(msg.key || ""));
    if (msg.type === "review-surface:activeNote") setActiveNote(String(msg.selector || ""));
    if (msg.type === "review-surface:chromeBoxes") setChromeBoxes(msg.boxes);
    // A thread started on a passage opens as a card there: bring the passage into view and say
    // where it is, in this page's viewport; the chrome places the card.
    if (msg.type === "review-surface:locateAnchor") {
      const el = msg.selector ? safeQuerySelector(String(msg.selector)) : null;
      const clicked =
        msg.point && Number.isFinite(Number(msg.point.x)) && Number.isFinite(Number(msg.point.y))
          ? { x: Number(msg.point.x), y: Number(msg.point.y) }
          : null;
      let rect = null;
      /** @type {{ left: number, top: number, right: number, bottom: number } | null} */
      let section = null;
      /** @type {{ left: number, top: number, right: number, bottom: number } | null} */
      let element = null;
      let point = null;
      /** @type {{ x: number, y: number } | null} */
      let center = null;
      if (el instanceof Element) {
        const range = msg.text ? findTextRange(el, String(msg.text)) : null;
        const target = range || el;
        // bring the place into view: the click when there was one, else the passage
        if (clicked) {
          const y = clicked.y - (window.scrollY || 0);
          if (y < 0 || y > window.innerHeight)
            window.scrollTo({ top: Math.max(0, clicked.y - window.innerHeight * 0.4) });
        } else {
          const box = target.getBoundingClientRect();
          if (box.top < 0 || box.bottom > window.innerHeight) el.scrollIntoView({ block: "center" });
        }
        const at = target.getBoundingClientRect();
        rect = { left: at.left, top: at.top, right: at.right, bottom: at.bottom };
        section = sectionRectOf(el);
        const own = el.getBoundingClientRect();
        element = { left: own.left, top: own.top, right: own.right, bottom: own.bottom };
        if (clicked) point = { x: clicked.x - (window.scrollX || 0), y: clicked.y - (window.scrollY || 0) };
        if (Number.isFinite(Number(msg.center?.x)) && Number.isFinite(Number(msg.center?.y))) {
          center = { x: Number(msg.center.x) - (window.scrollX || 0), y: Number(msg.center.y) - (window.scrollY || 0) };
        }
      }
      // the visible part of this page, as the annotation box measures it
      const view = { top: visibleFrameTop(), bottom: visibleFrameBottom() };
      postArtifactMessage("review-surface:anchorLocated", {
        id: msg.id,
        rect,
        section,
        element,
        point,
        center,
        view,
        scroll: { x: window.scrollX || 0, y: window.scrollY || 0 },
      });
    }
    if (msg.type === "review-surface:footerPanel") footerPanelOpen = msg.open === true;
    if (msg.type === "review-surface:pinnedWindows") pinnedWindowsOpen = msg.open === true;
    if (msg.type === "review-surface:visibleArea") {
      const bottom = Number(msg.bottom);
      hostVisibleBottom = Number.isFinite(bottom) && bottom > 0 ? bottom : null;
      const top = msg.top === undefined || msg.top === null ? Number.NaN : Number(msg.top);
      hostVisibleTop = hostVisibleBottom !== null && Number.isFinite(top) && top >= 0 ? top : null;
      repositionActiveCard?.();
    }
  });

  // Queued notes, drawn where they were written: the chrome owns the queue and sends its notes'
  // targets here (review-surface:annotationMarkers); each annotated element gets a small outlined
  // speech-bubble marker at its top-right corner (no number: how many notes sit there is in its
  // label and its preview). Pointing at a marker previews its notes; clicking pins the preview.
  // Each note's pencil, in the top-right corner of its row, asks the chrome to open that note in
  // its own editor (review-surface:editQueued); the chrome owns the queue and the editing.
  // Markers live in the shadow root, so a click on one never reaches the annotation handlers.
  let noteMarkers = [];
  let markerEls = [];
  /** @type {WeakMap<Element, { target: Element, selector: string }>} */
  const markerInfo = new WeakMap();
  let notePreview = null;
  let previewFor = null;
  let previewPinned = false;
  let markerFrame = 0;
  // Threads started on an element (driver, 9-10 Dec 2026): two bubbles, a conversation. One marker
  // per element, just left of its annotations' marker, whatever the number of threads on it; never
  // scattered by where each was clicked.
  // Hovering shows each thread's opening message; a click opens the thread (or, with several, the
  // preview lists them to pick from).
  /** @type {{ key: string, selector: string, preview: string }[]} */
  let threadMarkers = [];
  /** @type {{ el: HTMLButtonElement, selector: string, threads: typeof threadMarkers }[]} */
  let threadMarkerEls = [];
  /** @type {HTMLDivElement | null} */
  let threadPreview = null;
  const THREAD_MARKER_ICON =
    '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/></svg>';
  /** Whether the element at `selector` still holds the words a thread was started on. */
  function threadStillOn(selector, text) {
    // a thread with no words (an older one) keeps its marker, as before
    if (!String(text || "").trim()) return true;
    let el;
    try {
      el = document.querySelector(selector);
    } catch {
      // a selector this browser cannot parse names nothing here
      return false;
    }
    return Boolean(el) && anchorWordsStillIn(el.textContent, text);
  }
  function setThreadMarkers(list) {
    threadMarkers = (Array.isArray(list) ? list : [])
      .filter((m) => m && typeof m.key === "string" && /^[0-9a-f]{16}$/.test(m.key) && typeof m.selector === "string")
      .map((m) => ({
        key: m.key,
        selector: m.selector,
        text: typeof m.text === "string" ? m.text : "",
        preview: String(m.preview || m.title || "Thread").slice(0, 200),
      }))
      // A thread belongs to the content it was started on. When a later round rewrites the page,
      // the same selector can name other content; a thread whose words are no longer in that
      // element gets no marker here (it stays in the Threads list) (driver, round 46: threads
      // "bleed into the following round").
      .filter((m) => threadStillOn(m.selector, m.text));
    for (const item of threadMarkerEls) item.el.remove();
    threadMarkerEls = [];
    hideThreadPreview();
    if (!threadMarkers.length) return;
    const root = ensureMarkerRoot();
    /** @type {Map<string, typeof threadMarkers>} */
    const onElements = new Map();
    for (const m of threadMarkers) {
      if (!onElements.has(m.selector)) onElements.set(m.selector, []);
      onElements.get(m.selector)?.push(m);
    }
    const make = (/** @type {typeof threadMarkers} */ threads, selector) => {
      const marker = document.createElement("button");
      marker.type = "button";
      marker.className = "review-surface-note-marker review-surface-thread-marker";
      marker.innerHTML = THREAD_MARKER_ICON;
      marker.setAttribute(
        "aria-label",
        threads.length === 1 ? "Thread: " + threads[0].preview : threads.length + " threads here",
      );
      const item = { el: marker, selector, threads };
      marker.addEventListener("mouseenter", () => {
        if (activeThreadKey && item.threads.some((m) => m.key === activeThreadKey)) return;
        if (threadPreviewPinned() && threadPreviewItem === item) return;
        if (somePreviewPinned()) {
          const m = marker.getBoundingClientRect();
          return showPeek(marker, threadRows(item), { left: m.left + 20, top: m.top + 20 });
        }
        showThreadPreview(item);
      });
      marker.addEventListener("mouseleave", () => {
        hidePeekSoon();
        window.setTimeout(() => hideThreadPreviewUnlessHovered(), 150);
      });
      wireThreadMarker(item);
      root.appendChild(marker);
      threadMarkerEls.push(item);
    };
    for (const [selector, threads] of onElements) make(threads, selector);
    placeThreadMarkers();
    setActiveThread(activeThreadKey);
  }
  // A click opens (one thread) or lists (several).
  function wireThreadMarker(item) {
    const marker = item.el;
    marker.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (item.threads.length === 1) {
        hideThreadPreview();
        postArtifactMessage("review-surface:openThread", { key: item.threads[0].key });
      } else showThreadPreview(item, true);
    });
  }
  function showThreadPreview(item, pinned = false) {
    if (activeThreadKey && item.threads.some((m) => m.key === activeThreadKey)) return;
    // One preview on screen at a time (driver, round 15): an annotation preview someone opened
    // stays until they open this one; a passing pointer does not replace it.
    if (!pinned && previewPinned) return;
    if (pinned) {
      closeNotePreview();
      hidePeek();
    } else hideNotePreviewNow();
    const root = ensureMarkerRoot();
    if (!threadPreview) {
      threadPreview = document.createElement("div");
      threadPreview.className = "review-surface-note-preview review-surface-thread-preview";
      threadPreview.addEventListener("mouseleave", () =>
        window.setTimeout(() => hideThreadPreviewUnlessHovered(), 150),
      );
      root.appendChild(threadPreview);
    }
    threadPreview.replaceChildren(...threadRows(item));
    threadPreview.dataset.pinned = pinned ? "1" : "";
    threadPreview.hidden = false;
    // beside the marker, in the page's coordinates, kept on screen
    const left = parseFloat(item.el.style.left) || 0;
    const top = parseFloat(item.el.style.top) || 0;
    const width = Math.min(300, document.documentElement.clientWidth - 24);
    const maxLeft = window.scrollX + document.documentElement.clientWidth - width - 12;
    threadPreview.style.position = "absolute";
    let spot = {
      left: Math.max(window.scrollX + 12, Math.min(left + 20, maxLeft)) - window.scrollX,
      top: top + 20 - window.scrollY,
    };
    const card = openCardRect();
    const boxes = [...(card ? [card] : []), ...chromeBoxes];
    if (window.innerWidth >= 640 && boxes.length) {
      const height = threadPreview.offsetHeight || 120;
      spot = clearOfBoxes(spot, width, height, boxes, {
        left: 12,
        top: visibleFrameTop() + 12,
        right: document.documentElement.clientWidth - 12,
        bottom: visibleFrameBottom() - 12,
      });
    }
    threadPreview.style.left = spot.left + window.scrollX + "px";
    threadPreview.style.top = spot.top + window.scrollY + "px";
    threadPreviewItem = item;
  }
  /** @type {any} */
  let threadPreviewItem = null;
  function threadRows(item) {
    return item.threads.map((m) => {
      const row = document.createElement("div");
      row.className = "review-surface-note-row";
      const text = document.createElement("span");
      text.className = "review-surface-note-text";
      text.textContent = m.preview;
      row.appendChild(text);
      row.addEventListener("click", (event) => {
        event.stopPropagation();
        hideThreadPreview();
        hidePeek();
        postArtifactMessage("review-surface:openThread", { key: m.key });
      });
      return row;
    });
  }

  // While one preview is pinned (opened by a click), hovering another marker still shows that
  // marker's preview: a second, hover-only one, kept clear of the pinned one and of every open
  // panel (driver, round 18: "other previews should still appear on hover, they just need to not
  // overlap").
  /** @type {HTMLDivElement | null} */
  let peekPreview = null;
  /** @type {Element | null} */
  let peekFor = null;
  function pinnedPreviewRect() {
    if (previewPinned && notePreview && !notePreview.hidden) return notePreview.getBoundingClientRect();
    if (threadPreviewPinned()) return threadPreview.getBoundingClientRect();
    return null;
  }
  function somePreviewPinned() {
    return Boolean(pinnedPreviewRect());
  }
  function showPeek(markerEl, rows, normalAt = null) {
    const root = ensureMarkerRoot();
    if (!peekPreview) {
      peekPreview = document.createElement("div");
      peekPreview.className = "review-surface-note-preview review-surface-peek-preview";
      peekPreview.addEventListener("mouseleave", () => hidePeekSoon());
      root.appendChild(peekPreview);
    }
    peekPreview.replaceChildren(...rows);
    peekPreview.hidden = false;
    peekFor = markerEl;
    const viewW = document.documentElement.clientWidth || window.innerWidth;
    const width = Math.min(300, viewW - 24);
    const height = peekPreview.offsetHeight || 120;
    const m = markerEl.getBoundingClientRect();
    const view = { left: 12, top: visibleFrameTop() + 12, right: viewW - 12, bottom: visibleFrameBottom() - 12 };
    const pinned = pinnedPreviewRect();
    const card = openCardRect();
    const boxes = [...(pinned ? [pinned] : []), ...(card ? [card] : []), ...chromeBoxes];
    // Every place it could go, beside the marker or just past a panel; the one nearest the marker
    // that covers nothing wins (driver, round 19: above the pinned preview was closer than below).
    const gap = 8;
    const clampX = (x) => Math.max(view.left, Math.min(x, view.right - width));
    const clampY = (y) => Math.max(view.top, Math.min(y, view.bottom - height));
    const spots = [
      { left: clampX(m.right + gap), top: clampY(m.top) },
      { left: clampX(m.right - width), top: clampY(m.bottom + gap) },
      { left: clampX(m.left - gap - width), top: clampY(m.top) },
      { left: clampX(m.right - width), top: clampY(m.top - gap - height) },
      ...boxes.flatMap((b) => [
        { left: clampX(m.right - width), top: clampY(b.top - 12 - height) },
        { left: clampX(m.right - width), top: clampY(b.bottom + 12) },
        { left: clampX(b.right + 12), top: clampY(m.top) },
        { left: clampX(b.left - 12 - width), top: clampY(m.top) },
      ]),
    ];
    const cx = (m.left + m.right) / 2;
    const cy = (m.top + m.bottom) / 2;
    const away = (p) => {
      const dx = Math.max(p.left - cx, 0, cx - (p.left + width));
      const dy = Math.max(p.top - cy, 0, cy - (p.top + height));
      return Math.hypot(dx, dy);
    };
    const covers = (p) =>
      boxes.some(
        (b) =>
          p.left < b.right + 12 && p.left + width > b.left - 12 && p.top < b.bottom + 12 && p.top + height > b.top - 12,
      ) ||
      (p.left < m.right && p.left + width > m.left && p.top < m.bottom && p.top + height > m.top);
    let spot = spots[0];
    let best = Infinity;
    // First the place this kind of preview usually takes beside its marker, moved only up or down,
    // just past whatever is in the way, nearest the marker (driver, round 20: keep the usual
    // sideways spacing; above the pinned preview was closer).
    const usual = normalAt && { left: clampX(normalAt.left), top: clampY(normalAt.top) };
    const vertical = usual
      ? [
          usual,
          ...boxes.flatMap((b) => [
            { left: usual.left, top: clampY(b.top - 12 - height) },
            { left: usual.left, top: clampY(b.bottom + 12) },
          ]),
        ]
      : [];
    for (const p of vertical) {
      if (covers(p)) continue;
      const d = Math.abs(p.top + height / 2 - cy);
      if (d < best) {
        best = d;
        spot = p;
      }
    }
    if (best === Infinity) {
      for (const p of spots) {
        if (covers(p)) continue;
        const d = away(p);
        if (d < best) {
          best = d;
          spot = p;
        }
      }
    }
    peekPreview.style.position = "absolute";
    peekPreview.style.left = spot.left + window.scrollX + "px";
    peekPreview.style.top = spot.top + window.scrollY + "px";
  }
  function hidePeek() {
    if (peekPreview) peekPreview.hidden = true;
    peekFor = null;
  }
  function hidePeekSoon() {
    window.setTimeout(() => {
      if (!peekPreview || peekPreview.hidden) return;
      if (peekPreview.matches(":hover") || (peekFor && peekFor.matches(":hover"))) return;
      hidePeek();
    }, 150);
  }
  function replaceOpenThreadPreview() {
    if (threadPreview && !threadPreview.hidden && threadPreviewItem)
      showThreadPreview(threadPreviewItem, threadPreview.dataset.pinned === "1");
  }
  function hideThreadPreview() {
    if (threadPreview) threadPreview.hidden = true;
  }
  function hideThreadPreviewUnlessHovered() {
    if (!threadPreview || threadPreview.hidden || threadPreview.dataset.pinned === "1") return;
    if (threadPreview.matches(":hover") || threadMarkerEls.some((item) => item.el.matches(":hover"))) return;
    hideThreadPreview();
  }
  function placeThreadMarkers() {
    for (const item of threadMarkerEls) {
      const marker = item.el;
      const target = safeQuerySelector(item.selector);
      const rect = target instanceof Element ? target.getBoundingClientRect() : null;
      marker.hidden = !rect || (rect.width === 0 && rect.height === 0);
      if (!rect) continue;
      // just left of the annotations' marker on the same element, at the same height
      const besideNote = noteMarkers.some((note) => note.selector === item.selector) ? 18 : 0;
      const right = Math.min(rect.right - 8 - besideNote, document.documentElement.clientWidth - 24 - besideNote);
      marker.style.left = Math.max(2, right) + window.scrollX + "px";
      marker.style.top = Math.max(2, rect.top + window.scrollY - 8) + "px";
    }
  }
  // The marker of the thread open in the chrome is highlighted, and shows no preview meanwhile.
  let activeThreadKey = "";
  function setActiveThread(key) {
    activeThreadKey = key;
    // an open thread's card shares the screen with no preview of either kind
    if (key) {
      hideThreadPreview();
      closeNotePreview();
      hidePeek();
    }
    for (const item of threadMarkerEls) {
      const active = Boolean(key) && item.threads.some((m) => m.key === key);
      item.el.classList.toggle("is-active", active);
      if (active) hideThreadPreview();
    }
  }

  function setNoteMarkers(list) {
    noteMarkers = (Array.isArray(list) ? list : [])
      .filter((m) => m && typeof m.selector === "string" && m.selector && Number.isInteger(m.index))
      // a text note keeps its passage, so a pinned preview lights up the words, not only their box
      .map((m) => ({
        index: m.index,
        selector: m.selector,
        text: String(m.text || ""),
        ...(m.target && m.target.type === "text-range" ? { target: m.target } : {}),
      }));
    drawNoteMarkers();
  }

  // Markers sit in the page itself (an absolutely placed layer at the document's origin), so they
  // move with the page as it scrolls, with no repositioning to lag behind it.
  let markerRoot = null;
  function ensureMarkerRoot() {
    if (markerRoot) return markerRoot;
    const host = document.createElement("div");
    host.className = "review-surface-marker-root";
    host.setAttribute("data-review-surface-ui", "marker-root");
    host.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;z-index:2147483646";
    document.documentElement.appendChild(host);
    markerRoot = host.attachShadow({ mode: "open" });
    const style = ensureShadow().querySelector("style");
    if (style) markerRoot.appendChild(style.cloneNode(true));
    return markerRoot;
  }

  let markerResizeWatch = null;
  function drawNoteMarkers() {
    const root = ensureMarkerRoot();
    // Images, fonts and opened sections move elements after the markers are placed.
    if (!markerResizeWatch && typeof ResizeObserver === "function") {
      markerResizeWatch = new ResizeObserver(() => scheduleMarkerPlacement());
      markerResizeWatch.observe(document.documentElement);
    }
    for (const el of markerEls) el.remove();
    markerEls = [];
    const groups = new Map();
    for (const note of noteMarkers) {
      if (!groups.has(note.selector)) groups.set(note.selector, []);
      groups.get(note.selector).push(note);
    }
    for (const [selectorText, notes] of groups) {
      const target = safeQuerySelector(selectorText);
      if (!(target instanceof Element)) continue;
      const marker = document.createElement("button");
      marker.type = "button";
      marker.className = "review-surface-note-marker";
      // A small outlined speech bubble: it says "a note" without a number; how many notes sit on
      // the element is in its label and its preview.
      marker.innerHTML =
        '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>';
      marker.setAttribute(
        "aria-label",
        notes.length === 1 ? "1 queued note here" : notes.length + " queued notes here",
      );
      marker.setAttribute("aria-expanded", String(previewPinned && previewFor === selectorText));
      markerInfo.set(marker, { target, selector: selectorText });
      marker.addEventListener("mouseenter", () => {
        if (selectorText === activeNoteSelector) return;
        if (previewPinned && previewFor === selectorText) return;
        if (somePreviewPinned()) {
          // an annotation's preview goes to the right of its element, at its top
          const el = target.getBoundingClientRect();
          return showPeek(
            marker,
            notes.map((note) => noteRow(note)),
            { left: el.right + 8, top: el.top },
          );
        }
        showNotePreview(marker, notes);
      });
      marker.addEventListener("mouseleave", () => {
        hidePeekSoon();
        if (!previewPinned) window.setTimeout(() => hideNotePreviewUnlessHovered(), 120);
      });
      marker.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (previewPinned && previewFor === selectorText) return closeNotePreview();
        if (selectorText === activeNoteSelector) return;
        hidePeek();
        previewPinned = true;
        showNotePreview(marker, notes);
        outlineNoteTarget(target, notes.find((note) => note.target)?.target || null);
        marker.setAttribute("aria-expanded", "true");
      });
      root.appendChild(marker);
      markerEls.push(marker);
    }
    placeNoteMarkers();
    markActiveNote();
    if (!previewFor) return;
    const open = markerEls.find((m) => markerInfo.get(m)?.selector === previewFor);
    if (!open) closeNotePreview();
    else if (notePreview && !notePreview.hidden) showNotePreview(open, groups.get(previewFor));
  }

  function placeNoteMarkers() {
    placeThreadMarkers();
    for (const marker of markerEls) {
      const info = markerInfo.get(marker);
      if (!info) continue;
      const rect = info.target.getBoundingClientRect();
      const hidden = rect.width === 0 && rect.height === 0;
      marker.hidden = hidden;
      const right = Math.min(rect.right - 8, document.documentElement.clientWidth - 24);
      marker.style.left = Math.max(2, right) + window.scrollX + "px";
      marker.style.top = Math.max(2, rect.top + window.scrollY - 8) + "px";
    }
    if (notePreview && !notePreview.hidden && previewFor) {
      const marker = markerEls.find((m) => markerInfo.get(m)?.selector === previewFor);
      if (marker) placeNotePreview(marker);
    }
  }

  function scheduleMarkerPlacement() {
    if (markerFrame || (!markerEls.length && !threadMarkerEls.length)) return;
    markerFrame = window.requestAnimationFrame(() => {
      markerFrame = 0;
      placeNoteMarkers();
    });
  }

  // The preview goes beside the annotated element, not over its text: to its right or left when
  // there is room, else below it, else above it; only when none fits does it sit by the marker.
  // On a wide screen an open note or report box is kept clear too, staying on that side whenever
  // it can: where the preview would open covers the box, it moves the least distance along that
  // side (or further out from it) to clear the box; only when no spot on that side is clear does
  // it take the nearest clear spot on another side, and failing all, the one covering least.
  function placeNotePreview(marker) {
    const width = notePreview.offsetWidth || 300;
    const height = notePreview.offsetHeight || 120;
    const viewW = document.documentElement.clientWidth || window.innerWidth;
    const viewT = visibleFrameTop();
    const viewB = visibleFrameBottom();
    const gap = 8;
    const el = markerInfo.get(marker)?.target.getBoundingClientRect() || marker.getBoundingClientRect();
    const m = marker.getBoundingClientRect();
    const box = window.innerWidth >= 640 ? openCardRect() : null;
    // with a box open, the top of what shows counts too, as it does for the box
    const minTop = box ? viewT + 12 : 12;
    const clampTop = (top) => Math.max(minTop, Math.min(top, viewB - height - 12));
    const clampLeft = (left) => Math.max(12, Math.min(left, viewW - width - 12));
    const fits = (left, top) => left >= 12 && left + width <= viewW - 12 && top >= minTop && top + height <= viewB - 12;
    /** @typedef {{ side: string, left: number, top: number }} PreviewSpot */
    /** @type {PreviewSpot[]} */
    const sideSpots = [
      { side: "right", left: el.right + gap, top: clampTop(el.top) },
      { side: "left", left: el.left - gap - width, top: clampTop(el.top) },
      { side: "below", left: clampLeft(m.right - width), top: el.bottom + gap },
      { side: "above", left: clampLeft(m.right - width), top: el.top - gap - height },
    ];
    const opens = [
      el.right + gap + width <= viewW - 12,
      el.left - gap - width >= 12,
      el.bottom + gap + height <= viewB - 12,
      el.top - gap - height >= minTop,
    ];
    const normal = sideSpots[opens.indexOf(true)] || {
      side: "marker",
      left: clampLeft(m.right - width),
      top: clampTop(m.bottom + 6),
    };
    const overlap = (/** @type {{ left: number, top: number }} */ at) =>
      box
        ? Math.max(0, Math.min(at.left + width, box.right) - Math.max(at.left, box.left)) *
          Math.max(0, Math.min(at.top + height, box.bottom) - Math.max(at.top, box.top))
        : 0;
    let spot = /** @type {{ left: number, top: number }} */ (normal);
    if (box && overlap(normal) > 0) {
      // a spot on a side, moved just past the box: along that side, or further out from it
      const slides = (/** @type {PreviewSpot} */ s) =>
        s.side === "right" || s.side === "left"
          ? [
              s,
              { left: s.left, top: box.top - gap - height },
              { left: s.left, top: box.bottom + gap },
              {
                left: s.side === "right" ? Math.max(s.left, box.right + gap) : Math.min(s.left, box.left - gap - width),
                top: s.top,
              },
            ]
          : [
              s,
              { left: box.left - gap - width, top: s.top },
              { left: box.right + gap, top: s.top },
              {
                left: s.left,
                top: s.side === "above" ? Math.min(s.top, box.top - gap - height) : Math.max(s.top, box.bottom + gap),
              },
            ];
      const moved = (/** @type {{ left: number, top: number }} */ at) =>
        Math.hypot(at.left - normal.left, at.top - normal.top);
      /** @type {(spots: { left: number, top: number }[]) => { left: number, top: number } | undefined} */
      const nearest = (spots) => {
        let best;
        for (const at of spots) if (!best || moved(at) < moved(best)) best = at;
        return best;
      };
      const clear = (/** @type {Array<{ left: number, top: number }>} */ spots) =>
        nearest(spots.filter((at) => fits(at.left, at.top) && overlap(at) === 0));
      const sameSide = slides(normal);
      const otherSides = sideSpots.filter((s) => s.side !== normal.side).flatMap(slides);
      spot = clear(sameSide) || clear(otherSides) || spot;
      if (spot === normal) {
        // nothing clear fits: kept inside what shows, the spot that covers least of the box
        const kept = [...sameSide, ...otherSides].map((at) => ({ left: clampLeft(at.left), top: clampTop(at.top) }));
        const least = Math.min(...kept.map(overlap));
        spot = nearest(kept.filter((at) => overlap(at) === least)) || spot;
      }
    }
    if (window.innerWidth >= 640)
      spot = clearOfBoxes(spot, width, height, chromeBoxes, {
        left: 12,
        top: minTop,
        right: viewW - 12,
        bottom: viewB - 12,
      });
    notePreview.style.left = spot.left + "px";
    notePreview.style.top = spot.top + "px";
  }

  // Where the open note or report box stands, or null when none is open.
  function openCardRect() {
    const card = activeCardBox;
    if (!card || typeof card.getBoundingClientRect !== "function") return null;
    const r = card.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  }

  // An open preview keeps clear of a box that has just opened or moved.
  function replaceOpenNotePreview() {
    if (!notePreview || notePreview.hidden || !previewFor) return;
    const marker = markerEls.find((m) => markerInfo.get(m)?.selector === previewFor);
    if (marker) placeNotePreview(marker);
  }

  function showNotePreview(marker, notes) {
    const root = ensureShadow();
    if (!notePreview) {
      notePreview = document.createElement("div");
      notePreview.className = "review-surface-note-preview";
      notePreview.setAttribute("role", "dialog");
      notePreview.setAttribute("aria-label", "Queued notes on this element");
      notePreview.addEventListener("mouseleave", () => {
        if (!previewPinned) hideNotePreviewUnlessHovered();
      });
      root.appendChild(notePreview);
    }
    previewFor = markerInfo.get(marker)?.selector || null;
    hideThreadPreview();
    notePreview.replaceChildren(...notes.map((note) => noteRow(note)));
    notePreview.hidden = false;
    placeNotePreview(marker);
  }

  function noteRow(note) {
    const row = document.createElement("div");
    row.className = "review-surface-note-row";
    const text = document.createElement("span");
    text.className = "review-surface-note-text";
    text.textContent = note.text.slice(0, 2000) || "(an image)";
    const edit = document.createElement("button");
    edit.type = "button";
    // a small pencil in the row's top-right corner, where a card's edit action is expected
    edit.className = "review-surface-note-edit";
    edit.setAttribute("aria-label", "Edit this note");
    edit.title = "Edit";
    // the same pencil as the chrome's Queued list (QUEUE_ICON_EDIT): keep the two alike
    edit.innerHTML =
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L7 19.5 3 21z"/><path d="M13.5 7l3 3"/></svg>';
    // The text is edited by the chrome, never here: this page is untrusted, so it may ask the
    // chrome to open a note for editing but cannot change one itself. It says where the preview
    // was, so the chrome's editor opens right there, over the page.
    const openEditor = (event) => {
      event.stopPropagation();
      const panel = row.closest?.(".review-surface-note-preview") || notePreview;
      const box = panel?.getBoundingClientRect?.();
      hidePeek();
      const rect = box ? { left: box.left, top: box.top } : null;
      closeNotePreview();
      postArtifactMessage("review-surface:editQueued", { index: note.index, was: note.text, rect });
    };
    edit.addEventListener("click", openEditor);
    // Clicking the note itself edits it too, unless the click ended a text selection: someone
    // selecting words to copy them is not asking to edit.
    row.addEventListener("click", (event) => {
      // the preview sits in a shadow root, whose selection Chromium reports only on the root
      const inPreview = String(/** @type {any} */ (shadow)?.getSelection?.() || "").trim();
      if (inPreview || String(window.getSelection?.() || "").trim()) return;
      openEditor(event);
    });
    row.append(text, edit);
    return row;
  }

  // The annotation being edited in the chrome: its marker is highlighted, as an open thread's is,
  // and shows no preview until the editor closes (driver, round 15).
  let activeNoteSelector = "";
  function setActiveNote(selector) {
    activeNoteSelector = selector;
    if (selector) {
      hideThreadPreview();
      if (previewFor === selector) closeNotePreview();
    }
    markActiveNote();
  }
  function markActiveNote() {
    for (const marker of markerEls)
      marker.classList?.toggle?.(
        "is-active",
        Boolean(activeNoteSelector) && markerInfo.get(marker)?.selector === activeNoteSelector,
      );
  }
  function threadPreviewPinned() {
    return Boolean(threadPreview && !threadPreview.hidden && threadPreview.dataset.pinned === "1");
  }
  function hideNotePreviewNow() {
    if (previewPinned || !notePreview) return;
    notePreview.hidden = true;
    previewFor = null;
  }

  function hideNotePreviewUnlessHovered() {
    if (previewPinned || !notePreview) return;
    const hovered = notePreview.matches?.(":hover") || markerEls.some((m) => m.matches?.(":hover"));
    if (!hovered) {
      notePreview.hidden = true;
      previewFor = null;
    }
  }

  function closeNotePreview() {
    previewPinned = false;
    previewFor = null;
    outlineNoteTarget(null);
    if (notePreview) notePreview.hidden = true;
    for (const marker of markerEls) marker.setAttribute("aria-expanded", "false");
  }

  // Scrolling moves the markers with the page; only a pinned preview, which floats over it,
  // follows its marker. A layout change (a resize) places the markers again.
  window.addEventListener(
    "scroll",
    (event) => {
      // the document's own scroll moves the marks with it; a scrolling box inside the page does not
      if (noteRange && event.target !== document && event.target !== document.documentElement) drawNoteRange();
      if (!notePreview || notePreview.hidden || !previewFor) return;
      if (!previewPinned) {
        notePreview.hidden = true;
        previewFor = null;
        return;
      }
      const marker = markerEls.find((m) => markerInfo.get(m)?.selector === previewFor);
      if (marker) placeNotePreview(marker);
    },
    { passive: true, capture: true },
  );
  window.addEventListener("resize", scheduleMarkerPlacement);
  window.addEventListener("resize", () => {
    if (noteRange) drawNoteRange();
  });
  // An element added late (a page that renders itself) gets its marker once the page has loaded.
  window.addEventListener("load", () => {
    if (noteMarkers.length) drawNoteMarkers();
  });

  // Bring a warning's or a queued note's element into view and flash it. `text` narrows it to those
  // words inside the element: a thread's passage, opened from the list or its tab (round 52).
  function revealElement(selector, how = {}) {
    const element = selector === "html" ? document.documentElement : safeQuerySelector(selector);
    if (!(element instanceof Element)) return;
    const target = passageRange(element, how.text || "") || element;
    element.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
    const root = ensureShadow();
    for (const el of [...root.querySelectorAll(".review-surface-reveal-marker")]) el.remove();
    // It traces the shape of what it lights (driver, round 61: "trace the shape of the element
    // outline instead of using a generic rectangle"): an element's own rounded corners (a card, a
    // pill, a round picture), and chosen words line by line, each line its own soft box.
    const isWords = !(target instanceof Element);
    const radius = isWords ? "3px" : window.getComputedStyle(element).borderRadius || "0px";
    /** @type {HTMLDivElement[]} */
    const markers = [];
    // The scroll is smooth, so the element is still moving when the light appears: it is placed
    // again every frame until it fades, or it is left where the element started.
    const place = () => {
      const rects = isWords
        ? [...target.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
        : [target.getBoundingClientRect()];
      while (markers.length < rects.length) {
        const marker = document.createElement("div");
        marker.className = "review-surface-reveal-marker";
        marker.style.borderRadius = radius;
        root.appendChild(marker);
        markers.push(marker);
      }
      rects.forEach((rect, i) => {
        const marker = markers[i];
        marker.style.display = "";
        marker.style.left = rect.left + "px";
        marker.style.top = rect.top + "px";
        marker.style.width = Math.max(rect.width, 4) + "px";
        marker.style.height = Math.max(rect.height, 4) + "px";
      });
      for (const extra of markers.slice(rects.length)) extra.style.display = "none";
    };
    // it follows until it is done: its time is up, or another reveal took its place
    let done = false;
    place();
    const follow = () => {
      if (done || (markers.length && !markers[0].isConnected)) return;
      place();
      window.requestAnimationFrame(follow);
    };
    if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(follow);
    // the light (rounds 60-61, the driver's "arrival light"): an accent edge with a tight 2px halo
    // that fades in, holds and fades out, over 1.5s, a little slower than a window's was so the eye
    // has time to reach it after the scroll
    window.setTimeout(() => {
      done = true;
      for (const marker of markers) marker.remove();
    }, 1600);
  }

  // Image expand: a large image gets a corner button that opens it full size over the page.
  // Both the button and the full-size view live in the SDK's shadow root, so the artifact's own
  // DOM is never touched and a click on either never reaches the annotation handlers (events
  // retarget to the `data-review-surface-ui` host). A click on the image itself still annotates.
  let expandButton = null;
  let expandImage = null;
  let lightbox = null;
  let lightboxReturnFocus = null;

  function hideExpandButton() {
    expandImage = null;
    if (expandButton && !expandButton.hidden) expandButton.hidden = true;
  }

  function showExpandButton(img) {
    // Moving from the button back onto its image fires pointerover again; a scroll hides the
    // button and a resize re-places it, so its place is still right.
    if (expandImage === img && expandButton && !expandButton.hidden) return;
    placeExpandButton(img);
  }

  function placeExpandButton(img) {
    const rect = img.getBoundingClientRect();
    if (!isExpandableImage(rect)) return hideExpandButton();
    if (!expandButton) {
      expandButton = document.createElement("button");
      expandButton.className = "review-surface-image-expand";
      expandButton.setAttribute("type", "button");
      expandButton.setAttribute("aria-label", "Expand image");
      expandButton.setAttribute("title", "Expand image");
      expandButton.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9"/></svg>';
      expandButton.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        // The image may have been removed or replaced by a live re-render since it was pointed at.
        if (expandImage && expandImage.isConnected !== false) {
          openLightbox(expandImage.currentSrc || expandImage.src, expandImage.alt || "");
        } else hideExpandButton();
      };
      expandButton.addEventListener("mousedown", (event) => event.preventDefault());
    }
    // Re-appended on every show: cards and highlights are appended as they are made, and the
    // shadow root's last child draws on top.
    ensureShadow().appendChild(expandButton);
    expandImage = img;
    const position = expandButtonPosition(rect, { width: window.innerWidth, height: visibleFrameBottom() });
    expandButton.style.left = position.left + "px";
    expandButton.style.top = position.top + "px";
    expandButton.hidden = false;
  }

  function openLightbox(src, alt) {
    if (!lightbox) {
      lightbox = document.createElement("div");
      lightbox.className = "review-surface-lightbox";
      lightbox.setAttribute("role", "dialog");
      lightbox.setAttribute("aria-modal", "true");
      lightbox.setAttribute("aria-label", "Image, full size. Press Escape or click to close");
      lightbox.setAttribute("tabindex", "-1");
      lightbox.appendChild(document.createElement("img"));
      lightbox.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeLightbox();
      };
      // A dialog the wheel scrolls the page behind is not modal.
      lightbox.addEventListener("wheel", (event) => event.preventDefault(), { passive: false });
      // One finger would drag the page behind; two are a pinch, which zooms the image.
      lightbox.addEventListener(
        "touchmove",
        (event) => {
          if (event.touches.length === 1) event.preventDefault();
        },
        { passive: false },
      );
    }
    // Last child, so a card or highlight made since the first open never draws over it.
    ensureShadow().appendChild(lightbox);
    const full = lightbox.querySelector("img");
    full.src = src;
    full.alt = alt;
    // Focus inside the SDK's own UI (an open card's textarea) reads as the shadow host from
    // the document; ask the shadow root for the real element so Esc returns there.
    const active = document.activeElement;
    lightboxReturnFocus = active && active === shadow.host && shadow.activeElement ? shadow.activeElement : active;
    lightbox.hidden = false;
    hideExpandButton();
    lightbox.focus();
  }

  function closeLightbox() {
    if (!lightbox || lightbox.hidden) return;
    lightbox.hidden = true;
    lightbox.querySelector("img").removeAttribute("src");
    if (lightboxReturnFocus && typeof lightboxReturnFocus.focus === "function") lightboxReturnFocus.focus();
    lightboxReturnFocus = null;
  }

  document.addEventListener(
    "pointerover",
    (event) => {
      if (isReviewSurfaceUi(event.target)) return;
      const target = /** @type {any} */ (event.target);
      const img = target && target.tagName === "IMG" ? target : null;
      if (img) showExpandButton(img);
      else hideExpandButton();
    },
    true,
  );

  document.addEventListener(
    "keydown",
    (event) => {
      if (!lightbox || lightbox.hidden) return;
      // Modal: Tab may not walk to controls hidden behind the backdrop, and the keys that
      // scroll a page may not scroll the one behind it.
      const blocked = [
        "Tab",
        " ",
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        "PageUp",
        "PageDown",
        "Home",
        "End",
      ];
      if (blocked.includes(event.key)) event.preventDefault();
      if (event.key !== "Escape") return;
      closeLightbox();
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );

  // Leaving the frame fires no further pointerover inside it, so the button would stay drawn.
  // Only a mouse leaves that way: a touch fires the same pointerout when the finger lifts, and
  // hiding there would take the button away before it could be tapped.
  document.addEventListener(
    "pointerout",
    (event) => {
      if (!event.relatedTarget && event.pointerType === "mouse") hideExpandButton();
    },
    true,
  );

  // The button is placed from the image's rect at the moment of pointing; scrolling moves the
  // image out from under it, so it hides until the pointer comes back.
  window.addEventListener("scroll", hideExpandButton, { passive: true, capture: true });
  // A resize is not the reader pointing elsewhere - on a phone it is the keyboard opening for
  // the card the same tap raised - so the button follows its image instead of hiding.
  window.addEventListener("resize", () => {
    if (!expandImage) return;
    if (expandImage.isConnected === false) hideExpandButton();
    else placeExpandButton(expandImage);
  });

  // Escape anywhere in the page closes what the SDK has open: a pinned notes preview, else the
  // annotation card (its own box handles Escape first when the cursor is in it).
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (previewPinned) {
      closeNotePreview();
      event.preventDefault();
    } else if (threadPreviewPinned()) {
      hideThreadPreview();
      event.preventDefault();
    } else if (activeCardTextarea || activeReport) {
      closeCard();
      event.preventDefault();
    } else if (reportConfig) {
      // nothing open in report mode: Escape leaves it, as pressing the toggle again does
      postArtifactMessage("review-surface:reportModeOff");
      event.preventDefault();
    }
  });

  // Capture phase so the mode hotkey fires no matter where focus is inside the artifact -
  // including a checkbox, button, link, or the annotation-card textarea - without disturbing
  // normal typing. This SDK doesn't own the mode state; it asks the chrome to toggle the same
  // state the on-screen switch drives, via the same postMessage protocol as setAnnotationMode.
  document.addEventListener(
    "keydown",
    (event) => {
      if (!isModeToggleHotkeyEvent(event)) return;
      event.preventDefault();
      postArtifactMessage("review-surface:toggleAnnotationMode");
    },
    true,
  );

  // Report scroll position to the chrome so it can be restored across hot reloads.
  // The iframe is sandboxed without same-origin, so the chrome can't read scrollY directly.
  let scrollFrame = 0;
  window.addEventListener(
    "scroll",
    () => {
      if (scrollFrame) return;
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = 0;
        postArtifactMessage("review-surface:scroll", { x: window.scrollX, y: window.scrollY });
      });
    },
    { passive: true },
  );

  document.addEventListener(
    "mouseover",
    (event) => {
      if (
        !annotationMode ||
        isReviewSurfaceUi(event.target) ||
        isReviewSurfaceAction(event.target) ||
        isInteractiveControl(event.target) ||
        isNavigationLink(event.target)
      )
        return;
      const target = annotationTargetEl(event.target);
      if (target === selected) return;
      if (hovered && hovered !== selected) clearHighlight(hovered);
      hovered = target;
      highlightElement(hovered);
    },
    true,
  );

  document.addEventListener(
    "mouseout",
    () => {
      if (hovered && hovered !== selected) {
        clearHighlight(hovered);
        hovered = null;
      }
    },
    true,
  );

  document.addEventListener(
    "mouseup",
    (event) => {
      if (
        !annotationMode ||
        isReviewSurfaceUi(event.target) ||
        isReviewSurfaceAction(event.target) ||
        isInteractiveControl(event.target)
      )
        return;

      // With a footer panel open, the click that follows only closes it (see the click handler).
      if (footerPanelOpen) return;
      const c = textSelectionContext(document.getSelection());
      if (!c) return;
      if (activeCardHasWork()) {
        ignoreNextClick = true;
        nudgeActiveCard();
        return;
      }

      ignoreNextClick = true;
      (reportConfig ? showReportCard : showAnnotationCard)(c.element, { context: c, range: c.range });
    },
    true,
  );

  // A link to another review page on this server (`/open?file=...` or `/session/<key>`) cannot be
  // followed inside this frame: the review page refuses to be framed, so the frame would show a
  // blocked page. The chrome navigates itself instead. Such a link is navigation, not content, so
  // it is followed in annotation mode too; selecting its text still annotates it. A modified or
  // targeted click keeps the browser's own behavior (a new tab escapes the sandbox and works).
  function reviewPagePath(href) {
    let url;
    try {
      url = new URL(String(href || ""), window.location.origin);
    } catch {
      return "";
    }
    if (url.origin !== window.location.origin) return "";
    if (/^\/session\/[0-9a-f]{16}$/.test(url.pathname)) return url.pathname;
    const file = url.pathname === "/open" ? url.searchParams.get("file") : "";
    return file ? `/open?file=${encodeURIComponent(file)}` : "";
  }

  // A plain click on a link to an image file (`page-media/shot.png`) opens the image in the
  // full-size view, as the expand button does, instead of replacing the page with the bare image
  // (getting back from which took several Back presses). A modified, targeted or download click
  // keeps the browser's own behaviour.
  function openImageLink(event) {
    if (event.defaultPrevented) return false;
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
    const link = event.target?.closest?.("a");
    if (!link || isReviewSurfaceUi(link)) return false;
    if (link.hasAttribute?.("download") || (link.getAttribute("target") || "_self") !== "_self") return false;
    const src = imageLinkUrl(typeof link.href === "string" ? link.href : link.getAttribute("href"), document.baseURI);
    if (!src) return false;
    event.preventDefault();
    event.stopPropagation();
    openLightbox(src, squashedText(link.textContent, 200));
    return true;
  }

  function followReviewPageLink(event) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
    const link = event.target?.closest?.("a");
    if (!link || isReviewSurfaceUi(link)) return false;
    const target = link.getAttribute("target");
    if (target && target !== "_self") return false;
    const path = reviewPagePath(typeof link.href === "string" ? link.href : link.getAttribute("href"));
    if (!path) return false;
    event.preventDefault();
    event.stopPropagation();
    postArtifactMessage("review-surface:openPage", { href: path });
    return true;
  }

  // A link to a place on this same page ("#section", or "#" and "#top" for the top) scrolls there
  // smoothly instead of jumping, and replaces the address rather than adding a history entry, so
  // the browser's back (and the host's) is not spent stepping through sections. Reduced motion
  // jumps, as asked. To a real element the navigation stays the browser's own, so :target and
  // hashchange still work.
  let cancelPendingScroll = null;
  function followInPageLink(event) {
    if (event.defaultPrevented) return;
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target?.closest?.("a");
    if (!link || isReviewSurfaceUi(link)) return;
    if (link.hasAttribute?.("download") || (link.getAttribute("target") || "_self") !== "_self") return;
    const href = link.getAttribute("href") || "";
    if (!href.startsWith("#")) return;
    // only the jump is replaced: the page's own handlers on the link still see the click
    event.preventDefault();
    cancelPendingScroll?.();
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    // "#" and "#top" with no element of that name mean the top of the page, and nothing there can
    // be :target. Browsers do not agree on animating that navigation (Firefox jumps whatever
    // scroll-behavior says), so the scroll is made here and only the address is replaced.
    const name = href.slice(1);
    const toTop =
      (name === "" || name.toLowerCase() === "top") &&
      !document.getElementById(name) &&
      !document.getElementsByName?.(name)?.length;
    if (toTop) {
      window.scrollTo({ left: 0, top: 0, behavior: reduced ? "instant" : "smooth" });
      try {
        window.history.replaceState(window.history.state, "", href);
      } catch {
        // the address is a nicety; the scroll is what was asked for
      }
      return;
    }
    // The scroll is made here, to where the browser would land (the element less its
    // scroll-margin), and the address changes only once the page has stopped moving, so :target
    // and hashchange still work. Left to the browser, a phone could jump: a fallback timer cut a
    // long smooth scroll short where the end of a scroll is never announced (older Safari).
    let target = document.getElementById(name);
    try {
      target = target || document.getElementById(decodeURIComponent(name));
    } catch {
      // a malformed escape names no element
    }
    target = target || document.getElementsByName?.(name)?.[0] || null;
    if (!target || target.getClientRects().length === 0) {
      window.location.replace(href);
      return;
    }
    const root = document.documentElement;
    const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
    const top = target.getBoundingClientRect().top + window.scrollY - margin;
    window.scrollTo({ left: window.scrollX, top, behavior: reduced ? "instant" : "smooth" });
    // Stillness counts only once the scroll has begun (or there was nowhere to go): a smooth
    // scroll can start a few frames late, and replacing the address before it moves would jump.
    // Two seconds is the most it waits.
    const room = root.scrollHeight - window.innerHeight;
    const destination = Number.isFinite(room) ? Math.max(0, Math.min(top, room)) : top;
    const startY = window.scrollY;
    const startedAt = Date.now();
    let last = NaN;
    let still = 0;
    let frame = 0;
    const cancel = () => {
      window.cancelAnimationFrame(frame);
      if (cancelPendingScroll === cancel) cancelPendingScroll = null;
    };
    const settle = () => {
      if (cancelPendingScroll !== cancel) return;
      const y = window.scrollY;
      const begun = Math.abs(y - startY) >= 0.5 || Math.abs(y - destination) < 1;
      still = begun && Math.abs(y - last) < 0.5 ? still + 1 : 0;
      last = y;
      if (still < 4 && Date.now() - startedAt < 2000) {
        frame = window.requestAnimationFrame(settle);
        return;
      }
      cancelPendingScroll = null;
      // already in place: the browser's own navigation lands where the scroll did, without moving
      const previous = root.style.scrollBehavior;
      root.style.scrollBehavior = "auto";
      window.location.replace(href);
      root.style.scrollBehavior = previous;
    };
    cancelPendingScroll = cancel;
    frame = window.requestAnimationFrame(settle);
  }

  window.addEventListener("click", followInPageLink);

  // A section a link jumps to lands with room above its heading, in the reading area, rather than
  // flush against the top edge where it reads as hidden under the bar. :where() keeps it weaker
  // than any rule of the page's own.
  if (document.head && !document.getElementById("review-surface-anchor-style")) {
    const anchorStyle = document.createElement("style");
    anchorStyle.id = "review-surface-anchor-style";
    // svh, the screen height with the phone browser bars shown, does not change mid-scroll as vh can;
    // a phone gets less room above the heading
    anchorStyle.textContent =
      ":where([id]){scroll-margin-top:max(24px,14vh);scroll-margin-top:max(24px,14svh)}" +
      // a phone keeps the page's own font size: no text autosizing after a rotation
      ":where(html){-webkit-text-size-adjust:100%;text-size-adjust:100%}" +
      "@media (max-width:639px){:where([id]){scroll-margin-top:max(12px,4vh);scroll-margin-top:max(12px,4svh)}}";
    document.head.appendChild(anchorStyle);
  }

  document.addEventListener(
    "click",
    (event) => {
      if (footerPanelOpen && !isReviewSurfaceUi(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        footerPanelOpen = false;
        ignoreNextClick = false;
        postArtifactMessage("review-surface:closeFooterPanels");
        return;
      }
      if (pinnedWindowsOpen && !isReviewSurfaceUi(event.target)) postArtifactMessage("review-surface:clickedOutside");
      // A click away from a pinned notes preview only closes it, as for any other panel: it
      // used to go on and open an annotation card too (driver, 5 Dec 2026).
      if (previewPinned && !isReviewSurfaceUi(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        closeNotePreview();
        return;
      }
      // the same for a marker's list of several threads, opened by a click (driver, round 17: a
      // click outside it left it open)
      if (threadPreviewPinned() && !isReviewSurfaceUi(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        hideThreadPreview();
        return;
      }
      const annotating =
        annotationMode &&
        !isReviewSurfaceUi(event.target) &&
        !isReviewSurfaceAction(event.target) &&
        !isInteractiveControl(event.target);
      // The click that ended a text selection, and any click away from a card with work in it
      // (modal: only Cancel, Escape or Queue close it), does nothing else - not even follow a link.
      if (annotating && (ignoreNextClick || activeCardHasWork())) {
        event.preventDefault();
        event.stopPropagation();
        if (ignoreNextClick) ignoreNextClick = false;
        else nudgeActiveCard();
        return;
      }
      if (annotating && isNavigationLink(event.target) && activeCardIsEmpty()) closeCard();
      if (followReviewPageLink(event) || openImageLink(event)) return;
      if (!annotating || isNavigationLink(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      // Clicking away from a card nothing was typed into is Cancel; it does not open another.
      if (activeCardIsEmpty()) {
        closeCard();
        return;
      }
      (reportConfig ? showReportCard : showAnnotationCard)(event.target, {
        point: { x: event.clientX, y: event.clientY },
      });
    },
    true,
  );

  setAnnotationMode(annotationMode);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startLayoutAudit, { once: true });
  } else {
    startLayoutAudit();
  }

  // Mermaid renders asynchronously (and can re-render on theme/resize), so we
  // enhance on load, again shortly after, and whenever the DOM adds new SVGs.
  enhanceMermaid();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", enhanceMermaid, { once: true });
  }
  const mermaidObserver = new MutationObserver(() => scheduleMermaidEnhance());
  mermaidObserver.observe(document.documentElement, { childList: true, subtree: true });
}
