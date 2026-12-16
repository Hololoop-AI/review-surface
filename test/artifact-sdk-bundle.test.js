import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";

import { createSdkJs } from "../src/server.js";

// The SDK the browser actually runs is a serialized bundle, not the module: `createSdkJs` has to
// declare every helper `createArtifactSdk` reaches for. A helper left out compiles fine and only
// ReferenceErrors on the first click, so these tests boot the served bundle and drive the real
// annotation path through a DOM stub instead of inspecting the module directly.

function createElement(tag) {
  const attributes = new Map();
  const queried = new Map();
  const element = {
    tagName: String(tag).toUpperCase(),
    nodeName: String(tag).toUpperCase(),
    nodeType: 1,
    parentElement: null,
    children: [],
    style: {},
    value: "",
    innerHTML: "",
    textContent: "",
    offsetWidth: 100,
    offsetHeight: 100,
    hidden: false,
    listeners: [],
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() {
        return false;
      },
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    matches(selectorList) {
      return String(selectorList)
        .split(",")
        .some((part) => {
          const selector = part.trim();
          if (selector.startsWith("[")) return attributes.has(selector.slice(1, selector.indexOf("]")).split("=")[0]);
          return selector === element.tagName.toLowerCase();
        });
    },
    closest(selectorList) {
      let current = element;
      while (current) {
        if (current.matches(selectorList)) return current;
        current = current.parentElement;
      }
      return null;
    },
    appendChild(child) {
      child.parentElement = element;
      element.children.push(child);
      return child;
    },
    remove() {
      const index = element.parentElement?.children.indexOf(element) ?? -1;
      if (index >= 0) element.parentElement.children.splice(index, 1);
    },
    // Card internals are looked up by class after innerHTML is assigned, so hand back a stable
    // stub per selector: the test drives the very buttons the SDK wired up.
    querySelector(selector) {
      if (!queried.has(selector)) queried.set(selector, createElement(selector.replace(/^[.#]/, "")));
      return queried.get(selector);
    },
    querySelectorAll() {
      return [];
    },
    getBoundingClientRect() {
      return { left: 10, top: 10, right: 110, bottom: 40, width: 100, height: 30 };
    },
    addEventListener(type, handler) {
      element.listeners.push({ type, handler });
    },
    removeEventListener() {},
    focus() {},
    click() {},
    cloneNode() {
      return createElement(tag);
    },
    append(...nodes) {
      for (const node of nodes) element.appendChild(node);
    },
    replaceChildren(...nodes) {
      element.children = [];
      for (const node of nodes) element.appendChild(node);
    },
    scrollIntoView() {},
    attachShadow() {
      element.shadowRoot = createElement("shadow-root");
      return element.shadowRoot;
    },
  };
  return element;
}

function appendTo(parent, child) {
  child.parentElement = parent;
  parent.children.push(child);
  return child;
}

function cell(tag, text) {
  const element = createElement(tag);
  element.textContent = text;
  return element;
}

// addEventListener's third argument, as DOM reads it: `true` or `{ capture: true }` is capture.
function isCapture(options) {
  return options === true || Boolean(options && typeof options === "object" && options.capture);
}

function bootSdk({ querySelectorAll = () => [], sdkOptions = {}, setup = (/** @type {any} */ _sandbox) => {} } = {}) {
  const posted = [];
  const documentListeners = [];
  // Deferred work the SDK schedules, run only when a test asks for it: the draft-anchor settle
  // re-query is a real timer, and asserting on it means running it rather than assuming it.
  const timers = [];
  const scheduleTimer = (fn, ms) => timers.push({ fn, ms }) && timers.length;
  const cancelTimer = (id) => {
    if (timers[id - 1]) timers[id - 1].cancelled = true;
  };
  /** @type {(selector: string) => any} */
  let documentQuery = () => null;
  const documentElement = createElement("html");
  const head = createElement("head");
  const body = createElement("body");
  appendTo(documentElement, head);
  appendTo(documentElement, body);

  const sandbox = {
    parent: { postMessage: (message) => posted.push(message) },
    navigator: { platform: "Linux" },
    CSS: { escape: (value) => String(value) },
    Element: class Element {},
    MutationObserver: class MutationObserver {
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class ResizeObserver {
      observe() {}
      disconnect() {}
    },
    URL: class TestURL extends URL {
      static createObjectURL() {
        return "blob:review-surface-test";
      }
      static revokeObjectURL() {}
    },
    getComputedStyle: () => ({}),
    setTimeout: scheduleTimer,
    clearTimeout: cancelTimer,
    requestAnimationFrame: () => 0,
    document: {
      readyState: "complete",
      documentElement,
      head,
      body,
      activeElement: body,
      baseURI: "http://127.0.0.1/artifact/abc/index.html",
      addEventListener: (type, handler, options) =>
        documentListeners.push({ type, handler, capture: isCapture(options) }),
      removeEventListener() {},
      createElement,
      getElementById: () => null,
      querySelector: (selector) => documentQuery(selector),
      querySelectorAll,
      getSelection: () => null,
    },
  };
  const windowListeners = [];
  sandbox.window = {
    addEventListener: (type, handler, options) => windowListeners.push({ type, handler, capture: isCapture(options) }),
    removeEventListener() {},
    setTimeout: scheduleTimer,
    clearTimeout: cancelTimer,
    requestAnimationFrame: () => 0,
    innerWidth: 1280,
    innerHeight: 800,
    scrollX: 0,
    scrollY: 0,
    location: { origin: "http://127.0.0.1" },
    URL: sandbox.URL,
  };
  sandbox.globalThis = sandbox;
  setup(sandbox);

  vm.runInNewContext(createSdkJs("abc", 3, "load-token", sdkOptions), sandbox);

  return {
    posted,
    body,
    api: sandbox.window.reviewSurface,
    resize() {
      for (const entry of windowListeners.filter((listener) => listener.type === "resize")) entry.handler({});
    },
    dispatch(type, event) {
      for (const entry of documentListeners.filter((listener) => listener.type === type)) entry.handler(event);
      return event;
    },
    overlay() {
      return documentElement.children.flatMap((child) => child.shadowRoot?.children || []);
    },
    click(target, extra = {}) {
      const listener = documentListeners.find((entry) => entry.type === "click");
      assert.ok(listener, "the SDK registers a document click listener");
      const event = {
        target,
        defaultPrevented: false,
        preventDefault() {
          event.defaultPrevented = true;
        },
        stopPropagation() {},
        ...extra,
      };
      listener.handler(event);
      return event;
    },
    // A whole click on an element of the page, in DOM dispatch order: capture listeners from the
    // window down to the document, the page's own handler on the element, then bubble listeners
    // from the document back out to the window. stopPropagation ends delivery after the node it
    // was called on.
    pageClick(target, pageHandler = (/** @type {any} */ _event) => {}, extra = {}) {
      let stopped = false;
      const event = {
        target,
        defaultPrevented: false,
        preventDefault() {
          event.defaultPrevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
        ...extra,
      };
      const on = (listeners, capture) => () => {
        for (const entry of listeners) {
          if (entry.type === "click" && entry.capture === capture) entry.handler(event);
        }
      };
      const path = [
        on(windowListeners, true),
        on(documentListeners, true),
        () => pageHandler(event),
        on(documentListeners, false),
        on(windowListeners, false),
      ];
      for (const deliver of path) {
        if (stopped) break;
        deliver();
      }
      return event;
    },
    fireWindow(type) {
      for (const entry of windowListeners.filter((listener) => listener.type === type)) entry.handler({ type });
    },
    setDocumentQuery(query) {
      documentQuery = query;
    },
    pendingTimers() {
      return timers.filter((timer) => !timer.cancelled);
    },
    runTimers() {
      const pending = timers.splice(0, timers.length);
      for (const timer of pending) {
        if (!timer.cancelled) timer.fn();
      }
    },
    // The chrome is the only legitimate sender, so its messages arrive with `source: parent`.
    sendChromeMessage(data) {
      const listeners = windowListeners.filter((entry) => entry.type === "message");
      assert.ok(listeners.length > 0, "the SDK registers a window message listener");
      for (const listener of listeners) listener.handler({ source: sandbox.parent, data });
    },
    cards() {
      return documentElement.children
        .flatMap((child) => child.shadowRoot?.children || [])
        .filter((child) => child.className === "review-surface-annotation-card");
    },
    card() {
      const card = this.cards().at(-1);
      assert.ok(card, "clicking an element opens an annotation card");
      return card;
    },
    queue(text) {
      const card = this.card();
      card.querySelector("textarea").value = text;
      card.querySelector(".review-surface-send").onclick();
      return posted.filter((m) => m.type !== "review-surface:composing").at(-1);
    },
  };
}

function buildTable(sdk) {
  const table = appendTo(sdk.body, createElement("table"));
  const thead = appendTo(table, createElement("thead"));
  const headerRow = appendTo(thead, createElement("tr"));
  for (const label of ["Permission / setting", "Visible state", "Database evidence"]) {
    appendTo(headerRow, cell("th", label));
  }
  const tbody = appendTo(table, createElement("tbody"));
  const dataRow = appendTo(tbody, createElement("tr"));
  appendTo(dataRow, cell("td", "Media & Apple Music"));
  appendTo(dataRow, cell("td", "4 apps"));
  const evidence = appendTo(dataRow, cell("td", "Drive, Neovide, Cursor"));
  const badge = appendTo(evidence, cell("code", "Drive"));
  return { evidence, badge };
}

test("the served SDK bundle queues a table-cell annotation without a missing-helper ReferenceError", () => {
  const sdk = bootSdk();
  const { evidence } = buildTable(sdk);

  sdk.click(evidence);
  const message = sdk.queue("Check this permission");

  assert.equal(message.type, "review-surface:queuePrompt");
  assert.equal(message.prompt.prompt, "Check this permission");
  assert.deepEqual(
    { ...message.prompt.target },
    {
      type: "table-cell",
      selector: "body > table > tbody > tr > td:nth-of-type(3)",
      rowLabel: "Media & Apple Music",
      columnLabel: "Database evidence",
      text: "Drive, Neovide, Cursor",
    },
  );
});

test("the served SDK bundle moves an open annotation card 12px clear of a chrome window reported over it", () => {
  const sdk = bootSdk();
  const paragraph = appendTo(sdk.body, cell("p", "A paragraph"));

  sdk.click(paragraph);
  const card = sdk.card();
  const before = { left: parseFloat(card.style.left), top: parseFloat(card.style.top) };
  assert.ok(Number.isFinite(before.left) && Number.isFinite(before.top), "the card is placed");
  // A chrome window over the card's place, reaching the top of the frame and far below the card:
  // the nearest clear place is beside it on the right, at the card's own top, one 12px gap away.
  const box = { left: before.left - 10, top: before.top - 50, right: before.left + 150, bottom: before.top + 400 };

  sdk.sendChromeMessage({ type: "review-surface:chromeBoxes", boxes: [box] });

  assert.deepEqual(
    { left: parseFloat(card.style.left), top: parseFloat(card.style.top) },
    { left: box.right + 12, top: before.top },
  );
});

test("the served SDK bundle keeps the clicked element's own identity inside a table cell", () => {
  const sdk = bootSdk();
  const { badge } = buildTable(sdk);

  sdk.click(badge);
  const message = sdk.queue("Rename this app");

  assert.equal(message.prompt.tag, "code");
  assert.equal(message.prompt.selector, "table > tbody > tr > td:nth-of-type(3) > code");
  assert.equal(message.prompt.text, "Drive");
  assert.equal(message.prompt.target.selector, "body > table > tbody > tr > td:nth-of-type(3)");
  assert.equal(message.prompt.target.columnLabel, "Database evidence");
});

test("an annotation's selector grows past five levels while the short one matches another element", () => {
  // Two tables with the same shape: the five-level path fits both, and the first match would be
  // the wrong table, so the selector keeps the level that tells them apart.
  const ambiguous = "table > tbody > tr > td:nth-of-type(3) > code";
  const sdk = bootSdk({ querySelectorAll: (selector) => (selector === ambiguous ? [{}, {}] : []) });
  const { badge } = buildTable(sdk);

  sdk.click(badge);
  const message = sdk.queue("Rename this app");

  assert.equal(message.prompt.selector, "body > " + ambiguous);
});

test("the annotation card names a plain element by its tag, as an html element name", () => {
  const sdk = bootSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Just prose")));
  assert.match(sdk.card().innerHTML, /<div class="review-surface-heading">Annotate &lt;p&gt;<\/div>/);
});

test("the annotation card names the cell it annotates when the cell itself is clicked", () => {
  const sdk = bootSdk();
  const { evidence } = buildTable(sdk);

  sdk.click(evidence);

  assert.match(sdk.card().innerHTML, /Annotate cell: Media &amp; Apple Music → Database evidence/);
  assert.match(sdk.card().innerHTML, /about this table cell/);
});

test("the annotation card names the clicked element, not the cell, for a nested click", () => {
  const sdk = bootSdk();
  const { badge } = buildTable(sdk);

  sdk.click(badge);

  assert.match(sdk.card().innerHTML, /Annotate &lt;code&gt; in Media &amp; Apple Music → Database evidence/);
  assert.doesNotMatch(sdk.card().innerHTML, /about this table cell/);
});

test("the served SDK bundle resolves table coordinates only for annotation clicks", () => {
  const sdk = bootSdk();
  const { evidence } = buildTable(sdk);

  sdk.api.queuePrompt("Programmatic note", { element: evidence });

  assert.equal(sdk.posted.filter((m) => m.type !== "review-surface:composing").at(-1).prompt.target, undefined);
});

test("the served SDK bundle annotates elements outside tables with no table target", () => {
  const sdk = bootSdk();
  const paragraph = appendTo(sdk.body, cell("p", "Just prose"));

  sdk.click(paragraph);
  const message = sdk.queue("Reword this");

  assert.equal(message.prompt.tag, "p");
  assert.equal(message.prompt.target, undefined);
});

// The chrome cannot see into this document, so a draft whose anchor is gone is only ever retired
// if the SDK says so. Silence left it to be retried against every later load.
test("the served SDK bundle reports a draft whose anchor the artifact no longer has", () => {
  const sdk = bootSdk();

  sdk.sendChromeMessage({
    type: "review-surface:restoreReviewState",
    state: { card: { selector: "#hero", text: "needs a shorter headline" }, fields: [] },
  });

  // The load event proves the document parsed, not that it finished rendering, so nothing is
  // reported until the anchor has had time to appear.
  assert.equal(
    sdk.posted.some((message) => message.type === "review-surface:reviewDraftUnrestorable"),
    false,
  );

  sdk.runTimers();
  const report = sdk.posted.filter((m) => m.type !== "review-surface:composing").at(-1);
  assert.equal(report.type, "review-surface:reviewDraftUnrestorable");
  assert.equal(report.selector, "#hero");
  assert.equal(report.artifact_load_token, "load-token");
});

// A section this page builds in script, or a Mermaid diagram, is not in the document when it
// loads. Reporting that as a missing anchor is how a live draft gets thrown away.
test("the served SDK bundle restores a draft whose anchor arrives after the load", () => {
  const sdk = bootSdk();
  let late = null;
  sdk.setDocumentQuery((selector) => (selector === "#hero" ? late : null));

  sdk.sendChromeMessage({
    type: "review-surface:restoreReviewState",
    state: { card: { selector: "#hero", text: "needs a shorter headline" }, fields: [] },
  });
  late = appendTo(sdk.body, cell("h1", "Headline"));
  sdk.runTimers();

  assert.equal(
    sdk.posted.some((message) => message.type === "review-surface:reviewDraftUnrestorable"),
    false,
    "an anchor that arrived late is restored, not reported gone",
  );
  assert.equal(sdk.card().querySelector("textarea").value, "needs a shorter headline");
});

test("the served SDK bundle reports nothing when there is no draft to restore", () => {
  const sdk = bootSdk();
  const before = sdk.posted.length;

  sdk.sendChromeMessage({ type: "review-surface:restoreReviewState", state: { card: null, fields: [] } });
  sdk.sendChromeMessage({
    type: "review-surface:restoreReviewState",
    state: { card: { selector: "#hero", text: "  " } },
  });
  sdk.runTimers();

  assert.equal(sdk.posted.length, before);
});

// `showAnnotationCard` closes whatever card is open before it draws, so a late restore landing on
// a card the user opened inside the settle window would delete text they are still typing - text
// no report has carried to the chrome yet.
test("the served SDK bundle leaves a card the user opened alone when the anchor arrives late", () => {
  const sdk = bootSdk();
  let late = null;
  sdk.setDocumentQuery((selector) => (selector === "#hero" ? late : null));

  sdk.sendChromeMessage({
    type: "review-surface:restoreReviewState",
    state: { card: { selector: "#hero", text: "needs a shorter headline" }, fields: [] },
  });

  const paragraph = appendTo(sdk.body, cell("p", "Just prose"));
  sdk.click(paragraph);
  sdk.card().querySelector("textarea").value = "typing something new";
  late = appendTo(sdk.body, cell("h1", "Headline"));
  sdk.runTimers();

  assert.equal(sdk.card().querySelector("textarea").value, "typing something new");
  // The draft is still stored on the chrome side, so a later load can try again; nothing here
  // claims the anchor is gone either.
  assert.equal(
    sdk.posted.some((message) => message.type === "review-surface:reviewDraftUnrestorable"),
    false,
  );
});

// Cancelling a card reports `card: null`, which is what retires the stored draft on the chrome
// side. A late restore firing after that cancel would draw text the chrome no longer holds and
// report it back as a live draft, so the card the user dismissed reappears with someone else's
// text in it.
test("the served SDK bundle drops a late restore once the user has opened a card of their own", () => {
  const sdk = bootSdk();
  let late = null;
  sdk.setDocumentQuery((selector) => (selector === "#hero" ? late : null));

  sdk.sendChromeMessage({
    type: "review-surface:restoreReviewState",
    state: { card: { selector: "#hero", text: "needs a shorter headline" }, fields: [] },
  });

  const paragraph = appendTo(sdk.body, cell("p", "Just prose"));
  sdk.click(paragraph);
  sdk.card().querySelector(".review-surface-cancel").onclick();
  const cardsAfterCancel = sdk.cards().length;

  late = appendTo(sdk.body, cell("h1", "Headline"));
  sdk.runTimers();

  assert.equal(sdk.cards().length, cardsAfterCancel, "the cancelled card is not replaced by a restored one");
  assert.notEqual(sdk.card().querySelector("textarea").value, "needs a shorter headline");
  assert.equal(
    sdk.posted.some((message) => message.type === "review-surface:reviewDraftUnrestorable"),
    false,
  );
});

function pageLink(sdk, href, attrs = {}) {
  const link = appendTo(sdk.body, cell("a", "the other discussion"));
  link.href = new URL(href, "http://127.0.0.1/artifact/abc/index.html").href;
  for (const [name, value] of Object.entries(attrs)) link.setAttribute(name, value);
  return link;
}

test("a link to another review page is handed to the chrome instead of opening a card", () => {
  const sdk = bootSdk();
  const event = sdk.click(pageLink(sdk, "/open?file=%2Fwork%2Fother.html"));
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(
    { ...sdk.posted.filter((m) => m.type !== "review-surface:composing").at(-1) },
    {
      type: "review-surface:openPage",
      href: "/open?file=%2Fwork%2Fother.html",
      artifact_load_token: "load-token",
    },
  );
  assert.equal(sdk.cards().length, 0, "following a page link is not an annotation");

  sdk.click(pageLink(sdk, "/session/0123456789abcdef"));
  assert.equal(
    sdk.posted.filter((m) => m.type !== "review-surface:composing").at(-1).href,
    "/session/0123456789abcdef",
  );
});

test("ordinary, foreign, targeted, and modified link clicks keep their old behavior", () => {
  const sdk = bootSdk();
  const before = sdk.posted.length;
  sdk.click(pageLink(sdk, "https://example.com/open?file=%2Fx.html"));
  sdk.click(pageLink(sdk, "/docs/readme.html"));
  sdk.click(pageLink(sdk, "/open?file=%2Fx.html", { target: "_blank" }));
  sdk.click(pageLink(sdk, "/open?file=%2Fx.html"), { ctrlKey: true });
  assert.equal(sdk.posted.slice(before).filter((message) => message.type === "review-surface:openPage").length, 0);
});

test("the ready-to-show wait stops re-checking diagrams once its cap gives up on one that never draws", async () => {
  const undrawn = { querySelector: () => null };
  const sdk = bootSdk({ querySelectorAll: (selector) => (selector === ".mermaid" ? [undrawn] : []) });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const diagramChecks = () => sdk.pendingTimers().filter((timer) => timer.ms === 30).length;

  await flush();
  assert.equal(diagramChecks(), 1, "an undrawn diagram is re-checked while the page is still settling");

  let capFired = false;
  for (let round = 0; round < 5 && !capFired; round += 1) {
    capFired = sdk.pendingTimers().some((timer) => timer.ms === 3000);
    sdk.runTimers();
    await flush();
  }
  assert.ok(capFired, "the ready-to-show cap ran");
  sdk.runTimers();
  await flush();
  assert.equal(diagramChecks(), 0, "nothing keeps polling for the diagram after the cap");
});

// Annotation actions: a host declares buttons as data, a page adds them as functions, and both
// run on the card the reviewer opened - its note, its target, its images.

const studyAction = { id: "study", label: "Study", prefix: "study: ", deliver: "now", fallback: "this passage" };

function actionButton(card, index) {
  return card.querySelector('.review-surface-action[data-action-index="' + index + '"]');
}

test("a declared action draws its button between Cancel and Queue", () => {
  const sdk = bootSdk({ sdkOptions: { annotationActions: [studyAction] } });
  sdk.click(appendTo(sdk.body, cell("p", "with reg.lock(): reg.save()")));
  const html = sdk.card().innerHTML;
  assert.match(html, /review-surface-cancel[^]*data-action-index="0"[^]*>Study<\/button>[^]*review-surface-send/);
});

test("a malformed declared action draws no button beside the well-formed one", () => {
  const sdk = bootSdk({ sdkOptions: { annotationActions: [studyAction, { id: "BAD", label: "x" }] } });
  sdk.click(appendTo(sdk.body, cell("p", "with reg.lock(): reg.save()")));
  const html = sdk.card().innerHTML;
  assert.match(html, /data-action-index="0"[^>]*>Study<\/button>/);
  assert.doesNotMatch(html, /data-action-index="1"/, "the malformed action draws nothing");
});

test("a 'now' action sends its note alone, prefixed, on the card's target", () => {
  const sdk = bootSdk({ sdkOptions: { annotationActions: [studyAction] } });
  sdk.click(appendTo(sdk.body, cell("p", "with reg.lock(): reg.save()")));
  const card = sdk.card();
  card.querySelector("textarea").value = "why is the lock taken here?";
  actionButton(card, 0).onclick();

  const message = sdk.posted.filter((m) => m.type !== "review-surface:composing").at(-1);
  assert.equal(message.type, "review-surface:sendPrompt", "sent now, not queued");
  assert.equal(message.prompt.prompt, "study: why is the lock taken here?");
  assert.equal(message.prompt.text, "with reg.lock(): reg.save()", "it carries what was annotated");
});

test("an empty note uses the action's fallback, and with none the card stays open", () => {
  const sdk = bootSdk({
    sdkOptions: { annotationActions: [studyAction, { id: "flag", label: "Flag", prefix: "flag: " }] },
  });
  sdk.click(appendTo(sdk.body, cell("p", "a passage")));
  actionButton(sdk.card(), 0).onclick();
  assert.equal(
    sdk.posted.filter((m) => m.type !== "review-surface:composing").at(-1).prompt.prompt,
    "study: this passage",
  );

  sdk.click(appendTo(sdk.body, cell("p", "another passage")));
  const before = sdk.posted.length;
  actionButton(sdk.card(), 1).onclick();
  assert.equal(sdk.posted.length, before, "nothing sent without a note");
  assert.equal(sdk.card().querySelector(".review-surface-hint").textContent, "Write a note first.");
});

test("a page adds its own action as a function and it gets the card's context", () => {
  const sdk = bootSdk();
  const seen = [];
  const remove = sdk.api.addAnnotationAction({
    id: "ask",
    label: "Ask",
    run: (context) => {
      seen.push({ note: context.note, text: context.target.text });
      context.queue("ask: " + context.note);
    },
  });
  sdk.click(appendTo(sdk.body, cell("p", "the passage")));
  sdk.card().querySelector("textarea").value = "what does this do?";
  actionButton(sdk.card(), 0).onclick();

  assert.deepEqual(seen, [{ note: "what does this do?", text: "the passage" }]);
  const message = sdk.posted.filter((m) => m.type !== "review-surface:composing").at(-1);
  assert.equal(message.type, "review-surface:queuePrompt");
  assert.equal(message.prompt.prompt, "ask: what does this do?");

  remove();
  sdk.click(appendTo(sdk.body, cell("p", "later")));
  assert.doesNotMatch(sdk.card().innerHTML, /review-surface-action/, "a removed action draws no button");
  assert.throws(() => sdk.api.addAnnotationAction({ id: "x", label: "X" }), /run function/);
});

test("an action that throws keeps the card open and says why", () => {
  const sdk = bootSdk();
  sdk.api.addAnnotationAction({
    id: "broken",
    label: "Broken",
    run: () => {
      throw new Error("no host to ask");
    },
  });
  sdk.click(appendTo(sdk.body, cell("p", "x")));
  actionButton(sdk.card(), 0).onclick();
  assert.equal(sdk.card().querySelector(".review-surface-hint").textContent, "no host to ask");
});

function image(sdk, rect, src = "http://127.0.0.1/artifact/abc/shot.png") {
  const img = appendTo(sdk.body, createElement("img"));
  img.src = src;
  img.currentSrc = src;
  img.alt = "Screenshot";
  img.getBoundingClientRect = () => ({ ...rect, width: rect.right - rect.left, height: rect.bottom - rect.top });
  return img;
}

function escapeKey() {
  const event = {
    key: "Escape",
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopPropagation() {},
  };
  return event;
}

const LARGE = { left: 100, top: 50, right: 500, bottom: 350 };

function expandButton(sdk) {
  return sdk.overlay().find((child) => child.className === "review-surface-image-expand");
}

function lightbox(sdk) {
  return sdk.overlay().find((child) => child.className === "review-surface-lightbox");
}

test("pointing at a large image shows an expand button in its corner", () => {
  const sdk = bootSdk();
  sdk.dispatch("pointerover", { target: image(sdk, LARGE) });
  const button = expandButton(sdk);
  assert.ok(button, "a large image gets an expand button");
  assert.equal(button.hidden, false);
  assert.equal(button.getAttribute("aria-label"), "Expand image");
  assert.deepEqual([button.style.left, button.style.top], ["460px", "58px"]);
});

test("a small image gets no expand button", () => {
  const sdk = bootSdk();
  sdk.dispatch("pointerover", { target: image(sdk, { left: 0, top: 0, right: 120, bottom: 90 }) });
  const button = expandButton(sdk);
  assert.ok(!button || button.hidden, "an icon-sized image is left alone");
});

test("the expand button opens the image full size, and Esc or a click closes it", () => {
  const sdk = bootSdk();
  const img = image(sdk, LARGE);
  sdk.dispatch("pointerover", { target: img });
  expandButton(sdk).onclick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(expandButton(sdk).hidden, true, "the button steps aside while the image is open");

  const box = lightbox(sdk);
  assert.ok(box, "the expand button opens a full-size view");
  assert.equal(box.hidden, false);
  assert.equal(box.getAttribute("role"), "dialog");
  assert.equal(box.querySelector("img").src, "http://127.0.0.1/artifact/abc/shot.png");
  assert.equal(sdk.cards().length, 0, "expanding is not an annotation");

  const esc = sdk.dispatch("keydown", escapeKey());
  assert.equal(box.hidden, true, "Esc closes the full-size view");
  assert.equal(esc.defaultPrevented, true);

  sdk.dispatch("pointerover", { target: img });
  expandButton(sdk).onclick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(box.hidden, false);
  box.onclick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(box.hidden, true, "a click closes the full-size view");
});

test("Esc with no full-size view open is left to the page", () => {
  const sdk = bootSdk();
  const esc = sdk.dispatch("keydown", escapeKey());
  assert.equal(esc.defaultPrevented, false);
});

test("a click on the image itself still annotates it", () => {
  const sdk = bootSdk();
  const img = image(sdk, LARGE);
  sdk.dispatch("pointerover", { target: img });
  sdk.click(img);
  assert.equal(sdk.cards().length, 1, "the image opens an annotation card as before");
  assert.ok(!lightbox(sdk) || lightbox(sdk).hidden, "and no full-size view");
});

test("pointing away from the image hides its expand button", () => {
  const sdk = bootSdk();
  sdk.dispatch("pointerover", { target: image(sdk, LARGE) });
  sdk.dispatch("pointerover", { target: appendTo(sdk.body, createElement("p")) });
  assert.equal(expandButton(sdk).hidden, true);
});

test("a full-size view opened after a card was made still draws on top of it", () => {
  const sdk = bootSdk();
  const img = image(sdk, LARGE);
  sdk.dispatch("pointerover", { target: img });
  expandButton(sdk).onclick({ preventDefault() {}, stopPropagation() {} });
  sdk.dispatch("keydown", escapeKey());
  sdk.click(appendTo(sdk.body, cell("p", "A paragraph")));
  assert.equal(sdk.cards().length, 1);
  sdk.dispatch("pointerover", { target: img });
  expandButton(sdk).onclick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(sdk.overlay().at(-1), lightbox(sdk), "the view is the shadow root's last child");
});

test("Tab cannot walk behind an open full-size view", () => {
  const sdk = bootSdk();
  sdk.dispatch("pointerover", { target: image(sdk, LARGE) });
  expandButton(sdk).onclick({ preventDefault() {}, stopPropagation() {} });
  const tab = { ...escapeKey(), key: "Tab" };
  tab.preventDefault = () => (tab.defaultPrevented = true);
  sdk.dispatch("keydown", tab);
  assert.equal(tab.defaultPrevented, true);
  assert.equal(lightbox(sdk).hidden, false, "Tab does not close it");
});

test("leaving the frame hides the expand button", () => {
  const sdk = bootSdk();
  sdk.dispatch("pointerover", { target: image(sdk, LARGE) });
  sdk.dispatch("pointerout", { target: sdk.body, relatedTarget: null, pointerType: "mouse" });
  assert.equal(expandButton(sdk).hidden, true);
});

test("lifting a finger off a tapped image keeps its expand button for the next tap", () => {
  const sdk = bootSdk();
  const img = image(sdk, LARGE);
  sdk.dispatch("pointerover", { target: img, pointerType: "touch" });
  sdk.dispatch("pointerout", { target: img, relatedTarget: null, pointerType: "touch" });
  assert.equal(expandButton(sdk).hidden, false, "the button is still there to tap");
  expandButton(sdk).onclick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(lightbox(sdk).hidden, false, "and tapping it opens the image");

  sdk.dispatch("keydown", escapeKey());
  sdk.dispatch("pointerover", { target: img, pointerType: "touch" });
  sdk.dispatch("pointerover", { target: appendTo(sdk.body, createElement("p")), pointerType: "touch" });
  assert.equal(expandButton(sdk).hidden, true, "a tap elsewhere puts it away");
});

function fire(element, type, extra = {}) {
  const event = { ...escapeKey(), key: undefined, ...extra };
  event.preventDefault = () => (event.defaultPrevented = true);
  for (const entry of element.listeners.filter((listener) => listener.type === type)) entry.handler(event);
  return { event };
}

test("pressing the expand button does not take focus from what the reader was in", () => {
  const sdk = bootSdk();
  sdk.dispatch("pointerover", { target: image(sdk, LARGE) });
  const press = fire(expandButton(sdk), "mousedown");
  assert.equal(press.event.defaultPrevented, true, "the press is refused its default focus move");
});

test("an open full-size view keeps keys and touch drags from scrolling the page behind", () => {
  const sdk = bootSdk();
  sdk.dispatch("pointerover", { target: image(sdk, LARGE) });
  expandButton(sdk).onclick({ preventDefault() {}, stopPropagation() {} });
  const scrollKeys = [" ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"];
  for (const key of scrollKeys) {
    const press = { ...escapeKey(), key };
    press.preventDefault = () => (press.defaultPrevented = true);
    sdk.dispatch("keydown", press);
    assert.equal(press.defaultPrevented, true, JSON.stringify(key) + " does not scroll the page");
    assert.equal(lightbox(sdk).hidden, false, JSON.stringify(key) + " does not close it");
  }
  const typed = { ...escapeKey(), key: "a" };
  typed.preventDefault = () => (typed.defaultPrevented = true);
  sdk.dispatch("keydown", typed);
  assert.equal(typed.defaultPrevented, false, "other keys are left alone");

  const drag = fire(lightbox(sdk), "touchmove", { touches: [{}] });
  assert.equal(drag.event.defaultPrevented, true, "a one-finger drag does not scroll it");
  assert.equal(fire(lightbox(sdk), "wheel").event.defaultPrevented, true, "nor does the wheel");
});

test("two fingers on the full-size view are left to the browser, so the image can be pinch-zoomed", () => {
  const sdk = bootSdk();
  sdk.dispatch("pointerover", { target: image(sdk, LARGE) });
  expandButton(sdk).onclick({ preventDefault() {}, stopPropagation() {} });
  const pinch = fire(lightbox(sdk), "touchmove", { touches: [{}, {}] });
  assert.equal(pinch.event.defaultPrevented, false);
});

test("a resize moves the expand button with its image instead of hiding it", () => {
  const sdk = bootSdk();
  const img = image(sdk, LARGE);
  sdk.dispatch("pointerover", { target: img });
  const moved = { left: 20, top: 120, right: 420, bottom: 420 };
  img.getBoundingClientRect = () => ({ ...moved, width: 400, height: 300 });
  sdk.resize();
  const button = expandButton(sdk);
  assert.equal(button.hidden, false, "a keyboard opening does not take the button away");
  assert.deepEqual([button.style.left, button.style.top], ["380px", "128px"], "it sits in the image's new corner");
  button.onclick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(lightbox(sdk).hidden, false, "and still opens that image");
});

test("a resize that leaves the image too small or removes it hides the expand button", () => {
  const sdk = bootSdk();
  const shrunk = image(sdk, LARGE);
  sdk.dispatch("pointerover", { target: shrunk });
  shrunk.getBoundingClientRect = () => ({ left: 0, top: 0, right: 120, bottom: 90, width: 120, height: 90 });
  sdk.resize();
  assert.equal(expandButton(sdk).hidden, true, "an image no longer large enough loses its button");

  const removed = image(sdk, LARGE);
  sdk.dispatch("pointerover", { target: removed });
  removed.isConnected = false;
  sdk.resize();
  assert.equal(expandButton(sdk).hidden, true, "so does one that is gone");
});

test("a resize with no expand button showing brings none back", () => {
  const sdk = bootSdk();
  const img = image(sdk, LARGE);
  sdk.dispatch("pointerover", { target: img });
  sdk.dispatch("pointerover", { target: appendTo(sdk.body, createElement("p")) });
  sdk.resize();
  assert.equal(expandButton(sdk).hidden, true);
});

test("with no full-size view open the scrolling keys are left to the page", () => {
  const sdk = bootSdk();
  const press = { ...escapeKey(), key: "PageDown" };
  press.preventDefault = () => (press.defaultPrevented = true);
  sdk.dispatch("keydown", press);
  assert.equal(press.defaultPrevented, false);
});

test("an image removed since it was pointed at does not open", () => {
  const sdk = bootSdk();
  const img = image(sdk, LARGE);
  sdk.dispatch("pointerover", { target: img });
  img.isConnected = false;
  expandButton(sdk).onclick({ preventDefault() {}, stopPropagation() {} });
  assert.ok(!lightbox(sdk) || lightbox(sdk).hidden, "nothing opens for a removed image");
  assert.equal(expandButton(sdk).hidden, true);
});

// Leaving a card that holds nothing is Cancel: a click elsewhere closes it instead of opening a
// second card, and Escape in its box does the same. A card with text keeps today's behavior.
test("the served SDK bundle cancels an empty card on a click away and on Escape, and keeps a written one", () => {
  // The harness's shadow root never removes a closed card, so this counts cards opened: a click
  // that cancels opens none, and the click after a cancel opens a fresh one.
  const sdk = bootSdk();
  const first = appendTo(sdk.body, cell("p", "First"));
  const second = appendTo(sdk.body, cell("p", "Second"));

  sdk.click(first);
  assert.equal(sdk.cards().length, 1);
  sdk.click(second);
  assert.equal(sdk.cards().length, 1, "a click away from an empty card opens no second card");
  sdk.click(second);
  assert.equal(sdk.cards().length, 2, "the cancelled card is gone: the next click opens one");

  const keydown = sdk
    .card()
    .querySelector("textarea")
    .listeners.find((entry) => entry.type === "keydown");
  keydown.handler({ key: "Escape", preventDefault() {}, stopPropagation() {} });
  sdk.click(first);
  assert.equal(sdk.cards().length, 3, "Escape closed the card, so this click opens a new one");

  const kept = sdk.card();
  kept.querySelector("textarea").value = "tighten this";
  sdk.click(second);
  assert.equal(sdk.cards().length, 3, "a card with text is modal: a click away opens no other card");
  assert.equal(kept.querySelector("textarea").value, "tighten this");
  kept.querySelector(".review-surface-cancel").onclick();
  sdk.click(second);
  assert.equal(sdk.cards().length, 4, "after Cancel, a click opens a card again");
});

// A written card is modal for links too: neither an ordinary link nor a link to another review page
// is followed while it is open.
test("the served SDK bundle follows no link while a card holds text", () => {
  const sdk = bootSdk();
  const paragraph = appendTo(sdk.body, cell("p", "See the reviews"));
  const link = appendTo(paragraph, cell("a", "the reviews"));
  link.setAttribute("href", "#reviews");
  sdk.click(paragraph);
  const kept = sdk.card();
  kept.querySelector("textarea").value = "tighten this";

  assert.equal(sdk.click(link).defaultPrevented, true, "the link is not followed");
  const before = sdk.posted.length;
  assert.equal(sdk.click(pageLink(sdk, "/session/0123456789abcdef")).defaultPrevented, true);
  assert.equal(sdk.posted.slice(before).filter((message) => message.type === "review-surface:openPage").length, 0);
  assert.equal(sdk.cards().length, 1);
  assert.equal(kept.querySelector("textarea").value, "tighten this");

  kept.querySelector(".review-surface-cancel").onclick();
  assert.equal(sdk.click(link).defaultPrevented, false, "after Cancel the link is followed again");
});

test("the served SDK bundle closes an empty card when a link is clicked, and still follows the link", () => {
  const sdk = bootSdk();
  const paragraph = appendTo(sdk.body, cell("p", "See the reviews"));
  const link = appendTo(paragraph, cell("a", "the reviews"));
  link.setAttribute("href", "#reviews");
  sdk.click(paragraph);
  assert.equal(sdk.cards().length, 1);
  assert.equal(sdk.click(link).defaultPrevented, false, "the link is followed");
  sdk.click(paragraph);
  assert.equal(sdk.cards().length, 2, "the empty card was closed, so this click opens a new one");
});

// With This page or Queued open in the chrome, a click in the page only closes it: one action at a
// time, so the same click never also opens an annotation card.
test("the served SDK bundle spends a click on closing an open footer panel, and nothing else", () => {
  const sdk = bootSdk();
  const paragraph = appendTo(sdk.body, cell("p", "Prose"));
  sdk.sendChromeMessage({ type: "review-surface:footerPanel", open: true });
  const event = sdk.click(paragraph);
  assert.equal(event.defaultPrevented, true);
  assert.equal(sdk.cards().length, 0, "the closing click opens no card");
  assert.equal(
    sdk.posted.filter((m) => m.type !== "review-surface:composing").at(-1)?.type,
    "review-surface:closeFooterPanels",
  );
  sdk.click(paragraph);
  assert.equal(sdk.cards().length, 1, "the next click annotates again");
});

// Links are navigation in annotate mode too: a click on one follows it and opens no card, while
// the paragraph around it stays annotatable.
test("the served SDK bundle lets a link be followed in annotate mode, and annotates around it", () => {
  const sdk = bootSdk();
  const paragraph = appendTo(sdk.body, cell("p", "See the reviews"));
  const link = appendTo(paragraph, cell("a", "the reviews"));
  link.setAttribute("href", "#reviews");
  const followed = sdk.click(link);
  assert.equal(followed.defaultPrevented, false, "the browser follows the link");
  assert.equal(sdk.cards().length, 0);
  sdk.click(paragraph);
  assert.equal(sdk.cards().length, 1, "the paragraph itself still annotates");
});

// A page with a section link, in a frame whose navigations the test can read back. Each entry of
// `replaced` records the fragment navigated to and the root's inline scroll-behavior at that
// moment, which is what decides whether the browser animates the scroll it then performs.
function bootSectionPage({ reducedMotion = false, inlineScrollBehavior = "" } = {}) {
  const page = { replaced: [], assigned: [], scrolled: [], addressed: [], ids: new Set(), frames: [] };
  // a section's element: 400 px below the top of what shows, with a 100 px scroll-margin
  // (a section with no box, as display:none gives it until :target shows it, has no rects)
  const section = {
    getBoundingClientRect: () => ({ top: page.boxless ? 0 : 400 }),
    getClientRects: () => (page.boxless ? [] : [{}]),
    scrollMarginTop: "100px",
  };
  const sdk = bootSdk({
    setup(sandbox) {
      page.root = sandbox.document.documentElement;
      page.win = sandbox.window;
      page.root.style.scrollBehavior = inlineScrollBehavior;
      sandbox.document.getElementById = (id) => (page.ids.has(id) ? section : null);
      const style = sandbox.getComputedStyle;
      sandbox.getComputedStyle = (el) => (el === section ? { scrollMarginTop: section.scrollMarginTop } : style?.(el));
      Object.assign(sandbox.window, {
        getComputedStyle: sandbox.getComputedStyle,
        requestAnimationFrame: (cb) => page.frames.push(cb),
        cancelAnimationFrame: () => {},
        scrollX: 0,
        scrollY: 1600,
        // the page moves when asked, unless a test holds it to model a scroll that starts late
        scrollTo: (options) => {
          page.scrolled.push({ ...options });
          if (!page.holdScroll) sandbox.window.scrollY = options.top;
        },
        location: {
          origin: "http://127.0.0.1",
          replace: (url) => page.replaced.push({ url, scrollBehavior: page.root.style.scrollBehavior }),
          assign: (url) => page.assigned.push(url),
        },
        history: {
          state: null,
          replaceState: (state, unused, url) => {
            if (page.refuseReplaceState) throw new Error("SecurityError");
            page.addressed.push(url);
          },
        },
        matchMedia: () => ({ matches: reducedMotion }),
      });
    },
  });
  page.link = appendTo(appendTo(sdk.body, cell("p", "See the reviews")), cell("a", "the reviews"));
  page.link.setAttribute("href", "#reviews");
  page.ids.add("reviews");
  // frames run until the page has stood still a few of them, as it does once a scroll is done
  page.settle = () => {
    for (let i = 0; i < 20 && page.frames.length; i++) page.frames.shift()();
  };
  return { sdk, page };
}

// Intent (2): same-page section links scroll smoothly and add no history entry. The SDK scrolls
// to where the browser would land (the element less its scroll-margin) and only then replaces the
// address with location.replace(), a same-document navigation that adds no entry, moves :target
// and fires hashchange; by then the page is in place, so that navigation does not move it.
test("a same-page section link scrolls smoothly to the section, then replaces the address once still", () => {
  const { sdk, page } = bootSectionPage();
  const event = sdk.pageClick(page.link);

  assert.equal(event.defaultPrevented, true, "the history-adding jump is replaced");
  assert.deepEqual(page.scrolled, [{ left: 0, top: 1900, behavior: "smooth" }], "1600 + 400 - the 100 px margin");
  assert.deepEqual(page.replaced, [], "the address waits until the page has stopped moving");
  page.settle();
  assert.deepEqual(page.replaced, [{ url: "#reviews", scrollBehavior: "auto" }]);
  assert.deepEqual(page.assigned, [], "nothing adds a history entry");
});

test("a smooth scroll that starts late is waited for: the address changes only once it has moved and stopped", () => {
  const { sdk, page } = bootSectionPage();
  page.holdScroll = true;
  sdk.pageClick(page.link);
  for (let i = 0; i < 8; i++) page.frames.shift()();
  assert.deepEqual(page.replaced, [], "still at the start: the scroll has not begun");
  page.win.scrollY = 1900;
  page.settle();
  assert.deepEqual(page.replaced, [{ url: "#reviews", scrollBehavior: "auto" }]);
});

for (const href of ["#", "#top"]) {
  // Firefox jumps to the top for a fragment that names no element, whatever scroll-behavior says
  // (seen live: scrollY went 1627 -> 0 in one frame). Nothing can be :target there, so the SDK
  // scrolls to the top itself and replaces the address without navigating: history.replaceState
  // changes the URL of the current entry and adds none.
  test(`a back-to-top link (${href}) that names no element is scrolled smoothly by the SDK, history-free`, () => {
    const { sdk, page } = bootSectionPage();
    page.link.setAttribute("href", href);
    const event = sdk.pageClick(page.link);

    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(page.scrolled, [{ left: 0, top: 0, behavior: "smooth" }]);
    assert.deepEqual(page.addressed, [href]);
    assert.deepEqual(page.replaced, [], "the browser's own jump to the top is never started");
    assert.deepEqual(page.assigned, [], "nothing adds a history entry");
  });

  test(`a back-to-top link (${href}) jumps to the top under reduced motion`, () => {
    const { sdk, page } = bootSectionPage({ reducedMotion: true });
    page.link.setAttribute("href", href);
    sdk.pageClick(page.link);

    assert.deepEqual(page.scrolled, [{ left: 0, top: 0, behavior: "instant" }]);
  });

  test(`a back-to-top link (${href}) still scrolls when the address cannot be replaced`, () => {
    const { sdk, page } = bootSectionPage();
    page.refuseReplaceState = true;
    page.link.setAttribute("href", href);
    sdk.pageClick(page.link);

    assert.deepEqual(page.scrolled, [{ left: 0, top: 0, behavior: "smooth" }]);
    assert.deepEqual(page.replaced, []);
  });
}

test("a #top link whose element exists is scrolled to that element like any section", () => {
  const { sdk, page } = bootSectionPage();
  page.ids.add("top");
  page.link.setAttribute("href", "#top");
  sdk.pageClick(page.link);
  page.settle();

  assert.deepEqual(page.scrolled, [{ left: 0, top: 1900, behavior: "smooth" }]);
  assert.deepEqual(page.replaced, [{ url: "#top", scrollBehavior: "auto" }]);
  assert.deepEqual(page.addressed, []);
});

test("a section link that names no element is left to the browser's own navigation", () => {
  const { sdk, page } = bootSectionPage();
  page.ids.clear();
  sdk.pageClick(page.link);

  assert.deepEqual(page.scrolled, []);
  assert.equal(page.replaced.length, 1);
});

// A target with no box (display:none until :target shows it, as CSS-only tabs and modals do) has
// no position to scroll to: its rect reads top 0, which would scroll a reader up the page.
test("a section link to an element with no box does not scroll, and the address is replaced at once", () => {
  const { sdk, page } = bootSectionPage();
  page.boxless = true;
  sdk.pageClick(page.link);

  assert.deepEqual(page.scrolled, []);
  assert.equal(page.win.scrollY, 1600);
  assert.deepEqual(
    page.replaced.map((entry) => entry.url),
    ["#reviews"],
  );
});

test("a same-page section link jumps without animation under reduced motion", () => {
  const { sdk, page } = bootSectionPage({ reducedMotion: true, inlineScrollBehavior: "smooth" });
  sdk.pageClick(page.link);
  assert.deepEqual(page.scrolled, [{ left: 0, top: 1900, behavior: "instant" }]);
  page.settle();
  assert.deepEqual(page.replaced, [{ url: "#reviews", scrollBehavior: "auto" }]);
});

// The page's own inline scroll-behavior is borrowed only for the moment the address changes.
test("the page's own scroll-behavior is left as it was", () => {
  const { sdk, page } = bootSectionPage({ inlineScrollBehavior: "smooth" });
  sdk.pageClick(page.link);
  assert.equal(page.root.style.scrollBehavior, "smooth");
  page.settle();
  assert.equal(page.root.style.scrollBehavior, "smooth");
});

test("a second section link clicked before the first scroll settles takes over from it", () => {
  const { sdk, page } = bootSectionPage({ inlineScrollBehavior: "auto" });
  sdk.pageClick(page.link);
  sdk.pageClick(page.link);
  page.settle();
  assert.equal(page.replaced.length, 1, "only the last link's address is set");
  assert.equal(page.root.style.scrollBehavior, "auto");
});

// Intent (2): defaultPrevented links are left alone. The page's handler runs after the SDK's
// capture listener, so a tab link such as <a href="#panel2" onclick="show(); return false"> must
// still be the page's to cancel.
test("a section link the page's own handler cancels is not navigated", () => {
  const { sdk, page } = bootSectionPage();
  let pageHandlerRan = false;
  sdk.pageClick(page.link, (event) => {
    pageHandlerRan = !event.defaultPrevented;
    event.preventDefault();
  });

  assert.equal(pageHandlerRan, true, "the page's handler gets the click first, uncancelled");
  assert.deepEqual(page.replaced, []);
  assert.equal(page.root.style.scrollBehavior, "");
});

// Intent (2): target/download links and modified clicks are left alone.
test("a section link opened elsewhere, downloaded, or clicked with a modifier is left to the browser", () => {
  const { sdk, page } = bootSectionPage();

  const modified = sdk.pageClick(page.link, undefined, { ctrlKey: true });
  page.link.setAttribute("target", "_blank");
  const elsewhere = sdk.pageClick(page.link);
  page.link.removeAttribute("target");
  page.link.hasAttribute = (name) => name === "download";
  const download = sdk.pageClick(page.link);

  assert.deepEqual(
    [modified.defaultPrevented, elsewhere.defaultPrevented, download.defaultPrevented],
    [false, false, false],
  );
  assert.deepEqual(page.replaced, []);
});

// A host's report mode (README, "Framing hosts"): the chrome turns it on with the host's wording,
// and a click in the page then opens a report box that goes to the host, never to the queue.
const REPORT_MODE = {
  type: "review-surface:setReportMode",
  enabled: true,
  label: "Report a bug",
  color: "#e0623d",
  question: "What should happen?",
  choices: [
    { id: "fix", label: "Fix it", says: "Someone fixes it next" },
    { id: "note", label: "Note it", says: "Kept for later" },
  ],
  send: "Send report",
  picture: true,
};

function descendants(node) {
  return (node?.children || []).flatMap((child) => [child, ...descendants(child)]);
}

function reportBox(sdk) {
  const box = sdk
    .overlay()
    .filter((child) => String(child.className).includes("review-surface-report-card"))
    .at(-1);
  assert.ok(box, "a report box is open");
  const find = (name) => descendants(box).filter((el) => String(el.className).split(" ").includes(name));
  return {
    box,
    find,
    one: (name) => find(name)[0],
    textarea: find("review-surface-report-text")[0],
    pills: find("review-surface-report-choice"),
    send: find("review-surface-report-send")[0],
    hint: find("review-surface-report-hint")[0],
    says: find("review-surface-report-says")[0],
    type(text) {
      this.textarea.value = text;
      for (const entry of this.textarea.listeners.filter((listener) => listener.type === "input")) entry.handler({});
    },
    key(target, props) {
      const event = { preventDefault() {}, stopPropagation() {}, ...props };
      for (const entry of target.listeners.filter((listener) => listener.type === "keydown")) entry.handler(event);
      return event;
    },
  };
}

function reportingSdk(mode = REPORT_MODE, setup = (/** @type {any} */ _sandbox) => {}) {
  // a clock the test moves: the confirmation's countdown is measured against it
  const clock = { now: 1_000_000 };
  const sdk = bootSdk({
    setup(sandbox) {
      sandbox.Date = class extends Date {
        static now() {
          return clock.now;
        }
      };
      setup(sandbox);
    },
  });
  sdk.bootTimers = new Set(sdk.pendingTimers());
  sdk.sendChromeMessage(mode);
  const paragraph = appendTo(sdk.body, cell("p", "Total: 12"));
  return { sdk, paragraph, clock };
}

// what crossed the vm boundary, as plain data to compare
const plain = (value) => JSON.parse(JSON.stringify(value));
const postedOf = (sdk, type) => sdk.posted.filter((message) => message.type === type);

test("a report box with no question shows the choices alone, named for the report", () => {
  const { sdk, paragraph } = reportingSdk({ ...REPORT_MODE, question: "" });
  sdk.click(paragraph, { clientX: 20, clientY: 20 });
  const report = reportBox(sdk);
  assert.equal(report.one("review-surface-report-question"), undefined);
  assert.equal(report.one("review-surface-report-choices").getAttribute("aria-label"), "Report a bug");
  assert.equal(report.pills.length, 2);
});

test("in report mode a click opens the report box, named for the element, with nothing chosen yet", () => {
  const { sdk, paragraph } = reportingSdk();
  sdk.click(paragraph, { clientX: 20, clientY: 20 });
  assert.equal(sdk.cards().length, 0, "no note box");
  const report = reportBox(sdk);
  assert.equal(report.box.getAttribute("style"), "--report:#e0623d", "the box is in the host's colour");
  assert.equal(report.one("review-surface-report-title").textContent, "Report a bug · <p>");
  assert.equal(report.textarea.getAttribute("placeholder"), "What's wrong here?");
  assert.equal(report.one("review-surface-report-question").textContent, "What should happen?");
  assert.equal(report.one("review-surface-report-choices").getAttribute("role"), "radiogroup");
  assert.deepEqual(
    report.pills.map((pill) => [pill.textContent, pill.getAttribute("role"), pill.getAttribute("aria-checked")]),
    [
      ["Fix it", "radio", "false"],
      ["Note it", "radio", "false"],
    ],
  );
  assert.deepEqual(
    report.pills.map((pill) => pill.getAttribute("tabindex")),
    ["0", "-1"],
    "the row is one stop on the keyboard",
  );
  assert.equal(report.says.hidden, true);
  const picture = descendants(report.one("review-surface-report-picture"));
  assert.equal(picture[0].checked, true, "the picture is included unless unticked");
  assert.equal(picture[1].textContent, "Include a picture of the page");
  assert.equal(report.send.textContent, "Send report");
  assert.equal(report.send.disabled, true);
  assert.equal(report.hint.textContent, "Say what is wrong");
  assert.equal(paragraph.style.outline, "2px solid #e0623d", "the element is outlined in the host's colour");
});

test("the report box is ready once it has words and a choice, and Send goes to the chrome, not the queue", () => {
  const { sdk, paragraph } = reportingSdk();
  sdk.click(paragraph);
  const report = reportBox(sdk);
  report.type("The total is wrong");
  assert.equal(report.hint.textContent, "Choose what should happen");
  assert.equal(report.send.disabled, true);
  report.pills[1].onclick();
  assert.equal(report.pills[1].getAttribute("aria-checked"), "true");
  assert.equal(report.says.textContent, "Kept for later");
  assert.equal(report.says.hidden, false);
  assert.equal(report.hint.textContent, "");
  assert.equal(report.send.disabled, false);

  report.send.onclick();
  assert.deepEqual(plain(postedOf(sdk, "review-surface:report")), [
    {
      type: "review-surface:report",
      choice: "note",
      text: "The total is wrong",
      picture: true,
      element: { selector: "html > body > p", tag: "p", text: "Total: 12", heading: "" },
      artifact_load_token: "load-token",
    },
  ]);
  assert.equal(report.hint.textContent, "Sending…");
  assert.equal(report.send.disabled, true);
  report.send.onclick();
  assert.equal(postedOf(sdk, "review-surface:report").length, 1, "one send at a time");
  assert.equal(postedOf(sdk, "review-surface:queuePrompt").length, 0);
});

test("the host's answer shows its notice, the link as the main button last in the row, and a plain Close", () => {
  const { sdk, paragraph } = reportingSdk();
  sdk.click(paragraph);
  const report = reportBox(sdk);
  report.type("Broken");
  report.pills[0].onclick();
  report.send.onclick();
  sdk.sendChromeMessage({
    type: "review-surface:reportDone",
    ok: true,
    notice: "Filed as #12.",
    href: "https://host.example/issues/12",
    linkLabel: "Open the issue",
  });
  assert.equal(report.one("review-surface-report-notice").textContent, "Filed as #12.");
  const row = report.one("review-surface-report-row");
  assert.deepEqual(
    row.children.map((el) => [el.tagName, el.className, el.textContent]),
    [
      ["BUTTON", "review-surface-report-plain", "Close"],
      ["A", "review-surface-report-main", "Open the issue"],
    ],
    "the link is the main button, rightmost as Send was; Close is plain",
  );
  const [close, link] = row.children;
  assert.equal(link.textContent, "Open the issue");
  assert.equal(link.getAttribute("href"), "https://host.example/issues/12");
  assert.equal(link.getAttribute("target"), "_top");
  const click = { defaultPrevented: false, preventDefault: () => (click.defaultPrevented = true) };
  link.onclick(click);
  assert.equal(click.defaultPrevented, true);
  assert.equal(postedOf(sdk, "review-surface:reportOpenLink").length, 1, "the chrome opens it");
  const modified = { ctrlKey: true, defaultPrevented: false, preventDefault: () => (modified.defaultPrevented = true) };
  link.onclick(modified);
  assert.equal(modified.defaultPrevented, false, "a modified click opens a tab as usual");

  assert.equal(close.textContent, "Close");
  close.onclick();
  assert.equal(postedOf(sdk, "review-surface:composing").at(-1).open, false, "Close closes the box");
});

test("an answer without a usable link shows only Close", () => {
  const { sdk, paragraph } = reportingSdk();
  sdk.click(paragraph);
  const report = reportBox(sdk);
  report.type("Broken");
  report.pills[0].onclick();
  report.send.onclick();
  sdk.sendChromeMessage({ type: "review-surface:reportDone", ok: true, notice: "Sent.", href: "", linkLabel: "" });
  assert.deepEqual(
    report.one("review-surface-report-row").children.map((el) => [el.className, el.textContent]),
    [["review-surface-report-plain", "Close"]],
  );
});

test("a failed answer is shown as an error and the words stay to send again", () => {
  const { sdk, paragraph } = reportingSdk();
  sdk.click(paragraph);
  const report = reportBox(sdk);
  report.type("Broken");
  report.pills[0].onclick();
  report.send.onclick();
  sdk.sendChromeMessage({
    type: "review-surface:reportDone",
    ok: false,
    notice: "No answer came back; your words are kept.",
    href: "",
    linkLabel: "",
  });
  assert.equal(report.hint.textContent, "No answer came back; your words are kept.");
  assert.equal(report.hint.className, "review-surface-report-hint is-error");
  assert.equal(report.textarea.value, "Broken");
  assert.equal(report.send.disabled, false);
  report.send.onclick();
  assert.equal(postedOf(sdk, "review-surface:report").length, 2);
});

test("Ctrl+Enter sends a ready report, arrows choose along the row, and Escape closes the box", () => {
  const { sdk, paragraph } = reportingSdk();
  sdk.click(paragraph);
  const report = reportBox(sdk);
  report.type("Broken");
  report.key(report.box, { key: "Enter", ctrlKey: true });
  assert.equal(postedOf(sdk, "review-surface:report").length, 0, "not ready without a choice");

  const group = report.one("review-surface-report-choices");
  report.key(group, { key: "ArrowRight" });
  assert.equal(report.pills[0].getAttribute("aria-checked"), "true");
  report.key(group, { key: "ArrowRight" });
  assert.equal(report.pills[1].getAttribute("aria-checked"), "true");
  assert.deepEqual(
    report.pills.map((pill) => pill.getAttribute("tabindex")),
    ["-1", "0"],
  );
  report.key(group, { key: "ArrowRight" });
  assert.equal(report.pills[0].getAttribute("aria-checked"), "true", "the row wraps");

  report.key(report.box, { key: "Enter", metaKey: true });
  assert.equal(postedOf(sdk, "review-surface:report").at(-1).choice, "fix");

  sdk.click(paragraph);
  report.key(reportBox(sdk).box, { key: "Escape" });
  assert.equal(postedOf(sdk, "review-surface:composing").at(-1).open, false);
});

test("a report names the heading its element sits under, and the box lives in the SDK's annotation root", () => {
  const sdk = bootSdk({
    querySelectorAll: (selector) => (selector === "h1,h2,h3,h4,h5,h6" ? [intro, totals, later] : []),
  });
  const intro = appendTo(sdk.body, cell("h2", "Intro"));
  const totals = appendTo(sdk.body, cell("h2", "Totals   this   month"));
  const paragraph = appendTo(sdk.body, cell("p", "Total: 12"));
  const later = appendTo(sdk.body, cell("h2", "Later"));
  const order = [intro, totals, paragraph, later];
  paragraph.compareDocumentPosition = (other) => (order.indexOf(other) < order.indexOf(paragraph) ? 2 : 4);
  paragraph.contains = (other) => other === paragraph;
  sdk.sendChromeMessage({ ...REPORT_MODE, picture: false });
  sdk.click(paragraph);
  const report = reportBox(sdk);
  assert.equal(report.find("review-surface-report-picture").length, 0, "no picture offered when the host takes none");
  report.type("Broken");
  report.pills[0].onclick();
  report.send.onclick();
  const sent = postedOf(sdk, "review-surface:report").at(-1);
  assert.equal(sent.element.heading, "Totals this month");
  assert.equal(sent.picture, false);

  const host = report.box.parentElement;
  const rootHost = [...sdk.body.parentElement.children].find((child) => child.shadowRoot === host);
  assert.equal(rootHost.className, "review-surface-annotation-root");
});

test("leaving report mode closes the report box, and a click annotates again", () => {
  const { sdk, paragraph } = reportingSdk();
  sdk.click(paragraph);
  reportBox(sdk);
  sdk.sendChromeMessage({ type: "review-surface:setReportMode", enabled: false });
  assert.equal(postedOf(sdk, "review-surface:composing").at(-1).open, false);
  sdk.click(paragraph);
  assert.equal(sdk.cards().length, 1, "a note box this time");
  assert.equal(paragraph.style.outline, "var(--review-surface-annotate-outline,2px solid #f4c95d)");
});

test("an unwritten report box is not kept as a draft to restore", () => {
  const { sdk, paragraph } = reportingSdk();
  sdk.click(paragraph);
  reportBox(sdk).type("Broken");
  sdk.runTimers();
  const state = postedOf(sdk, "review-surface:reviewState").at(-1);
  assert.equal(state?.state?.card ?? null, null);
});

test("Cancel sits left of Send in the box's foot and closes the box, dropping its words and choice", () => {
  const { sdk, paragraph } = reportingSdk();
  sdk.click(paragraph);
  const report = reportBox(sdk);
  const foot = report.one("review-surface-report-foot");
  assert.deepEqual(
    foot.children.map((el) => [el.className, el.textContent]),
    [
      ["review-surface-report-hint", "Say what is wrong"],
      ["review-surface-report-plain", "Cancel"],
      ["review-surface-report-send", "Send report"],
    ],
  );
  report.type("Broken");
  report.pills[0].onclick();
  foot.children[1].onclick();
  assert.equal(postedOf(sdk, "review-surface:composing").at(-1).open, false, "the box closed");
  assert.equal(postedOf(sdk, "review-surface:report").length, 0, "nothing was sent");

  sdk.click(paragraph);
  const again = reportBox(sdk);
  assert.equal(again.textarea.value, "", "the words are gone");
  assert.deepEqual(
    again.pills.map((pill) => pill.getAttribute("aria-checked")),
    ["false", "false"],
    "and the choice",
  );
});

function sentReport(sdk, paragraph, { keyboard = false } = {}) {
  sdk.click(paragraph);
  const report = reportBox(sdk);
  report.type("Broken");
  report.pills[0].onclick();
  if (keyboard) report.key(report.box, { key: "Enter", ctrlKey: true });
  else report.send.onclick();
  return report;
}

const DONE = {
  type: "review-surface:reportDone",
  ok: true,
  notice: "Filed.",
  href: "https://host.example/issues/12",
  linkLabel: "View it",
};
// The box's closing timers: those set since `reportingSdk` booted (the SDK has timers of its own).
const closingTimers = (sdk, ms) => sdk.pendingTimers().filter((timer) => timer.ms === ms && !sdk.bootTimers.has(timer));
const countdownOf = (report) => report.find("review-surface-report-countdown").at(-1);

test("a sent report's confirmation closes itself after 8 seconds, under a shrinking bar, and report mode stays on", () => {
  const { sdk, paragraph } = reportingSdk();
  const report = sentReport(sdk, paragraph);
  assert.equal(closingTimers(sdk, 8000).length, 0, "nothing counts down while sending");
  sdk.sendChromeMessage(DONE);
  const bar = countdownOf(report);
  assert.equal(bar.getAttribute("style"), "--report-countdown:8000ms", "the bar runs over the 8 seconds");
  assert.equal(bar.parentElement, report.box, "along the box itself");
  const [timer] = closingTimers(sdk, 8000);
  assert.ok(timer, "the box will close in 8 seconds");
  timer.fn();
  assert.equal(postedOf(sdk, "review-surface:composing").at(-1).open, false, "it closed");
  assert.equal(postedOf(sdk, "review-surface:reportModeOff").length, 0, "report mode is still on");
  sdk.click(paragraph);
  assert.ok(reportBox(sdk), "the next click opens a report box again");
});

test("the pointer over the confirmation pauses its countdown, which carries on from there when the pointer leaves", () => {
  const { sdk, paragraph, clock } = reportingSdk();
  const report = sentReport(sdk, paragraph);
  sdk.sendChromeMessage(DONE);
  const bar = countdownOf(report);
  clock.now += 3000;
  fire(report.box, "pointerenter");
  assert.equal(closingTimers(sdk, 8000).length, 0, "paused while the pointer is over it");
  assert.equal(bar.className, "review-surface-report-countdown is-held", "the bar stops where it is");
  clock.now += 10_000; // however long it is held
  fire(report.box, "pointerleave");
  const [timer] = closingTimers(sdk, 5000);
  assert.ok(timer, "the 5 seconds that were left");
  assert.equal(countdownOf(report), bar, "the same bar, not a new one starting over");
  assert.equal(bar.className, "review-surface-report-countdown");
  clock.now += 1000;
  fire(report.box, "pointerenter");
  fire(report.box, "pointerleave");
  assert.equal(closingTimers(sdk, 4000).length, 1, "a second hover pauses and resumes again; it never restarts");
  closingTimers(sdk, 4000)[0].fn();
  assert.equal(postedOf(sdk, "review-surface:composing").at(-1).open, false);
});

test("a pointer still over the box when the answer comes holds it from the start", () => {
  const { sdk, paragraph } = reportingSdk();
  const report = sentReport(sdk, paragraph);
  fire(report.box, "pointerenter");
  sdk.sendChromeMessage(DONE);
  assert.equal(closingTimers(sdk, 8000).length, 0);
  fire(report.box, "pointerleave");
  assert.equal(closingTimers(sdk, 8000).length, 1, "all 8 seconds are still to come");
});

test("focus inside the confirmation holds it until focus leaves the box", () => {
  const { sdk, paragraph } = reportingSdk();
  const report = sentReport(sdk, paragraph, { keyboard: true });
  sdk.sendChromeMessage(DONE);
  assert.equal(closingTimers(sdk, 8000).length, 0, "a keyboard send leaves focus in the box, on Close");
  const [close] = report.one("review-surface-report-row").children;
  report.box.contains = (node) => node === close;
  fire(report.box, "focusout", { relatedTarget: close });
  assert.equal(closingTimers(sdk, 8000).length, 0, "focus moving within the box still holds it");
  fire(report.box, "focusout", { relatedTarget: null });
  assert.equal(closingTimers(sdk, 8000).length, 1, "it carries on once focus has left");
});

test("a closed confirmation's timer does nothing, and a failed answer never closes itself", () => {
  const { sdk, paragraph } = reportingSdk();
  const report = sentReport(sdk, paragraph);
  sdk.sendChromeMessage(DONE);
  report.one("review-surface-report-row").children[0].onclick();
  assert.equal(closingTimers(sdk, 8000).length, 0, "closing by hand stops the count");

  const failed = sentReport(sdk, paragraph);
  sdk.sendChromeMessage({ ...DONE, ok: false, notice: "Down." });
  assert.equal(sdk.pendingTimers().filter((t) => !sdk.bootTimers.has(t) && t.ms >= 1000).length, 0);
  assert.equal(failed.find("review-surface-report-countdown").length, 0, "no bar");
});

test("Escape in report mode with no box open asks the chrome to leave report mode; with a box open it only closes the box", () => {
  const { sdk, paragraph } = reportingSdk();
  sdk.click(paragraph);
  reportBox(sdk);
  const first = sdk.dispatch("keydown", escapeKey());
  assert.equal(first.defaultPrevented, true);
  assert.equal(postedOf(sdk, "review-surface:reportModeOff").length, 0, "the box closed; the mode stays");
  sdk.dispatch("keydown", escapeKey());
  assert.equal(postedOf(sdk, "review-surface:reportModeOff").length, 1);

  const plainSdk = bootSdk();
  plainSdk.dispatch("keydown", escapeKey());
  assert.equal(
    postedOf(plainSdk, "review-surface:reportModeOff").length,
    0,
    "outside report mode Escape is not for it",
  );
});

// Links to images open in the full-size view (README, "Images") instead of replacing the page.
// A link as the page wrote it: its href attribute, and the address the browser resolved it to.
function imageLink(sdk, href, attrs = {}) {
  const link = pageLink(sdk, href, attrs);
  link.setAttribute("href", href);
  return link;
}

test("a plain click on a link to an image opens it full size instead of leaving the page", () => {
  const sdk = bootSdk();
  const link = imageLink(sdk, "page-media/Shot.PNG?v=2#top");
  const event = sdk.click(link);
  assert.equal(event.defaultPrevented, true, "the frame stays on the page");
  const box = lightbox(sdk);
  assert.ok(box, "the full-size view opens");
  assert.equal(box.hidden, false);
  assert.equal(box.querySelector("img").src, "http://127.0.0.1/artifact/abc/page-media/Shot.PNG?v=2#top");
  assert.equal(sdk.cards().length, 0, "and no note box");
  sdk.dispatch("keydown", escapeKey());
  assert.equal(box.hidden, true, "Esc closes it as it does for an expanded image");

  for (const ext of ["jpg", "jpeg", "gif", "webp", "avif", "svg"]) {
    const other = bootSdk();
    assert.equal(other.click(imageLink(other, "a." + ext)).defaultPrevented, true, ext);
  }
});

test("an image link opens full size with annotating off too", () => {
  const sdk = bootSdk();
  sdk.sendChromeMessage({ type: "review-surface:setAnnotationMode", enabled: false });
  assert.equal(sdk.click(imageLink(sdk, "/artifact/abc/shot.webp")).defaultPrevented, true);
  assert.equal(lightbox(sdk)?.hidden, false);
});

test("modified, targeted and download clicks on an image link, and links to other files, keep their own behaviour", () => {
  const sdk = bootSdk();
  const clicks = [
    sdk.click(imageLink(sdk, "shot.png"), { ctrlKey: true }),
    sdk.click(imageLink(sdk, "shot.png"), { metaKey: true }),
    sdk.click(imageLink(sdk, "shot.png"), { button: 1 }),
    sdk.click(imageLink(sdk, "shot.png", { target: "_blank" })),
    sdk.click(imageLink(sdk, "notes.html")),
    sdk.click(imageLink(sdk, "shot.png.html")),
    sdk.click(imageLink(sdk, "page?file=shot.png")),
  ];
  const download = imageLink(sdk, "shot.png");
  download.hasAttribute = (name) => name === "download";
  clicks.push(sdk.click(download));
  assert.deepEqual(
    clicks.map((event) => event.defaultPrevented),
    clicks.map(() => false),
  );
  assert.ok(!lightbox(sdk), "no full-size view opened");
});

test("a note box with words in it still holds a click on an image link", () => {
  const sdk = bootSdk();
  const paragraph = appendTo(sdk.body, cell("p", "See the shot"));
  sdk.click(paragraph);
  sdk.card().querySelector("textarea").value = "tighten this";
  const event = sdk.click(imageLink(sdk, "shot.png"));
  assert.equal(event.defaultPrevented, true);
  assert.ok(!lightbox(sdk), "the box keeps the click; nothing opens");
});

// Android: with the keyboard open only a strip of the page shows; the note box is capped to it.
test("on a phone with the keyboard open, the note box is never taller than what shows", () => {
  const sdk = bootSdk({
    setup(sandbox) {
      sandbox.window.innerWidth = 390;
      sandbox.window.innerHeight = 300;
    },
  });
  const paragraph = appendTo(sdk.body, cell("p", "Total: 12"));
  sdk.click(paragraph);
  const card = sdk.card();
  assert.equal(card.style.maxHeight, "258px", "300 px showing, less 12 px above and 30 px below");
  // the box does not scroll as a whole, which would take its buttons away: its fields give way
  assert.notEqual(card.style.overflowY, "auto");
});

// README, "Framing hosts": viewport. Inside a host on iOS focusing a field pans the top window, so
// the top of what shows moves as well as the bottom; the chrome passes both down.
const rectOf = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const phoneSdk = () =>
  bootSdk({
    setup(sandbox) {
      sandbox.window.innerWidth = 390;
      sandbox.window.innerHeight = 800;
    },
  });
const focusField = (card, field) => fire(card, "focusin", { target: field });
const blurField = (card, field, relatedTarget = null) => fire(card, "focusout", { target: field, relatedTarget });

test("the note box stays between the top and the bottom of what shows, and no taller", () => {
  const sdk = phoneSdk();
  // the paragraph sits at y 10-40: under it, the box would start at 48
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  const card = sdk.card();
  assert.equal(card.style.top, "48px");
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", top: 200, bottom: 500 });
  assert.equal(card.style.maxHeight, "258px", "300 px showing, less 12 px above and 30 px below");
  assert.equal(card.style.top, "212px", "12 px under the top of what shows");
  // the host's word taken back: the whole frame shows again
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", top: 0, bottom: 800 });
  assert.equal(card.style.top, "48px");
  assert.equal(card.style.maxHeight, "758px");
});

test("on a phone the note box keeps 30 px clear above the bottom of what shows (the keyboard)", () => {
  const sdk = phoneSdk();
  const paragraph = appendTo(sdk.body, cell("p", "Total: 12"));
  paragraph.getBoundingClientRect = () => rectOf(10, 300, 370, 40);
  sdk.click(paragraph);
  const card = sdk.card();
  assert.equal(card.style.top, "348px", "under the element while the whole frame shows");
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", top: 0, bottom: 400 });
  // 100 px tall: its bottom at 370, 30 px above the keyboard
  assert.equal(card.style.top, "270px");
  assert.equal(card.style.maxHeight, "358px");
});

test("on a phone the report box keeps 30 px clear above the bottom of what shows", () => {
  const { sdk, paragraph } = reportingSdk(REPORT_MODE, (sandbox) => {
    sandbox.window.innerWidth = 390;
    sandbox.window.innerHeight = 800;
  });
  paragraph.getBoundingClientRect = () => rectOf(10, 300, 370, 40);
  sdk.click(paragraph);
  const report = reportBox(sdk);
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", top: 0, bottom: 400 });
  assert.equal(report.box.style.top, "270px");
  assert.equal(report.box.style.maxHeight, "358px");
});

test("on a wide screen the note box keeps 12 px above the bottom of what shows", () => {
  const sdk = bootSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", top: 0, bottom: 400 });
  assert.equal(sdk.card().style.maxHeight, "376px");
});

test("a visible area with no top (an older chrome) counts from the frame's top", () => {
  const sdk = phoneSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", bottom: 400 });
  assert.equal(sdk.card().style.maxHeight, "358px");
  assert.equal(sdk.card().style.top, "48px");
});

test("on a phone focus does not move the note box: it stays under the element, inside what shows", () => {
  const sdk = phoneSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  const card = sdk.card();
  const textarea = card.querySelector("textarea");
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", top: 200, bottom: 500 });
  assert.equal(card.style.top, "212px");
  focusField(card, textarea);
  assert.equal(card.style.top, "212px", "not centred in what shows");
  // the keyboard finishes opening: still 12 px under the top of what shows
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", top: 200, bottom: 400 });
  assert.equal(card.style.top, "212px");
  blurField(card, textarea);
  assert.equal(card.style.top, "212px");
  // the keyboard closed: back under the element
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", top: 0, bottom: 800 });
  assert.equal(card.style.top, "48px");
});

test("on a wide screen focus does not move the note box", () => {
  const sdk = bootSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")), { clientX: 20, clientY: 20 });
  const card = sdk.card();
  const before = [card.style.left, card.style.top];
  focusField(card, card.querySelector("textarea"));
  assert.deepEqual([card.style.left, card.style.top], before);
});

test("on a phone focus does not move the report box either", () => {
  const { sdk, paragraph } = reportingSdk(REPORT_MODE, (sandbox) => {
    sandbox.window.innerWidth = 390;
    sandbox.window.innerHeight = 800;
  });
  sdk.click(paragraph);
  const report = reportBox(sdk);
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", top: 100, bottom: 600 });
  assert.equal(report.box.style.maxHeight, "458px");
  assert.equal(report.box.style.top, "112px");
  focusField(report.box, report.textarea);
  assert.equal(report.box.style.top, "112px");
  blurField(report.box, report.textarea);
  assert.equal(report.box.style.top, "112px");
});

// README, "Framing hosts": viewport. The chrome counts a host's lowered viewport only while a text
// field is typed in, so the box says when its field gains and loses focus.
test("the chrome hears when the box's text field gains focus and loses it, and when the box closes", () => {
  const sdk = phoneSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  const card = sdk.card();
  const textarea = card.querySelector("textarea");
  const last = () => {
    const { open, typing } = postedOf(sdk, "review-surface:composing").at(-1);
    return { open, typing };
  };
  assert.deepEqual(last(), { open: true, typing: false }, "open, its field not yet focused");
  focusField(card, textarea);
  assert.deepEqual(last(), { open: true, typing: true });
  const count = postedOf(sdk, "review-surface:composing").length;
  focusField(card, card.querySelector(".review-surface-send"));
  assert.equal(postedOf(sdk, "review-surface:composing").length, count, "a button taking focus says nothing");
  blurField(card, textarea);
  assert.deepEqual(last(), { open: true, typing: false }, "the keyboard goes with the focus");
  focusField(card, textarea);
  assert.deepEqual(last(), { open: true, typing: true });
  card.querySelector(".review-surface-cancel").onclick();
  assert.deepEqual(last(), { open: false, typing: false });
  const closed = postedOf(sdk, "review-surface:composing").length;
  blurField(card, textarea);
  assert.equal(postedOf(sdk, "review-surface:composing").length, closed, "a closed box's blur says nothing");
});

test("the report box's text field says when it gains focus and loses it", () => {
  const { sdk, paragraph } = reportingSdk(REPORT_MODE);
  sdk.click(paragraph);
  const report = reportBox(sdk);
  focusField(report.box, report.textarea);
  assert.equal(postedOf(sdk, "review-surface:composing").at(-1).typing, true);
  blurField(report.box, report.textarea);
  assert.equal(postedOf(sdk, "review-surface:composing").at(-1).typing, false);
  assert.equal(postedOf(sdk, "review-surface:composing").at(-1).open, true);
});

// A touch screen: a soft keyboard's Enter is the only way to a new line, so it is one there.
function touchSdk(sdkOptions = {}) {
  return bootSdk({
    sdkOptions,
    setup(sandbox) {
      sandbox.window.matchMedia = (query) => ({ matches: query === "(pointer: coarse)" });
    },
  });
}

function keydown(target, props) {
  let prevented = false;
  const event = {
    shiftKey: false,
    isComposing: false,
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {},
    ...props,
  };
  for (const entry of target.listeners.filter((listener) => listener.type === "keydown")) entry.handler(event);
  return prevented;
}

const queuedPrompts = (sdk) => sdk.posted.filter((message) => message.type === "review-surface:queuePrompt");

test("on a touch screen Enter in the note box is a new line; Queue queues, and the hint says what the buttons do", () => {
  const sdk = touchSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  const card = sdk.card();
  const hint = card.querySelector(".review-surface-hint");
  assert.equal(hint.hidden, false);
  assert.equal(hint.innerHTML, "Queue to save &middot; send all annotations at once below");
  const textarea = card.querySelector("textarea");
  textarea.value = "First line";
  assert.equal(keydown(textarea, { key: "Enter" }), false, "the new line goes in");
  assert.equal(queuedPrompts(sdk).length, 0, "nothing queued");
  const composing = sdk.posted.filter((message) => message.type === "review-surface:composing");
  assert.equal(composing.at(-1).open, true, "the box stays open");
  card.querySelector(".review-surface-send").onclick();
  assert.equal(queuedPrompts(sdk).length, 1);
  assert.equal(queuedPrompts(sdk)[0].prompt.prompt, "First line");
});

test("on a touch screen the note box's one line still says what went wrong", () => {
  const sdk = touchSdk();
  sdk.api.addAnnotationAction({
    id: "broken",
    label: "Broken",
    run: () => {
      throw new Error("no host to ask");
    },
  });
  sdk.click(appendTo(sdk.body, cell("p", "x")));
  actionButton(sdk.card(), 0).onclick();
  const hint = sdk.card().querySelector(".review-surface-hint");
  assert.equal(hint.hidden, false);
  assert.equal(hint.textContent, "no host to ask");
});

test("on a desktop Enter in the note box queues and its keyboard hint shows", () => {
  const sdk = bootSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  const card = sdk.card();
  assert.equal(card.querySelector(".review-surface-hint").hidden, false);
  assert.equal(card.querySelector(".review-surface-hint").innerHTML, "Enter to queue &middot; Ctrl+Enter to send");
  const textarea = card.querySelector("textarea");
  textarea.value = "Bolder";
  assert.equal(keydown(textarea, { key: "Enter" }), true);
  assert.equal(queuedPrompts(sdk).length, 1);
  const composing = sdk.posted.filter((message) => message.type === "review-surface:composing");
  assert.equal(composing.at(-1).open, false, "queued and closed");
});

// The note box and the report box are dragged by their heading, with a mouse or a finger.

function pointer(card, type, target, x, y, extra = {}) {
  let prevented = false;
  const event = {
    type,
    target,
    pointerId: 7,
    button: 0,
    clientX: x,
    clientY: y,
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {},
    ...extra,
  };
  for (const entry of card.listeners.filter((listener) => listener.type === type)) entry.handler(event);
  return prevented;
}

function dragBy(card, from, dx, dy, target = card.querySelector(".review-surface-heading")) {
  pointer(card, "pointerdown", target, from.x, from.y);
  pointer(card, "pointermove", target, from.x + dx / 2, from.y + dy / 2);
  pointer(card, "pointermove", target, from.x + dx, from.y + dy);
  pointer(card, "pointerup", target, from.x + dx, from.y + dy);
}

const placed = (card) => [parseFloat(card.style.left), parseFloat(card.style.top)];

// a 100 x 100 box beside the default 100 x 30 element at (10, 10), on a 1280 x 800 screen
const NORMAL_SPOT = [122, 12];

test("dragging a note box by its heading moves it by the pointer's travel, capturing the pointer", () => {
  const sdk = bootSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  const card = sdk.card();
  const captured = [];
  card.setPointerCapture = (id) => captured.push(id);
  assert.deepEqual(placed(card), NORMAL_SPOT);
  dragBy(card, { x: 200, y: 20 }, 50, 100);
  assert.deepEqual(placed(card), [172, 112]);
  assert.deepEqual(captured, [7]);
});

test("a drag ends when the pointer's capture is lost, or a mouse moves with no button down", () => {
  const sdk = bootSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  const card = sdk.card();
  const heading = card.querySelector(".review-surface-heading");
  pointer(card, "pointerdown", heading, 200, 20);
  pointer(card, "lostpointercapture", heading, 200, 20);
  pointer(card, "pointermove", heading, 260, 80);
  assert.deepEqual(placed(card), NORMAL_SPOT, "a lost capture ends the drag");
  assert.equal(card.classList.contains("is-dragging"), false);

  // a mouse let go outside the box, where its release never reached it
  pointer(card, "pointerdown", heading, 200, 20, { pointerType: "mouse", buttons: 1 });
  pointer(card, "pointermove", heading, 210, 30, { pointerType: "mouse", buttons: 1 });
  assert.deepEqual(placed(card), [NORMAL_SPOT[0] + 10, NORMAL_SPOT[1] + 10]);
  pointer(card, "pointermove", heading, 400, 300, { pointerType: "mouse", buttons: 0 });
  assert.deepEqual(placed(card), [NORMAL_SPOT[0] + 10, NORMAL_SPOT[1] + 10], "it does not follow a released mouse");
  assert.equal(card.classList.contains("is-dragging"), false);
});

test("a dragged note box stays inside what shows, and may go below the starting margin, to 4 px above the keyboard", () => {
  const sdk = bootSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  const card = sdk.card();
  dragBy(card, { x: 200, y: 20 }, -2000, 5000);
  assert.deepEqual(placed(card), [12, 800 - 100 - 4]);

  const phone = bootSdk({
    setup(sandbox) {
      sandbox.window.innerWidth = 390;
      sandbox.window.innerHeight = 844;
      sandbox.window.matchMedia = (query) => ({ matches: query === "(pointer: coarse)" });
    },
  });
  // the keyboard leaves the top 470 px showing
  phone.sendChromeMessage({ type: "review-surface:visibleArea", bottom: 470 });
  phone.click(appendTo(phone.body, cell("p", "Total: 12")));
  const box = phone.card();
  dragBy(box, { x: 50, y: 20 }, 0, 5000);
  assert.equal(placed(box)[1], 470 - 100 - 4, "a box dragged by hand goes past the 30 px it starts with");
});

test("a box dragged down to the keyboard stays that close when the keyboard pushes it; one dragged higher keeps the margin", () => {
  const phone = () =>
    bootSdk({
      setup(sandbox) {
        sandbox.window.innerWidth = 390;
        sandbox.window.innerHeight = 844;
      },
    });
  const low = phone();
  low.sendChromeMessage({ type: "review-surface:visibleArea", bottom: 470 });
  low.click(appendTo(low.body, cell("p", "Total: 12")));
  dragBy(low.card(), { x: 50, y: 20 }, 0, 5000);
  assert.equal(placed(low.card())[1], 470 - 100 - 4);
  low.sendChromeMessage({ type: "review-surface:visibleArea", bottom: 420 });
  assert.equal(placed(low.card())[1], 420 - 100 - 4, "the room the person chose, not the 30 px it started with");

  const high = phone();
  high.click(appendTo(high.body, cell("p", "Total: 12")));
  dragBy(high.card(), { x: 50, y: 20 }, 0, 300);
  high.sendChromeMessage({ type: "review-surface:visibleArea", bottom: 300 });
  assert.equal(placed(high.card())[1], 300 - 100 - 30, "pushed by the keyboard, it keeps the usual margin");
});

test("after a drag a change in what shows only keeps the box inside it, and never puts it back by its element", () => {
  const sdk = bootSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  const card = sdk.card();
  dragBy(card, { x: 200, y: 20 }, 300, 488);
  assert.deepEqual(placed(card), [422, 500]);
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", bottom: 400 });
  assert.deepEqual(placed(card), [422, 400 - 100 - 12], "pushed up, not back beside its element");
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", bottom: 0 });
  assert.deepEqual(placed(card), [422, 500], "back where it was dragged once there is room");
  sdk.resize();
  assert.deepEqual(placed(card), [422, 500]);
});

test("a box opened after one was dragged starts in the normal spot", () => {
  const sdk = bootSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  dragBy(sdk.card(), { x: 200, y: 20 }, 300, 300);
  sdk.card().querySelector(".review-surface-cancel").onclick();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 13")));
  assert.deepEqual(placed(sdk.card()), NORMAL_SPOT);
});

test("pressing the text field or a button of the note box does not drag it", () => {
  const sdk = bootSdk();
  sdk.click(appendTo(sdk.body, cell("p", "Total: 12")));
  const card = sdk.card();
  const captured = [];
  card.setPointerCapture = (id) => captured.push(id);
  for (const part of ["textarea", ".review-surface-send", ".review-surface-cancel", ".review-surface-attach"]) {
    const target = card.querySelector(part);
    assert.equal(pointer(card, "pointerdown", target, 200, 20), false, `${part} keeps its own press`);
    pointer(card, "pointermove", target, 400, 300);
    pointer(card, "pointerup", target, 400, 300);
    assert.deepEqual(placed(card), NORMAL_SPOT, `${part} does not move the box`);
  }
  assert.deepEqual(captured, []);
});

test("the report box is dragged by its heading too, and a new one starts in the normal spot", () => {
  const { sdk, paragraph } = reportingSdk(REPORT_MODE);
  sdk.click(paragraph);
  const { box } = reportBox(sdk);
  const heading = box.querySelector(".review-surface-heading");
  const start = placed(box);
  dragBy(box, { x: 200, y: 20 }, 40, 60, heading);
  assert.deepEqual(placed(box), [start[0] + 40, start[1] + 60]);
  sdk.sendChromeMessage({ type: "review-surface:visibleArea", bottom: 300 });
  assert.deepEqual(placed(box), [start[0] + 40, Math.min(start[1] + 60, 300 - box.offsetHeight - 12)]);
  reportBox(sdk).one("review-surface-report-plain").onclick();
  sdk.click(paragraph);
  const reopened = reportBox(sdk).box;
  assert.notEqual(reopened, box, "a new box opened");
  assert.deepEqual(placed(reopened), start);
});

test("the page keeps its own font size on a phone: no text autosizing", () => {
  const sdk = bootSdk();
  const styles = descendants(sdk.body.parentElement).filter((el) => el.tagName === "STYLE");
  assert.ok(
    styles.some((style) =>
      /:where\(html\)\{-webkit-text-size-adjust:100%;text-size-adjust:100%\}/.test(style.textContent),
    ),
    "a style in the page sets text-size-adjust to 100%",
  );
});

// The empty note box names what was clicked, in a reader's words: "this paragraph", "this link".
test("the note box's placeholder names the kind of element clicked", () => {
  const sdk = bootSdk();
  const said = (tag) => {
    const el = appendTo(sdk.body, cell(tag, "Some words"));
    sdk.click(el);
    const card = sdk.card();
    const text = /<textarea placeholder="([^"]*)"/.exec(String(card.innerHTML))?.[1];
    card.querySelector(".review-surface-cancel")?.onclick?.();
    return text;
  };
  assert.equal(said("p"), "Tell the agent what to do about this paragraph...");
  assert.equal(said("h2"), "Tell the agent what to do about this heading...");
  assert.equal(said("li"), "Tell the agent what to do about this list item...");
  assert.equal(said("span"), "Tell the agent what to do about this element...");
});

// A queued note's marker opens a preview beside its element. With a note box open near it, the
// preview keeps clear of the box on a wide screen; a phone keeps its own placement.

function sdkWithNoteMarker(width) {
  /** @type {any} */
  let ElementClass = null;
  const sdk = bootSdk({
    setup(sandbox) {
      sandbox.window.innerWidth = width;
      sandbox.window.innerHeight = 800;
      ElementClass = sandbox.Element;
    },
  });
  // the annotated element, at 600-900 x 300-340 (a phone gets one across its width)
  const target = Object.setPrototypeOf(cell("p", "Total: 12"), ElementClass.prototype);
  target.getBoundingClientRect = () => (width >= 640 ? rectOf(600, 300, 300, 40) : rectOf(10, 300, 370, 40));
  appendTo(sdk.body, target);
  sdk.setDocumentQuery((selector) => (selector === "p#total" ? target : null));
  sdk.sendChromeMessage({
    type: "review-surface:annotationMarkers",
    markers: [{ index: 0, selector: "p#total", text: "Make it 12" }],
  });
  const shadows = () => sdk.body.parentElement.children.flatMap((child) => child.shadowRoot?.children || []);
  const marker = shadows().find((el) => el.className === "review-surface-note-marker");
  assert.ok(marker, "the queued note has its marker");
  marker.getBoundingClientRect = () => (width >= 640 ? rectOf(884, 292, 14, 14) : rectOf(364, 292, 14, 14));
  return {
    sdk,
    openPreview() {
      fire(marker, "click", { stopPropagation() {} });
      const preview = shadows().find((el) => el.className === "review-surface-note-preview");
      assert.ok(preview, "the marker opens its preview");
      return preview;
    },
    // a note box opened on another element, standing where the test puts it
    openBox(rect) {
      sdk.click(appendTo(sdk.body, cell("h2", "Other")));
      const card = sdk.card();
      card.getBoundingClientRect = () => rect;
      return card;
    },
  };
}

test("with no note box open, a note's preview goes beside its element, on the right", () => {
  const { openPreview } = sdkWithNoteMarker(1280);
  const preview = openPreview();
  assert.deepEqual([preview.style.left, preview.style.top], ["908px", "300px"]);
});

// the fake preview is 100 x 100; the screen 1280 x 800
const previewAt = (preview) => ({ left: parseFloat(preview.style.left), top: parseFloat(preview.style.top) });
const coversOf = (at, box) =>
  Math.max(0, Math.min(at.left + 100, box.right) - Math.max(at.left, box.left)) *
  Math.max(0, Math.min(at.top + 100, box.bottom) - Math.max(at.top, box.top));

test("on a wide screen a note's preview keeps clear of an open note box: it slides up its own side, just past the box", () => {
  const { openPreview, openBox } = sdkWithNoteMarker(1280);
  // the box stands right of the element, where the preview would open (908, 300)
  const box = rectOf(912, 280, 320, 260);
  openBox(box);
  const at = previewAt(openPreview());
  assert.deepEqual(at, { left: 908, top: 172 }, "still right of the element, 8 px above the box");
  assert.equal(coversOf(at, box), 0);
});

test("on a wide screen the preview stays on its side even when a spot on another side is nearer", () => {
  const { openPreview, openBox } = sdkWithNoteMarker(1280);
  const box = rectOf(912, 280, 320, 260);
  openBox(box);
  const at = previewAt(openPreview());
  // under the element (798, 348) is clear of the box too, and only 120 px from (908, 300)
  const below = { left: 798, top: 348 };
  assert.equal(coversOf(below, box), 0);
  assert.ok(Math.hypot(below.left - 908, below.top - 300) < Math.hypot(at.left - 908, at.top - 300));
  assert.ok(at.left >= 900, `the preview at ${JSON.stringify(at)} stays right of the element`);
});

test("on a wide screen, with a box over the element's row, the preview takes the least move on its side", () => {
  const { openPreview, openBox } = sdkWithNoteMarker(1280);
  // a wide box over the element: above it (908, 72) is nearer than past its right edge (1148, 300)
  const box = rectOf(380, 180, 760, 400);
  openBox(box);
  const at = previewAt(openPreview());
  assert.deepEqual(at, { left: 908, top: 72 });
  assert.equal(coversOf(at, box), 0);
});

test("on a wide screen, only when no spot on its side is clear, the preview takes the nearest clear spot elsewhere", () => {
  const { openPreview, openBox } = sdkWithNoteMarker(1280);
  // a box filling the right of the screen from top to bottom: nothing on the element's right is clear
  const box = rectOf(912, 12, 320, 776);
  openBox(box);
  const at = previewAt(openPreview());
  // under the element, slid just left of the box (804, 348): nearer than its far left (492, 300)
  assert.deepEqual(at, { left: 804, top: 348 });
  assert.equal(coversOf(at, box), 0);
  assert.ok(at.top + 100 <= 788 && at.top >= 12 && at.left >= 12 && at.left + 100 <= 1268, "and inside what shows");
});

test("on a phone a note's preview keeps its own placement while a note box is open", () => {
  const without = sdkWithNoteMarker(390).openPreview();
  const { openPreview, openBox } = sdkWithNoteMarker(390);
  openBox(rectOf(12, 340, 366, 260));
  const preview = openPreview();
  assert.deepEqual([preview.style.left, preview.style.top], [without.style.left, without.style.top]);
});

// An element as tall as what shows (the page's body) has no room above or under it on screen:
// the box opens by the click, as it did before boxes sat beside their element.
test("a note on an element taller than the screen opens by the click, under it or else above it", () => {
  const sdk = bootSdk();
  const body = appendTo(sdk.body, cell("div", "The whole page"));
  body.getBoundingClientRect = () => rectOf(0, -200, 1280, 3000);
  sdk.click(body, { clientX: 600, clientY: 400 });
  assert.deepEqual(placed(sdk.card()), [560, 412], "under the click, not at the top or bottom of the screen");

  const low = bootSdk();
  const lowBody = appendTo(low.body, cell("div", "The whole page"));
  lowBody.getBoundingClientRect = () => rectOf(0, -200, 1280, 3000);
  low.click(lowBody, { clientX: 600, clientY: 760 });
  assert.deepEqual(placed(low.card()), [560, 760 - 12 - 100], "above the click when there is no room under it");
});

test("on a phone a note on an element taller than the screen opens under the tap", () => {
  const sdk = phoneSdk();
  const body = appendTo(sdk.body, cell("div", "The whole page"));
  body.getBoundingClientRect = () => rectOf(0, -200, 390, 3000);
  sdk.click(body, { clientX: 200, clientY: 500 });
  assert.equal(placed(sdk.card())[1], 512, "under the tap, not at the bottom of the screen");
});

test("a note on a tall element with one edge on screen still opens by the click", () => {
  const top = bootSdk();
  const margined = appendTo(top.body, cell("div", "The whole page"));
  margined.getBoundingClientRect = () => rectOf(0, 8, 1280, 3000);
  top.click(margined, { clientX: 600, clientY: 700 });
  assert.deepEqual(placed(top.card()), [560, 700 - 12 - 100], "above the click, not at the top of the screen");

  const end = bootSdk();
  const scrolled = appendTo(end.body, cell("div", "The whole page"));
  scrolled.getBoundingClientRect = () => rectOf(0, -2210, 1280, 3000);
  end.click(scrolled, { clientX: 600, clientY: 300 });
  assert.deepEqual(placed(end.card()), [560, 312], "under the click, not at the bottom of the screen");
});

test("on a phone a note on a tall element whose top is on screen opens under the tap", () => {
  const sdk = phoneSdk();
  const body = appendTo(sdk.body, cell("div", "The whole page"));
  body.getBoundingClientRect = () => rectOf(0, 8, 390, 3000);
  sdk.click(body, { clientX: 200, clientY: 300 });
  assert.equal(placed(sdk.card())[1], 312, "under the tap, not at the bottom of the screen");
});

test("a note on a tall element opens by the click even when its edge on screen has room past it", () => {
  // a long main under a 130 px header, clicked near the bottom of the screen
  const sdk = bootSdk();
  const main = appendTo(sdk.body, cell("div", "The long main"));
  main.getBoundingClientRect = () => rectOf(0, 130, 1280, 3000);
  sdk.click(main, { clientX: 600, clientY: 680 });
  assert.deepEqual(placed(sdk.card()), [560, 680 - 12 - 100], "by the click, not above the element at the top");

  // its bottom on screen at 600, clicked near the top
  const end = bootSdk();
  const tail = appendTo(end.body, cell("div", "The long main"));
  tail.getBoundingClientRect = () => rectOf(0, -2400, 1280, 3000);
  end.click(tail, { clientX: 600, clientY: 50 });
  assert.deepEqual(placed(end.card()), [560, 62], "under the click, not under the element's end");
});

test("on a phone a note on a tall element whose end is on screen opens under the tap, not under its end", () => {
  const sdk = phoneSdk();
  const main = appendTo(sdk.body, cell("div", "The long main"));
  main.getBoundingClientRect = () => rectOf(0, -2400, 390, 3000);
  sdk.click(main, { clientX: 200, clientY: 60 });
  assert.equal(placed(sdk.card())[1], 72);
});

// Driver, round 46: a thread belongs to the words it was started on. A later round can rewrite the
// page so the same selector names other content, and the thread must not show a marker there.
// Round 49: the check's helper was missing from the served bundle, so marking threads threw.
test("the served SDK marks a thread where its words still stand and not where the text was rewritten", () => {
  /** @type {any} */
  let ElementClass = null;
  const sdk = bootSdk({
    setup(sandbox) {
      ElementClass = sandbox.Element;
    },
  });
  const paragraph = (text) => appendTo(sdk.body, Object.setPrototypeOf(cell("p", text), ElementClass.prototype));
  const kept = paragraph("Why it isn’t a quick change: today the queue is one list.");
  const rewritten = paragraph("When a reply arrives while you’re at the end, the window follows it.");
  sdk.setDocumentQuery((selector) => ({ "p#kept": kept, "p#rewritten": rewritten })[selector] || null);

  sdk.sendChromeMessage({
    type: "review-surface:threadMarkers",
    markers: [
      { key: "a".repeat(16), selector: "p#kept", text: "Why it isn’t a quick change", preview: "Kept thread" },
      { key: "b".repeat(16), selector: "p#rewritten", text: "Why it isn’t a quick change", preview: "Stale thread" },
    ],
  });

  const markers = sdk
    .overlay()
    .filter((el) => String(el.className).split(" ").includes("review-surface-thread-marker"));
  assert.deepEqual(
    markers.map((marker) => marker.getAttribute("aria-label")),
    ["Thread: Kept thread"],
    "one marker, for the thread whose words are still in its element",
  );
});
