import assert from "node:assert/strict";
import test from "node:test";

import { clearOfBoxes, freePlace, stepOutOffset } from "../src/window-geometry.js";

// Worked examples on a 1000×900 screen: the view leaves 12px at the sides, the bar above (to
// y 68) and the footer below (from y 868). A thread window is 380×520 and opens in the Threads
// panel's place at 16,344 (its bottom on the footer). These are the numbers the driver saw on teal
// (rounds 53-61); each test names a wrong placement it would reject.
const view = { left: 12, top: 68, right: 988, bottom: 864 };
const home = { left: 16, top: 344, width: 380, height: 520 };
const box = (left, top, width = 380, height = 520) => ({ left, top, right: left + width, bottom: top + height });

test("freePlace keeps the panel's place when nothing is there", () => {
  assert.deepEqual(freePlace(home, [], view), { left: 16, top: 344 });
});

test("freePlace fills the first row side by side, 12px apart, before stepping up", () => {
  // the place is taken: the next is beside it (16 + 380 + 12), not a cascade step at 44,316
  assert.deepEqual(freePlace(home, [{ r: box(16, 344) }], view), { left: 408, top: 344 });
});

test("freePlace starts the next row one step up and right when the first is full", () => {
  // two fit in 1000px; the third would end at 1180, past the view
  const open = [{ r: box(16, 344) }, { r: box(408, 344) }];
  assert.deepEqual(freePlace(home, open, view), { left: 44, top: 316 });
  // and fills that row before the next step (436 = 44 + 392), not 72,288
  assert.deepEqual(freePlace(home, [...open, { r: box(44, 316) }], view), { left: 436, top: 316 });
});

test("freePlace lets the cascade's own windows lie under a place, but not a window moved there", () => {
  const firstRow = [{ r: box(16, 344) }, { r: box(408, 344) }];
  // a window the driver dragged to 60,300 covers most of the second row's first place
  assert.deepEqual(freePlace(home, [...firstRow, { r: box(60, 300) }], view), { left: 436, top: 316 });
  // This session is never one of the cascade's own, wherever it sits
  const session = { r: box(36, 360, 360, 480), fixed: true };
  assert.deepEqual(freePlace(home, [...firstRow, session], view), { left: 436, top: 316 });
});

test("freePlace has no place once the rows reach the top of the view", () => {
  const short = { left: 12, top: 300, right: 988, bottom: 864 };
  // rows at 344 and 316 fit under a top of 300; the next, at 288, does not
  const open = [box(16, 344), box(408, 344), box(44, 316), box(436, 316)].map((r) => ({ r }));
  assert.equal(freePlace(home, open, short), null);
});

test("clearOfBoxes leaves a panel where it is when it covers nothing", () => {
  assert.deepEqual(clearOfBoxes({ left: 500, top: 100 }, 320, 200, [box(16, 344)], view), { left: 500, top: 100 });
});

test("clearOfBoxes moves a panel to the nearest side of what it covers, 12px apart", () => {
  // a 320×246 annotation box at 200,400 over a window at 16..396: its right side is 196px away,
  // the space above it (400 - 344 + 246 + 12) much further
  assert.deepEqual(clearOfBoxes({ left: 200, top: 400 }, 320, 246, [box(16, 344)], view), { left: 408, top: 400 });
});

test("clearOfBoxes stays put when no place in view is clear", () => {
  const full = [box(12, 68, 976, 796)];
  assert.deepEqual(clearOfBoxes({ left: 300, top: 300 }, 320, 246, full, view), { left: 300, top: 300 });
});

test("stepOutOffset moves a window hidden entirely 28px past the new one, up and right first", () => {
  assert.deepEqual(stepOutOffset(box(16, 344), box(16, 344), view), { dx: 28, dy: -28 });
});

test("stepOutOffset leaves a window that is only partly covered", () => {
  assert.equal(stepOutOffset(box(200, 344), box(16, 344), view), null);
});

test("stepOutOffset goes left and down where right and up have no room", () => {
  // against the top right corner of the view: no room right of 988 or above 68
  const corner = box(608, 68);
  assert.deepEqual(stepOutOffset(corner, corner, { left: 12, top: 68, right: 988, bottom: 900 }), { dx: -28, dy: 28 });
});
