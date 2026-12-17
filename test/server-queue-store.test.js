import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { serve } from "../src/server.js";
import { SessionStore } from "../src/session-store.js";

// Driver, 14 Dec 2026: queued annotations lived only in the phone browser's memory. The page server
// now keeps each page's queued, unsent notes, so they survive a closed tab, a cleared cache and a
// server restart, and every device that opens the page sees the same queue.

async function withServer(run) {
  const dir = await mkdtemp(path.join(tmpdir(), "rs-queue-store-"));
  const artifact = path.join(dir, "page.html");
  const stateFile = path.join(dir, "state.json");
  await writeFile(artifact, "<!doctype html><html><body><p>hi</p></body></html>");
  const start = () => serve({ port: 0, stateFile, version: "9.9.9-test" });
  let server = await start();
  try {
    const base = () => `http://127.0.0.1:${server.port}`;
    const open = await fetch(`${base()}/api/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file: artifact }),
    });
    const { key } = await open.json();
    const restart = async () => {
      await server.close();
      server = await start();
    };
    const reopen = () =>
      fetch(`${base()}/api/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: artifact }),
      });
    await run({ base, key, restart, reopen, stateFile });
  } finally {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
}

const read = (base, key, origin = base) => fetch(`${base}/api/${key}/queue`, { headers: { origin } });
const write = (base, key, items, baseRevision, origin = base) =>
  fetch(`${base}/api/${key}/queue`, {
    method: "PUT",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ items, base_revision: baseRevision }),
  });
const note = (id, text) => ({ _reviewSurfaceNoteId: id, uid: "", prompt: text, selector: "h1", tag: "h1", text: "" });

test("queued notes are kept by the server and survive its restart", async () => {
  await withServer(async ({ base, key, restart }) => {
    assert.deepEqual(await (await read(base(), key)).json(), { items: [], revision: 0 });
    const saved = await write(base(), key, [note("q1", "Make the title shorter")], 0);
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { status: "saved", revision: 1 });

    await restart();

    const after = await (await read(base(), key)).json();
    assert.equal(after.revision, 1);
    assert.deepEqual(after.items, [note("q1", "Make the title shorter")]);
  });
});

test("a write made against an old revision is refused with the stored list, so no device overwrites another", async () => {
  await withServer(async ({ base, key }) => {
    await write(base(), key, [note("phone", "from the phone")], 0);
    const stale = await write(base(), key, [note("laptop", "from the laptop")], 0);
    assert.equal(stale.status, 409);
    assert.deepEqual(await stale.json(), { status: "stale", items: [note("phone", "from the phone")], revision: 1 });
    const stored = await (await read(base(), key)).json();
    assert.deepEqual(stored.items, [note("phone", "from the phone")]);
  });
});

test("only this server's own pages may read or write the queue", async () => {
  await withServer(async ({ base, key }) => {
    assert.equal((await read(base(), key, "https://evil.example")).status, 403);
    assert.equal((await write(base(), key, [], 0, "https://evil.example")).status, 403);
    assert.equal((await fetch(`${base()}/api/${key}/queue`)).status, 403, "a header-less read is refused");
  });
});

test("a malformed write is refused and an unknown page is 404", async () => {
  await withServer(async ({ base, key }) => {
    assert.equal((await write(base(), key, "not a list", 0)).status, 400);
    assert.equal((await write(base(), key, [], -1)).status, 400);
    assert.equal(
      (
        await write(
          base(),
          key,
          Array.from({ length: 201 }, (_, i) => note("n" + i, "x")),
          0,
        )
      ).status,
      400,
    );
    assert.equal((await read(base(), "0000000000000000")).status, 404);
  });
});

test("sending notes drops them from the stored queue at once and tells the other tabs", async () => {
  await withServer(async ({ base, key }) => {
    await write(base(), key, [note("q1", "send me"), note("q2", "keep me")], 0);
    const sent = await fetch(`${base()}/api/${key}/prompts`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base() },
      body: JSON.stringify({
        prompts: [{ uid: "", prompt: "send me", selector: "h1", tag: "h1", text: "" }],
        sent_notes: [note("q1", "send me")],
      }),
    });
    assert.equal(sent.status, 200);
    const stored = await (await read(base(), key)).json();
    assert.equal(stored.revision, 2);
    assert.deepEqual(stored.items, [note("q2", "keep me")]);
  });
});

