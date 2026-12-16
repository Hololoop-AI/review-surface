import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The page footer on a phone, in a real browser (card 691705, 16 Dec 2026): zooming the page in
// must never count as a phone keyboard and hide the footer, a real keyboard (a text field typed in
// while the page shrinks) still does, and at every phone width the footer's Send stays on screen.
// The unit tests' harness has no layout or visual viewport, so none of this can be measured there.
// Needs Chrome or Chromium (set CHROME_PATH); skipped without one. Driven over the DevTools
// protocol with Node's own WebSocket.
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
  // a headless page has no window focus, and without it a field's focus event never fires
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  return {
    errors,
    async resize(width, height, mobile = false) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    },
    /** @param {number} pageScaleFactor a pinch zoom, as a reader zooming in on a phone */
    async zoom(pageScaleFactor) {
      await send("Emulation.setPageScaleFactor", { pageScaleFactor });
      await sleep(400);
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

// The footer's state: shown or not, the body's keyboard flag, and where Send ends.
const FOOTER = `() => {
  const footer = document.getElementById("threadsWrap");
  const send = document.getElementById("queueSend");
  const r = send.getBoundingClientRect();
  return {
    shown: !footer.hidden && getComputedStyle(footer).display !== "none",
    keyboard: document.body.classList.contains("keyboard-open"),
    queued: !document.getElementById("queueDock").hidden,
    sendLeft: Math.round(r.left),
    sendRight: Math.round(r.right),
    width: innerWidth,
    scale: window.visualViewport ? visualViewport.scale : 1,
  };
}`;

test(
  "a phone footer stays on zoom, steps aside for a real keyboard, and keeps Send on screen",
  { timeout: 180_000 },
  async (t) => {
    const chrome = await chromePath();
    if (!chrome) {
      t.skip("Chrome or Chromium is required (set CHROME_PATH)");
      return;
    }
    const temp = await mkdtemp(path.join(tmpdir(), "review-surface-phone-footer-"));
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
      browser = await openBrowser(chrome, path.join(temp, "chrome"));
      await browser.resize(412, 915, true);
      await browser.goto(url);
      // one note queued, as the reader's own annotation would leave it
      await browser.run(`() => {
      const key = JSON.parse(document.getElementById("review-surface-session").textContent).key;
      sessionStorage.setItem("review-surface:queued:" + key, JSON.stringify([{ tag: "p", selector: "p", text: "Words.", prompt: "Shorter." }]));
      return true;
    }`);
      await browser.goto(url);
      let footer = await browser.run(FOOTER);
      assert.ok(footer.shown && footer.queued, `footer with a queued note: ${JSON.stringify(footer)}`);

      // 1. Zoomed in by 10% (the visual viewport 832 of 915 high), nothing typed in: the footer stays
      await browser.zoom(1.1);
      footer = await browser.run(FOOTER);
      assert.ok(footer.scale > 1.05, `the page is zoomed: ${JSON.stringify(footer)}`);
      assert.equal(footer.keyboard, false, `a zoom is not a keyboard: ${JSON.stringify(footer)}`);
      assert.equal(footer.shown, true, `the footer stays when zoomed: ${JSON.stringify(footer)}`);
      // ... and zoomed further, to 1.25, with a text field focused but no keyboard (the page did not shrink)
      await browser.zoom(1.25);
      await browser.run(`() => { document.querySelector("#threadsPageTab .thread-tab").click(); return true; }`);
      await sleep(500);
      await browser.run(`() => { document.getElementById("chatPopInput").focus(); return true; }`);
      await sleep(1000);
      footer = await browser.run(FOOTER);
      assert.equal(footer.keyboard, false, `a focused field with no keyboard, zoomed: ${JSON.stringify(footer)}`);
      await browser.zoom(1);

      // 2. A real keyboard: a field typed in while the page shrinks for it (Android) - the footer steps aside
      await browser.resize(412, 500, true);
      await sleep(1200);
      footer = await browser.run(FOOTER);
      assert.equal(footer.keyboard, true, `the keyboard is up: ${JSON.stringify(footer)}`);
      assert.equal(footer.shown, false, `the footer steps aside for the keyboard: ${JSON.stringify(footer)}`);
      await browser.run(`() => { document.activeElement.blur(); return true; }`);
      await browser.resize(412, 915, true);
      await sleep(800);
      footer = await browser.run(FOOTER);
      assert.ok(footer.shown && !footer.keyboard, `back when the keyboard is put away: ${JSON.stringify(footer)}`);

      // 3. Send stays on screen at every phone width, with the note queued
      for (const [width, height] of [
        [320, 640],
        [360, 740],
        [390, 844],
        [412, 915],
        [844, 390],
      ]) {
        await browser.resize(width, height, true);
        await sleep(600);
        footer = await browser.run(FOOTER);
        assert.ok(footer.shown, `footer shown at ${width}: ${JSON.stringify(footer)}`);
        assert.ok(
          footer.sendLeft >= 0 && footer.sendRight <= footer.width,
          `Send on screen at ${width}x${height}: ${JSON.stringify(footer)}`,
        );
      }
      assert.deepEqual(browser.errors, [], "no page errors");
    } finally {
      browser?.close();
      cli(["stop", "--port", String(port)], env);
      await rm(temp, { recursive: true, force: true });
    }
  },
);
