// The reader's queued notes, as both the chrome and the server see them: what one is, which note it
// is, and how a tab folds its own changes into the list the server keeps when another tab or device
// changed that list first. Shared with the chrome's classic script through the prelude the server
// serves ahead of it (chromeClientPrelude in server.js), so this module exports functions only, and
// each may use only its arguments, browser globals and its sibling exports.

/**
 * The id that tells one queued note from another across tabs and devices, or "" for none.
 * @param {any} note
 */
export function queuedNoteId(note) {
  return note && typeof note._reviewSurfaceNoteId === "string" ? note._reviewSurfaceNoteId : "";
}

/**
 * A queued note as it may be kept: a plain object, its attachment refs cut to `{id, name}` (a name
 * of at most 200 characters). Null for anything that is not a note. The chrome cleans every note it
 * queues or restores with this, and the server every note it stores, so both sides hold the same
 * shape - the merge compares notes as JSON, and a note the two cleaned differently would look edited.
 * Nothing here makes a note safe to send: `/prompts` checks every note again.
 * @param {any} note
 */
export function cleanQueuedNote(note) {
  if (!note || typeof note !== "object" || Array.isArray(note)) return null;
  if (!("attachments" in note)) return note;
  const clean = { ...note };
  const refs = [];
  for (const ref of Array.isArray(clean.attachments) ? clean.attachments : []) {
    if (!ref || typeof ref !== "object" || Array.isArray(ref)) continue;
    if (typeof ref.id !== "string" || !ref.id) continue;
    const name = typeof ref.name === "string" ? ref.name.slice(0, 200) : "";
    refs.push(name ? { id: ref.id, name } : { id: ref.id });
  }
  if (refs.length) clean.attachments = refs;
  else delete clean.attachments;
  return clean;
}

/**
 * Whether two queued notes say the same thing: compared by content, whatever order their fields
 * were written in, since the same note can reach a device through different paths.
 * @param {any} a
 * @param {any} b
 */
export function sameQueuedNote(a, b) {
  /** @param {any} value @returns {any} */
  const sorted = (value) =>
    Array.isArray(value)
      ? value.map(sorted)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((field) => [field, sorted(value[field])]),
          )
        : value;
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}

/**
 * Merge three versions of a page's queued notes, matched by each note's `_reviewSurfaceNoteId`:
 * `base`, the list this tab and the server last agreed on; `local`, this tab's list now; `remote`,
 * the server's list now. The rule is that no one's writing is lost:
 * - a note added on either side is kept (a note added here goes after the note it followed here);
 * - a note removed on one side and untouched on the other is removed;
 * - a note edited on one side is kept even if the other side removed it;
 * - a note edited here wins over the server's copy;
 * - otherwise the server's copy wins.
 * The order is the server's, with this tab's additions placed among it.
 * @param {any[]} base
 * @param {any[]} local
 * @param {any[]} remote
 * @returns {any[]}
 */
export function mergeQueuedNotes(base, local, remote) {
  const idOf = queuedNoteId;
  const same = sameQueuedNote;
  const baseById = new Map(base.filter(idOf).map((note) => [idOf(note), note]));
  const localById = new Map(local.filter(idOf).map((note) => [idOf(note), note]));
  const remoteIds = new Set(remote.map(idOf).filter(Boolean));
  /** @param {any} note */
  const editedHere = (note) => {
    const was = baseById.get(idOf(note));
    return !was || !same(was, note);
  };
  const merged = [];
  for (const theirs of remote) {
    const id = idOf(theirs);
    const ours = id ? localById.get(id) : undefined;
    if (id && !ours && baseById.has(id) && same(baseById.get(id), theirs)) continue; // removed here, untouched there
    merged.push(ours && editedHere(ours) ? ours : theirs);
  }
  local.forEach((ours, index) => {
    const id = idOf(ours);
    if (id && remoteIds.has(id)) return; // already placed above
    if (id && !editedHere(ours)) return; // removed there, untouched here
    let at = merged.length;
    for (let before = index - 1; before >= 0; before -= 1) {
      const previous = idOf(local[before]);
      const found = previous ? merged.findIndex((note) => idOf(note) === previous) : -1;
      if (found !== -1) {
        at = found + 1;
        break;
      }
    }
    merged.splice(at, 0, ours);
  });
  return merged;
}
