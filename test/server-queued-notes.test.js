import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { serve } from "../src/server.js";

// Bug report, 3 Dec 2026: a side thread said its note was queued, but the page's Queued panel never
// showed it. The thread's agent now sends the note to the page server, which pushes it to the
// page's open tabs; the first tab to claim it puts it in its queue.

async function withPage(run) {
  const dir = await mkdtemp(path.join(tmpdir(), "rs-queued-notes-"));
  const artifact = path.join(dir, "page.html");
  await writeFile(artifact, "<!doctype html><html><body><p>hi</p></body></html>");
  const server = await serve({ port: 0, stateFile: path.join(dir, "state.json"), version: "9.9.9-test" });
  try {
    const base = `http://127.0.0.1:${server.port}`;
    const open = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file: artifact }),
    });
    const { key } = await open.json();
    await run(base, key);
  } finally {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
}

async function readEvent(base, key, name) {
  const controller = new AbortController();
  const res = await fetch(`${base}/events/${key}`, { signal: controller.signal });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const pattern = new RegExp(`^event: ${name}\\ndata: (.+)\\n\\n`, "m");
  const deadline = Date.now() + 2000;
  try {
    while (Date.now() < deadline) {
      const match = buffer.match(pattern);
      if (match) return JSON.parse(match[1]);
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
    }
    throw new Error(`no ${name} event`);
  } finally {
    controller.abort();
    await reader.cancel().catch(() => {});
  }
}

const push = (base, key, prompt) =>
  fetch(`${base}/api/${key}/queued-notes`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt }),
  });

const claim = (base, key, ids, origin = base) =>
  fetch(`${base}/api/${key}/queued-notes/claim`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ ids }),
  });

test("a note a thread sends waits on the server, reaches a tab that opens later, and is claimed once", async () => {
  await withPage(async (base, key) => {
    const sent = await push(base, key, {
      prompt: "From the thread “Clinics”: pick B.",
      text: "Clinic B includes aftercare",
      thread: "aaaabbbbccccdddd",
      thread_title: "Thread: Clinics",
      selector: "#ignored",
      tag: "anything",
    });
    assert.equal(sent.status, 200);
    const { id } = await sent.json();

    // no tab was open: the note is there for the first one that connects
    const event = await readEvent(base, key, "queued-notes");
    assert.equal(event.notes.length, 1);
    const [note] = event.notes;
    assert.equal(note.id, id);
    assert.deepEqual(note.prompt, {
      uid: "",
      prompt: "From the thread “Clinics”: pick B.",
      selector: "",
      tag: "thread-note",
      text: "Clinic B includes aftercare",
      thread: "aaaabbbbccccdddd",
      thread_title: "Thread: Clinics",
    });

    const first = await (await claim(base, key, [id])).json();
    assert.equal(first.notes.length, 1, "the first tab gets it");
    const second = await (await claim(base, key, [id])).json();
    assert.equal(second.notes.length, 0, "a second tab does not: it lands in one queue");
  });
});

test("a pushed note needs words, a session, and a claim from the page's own origin", async () => {
  await withPage(async (base, key) => {
    assert.equal((await push(base, key, { prompt: "   " })).status, 400);
    assert.equal((await push(base, key, "text")).status, 400);
    assert.equal((await push(base, "0000000000000000", { prompt: "x" })).status, 404);
    const { id } = await (await push(base, key, { prompt: "keep me" })).json();
    assert.equal((await claim(base, key, [id], "http://evil.example")).status, 403);
    const event = await readEvent(base, key, "queued-notes");
    assert.equal(event.notes.length, 1, "a refused claim takes nothing");
  });
});

test("a thread page's one line on what its agent can do is read back unescaped", async () => {
  const { readPageTitle } = await import("../src/page-graph.js");
  const { mkdtemp: tmp, writeFile: write, rm: remove } = await import("node:fs/promises");
  const dir = await tmp(path.join(tmpdir(), "rs-about-"));
  const file = path.join(dir, "page.html");
  // Python's html.escape writes an apostrophe as &#x27;
  await write(
    file,
    '<!doctype html><html><head><meta name="review-surface:about" content="It writes only this thread&#x27;s page.">' +
      "<title>Thread: x</title></head><body></body></html>",
  );
  try {
    assert.equal((await readPageTitle(file)).about, "It writes only this thread's page.");
  } finally {
    await remove(dir, { recursive: true, force: true });
  }
});

test("Notify me hides when the chrome hides it: the menu item's flex display does not win", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../src/chrome.css", import.meta.url), "utf8");
  assert.match(css, /#threadsNotify\[hidden\][^{]*\{\s*display:\s*none/);
});

test("a note keeps which annotation action sent it, and nothing else of that kind", async () => {
  const { SessionStore } = await import("../src/session-store.js");
  const dir = await mkdtemp(path.join(tmpdir(), "rs-action-"));
  const file = path.join(dir, "page.html");
  await writeFile(file, "<!doctype html><title>x</title>");
  try {
    const store = new SessionStore(path.join(dir, "state.json"));
    const session = await store.upsertSession(file, "http://127.0.0.1/session/x");
    await store.queuePrompts(session.key, {
      prompts: [
        { prompt: "why?", tag: "p", selector: "p", text: "x", action: "thread" },
        { prompt: "and?", tag: "p", selector: "p", text: "x", action: "Not An Id!" },
      ],
    });
    const { prompts } = await store.takeFeedback(session.key);
    assert.deepEqual(
      prompts.map((p) => p.action),
      ["thread", undefined],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Review, round 28: an archived session's poll answers at once, so only a thread can be archived;
// a dialogue's own page would otherwise send its agent's poll into a loop.
test("only a thread can be archived", async () => {
  await withPage(async (base, key) => {
    const archive = (target) =>
      fetch(`${base}/api/${target}/archive`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: base },
        body: JSON.stringify({ archived: true }),
      });
    assert.equal((await archive(key)).status, 409, "a page is not archived");
    const started = await fetch(`${base}/api/conversations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ page: key, text: "A side question" }),
    });
    const thread = await started.json();
    const res = await archive(thread.key);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).status, "archived");
  });
});
