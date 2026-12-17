// The window geometry the server serves ahead of chrome-client.js (chromeClientPrelude in
// server.js), as globals of that classic script.
declare const clearOfBoxes: typeof import("./window-geometry.js").clearOfBoxes;
declare const freePlace: typeof import("./window-geometry.js").freePlace;
declare const stepOutOffset: typeof import("./window-geometry.js").stepOutOffset;
// The queued notes' shared rules, served the same way (src/queued-notes.js).
declare const queuedNoteId: typeof import("./queued-notes.js").queuedNoteId;
declare const cleanQueuedNote: typeof import("./queued-notes.js").cleanQueuedNote;
declare const mergeQueuedNotes: typeof import("./queued-notes.js").mergeQueuedNotes;
declare const sameQueuedNote: typeof import("./queued-notes.js").sameQueuedNote;
