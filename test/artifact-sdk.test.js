import assert from "node:assert/strict";
import test from "node:test";

import {
  annotationActionPrompt,
  normalizeAnnotationActions,
  classifyMaterialRectEscape,
  classifySevereTextOverflow,
  deriveReviewSurfaceQueueKey,
  findStableLayoutFindings,
  isMaterialPageOverflow,
  isModeToggleHotkeyEvent,
  isNativeInteractiveControl,
  isNearTotalOcclusion,
  anchorWordsStillIn,
} from "../src/artifact-sdk.js";

function node(tag, attrs = {}, children = []) {
  const el = {
    tagName: tag.toUpperCase(),
    nodeName: tag.toUpperCase(),
    nodeType: 1,
    parentElement: null,
    children: [],
    getAttribute(name) {
      return Object.hasOwn(attrs, name) ? attrs[name] : null;
    },
    closest(selector) {
      let current = this;
      while (current) {
        if (matchesSelectorList(current, selector)) return current;
        current = current.parentElement;
      }
      return null;
    },
    matches(selector) {
      return matchesSelectorList(this, selector);
    },
    contains(other) {
      let current = other;
      while (current) {
        if (current === this) return true;
        current = current.parentElement;
      }
      return false;
    },
  };
  if (attrs.id) el.id = attrs.id;
  if (attrs.name) el.name = attrs.name;
  if (attrs.type) el.type = attrs.type;
  if (attrs.value) el.value = attrs.value;
  for (const child of children) append(el, child);
  return el;
}

function append(parent, child) {
  child.parentElement = parent;
  parent.children.push(child);
  return child;
}

function matchesSelectorList(el, selectorList) {
  return selectorList.split(",").some((selector) => matchesSelector(el, selector.trim()));
}

function matchesSelector(el, selector) {
  if (selector === "form" || selector === "fieldset") return el.tagName.toLowerCase() === selector;
  if (selector === "[data-review-surface-question]") return el.getAttribute("data-review-surface-question") !== null;
  if (selector === "[contenteditable]:not([contenteditable='false'])") {
    const value = el.getAttribute("contenteditable");
    return value !== null && value !== "false";
  }
  if (/^[a-z]+$/i.test(selector)) return el.tagName.toLowerCase() === selector.toLowerCase();
  return false;
}

test("isNativeInteractiveControl leaves details body descendants annotatable", () => {
  const summaryChild = node("span");
  const summary = node("summary", {}, [summaryChild]);
  const bodyText = node("span");
  const bodyLink = node("a", { href: "#target" });
  const body = node("div", {}, [bodyText, bodyLink]);
  const details = node("details", { open: "" }, [summary, body]);

  assert.equal(isNativeInteractiveControl(summaryChild), true);
  assert.equal(isNativeInteractiveControl(details), false);
  assert.equal(isNativeInteractiveControl(bodyText), false);
  assert.equal(isNativeInteractiveControl(bodyLink), false);
});

test("isNativeInteractiveControl allows details as a text selection ancestor", () => {
  const firstParagraph = node("p");
  const secondParagraph = node("p");
  const details = node("details", { open: "" }, [node("summary", {}, [node("span")]), firstParagraph, secondParagraph]);

  assert.equal(isNativeInteractiveControl(details), false);
  assert.equal(isNativeInteractiveControl(firstParagraph), false);
  assert.equal(isNativeInteractiveControl(secondParagraph), false);
});

test("deriveReviewSurfaceQueueKey uses explicit queueKey first", () => {
  const input = node("input", { type: "radio", name: "plan" });

  assert.equal(deriveReviewSurfaceQueueKey(input, { queueKey: "deployment-plan" }), "deployment-plan");
});

test("deriveReviewSurfaceQueueKey allows explicit empty queueKey to suppress derivation", () => {
  const button = node("button");
  node("section", { "data-review-surface-question": "deployment-plan" }, [button]);

  assert.equal(deriveReviewSurfaceQueueKey(button, { queueKey: "" }), "");
});

test("deriveReviewSurfaceQueueKey groups controls inside data-review-surface-question", () => {
  const first = node("button");
  const second = node("button");
  node("section", { "data-review-surface-question": "deployment-plan" }, [first, second]);

  assert.equal(deriveReviewSurfaceQueueKey(first), "question:deployment-plan");
  assert.equal(deriveReviewSurfaceQueueKey(second), "question:deployment-plan");
});