test("a queued note's attachment is protected from the sweep for as long as the note waits", async () => {
  await withServer(async ({ base, key, stateFile }) => {
    const withImage = {
      ...note("q1", "see picture"),
      attachments: [{ id: "a".repeat(64) + ".png", name: "shot.png" }],
    };
    await write(base(), key, [withImage], 0);
    const referenced = await new SessionStore(stateFile).referencedAttachmentIds();
    assert.ok(referenced.has(`${key}/${"a".repeat(64)}.png`));
  });
});

// Architecture review, 16 Dec 2026: an agent reopening the page (Cadre does every round) rebuilt the
// session record without the queue, and every tab's merge then deleted the reader's notes.
test("reopening the page keeps its queued notes, and the notes stay out of state.json", async () => {
  await withServer(async ({ base, key, reopen, stateFile }) => {
    await write(base(), key, [note("q1", "Keep me through a reopen")], 0);
    assert.equal((await reopen()).status, 200);
    const after = await (await read(base(), key)).json();
    assert.deepEqual(after, { items: [note("q1", "Keep me through a reopen")], revision: 1 });
    assert.doesNotMatch(await readFile(stateFile, "utf8"), /Keep me through a reopen/);
  });
});

test("a write whose revision is not an integer, or with a note that is not an object, is refused", async () => {
  await withServer(async ({ base, key }) => {
    assert.equal((await write(base(), key, [], null)).status, 400);
    assert.equal((await write(base(), key, [], "0")).status, 400);
    assert.equal((await write(base(), key, [note("q1", "ok"), ["not", "a", "note"]], 0)).status, 400);
    assert.equal((await write(base(), key, [{ prompt: "x".repeat(300 * 1024) }], 0)).status, 413);
    assert.deepEqual(await (await read(base(), key)).json(), { items: [], revision: 0 });
  });
});

test("a send answers with the stored queue's new revision, so the sending tab can agree with it", async () => {
  await withServer(async ({ base, key }) => {
    await write(base(), key, [note("q1", "send me")], 0);
    const sent = await fetch(`${base()}/api/${key}/prompts`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base() },
      body: JSON.stringify({
        prompts: [{ uid: "", prompt: "send me", selector: "h1", tag: "h1", text: "" }],
        sent_notes: [note("q1", "send me")],
      }),
    });
    const answer = await sent.json();
    assert.equal(answer.queue_revision, 2);
    assert.equal(answer.queue_dropped, true);
  });
});

// no-mistakes review, 16 Dec 2026: the sending tab took every send as having dropped its notes, so
// a note stored with other text came back after it was sent.
test("a send that drops nothing from the stored queue says so and leaves its revision", async () => {
  await withServer(async ({ base, key }) => {
    await write(base(), key, [note("q1", "stored text")], 0);
    const sent = await fetch(`${base()}/api/${key}/prompts`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base() },
      body: JSON.stringify({
        prompts: [{ uid: "", prompt: "edited, not yet saved", selector: "h1", tag: "h1", text: "" }],
        sent_notes: [note("q1", "edited, not yet saved")],
      }),
    });
    const answer = await sent.json();
    assert.equal(answer.queue_revision, 1);
    assert.equal(answer.queue_dropped, false);
  });
});

// no-mistakes review, 16 Dec 2026: a note edited on another device after this tab's copy must not be
// dropped by this tab's send of the older text.
test("a send drops a stored note only if it still says what was sent", async () => {
  await withServer(async ({ base, key }) => {
    await write(base(), key, [note("q1", "edited on the phone"), note("q2", "unchanged")], 0);
    const sent = await fetch(`${base()}/api/${key}/prompts`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base() },
      body: JSON.stringify({
        prompts: [
          { uid: "", prompt: "old laptop text", selector: "h1", tag: "h1", text: "" },
          { uid: "", prompt: "unchanged", selector: "h1", tag: "h1", text: "" },
        ],
        sent_notes: [note("q1", "old laptop text"), note("q2", "unchanged")],
      }),
    });
    assert.equal(sent.status, 200);
    const stored = await (await read(base(), key)).json();
    assert.deepEqual(stored.items, [note("q1", "edited on the phone")]);
  });
});
