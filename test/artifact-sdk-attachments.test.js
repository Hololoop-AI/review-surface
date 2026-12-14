import assert from "node:assert/strict";
import test from "node:test";

import {
  acceptedImageTypes,
  attachmentSizeError,
  classifyAttachmentBatch,
  deriveAttachmentNoticeState,
  isTrustedAttachmentResult,
  planClipboardPaste,
  transferredFiles,
} from "../src/artifact-sdk.js";
import { createSdkJs } from "../src/server.js";

// The annotation card lives inside the sandboxed artifact iframe, so its image
// attachment behavior can only be exercised in a real browser. These assertions
// pin the SDK <-> chrome message contract in the serialized bundle so a refactor
// can't silently break the paste/drop -> upload -> queue handshake.
const sdk = createSdkJs("0123456789abcdef");

test("the SDK bundle uploads captured images through the chrome", () => {
  // The send must go through postArtifactMessage: that helper stamps the current
  // artifact_load_token, and the chrome drops EVERY artifact message without it
  // before the upload handler runs - so a raw parent.postMessage here (which this
  // regression once shipped as) silently kills every real upload while mocked
  // harnesses stay green.
  assert.match(sdk, /postArtifactMessage\("review-surface:uploadAttachment", \{/);
  assert.doesNotMatch(sdk, /parent\.postMessage\(\s*\{\s*type: "review-surface:uploadAttachment"/);
  assert.match(sdk, /localId: item\.localId/);
  assert.match(sdk, /item\.file\s*\n?\s*\.arrayBuffer\(\)/);
});

test("the SDK bundle scopes every upload and result to this document (E1)", () => {
  // The nonce is minted per document, sent with each upload, and required on the
  // way back; the listener also drops anything that did not come from the chrome.
  assert.match(sdk, /const ATTACHMENT_NONCE\s*=/);
  assert.match(sdk, /nonce: ATTACHMENT_NONCE/);
  assert.match(sdk, /const isTrustedAttachmentResult=/);
  assert.match(sdk, /if \(event\.source !== parent\) return;/);
  assert.match(sdk, /isTrustedAttachmentResult\(event, \{ parentWindow: parent, nonce: ATTACHMENT_NONCE \}\)/);
});

test("the SDK bundle applies upload results and offers a retry", () => {
  assert.match(sdk, /review-surface:attachmentResult/);
  assert.match(sdk, /activeAttachments\?\.handleResult\(msg\.localId, msg\.ok, msg\.id, msg\.error\)/);
  assert.match(sdk, /data-attachment-retry/);
});

test("the SDK bundle carries ready attachment refs on the queued prompt", () => {
  assert.match(sdk, /options\.attachments/);
  assert.match(sdk, /item\.attachments = attachments/);
  assert.match(sdk, /queuePrompt\(prompt, \{ \.\.\.c, queueKey: "", attachments: readyAttachments \}\)/);
});

test("acceptedImageTypes turns the server's list into the card's lookups", () => {
  const types = acceptedImageTypes(["image/png", "image/avif"]);
  assert.deepEqual(types.mimes, ["image/png", "image/avif"]);
  assert.deepEqual(types.accepted, { "image/png": true, "image/avif": true });
});

test("acceptedImageTypes falls back to PNG, JPEG, and WebP when unwired", () => {
  for (const unwired of [undefined, [], null]) {
    assert.deepEqual(acceptedImageTypes(unwired).mimes, ["image/png", "image/jpeg", "image/webp"]);
  }
});

test("the SDK bundle carries the server's accepted image list, not a literal of its own", () => {
  // The served /sdk.js is generated output: vary the server's list and the
  // bundle must carry that list, which a hardcoded copy could not do.
  const custom = createSdkJs("0123456789abcdef", 0, "", { acceptedImageMime: ["image/avif"] });
  assert.match(custom, /"acceptedImageMime":\["image\/avif"\]/);
  assert.doesNotMatch(custom, /"image\/webp": ?true/);
  assert.match(sdk, /"acceptedImageMime":\["image\/png","image\/jpeg","image\/webp"\]/);
});

test("the SDK bundle renders chips with a thumbnail, name, and status", () => {
  assert.match(sdk, /review-surface-attachment-thumb/);
  assert.match(sdk, /review-surface-attachment-name/);
  assert.match(sdk, /Uploading…/);
  assert.match(sdk, /revokeObjectURL/);
});

test("the SDK bundle intercepts every drop so a non-image can't navigate the frame", () => {
  // The drop handler calls preventDefault() unconditionally, then classifies.
  assert.match(
    sdk,
    /"drop",\s*\(event\)\s*=>\s*\{\s*[\s\S]*?event\.preventDefault\(\);\s*card\.classList\.remove\("is-dropping"\)/,
  );
  assert.match(sdk, /dataTransferHasFiles/);
  assert.match(sdk, /error: "UNSUPPORTED_TYPE"/);
});

test("the SDK bundle renders a visible, titled remove control on each chip", () => {
  assert.match(sdk, /review-surface-attachment-remove/);
});

test("the SDK bundle gates queuing until in-flight uploads settle (R2.4)", () => {
  // hasPending flags any still-uploading chip, and the queue path bails on it so an
  // in-flight image is never silently dropped by collectReady/closeCard.
  assert.match(sdk, /function hasPending\(\)\s*\{\s*return items\.some\(\(item\) => item\.status === "uploading"\)/);
  assert.match(sdk, /if \(attachments\.hasPending\(\)\)/);
  // "Send now" only fires when the queue actually happened.
  assert.match(sdk, /const queued = tryQueue\(\);\s*\n?\s*[\s\S]*?if \(queued && sendNow\) sendQueuedPrompts\(\)/);
});

test("the count-cap notice reads as an error, not as the passive keyboard hint", () => {
  // The cap notice replaces the card's gray hint line, so without its own error
  // styling it reads as passive help text and a rejected drop goes unnoticed.
  assert.match(sdk, /review-surface-hint-alert/);
  assert.match(sdk, /\.review-surface-hint-alert\{[^}]*color:var\(--danger-fg,#ff9d7a\)/);
  assert.match(sdk, /attachNotice\.classList\.add\("review-surface-hint-alert"\)/);
  // Clearing the notice restores the neutral hint instead of leaving stale red text.
  assert.match(sdk, /attachNotice\.classList\.remove\("review-surface-hint-alert"\)/);
});

test("the count-cap notice persists until attachment capacity is created", () => {
  const cap = "You can attach up to 4 files.";
  const waiting = "Waiting for a file to finish uploading…";
  const failed = "A file couldn't be attached. Retry or remove it before queuing.";
  const state = { itemCount: 4, maxCount: 4, capRejected: true, queueBlocked: false };

  assert.equal(deriveAttachmentNoticeState(state), cap);
  assert.equal(deriveAttachmentNoticeState({ ...state, queueBlocked: true, hasPending: true }), waiting);
  assert.equal(deriveAttachmentNoticeState({ ...state, queueBlocked: true, hasErrors: true }), failed);
  assert.equal(deriveAttachmentNoticeState({ ...state, queueBlocked: true, hasPending: true }), waiting);
  assert.equal(deriveAttachmentNoticeState({ ...state, queueBlocked: true }), cap);
  assert.equal(deriveAttachmentNoticeState({ ...state, itemCount: 3 }), "");
  assert.equal(deriveAttachmentNoticeState({ ...state, itemCount: 1, maxCount: 1 }), "You can attach up to 1 file.");

  assert.match(sdk, /notify\(\s*deriveAttachmentNoticeState\(/);
  assert.match(sdk, /attachNotice\.classList\.add\("review-surface-hint-alert"\)/);
  assert.match(sdk, /if \(items\.length < ATTACHMENT_MAX_COUNT\) capRejected = false/);
  assert.match(sdk, /if \(!hasPending\(\) && !hasErrors\(\)\) queueBlocked = false/);
});

// The three tests that pinned the eager-delete classifier (`classifyAttachmentDelete`,
// its W-B "defer" parking, and the bundle's removeAttachment posting) are gone with
// it: E2 removed iframe-driven deletes outright, so the chrome never honors one and
// the reference-aware sweeper owns reclamation. See chrome-client-queue.test.js.

test("an upload result is only applied to the document that asked for it (E1)", () => {
  const parentWindow = { name: "chrome" };
  const nonce = "doc-nonce-1";
  const trusted = (data, source = parentWindow) => isTrustedAttachmentResult({ source, data }, { parentWindow, nonce });

  // The chrome's own result for this document's upload.
  assert.equal(trusted({ nonce, localId: "att-1", ok: true }), true);

  // A stale result from BEFORE an iframe reload. Local ids restart at "att-1" on
  // every load, so without a per-document nonce this marks a brand-new chip ready
  // with the previous document's image.
  assert.equal(trusted({ nonce: "doc-nonce-0", localId: "att-1", ok: true }), false);
  assert.equal(trusted({ localId: "att-1", ok: true }), false, "a result with no nonce is not ours");

  // A forged same-window message: the artifact posting to itself must never be
  // able to hand its own chips a server id it did not upload.
  assert.equal(trusted({ nonce, localId: "att-1", ok: true }, { name: "self" }), false);
  assert.equal(
    trusted({ nonce, localId: "att-1", ok: true }, null),
    false,
    "a sourceless message is not from the chrome",
  );
});

test("attachment result trust survives a hostile nonce shape (E1)", () => {
  const parentWindow = { name: "chrome" };
  const nonce = "doc-nonce-1";
  const trusted = (data) => isTrustedAttachmentResult({ source: parentWindow, data }, { parentWindow, nonce });

  // Exact string equality only: no coercion, no prefix/truthiness games.
  for (const hostile of [{}, { nonce: null }, { nonce: 0 }, { nonce: true }, { nonce: ["doc-nonce-1"] }]) {
    assert.equal(trusted(hostile), false, `nonce ${JSON.stringify(hostile)} must not pass`);
  }
  // A document with no nonce of its own never accepts results either.
  assert.equal(isTrustedAttachmentResult({ source: parentWindow, data: {} }, { parentWindow, nonce: "" }), false);
});

const file = (name, type) => ({ name, type });

test("a drop carries every file it holds, whatever its type", () => {
  const dropped = [file("shot.png", "image/png"), file("report.pdf", "application/pdf"), file("notes", "")];
  assert.deepEqual(transferredFiles({ files: dropped }), dropped);
});

test("a paste that exposes only items yields their files, and skips what is not a file", () => {
  const png = file("pasted.png", "image/png");
  const pdf = file("x.pdf", "application/pdf");
  assert.deepEqual(
    transferredFiles({
      items: [
        { kind: "file", type: "image/png", getAsFile: () => png },
        { kind: "file", type: "application/pdf", getAsFile: () => pdf },
        { kind: "file", type: "application/zip", getAsFile: () => null },
        { kind: "string", type: "text/plain", getAsFile: () => null },
      ],
    }),
    [png, pdf],
  );
});

test("an empty drop carries nothing", () => {
  assert.deepEqual(transferredFiles(null), []);
  assert.deepEqual(transferredFiles({}), []);
});

const clipboard = (files, text = "") => ({ files, getData: (type) => (type === "text/plain" ? text : "") });

test("an image-only paste is consumed instead of also inserting clipboard text", () => {
  const png = file("shot.png", "image/png");
  const plan = planClipboardPaste(clipboard([png]));
  assert.deepEqual(plan.files, [png]);
  assert.equal(plan.keepTextPaste, false);
});

test("mixed clipboard text stays available to the annotation textarea", () => {
  // The image attaches AND the browser must still insert the text, so the
  // handler is told to leave the default paste alone.
  const png = file("shot.png", "image/png");
  const plan = planClipboardPaste(clipboard([png], "Keep this caption"));
  assert.deepEqual(plan.files, [png]);
  assert.equal(plan.keepTextPaste, true);
});

test("a text-only paste attaches nothing and keeps the default paste", () => {
  const plan = planClipboardPaste(clipboard([], "just words"));
  assert.deepEqual(plan.files, []);
  assert.equal(plan.keepTextPaste, true);
});

test("a paste with no clipboard data at all is inert", () => {
  assert.deepEqual(planClipboardPaste(null), { files: [], keepTextPaste: false });
});

test("a copied file's filename or path text is a placeholder, not a caption", () => {
  // Finder/Explorer file copies put the file's name or full path in text/plain;
  // keeping that "text" would silently paste a filesystem path beside the image.
  const png = file("shot.png", "image/png");
  for (const text of ["shot.png", "/Users/me/Desktop/shot.png", "C:\\Users\\me\\shot.png", "  shot.png  "]) {
    assert.equal(planClipboardPaste(clipboard([png], text)).keepTextPaste, false, JSON.stringify(text));
  }
});

test("a multi-file copy's newline-joined names are still placeholder text", () => {
  const a = file("a.png", "image/png");
  const b = file("b.png", "image/png");
  const plan = planClipboardPaste({
    files: [a, b],
    getData: (type) => (type === "text/plain" ? "/tmp/a.png\n/tmp/b.png" : ""),
  });
  assert.equal(plan.keepTextPaste, false);
});

test("a pasted file that is not an image attaches like any other", () => {
  const pdf = file("report.pdf", "application/pdf");
  const plan = planClipboardPaste(clipboard([pdf], "/home/me/report.pdf"));
  assert.deepEqual(plan.files, [pdf]);
  assert.equal(plan.keepTextPaste, false);
});

test("text that is not the pasted image's name stays a real mixed paste", () => {
  const png = file("shot.png", "image/png");
  assert.equal(planClipboardPaste(clipboard([png], "see shot.png here")).keepTextPaste, true);
});

test("attachmentSizeError rejects an over-limit file before it is read (round7-a)", () => {
  const cap = 10 * 1024 * 1024; // 10 MiB
  // Within the limit (and the boundary) is accepted.
  assert.equal(attachmentSizeError(1024, cap), "");
  assert.equal(attachmentSizeError(cap, cap), "");
  // Over the limit is rejected with a message that names the cap.
  const over = attachmentSizeError(cap + 1, cap);
  assert.notEqual(over, "");
  assert.equal(over, "File is larger than the 10 MB limit");
  // A huge drop - the case that would otherwise be allocated + structured-cloned
  // into the chrome before any check - is refused.
  assert.notEqual(attachmentSizeError(2 * 1024 * 1024 * 1024, cap), "");
  // An unwired/disabled limit imposes no client-side gate (the server still caps).
  assert.equal(attachmentSizeError(cap + 1, 0), "");
  assert.equal(attachmentSizeError(cap + 1, undefined), "");
  assert.equal(attachmentSizeError(cap + 1, -1), "");
  // A non-finite size never throws and never falsely rejects.
  assert.equal(attachmentSizeError(NaN, cap), "");
});

test("the SDK bundle checks the size limit before reading or cloning the file (round7-a)", () => {
  // The limit is threaded in, and the size decision runs in classifyAttachmentBatch
  // (called by addFiles with ATTACHMENT_MAX_BYTES) BEFORE any createObjectURL /
  // arrayBuffer, so an oversized file is decided "error" and never materializes a
  // buffer or a second clone. Post-D7 the gate lives in the classifier, not inline.
  assert.match(sdk, /const ATTACHMENT_MAX_BYTES\s*=/);
  assert.match(sdk, /const attachmentSizeError=/);
  assert.match(sdk, /const classifyAttachmentBatch=/);
  // addFiles runs the classifier with the real limit, and createObjectURL only ever
  // runs afterwards (for an "accept" decision), so nothing is read before the gate.
  const gateAt = sdk.indexOf("classifyAttachmentBatch(files, {");
  const threadsLimit = /classifyAttachmentBatch\(files, \{[\s\S]*?maxBytes: ATTACHMENT_MAX_BYTES/.test(sdk);
  const createObjectUrlAt = sdk.indexOf("URL.createObjectURL");
  assert.ok(gateAt !== -1, "addFiles routes the batch through the classifier");
  assert.ok(threadsLimit, "the classifier is called with ATTACHMENT_MAX_BYTES");
  assert.equal(sdk.match(/URL\.createObjectURL/g).length, 1, "createObjectURL only appears once, in the accept path");
  assert.ok(
    gateAt < createObjectUrlAt,
    "the size gate (classifier) precedes createObjectURL, so nothing is read first",
  );
});

test("classifyAttachmentBatch decides a whole drop in one pass (D7)", () => {
  const cap = 10 * 1024 * 1024;
  const files = [
    { type: "image/png", size: 1 }, // accept (count 2 -> 3)
    null, // skip: nothing to attach
    { type: "image/png", size: 20 * 1024 * 1024 }, // error: over size
    { type: "application/pdf", size: 1 }, // accept (count 3 -> 4): any type goes
    { type: "", size: 1 }, // cap: count already at max 4
  ];
  const decisions = classifyAttachmentBatch(files, {
    currentCount: 2,
    maxCount: 4,
    maxBytes: cap,
  });
  assert.deepEqual(
    decisions.map((d) => d.kind),
    ["accept", "skip", "error", "accept", "cap"],
  );
  assert.deepEqual(
    decisions.filter((d) => d.kind === "accept").map((d) => d.file),
    [files[0], files[3]],
  );
  // Only accepts carry the file forward for upload; the size error carries its message.
  assert.equal(decisions.filter((d) => d.kind === "accept").length, 2);
  assert.equal(decisions.find((d) => d.kind === "error").error, "File is larger than the 10 MB limit");
  // Count cap is honored ACROSS the batch, not reset per file.
  const allImages = classifyAttachmentBatch(
    [
      { type: "image/png", size: 1 },
      { type: "image/png", size: 1 },
      { type: "image/png", size: 1 },
    ],
    {
      currentCount: 0,
      maxCount: 2,
      maxBytes: 0,
    },
  );
  assert.deepEqual(
    allImages.map((d) => d.kind),
    ["accept", "accept", "cap"],
  );
});

test("the SDK bundle renders once per multi-file batch (D7)", () => {
  assert.match(sdk, /const classifyAttachmentBatch=/);
  // addFiles routes the whole list through the classifier instead of per-file add().
  assert.match(sdk, /classifyAttachmentBatch\(/);
});

// Round 49: a helper the page's runtime calls must be shipped into it; anchorWordsStillIn was
// exported for tests but not copied into the served SDK, so marking threads threw in the page.
test("the served SDK carries the helpers its runtime calls", () => {
  const served = createSdkJs("0123456789abcdef");
  assert.match(served, /const anchorWordsStillIn=function anchorWordsStillIn\(/);
  assert.doesNotThrow(() => new Function(served), "it parses");
});