test("deriveReviewSurfaceQueueKey groups radio options by scoped group name", () => {
  const planA = node("input", { id: "plan-a", type: "radio", name: "plan", value: "A" });
  const planB = node("input", { id: "plan-b", type: "radio", name: "plan", value: "B" });
  node("form", { id: "deploy" }, [planA, planB]);

  assert.equal(deriveReviewSurfaceQueueKey(planA), "radio:form:deploy:plan");
  assert.equal(deriveReviewSurfaceQueueKey(planB), "radio:form:deploy:plan");
});

test("deriveReviewSurfaceQueueKey keeps same radio names independent across scopes", () => {
  const first = node("input", { type: "radio", name: "plan", value: "A" });
  const second = node("input", { type: "radio", name: "plan", value: "B" });
  node("form", { id: "deploy-one" }, [first]);
  node("form", { id: "deploy-two" }, [second]);

  assert.notEqual(deriveReviewSurfaceQueueKey(first), deriveReviewSurfaceQueueKey(second));
});

test("deriveReviewSurfaceQueueKey does not infer plain button grouping without question metadata", () => {
  const button = node("button");

  assert.equal(deriveReviewSurfaceQueueKey(button), "");
});

test("deriveReviewSurfaceQueueKey keys checkbox toggles per checkbox, not per group", () => {
  const first = node("input", { type: "checkbox", name: "feature", value: "search" });
  const second = node("input", { type: "checkbox", name: "feature", value: "billing" });
  node("form", { id: "features" }, [first, second]);

  assert.notEqual(deriveReviewSurfaceQueueKey(first), deriveReviewSurfaceQueueKey(second));
});

test("deriveReviewSurfaceQueueKey does not collide checkbox default values", () => {
  const first = node("input", { id: "search", type: "checkbox", name: "feature" });
  const second = node("input", { id: "billing", type: "checkbox", name: "feature" });
  first.value = "on";
  second.value = "on";
  node("form", { id: "features" }, [first, second]);

  assert.notEqual(deriveReviewSurfaceQueueKey(first), deriveReviewSurfaceQueueKey(second));
});

test("deriveReviewSurfaceQueueKey keys named selects as fields", () => {
  const select = node("select", { name: "region" });
  node("form", { id: "deploy" }, [select]);

  assert.equal(deriveReviewSurfaceQueueKey(select), "field:form:deploy:region");
});

test("classifySevereTextOverflow ignores font ink that stays within the rendered line box", () => {
  const finding = classifySevereTextOverflow({
    fragments: [{ left: 0, right: 400, top: 0, bottom: 68, width: 400, height: 68 }],
    box: { left: 0, right: 400, top: 0, bottom: 68 },
    overflowX: "visible",
    overflowY: "visible",
  });

  assert.equal(finding, null);
});

test("classifySevereTextOverflow ignores tiny text-box excursions", () => {
  const finding = classifySevereTextOverflow({
    fragments: [{ left: 0, right: 300, top: 0, bottom: 70, width: 300, height: 70 }],
    box: { left: 0, right: 300, top: 0, bottom: 68 },
    overflowX: "visible",
    overflowY: "visible",
  });

  assert.equal(finding, null);
});

test("classifySevereTextOverflow ignores centered display glyph ink outside a visible line box", () => {
  const finding = classifySevereTextOverflow({
    fragments: [{ left: 0, right: 600, top: -37, bottom: 203, width: 600, height: 240 }],
    box: { left: 0, right: 600, top: 0, bottom: 166 },
    overflowX: "visible",
    overflowY: "visible",
  });

  assert.equal(finding, null);
});

test("classifySevereTextOverflow ignores a partial vertical line excursion whose center remains visible", () => {
  const finding = classifySevereTextOverflow({
    fragments: [{ left: 0, right: 280, top: 0, bottom: 20, width: 280, height: 20 }],
    box: { left: 0, right: 300, top: 0, bottom: 14 },
    overflowX: "hidden",
    overflowY: "hidden",
  });

  assert.equal(finding, null);
});

