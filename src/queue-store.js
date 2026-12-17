import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { queuedNoteId, sameQueuedNote } from "./queued-notes.js";

// The reader's queued, unsent notes, one JSON file per page under `<state-dir>/queues/`, so they
// outlive the browser tab that wrote them and show on every device that opens the page. Kept out
// of `state.json` on purpose, like whiteboard scenes: that file is rewritten whole on every store
// operation and rebuilt field by field when a page is reopened, and a host (Cadre) reads it on
// every fleet change, while these notes are the reader's own writing, change at typing speed and
// must survive a reopen untouched.
//
// Every write is atomic (temporary file, then rename) and runs under the session store's mutex,
// the same lock the attachment sweep takes, so a note's attachment reference and the sweep's
// reference snapshot can never interleave (AGENTS.md, Image attachments, D5).

const KEY_RE = /^[0-9a-f]{16}$/;
let temporaryFileId = 0;

export class QueueStore {
  /**
   * @param {string} stateDir
   * @param {<T>(fn: () => Promise<T>) => Promise<T>} runExclusive the session store's lock
   */
  constructor(stateDir, runExclusive) {
    this.dir = path.join(stateDir, "queues");
    this.runExclusive = runExclusive;
  }

  /** @param {string} key */
  #file(key) {
    if (!KEY_RE.test(String(key))) throw new Error(`invalid session key: ${key}`);
    return path.join(this.dir, `${key}.json`);
  }

  /**
   * The page's queued notes and the revision that counts accepted writes; an empty list at
   * revision 0 when nothing was ever stored.
   * @param {string} key
   * @returns {Promise<{ items: any[], revision: number }>}
   */
  async read(key) {
    try {
      const stored = JSON.parse(await readFile(this.#file(key), "utf8"));
      return {
        items: Array.isArray(stored.items) ? stored.items : [],
        revision: Number.isInteger(stored.revision) ? stored.revision : 0,
      };
    } catch (error) {
      if (/** @type {any} */ (error)?.code === "ENOENT") return { items: [], revision: 0 };
      throw error;
    }
  }

  /** @param {string} key @param {any[]} items @param {number} revision */
  async #write(key, items, revision) {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const file = this.#file(key);
    const temporary = `${file}.${process.pid}.${++temporaryFileId}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({ items, revision, updated_at: new Date().toISOString() }), {
        mode: 0o600,
      });
      await rename(temporary, file);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
  }

  /**
   * Replace the queued notes, if `baseRevision` is still the stored one. A stale write is refused
   * with the stored list, which the writer merges its change into before trying again, so two
   * devices never overwrite each other's notes.
   * @param {string} key
   * @param {any[]} items
   * @param {number} baseRevision
   * @returns {Promise<{ ok: true, revision: number } | { ok: false, items: any[], revision: number }>}
   */
  async put(key, items, baseRevision) {
    return this.runExclusive(async () => {
      const current = await this.read(key);
      if (baseRevision !== current.revision) return { ok: false, ...current };
      await this.#write(key, items, current.revision + 1);
      return { ok: true, revision: current.revision + 1 };
    });
  }

  /**
   * Drop the notes just sent, so no other device shows them again. A stored note is dropped only
   * when it still says what was sent: one edited on another device since keeps its edit, queued.
   * Returns the revision the stored list now has (unchanged when nothing was dropped).
   * @param {string} key
   * @param {any[]} sentNotes the queued notes as the sending tab held them
   * @returns {Promise<{ revision: number, changed: boolean }>}
   */
  async dropSent(key, sentNotes) {
    return this.runExclusive(async () => {
      const current = await this.read(key);
      const sent = new Map(sentNotes.map((note) => [queuedNoteId(note), note]));
      const items = current.items.filter((note) => {
        const copy = sent.get(queuedNoteId(note));
        return !(copy && queuedNoteId(note) && sameQueuedNote(copy, note));
      });
      if (items.length === current.items.length) return { revision: current.revision, changed: false };
      await this.#write(key, items, current.revision + 1);
      return { revision: current.revision + 1, changed: true };
    });
  }

  /**
   * `<key>/<attachment id>` for every attachment a queued note uses, so the sweep keeps it for as
   * long as the note waits. A pure read, like `SessionStore.referencedAttachmentIds`, which calls
   * it from inside the lock.
   * @returns {Promise<Set<string>>}
   */
  async attachmentRefs() {
    const refs = new Set();
    let names;
    try {
      names = await readdir(this.dir);
    } catch (error) {
      if (/** @type {any} */ (error)?.code === "ENOENT") return refs;
      throw error;
    }
    for (const name of names) {
      const key = name.endsWith(".json") ? name.slice(0, -5) : "";
      if (!KEY_RE.test(key)) continue;
      const { items } = await this.read(key).catch(() => ({ items: [] }));
      for (const note of items) {
        for (const ref of note?.attachments || []) if (ref?.id) refs.add(`${key}/${ref.id}`);
      }
    }
    return refs;
  }
}
