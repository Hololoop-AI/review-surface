import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Several chat windows over a page, in a real browser (driver, rounds 44-56): the Threads panel
// opens in its own place and a window there glides aside and back; a thread window opens in the
// panel's place and, when that is taken, goes itself to the first free place in rows, the others
// staying put, and is in front; This session keeps its corner; windows stack under the bar's menus
// however often they are pressed. The unit tests' harness has no layout, so none of this can be
// measured there. Needs Chrome or Chromium (set
// CHROME_PATH); skipped without one. Driven over the DevTools protocol with Node's own WebSocket.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function chromePath() {
  for (const candidate of [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean)) {
    try {
      await access(/** @type {string} */ (candidate));
      return /** @type {string} */ (candidate);
    } catch {
      continue;
    }
  }
  return "";
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port: 0, host: "127.0.0.1" }, () => resolve(undefined));
  });
  const address = server.address();
  await new Promise((resolve) => server.close(() => resolve(undefined)));
  if (!address || typeof address === "string") throw new Error("no port");
  return address.port;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cli(args, env) {
  const result = spawnSync(process.execPath, ["bin/review-surface.js", ...args], {
    cwd: repoRoot,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 45_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return `${result.stdout || ""}${result.stderr || ""}`;
}

/** A page of the browser, driven over the DevTools protocol. */
async function openBrowser(chrome, userDataDir) {
  const child = spawn(
    chrome,
    [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "--window-size=1440,900",
      "about:blank",
    ],
    { detached: true, stdio: "ignore" },
  );
  let port = 0;
  for (let i = 0; i < 100 && !port; i++) {
    await sleep(100);
    try {
      port = Number((await readFile(path.join(userDataDir, "DevToolsActivePort"), "utf8")).split("\n")[0]);
    } catch {
      // not written yet
    }
  }
  assert.ok(port, "Chrome opened its DevTools port");
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const pageTarget = targets.find((target) => target.type === "page");
  const socket = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let nextId = 0;
  /** @type {Map<number, (message: any) => void>} */
  const waiting = new Map();
  const errors = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id && waiting.has(message.id)) {
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails?.text);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      waiting.set(id, (message) =>
        message.error ? reject(new Error(message.error.message)) : resolve(message.result),
      );
      socket.send(JSON.stringify({ id, method, params }));
    });
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  return {
    errors,
    async resize(width, height) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    },
    async goto(url) {
      await send("Page.navigate", { url });
      await sleep(3000);
    },
    /** @param {string} expression a function's source, run in the page; its result comes back */
    async run(expression) {
      const result = /** @type {any} */ (
        await send("Runtime.evaluate", { expression: `(${expression})()`, awaitPromise: true, returnByValue: true })
      );
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || "page threw");
      return result.result.value;
    },
    close() {
      socket.close();
      try {
        process.kill(-(/** @type {number} */ (child.pid)), "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    },
  };
}

// Where each open thread window is, by its title, and how high it stacks.
const WINDOWS = `() => Object.fromEntries([...document.querySelectorAll(".chat-pop-copy")]
  .filter((w) => !w.hidden)
  .map((w) => {
    const r = w.getBoundingClientRect();
    return [w.querySelector("[data-part=chatPopTitle]").textContent, { left: Math.round(r.left), top: Math.round(r.top), z: Number(w.style.zIndex) }];
  }))`;
const tab = (title) => `() => {
  const tab = [...document.querySelectorAll("#threadsTabs [data-thread-key]")].find((t) => t.textContent.includes(${JSON.stringify(title)}));
  tab.click();
  return Boolean(tab);
}`;
const closeFront = `() => {
  const ws = [...document.querySelectorAll(".chat-pop-copy")].filter((w) => !w.hidden);
  ws.reduce((a, b) => (Number(b.style.zIndex) > Number(a.style.zIndex) ? b : a)).querySelector("[data-part=chatPopClose]").click();
  return true;
}`;

test(
  "several thread windows open in their own place, push each other aside and back, and stack under the menus",
  {
    timeout: 180_000,
  },
  async (t) => {
    const chrome = await chromePath();
    if (!chrome) {
      t.skip("Chrome or Chromium is required (set CHROME_PATH)");
      return;
    }
    const temp = await mkdtemp(path.join(tmpdir(), "review-surface-windows-"));
    const port = await freePort();
    const env = {
      REVIEW_SURFACE_PORT: String(port),
      REVIEW_SURFACE_STATE_DIR: path.join(temp, "state"),
      REVIEW_SURFACE_NO_OPEN: "1",
      REVIEW_SURFACE_TELEMETRY: "0",
      REVIEW_SURFACE_HOST: "127.0.0.1",
      REVIEW_SURFACE_LINK_HOST: "127.0.0.1",
    };
    /** @type {Awaited<ReturnType<typeof openBrowser>> | null} */
    let browser = null;
    try {
      const page = path.join(temp, "page.html");
      await writeFile(
        page,
        "<!doctype html><html><head><title>A page</title></head><body><h1>A page</h1><p>Words.</p></body></html>",
      );
      const url = cli([page, "--no-open"], env).match(/url:\s*"([^"]+)"/)?.[1];
      assert.ok(url);
      for (const name of ["One", "Two", "Three", "Four"]) {
        const file = path.join(temp, `thread-${name}.html`);
        await writeFile(
          file,
          `<!doctype html><html><head><title>Thread ${name}</title></head><body><p>${name}</p></body></html>`,
        );
        cli([file, "--no-open"], env);
        cli(["link", "thread-of", file, page], env);
      }
      browser = await openBrowser(chrome, path.join(temp, "chrome"));
      await browser.goto(url);

      // The Threads panel opens in its own place: a window there glides aside, and back when it closes
      await browser.run(tab("Thread One"));
      await sleep(800);
      const home = (await browser.run(WINDOWS))["Thread One"];
      // pinned, as opening the panel closes an unpinned window
      await browser.run(
        `() => { document.querySelector(".chat-pop-copy:not([hidden]) [data-part=chatPopPin]").click(); return true; }`,
      );
      await browser.run(`() => { document.getElementById("threadsButton").click(); return true; }`);
      await sleep(600);
      let at = await browser.run(WINDOWS);
      assert.ok(at["Thread One"].left >= home.left + 380, `One glided clear of the panel: ${JSON.stringify(at)}`);
      await browser.run(`() => { document.getElementById("threadsButton").click(); return true; }`);
      await sleep(600);
      at = await browser.run(WINDOWS);
      assert.deepEqual([at["Thread One"].left, at["Thread One"].top], [home.left, home.top], "back where it was");

      // At 1000px wide a row holds two. A thread window never moves the others: the new one goes to
      // the first free place - along the row, then one cascade step (28px up and right) and along the
      // next row - and it is the one in front (round 56)
      await browser.resize(1000, 900);
      await browser.goto(url);
      const names = ["One", "Two", "Three", "Four"];
      /** @type {Record<string, any>} */
      let before = {};
      for (const name of names) {
        await browser.run(tab(`Thread ${name}`));
        await sleep(900);
        at = await browser.run(WINDOWS);
        for (const [title, w] of Object.entries(before))
          assert.deepEqual(
            [at[title].left, at[title].top],
            [w.left, w.top],
            `${title} did not move when ${name} opened`,
          );
        const newest = at[`Thread ${name}`];
        assert.ok(
          Object.values(at).every((w) => w === newest || w.z < newest.z),
          `${name} in front: ${JSON.stringify(at)}`,
        );
        before = at;
      }
      const offset = (title) => [at[title].left - home.left, at[title].top - home.top];
      assert.deepEqual(offset("Thread One"), [0, 0], "the first in the panel's place");
      assert.deepEqual(offset("Thread Two"), [380 + 12, 0], "the second beside it, 12px apart");
      assert.deepEqual(offset("Thread Three"), [28, -28], "the row full: one cascade step, up and right");
      assert.deepEqual(offset("Thread Four"), [28 + 380 + 12, -28], "then along that row");
      // closing one moves nothing else
      await browser.run(closeFront);
      await sleep(600);
      const after = await browser.run(WINDOWS);
      for (const title of ["Thread One", "Thread Two", "Thread Three"])
        assert.deepEqual([after[title].left, after[title].top], [at[title].left, at[title].top], `${title} stayed`);
      await browser.run(tab("Thread Four"));
      await sleep(900);

      // pressed many times, windows stay under the bar's menus (z-index 70)
      await browser.run(`() => {
      const ws = [...document.querySelectorAll(".chat-pop-copy")].filter((w) => !w.hidden);
      for (let i = 0; i < 40; i++) ws[i % ws.length].dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      return true;
    }`);
      at = await browser.run(WINDOWS);
      assert.ok(Math.max(...Object.values(at).map((w) => w.z)) < 70, `under the menus: ${JSON.stringify(at)}`);

      // This session opens in its own corner whatever is near it
      const session = await browser.run(`() => {
      document.querySelector("#threadsPageTab .thread-tab, #threadsPageTab button").click();
      const r = document.getElementById("chatPop").getBoundingClientRect();
      return { right: Math.round(innerWidth - r.right), hidden: document.getElementById("chatPop").hidden };
    }`);
      assert.equal(session.hidden, false);
      assert.ok(session.right <= 24, `in its corner: ${JSON.stringify(session)}`);
      assert.deepEqual(browser.errors, [], "no page errors");
    } finally {
      browser?.close();
      cli(["stop", "--port", String(port)], env);
      await rm(temp, { recursive: true, force: true });
    }
  },
);