test("classifySevereTextOverflow reports a complete line clipped below a fixed box", () => {
  const finding = classifySevereTextOverflow({
    fragments: [
      { left: 0, right: 280, top: 0, bottom: 20, width: 280, height: 20 },
      { left: 0, right: 250, top: 24, bottom: 44, width: 250, height: 20 },
    ],
    box: { left: 0, right: 300, top: 0, bottom: 22 },
    overflowX: "hidden",
    overflowY: "hidden",
  });

  assert.deepEqual(finding, { axis: "vertical", kind: "clipped-text", overflowPx: 22 });
});

test("classifySevereTextOverflow reports a wrapped label spilling beyond its visible box", () => {
  const finding = classifySevereTextOverflow({
    fragments: [
      { left: 4, right: 56, top: 2, bottom: 18, width: 52, height: 16 },
      { left: 4, right: 54, top: 20, bottom: 36, width: 50, height: 16 },
    ],
    box: { left: 0, right: 62, top: 0, bottom: 24 },
    overflowX: "visible",
    overflowY: "visible",
  });

  assert.deepEqual(finding, { axis: "vertical", kind: "clipped-text", overflowPx: 12 });
});

test("classifySevereTextOverflow suppresses explicit truncation and visually hidden accessibility text", () => {
  const base = {
    fragments: [{ left: 0, right: 300, top: 0, bottom: 20, width: 300, height: 20 }],
    box: { left: 0, right: 120, top: 0, bottom: 20 },
    overflowX: "hidden",
    overflowY: "hidden",
  };

  assert.equal(classifySevereTextOverflow({ ...base, isTruncated: true }), null);
  assert.equal(classifySevereTextOverflow({ ...base, isVisuallyHidden: true }), null);
});

test("classifyMaterialRectEscape detects both clipped starts and ends", () => {
  assert.deepEqual(
    classifyMaterialRectEscape({
      rect: { left: -30, right: 70, top: 0, bottom: 40, width: 100, height: 40 },
      boundary: { left: 0, right: 390, top: 0, bottom: 844 },
      axes: ["horizontal"],
    }),
    { axis: "horizontal", side: "start", overflowPx: 30 },
  );
  assert.deepEqual(
    classifyMaterialRectEscape({
      rect: { left: 350, right: 430, top: 0, bottom: 40, width: 80, height: 40 },
      boundary: { left: 0, right: 390, top: 0, bottom: 844 },
      axes: ["horizontal"],
    }),
    { axis: "horizontal", side: "end", overflowPx: 40 },
  );
});

test("classifyMaterialRectEscape suppresses tiny boundary excursions", () => {
  assert.equal(
    classifyMaterialRectEscape({
      rect: { left: -2, right: 98, top: 0, bottom: 40, width: 100, height: 40 },
      boundary: { left: 0, right: 390, top: 0, bottom: 844 },
    }),
    null,
  );
});

test("isMaterialPageOverflow requires a material escape containing meaningful content", () => {
  assert.equal(isMaterialPageOverflow({ overflowPx: 5, viewportWidth: 390, hasEscapedContent: true }), false);
  assert.equal(isMaterialPageOverflow({ overflowPx: 252, viewportWidth: 390, hasEscapedContent: false }), false);
  assert.equal(isMaterialPageOverflow({ overflowPx: 252, viewportWidth: 390, hasEscapedContent: true }), true);
});

test("findStableLayoutFindings keeps only severe roots present in both samples", () => {
  const first = [
    { selector: "html", kind: "page-horizontal-overflow", axis: "horizontal", severity: "error" },
    { selector: ".moving", kind: "clipped-text", axis: "horizontal", severity: "error" },
  ];
  const second = [
    { selector: "html", kind: "page-horizontal-overflow", axis: "horizontal", severity: "error" },
    { selector: ".late", kind: "clipped-text", axis: "vertical", severity: "error" },
  ];

  assert.deepEqual(findStableLayoutFindings(first, second), [second[0]]);
});

test("isNearTotalOcclusion requires enough samples and at least ninety percent coverage", () => {
  assert.equal(isNearTotalOcclusion({ occludedSamples: 9, totalSamples: 10 }), true);
  assert.equal(isNearTotalOcclusion({ occludedSamples: 8, totalSamples: 10 }), false);
  assert.equal(isNearTotalOcclusion({ occludedSamples: 4, totalSamples: 4 }), false);
});

test("isModeToggleHotkeyEvent matches Cmd/Ctrl+I regardless of case", () => {
  assert.equal(isModeToggleHotkeyEvent({ key: "i", metaKey: true }), true);
  assert.equal(isModeToggleHotkeyEvent({ key: "I", ctrlKey: true }), true);
  assert.equal(isModeToggleHotkeyEvent({ key: "i", metaKey: true, ctrlKey: true }), true);
});

