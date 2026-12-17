import assert from "node:assert/strict";
import test from "node:test";

import { cleanQueuedNote, mergeQueuedNotes, queuedNoteId, sameQueuedNote } from "../src/queued-notes.js";

/** @param {string} id @param {string} [text] */
const note = (id, text = id) => ({ _reviewSurfaceNoteId: id, prompt: text });
/** @param {any[]} notes */
const texts = (notes) => notes.map((n) => n.prompt);

test("notes added on two devices are both kept, each after the note it followed", () => {
  const base = [note("a"), note("b")];
  const local = [note("a"), note("mine"), note("b")];
  const remote = [note("a"), note("b"), note("theirs")];
  assert.deepEqual(texts(mergeQueuedNotes(base, local, remote)), ["a", "mine", "b", "theirs"]);
});

test("a note removed here stays removed; one removed there and untouched here goes too", () => {
  const base = [note("a"), note("b"), note("c")];
  const local = [note("a"), note("c")]; // removed b here
  const remote = [note("a"), note("b")]; // removed c there
  assert.deepEqual(texts(mergeQueuedNotes(base, local, remote)), ["a"]);
});

test("an edit here wins over the server's copy, and survives the other side removing it", () => {
  const base = [note("a", "old a"), note("b", "old b")];
  const local = [note("a", "my a"), note("b", "my b")];
  const remote = [note("a", "their a")]; // b removed (or sent) there
  assert.deepEqual(texts(mergeQueuedNotes(base, local, remote)), ["my a", "my b"]);
});

test("an edit there is taken when this side did not touch the note", () => {
  const base = [note("a", "old")];
  const local = [note("a", "old")];
  const remote = [note("a", "theirs")];
  assert.deepEqual(texts(mergeQueuedNotes(base, local, remote)), ["theirs"]);
});

test("with nothing agreed yet (a new device, a cleared cache) both lists are kept whole", () => {
  const local = [note("here")];
  const remote = [note("server-1"), note("server-2")];
  assert.deepEqual(texts(mergeQueuedNotes([], local, remote)), ["server-1", "server-2", "here"]);
  assert.deepEqual(texts(mergeQueuedNotes([], [], remote)), ["server-1", "server-2"]);
});

test("this tab's own note objects are returned where its copy wins, so an open editor keeps its note", () => {
  const mine = note("a", "edited");
  const merged = mergeQueuedNotes([note("a", "old")], [mine], [note("a", "old")]);
  assert.equal(merged[0], mine);
});

test("a note's id is its _reviewSurfaceNoteId, or empty", () => {
  assert.equal(queuedNoteId(note("q1")), "q1");
  assert.equal(queuedNoteId({ prompt: "no id" }), "");
  assert.equal(queuedNoteId(null), "");
});

test("cleaning keeps a plain note as it is and cuts attachment refs to {id, name}", () => {
  const plain = { prompt: "hi" };
  assert.equal(cleanQueuedNote(plain), plain);
  assert.equal(cleanQueuedNote(null), null);
  assert.equal(cleanQueuedNote(["an", "array"]), null);
  assert.deepEqual(
    cleanQueuedNote({
      prompt: "see",
      attachments: [{ id: "a.png", name: "n".repeat(250), path: "/etc/passwd" }, null, { id: "" }, { id: "b.png" }],
    }),
    { prompt: "see", attachments: [{ id: "a.png", name: "n".repeat(200) }, { id: "b.png" }] },
  );
  assert.deepEqual(cleanQueuedNote({ prompt: "x", attachments: "nope" }), { prompt: "x" });
});

// no-mistakes review, 16 Dec 2026: an edit that already reached the server must survive another
// device removing the note from an older copy.
test("a note removed here but edited there is kept, with the edit", () => {
  const base = [note("a", "old")];
  const local = []; // removed here
  const remote = [note("a", "edited there")];
  assert.deepEqual(texts(mergeQueuedNotes(base, local, remote)), ["edited there"]);
});

test("notes are the same whatever order their fields were written in", () => {
  assert.ok(sameQueuedNote({ prompt: "x", _reviewSurfaceNoteId: "a" }, { _reviewSurfaceNoteId: "a", prompt: "x" }));
  assert.ok(!sameQueuedNote({ prompt: "x" }, { prompt: "y" }));
  assert.ok(sameQueuedNote({ t: { b: 1, a: [2, { d: 1, c: 0 }] } }, { t: { a: [2, { c: 0, d: 1 }], b: 1 } }));
});