test("isModeToggleHotkeyEvent requires a modifier so plain typing is unaffected", () => {
  assert.equal(isModeToggleHotkeyEvent({ key: "i" }), false);
  assert.equal(isModeToggleHotkeyEvent({ key: "i", shiftKey: true }), false);
});

test("isModeToggleHotkeyEvent rejects extra shift or alt modifiers", () => {
  assert.equal(isModeToggleHotkeyEvent({ key: "i", ctrlKey: true, shiftKey: true }), false);
  assert.equal(isModeToggleHotkeyEvent({ key: "i", metaKey: true, altKey: true }), false);
});

test("isModeToggleHotkeyEvent ignores other keys even with a modifier held", () => {
  assert.equal(isModeToggleHotkeyEvent({ key: "e", metaKey: true }), false);
  assert.equal(isModeToggleHotkeyEvent({ key: "Enter", metaKey: true }), false);
});

test("normalizeAnnotationActions keeps well-formed actions and drops the rest", () => {
  const actions = normalizeAnnotationActions([
    { id: "study", label: "Study", prefix: "study: ", deliver: "now", fallback: " this passage " },
    { id: "study", label: "Again" },
    { id: "Bad Id", label: "x" },
    { id: "nolabel" },
    { id: "long", label: "a label far too long for a small card button" },
    "not an object",
    { id: "flag", label: "Flag", deliver: "later" },
  ]);
  assert.deepEqual(actions, [
    { id: "study", label: "Study", title: "", prefix: "study: ", deliver: "now", fallback: "this passage" },
    { id: "flag", label: "Flag", title: "", prefix: "", deliver: "queue", fallback: "" },
  ]);
  assert.deepEqual(normalizeAnnotationActions("nope"), []);
  const many = Array.from({ length: 9 }, (_, index) => ({ id: "a" + index, label: "A" + index }));
  assert.equal(normalizeAnnotationActions(many).length, 4, "a small card holds a few buttons at most");
});

test("annotationActionPrompt prefixes the note, falls back, or sends nothing", () => {
  assert.equal(annotationActionPrompt({ prefix: "study: " }, "  why WAL? "), "study: why WAL?");
  assert.equal(annotationActionPrompt({ prefix: "study: ", fallback: "this passage" }, ""), "study: this passage");
  assert.equal(annotationActionPrompt({ prefix: "study: " }, "   "), "");
});

// Round 46-48: a thread's marker shows only where its words still are, so a page rewritten in a later
// round does not inherit it, and an unchanged page never loses it.
test("anchorWordsStillIn keeps a thread on unchanged text and drops it from rewritten text", () => {
  assert.equal(anchorWordsStillIn("Why it isn’t a quick change: today…", "Why it isn’t a quick change"), true);
  assert.equal(
    anchorWordsStillIn("When a reply arrives while you’re at the end", "Why it isn’t a quick change"),
    false,
  );
  // innerText put a space between the list items; textContent runs them together
  assert.equal(anchorWordsStillIn("AlphaBeta", "Alpha Beta"), true, "blocks run together in textContent");
  // a shortened capture ends in an ellipsis
  assert.equal(anchorWordsStillIn("Two tablespoons of ketchup and a dash", "Two tablespoons of…"), true);
  assert.equal(anchorWordsStillIn("anything", ""), true, "an older thread with no words keeps its marker");
  assert.equal(anchorWordsStillIn("", "words"), false);
});

// A thread started on a whole element sends the element's text cut at 240 characters; the page tells
// such a thread from one started on chosen words by that cut (passageRange). The two must agree, or
// a thread on a whole long paragraph would light only its first words (architecture review, round 55).
test("the element-text cut and the whole-element test in passageRange use the same length", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/artifact-sdk.js", import.meta.url), "utf8");
  const cut = Number(/text: \(el\.innerText[^\n]*\.slice\(0, (\d+)\)/.exec(source)?.[1]);
  const threshold = Number(/const ELEMENT_TEXT_CUT = (\d+);/.exec(source)?.[1]);
  assert.ok(cut > 0, "the element text is cut where the Thread button reads it");
  assert.equal(cut, threshold, "the same length in both places");
});
