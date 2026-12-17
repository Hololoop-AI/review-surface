# review-surface

An artifact-first review surface for AI agents. Instead of reading an agent's
work as chat scroll or PR comments, the agent writes a rich, self-contained
HTML artifact — reports, diagrams, decision cards — and you review it in
place: annotate any element, edit whiteboards, answer structured decision
inputs. Your feedback flows back to the agent as consumable events.

Local-only by design: no telemetry, no remote publishing, artifacts served
from your own machine (see SECURITY-NOTES.md).

## Install (GitHub, no registry)

```
npm install -g github:Hololoop-AI/review-surface
review-surface path/to/artifact.html
```

`dist/` ships in the repo, so installs need no build toolchain. If your npm
config sets `install-links=false`, add `--install-links` so npm copies the
package instead of symlinking a temporary clone.

## Provenance

Imported from [lavish-axi](https://github.com/kunchenguid/lavish-axi) by
Kun Chen (MIT) at 0.1.56 and diverging deliberately — this project is being
rebuilt around a different end state: the primary interface between a driver
and a fleet of pipeline agents, with feedback as events on a shared board.
Upstream's license and notices are preserved (LICENSE, THIRD-PARTY-NOTICES.md).

Working name — expect a rename.

## Theme

A host app can restyle the page controls and the annotation card by writing
`theme.css` in the state directory (`REVIEW_SURFACE_STATE_DIR`, default
`~/.review-surface`). It is read on every page load, so no restart is needed,
and it should override custom properties under `:root, :host` (the chrome's
are the token block at the top of `src/chrome.css`). With no file, the
built-in look is used; an unreadable file is reported on stderr and the
built-in look is served.

The tab icon follows the theme too: when `theme.css` is present and the
artifact sets no icon of its own, the page draws the Hololoop mark in the
theme's `--accent` and redraws it when the theme changes. With no `theme.css`,
the built-in amber icon stays.

## Framing hosts

A host app that frames a review page (allowed by `--frame-ancestor`) and owns
notifications can put its bell in the page's bar, in the slot the page's own
bell used to have. It is a `postMessage` handshake, and nothing changes unless
the host answers:

- The page posts `{type: "review-surface:barHello"}` to `window.parent` when
  it loads.
- The host answers `{type: "review-surface-host:carryBell"}`, and the page
  shows the bell button before the pen. A `bellState` sent before this is
  ignored.
- The host sends `{type: "review-surface-host:bellState", count, problem,
open, label}` whenever its bell changes: `count` is the unread count (an
  integer, 0 for none), `problem` and `open` are booleans (a failed run; the
  host's panel is open), and `label` is the button's accessible name, which
  defaults to "Notifications". `problem` colours the bell only while `count`
  is above 0.
- A click on the bell posts `{type: "review-surface:bellClick", rect}`, the
  button's box (`top`, `right`, `bottom`, `left`) in the page's coordinates,
  so the host can open its own panel under it. Escape in the page while the
  panel is open posts `{type: "review-surface:bellClose"}`.

The page hears only the window that frames it and stores none of it; the panel
and what it lists stay the host's. A page opened on its own, a thread window
and a host that never answers show no bell.

The page learns the host's origin from the first `review-surface-host:`
message the host sends; from then on it hears only that origin, and an opaque
`null` origin is never heard.

A host can also offer a report mode, for a "report a bug" or anything like it.
The page keeps none of the wording; all of it comes from the host:

- The host sends `{type: "review-surface-host:carryReport", label, color,
question, choices, send, picture, hint}`. `label` names the toggle and heads the
  box ("Report a bug"); `color` is a `#rgb` or `#rrggbb` accent; `question`
  is an optional line above the choices ("What should happen?"; empty for none); `choices` is 2 to 4
  `{id, label, says}` (an `id` of at most 32 characters; `says` is shown under
  the row once that choice is picked); `send` labels the send button; and
  `picture: true` says the host will attach a picture of the page itself, so
  the box offers "Include a picture of the page", ticked. `hint` (optional, at
  most 140 characters) is the one line of instruction the page shows while
  report mode is on; without it the page says "Report mode: select an element
  on the page to describe the problem. Press Esc or the bug button to exit." A
  message that does not fit this is ignored; long strings are cut short.
  Sending it again updates the wording.
- The page then shows a toggle with a bug drawing before the host's bell (or
  the pen, without one). While it is pressed, a slim strip under the bar, in
  the host's colour, carries the hint; annotating is on and outlines in the
  host's colour, and a click on an element opens a report box where a note box
  would open: what is wrong, the choices as one segmented switch, and Cancel
  and the send button, enabled once there are words and a choice
  (Ctrl/⌘+Enter sends too). Escape or Cancel closes the box and drops what was
  in it; Escape with no box open ends report mode, as pressing the toggle again
  does, which puts annotating back as it was; the pen ends report mode and
  annotates. Nothing in report mode is queued for the agent, and it adds no
  note markers. The box uses the host's colour and neutral greys only, never
  the page theme's accent.
- Send posts `{type: "review-surface:report", id, choice, text, picture,
element: {selector, tag, text, heading}, page: {key, file, title}}` to the
  host, at its origin. `element.text` is the element's text (up to 200
  characters) and `element.heading` the heading it sits under (up to 120).
- The host answers `{type: "review-surface-host:reportDone", id, ok, notice,
href, linkLabel}`. With `ok: true` the box shows `notice`, a link labelled
  `linkLabel` when `href` is an http(s) address or a path on the host (it
  opens in the top window) as the main button, and a plain Close. It closes
  itself after 8 seconds, shown by a thin bar shrinking along its foot, and
  report mode stays on; while the pointer is over the box or focus is in it,
  the count pauses and the bar is hidden, and both carry on from where they
  were once pointer and focus have left. With `ok: false` it
  shows `notice` as an error, keeps the words to send again, and stays open. With no answer in 15 seconds it
  says "No answer came back; it may not have been sent. Your words are kept."
  Sending the same words again then reuses the report's `id`, so a host that
  did get the first one can tell it is the same report.
- A report's fields (its text, `element` and `page`, title included) are
  written by the page, so treat them as untrusted input. Take `review-surface:report` only when
  `event.source` is the frame you embedded (the chrome page): the artifact
  inside it is a page of its own and must not be able to post a report
  straight to the host.

A host can also tell the page how much of it shows. Inside an iframe on iOS an
on-screen keyboard shrinks only the top window's visual viewport, and focusing
a text field pans that window, so the page never learns the keyboard is open
or that its own top has scrolled out of sight, and its note boxes, chat window
and footer menus end up under the keyboard. The host sends `{type:
"review-surface-host:viewport", top, bottom}` whenever that changes (on its
`visualViewport` `resize` and `scroll`): `top` and `bottom` are the highest and
lowest visible y in the page's own CSS pixels, 0 being the top of the page's
window (for an iframe at `frameTop` in the host's viewport,
`visualViewport.offsetTop - frameTop` and `visualViewport.offsetTop +
visualViewport.height - frameTop`). The page then treats the larger of `top`
and its own visual viewport's top, and the smaller of `bottom` and its own
visual viewport's bottom, as the edges of what shows: the footer, its menus
and the chat window ride above the bottom, and note and report boxes stay
between the two, never taller than the space between them. `top` is optional
(absent means 0); a message whose `bottom` is not a positive number, or whose
`top` is negative, not a number, or not above `bottom`, is ignored, except
that a `bottom` of 0 takes the host's word back. A host that sends nothing
changes nothing. Like the others, it is heard only from the framing window, at
the origin of the first `review-surface-host:` message it sent (an opaque
`null` origin is never heard).

The host's `top` and `bottom` count only while a text field is being typed in:
a note or report box's field in the artifact, or one of the page's own (the
This session chat, a new thread's text, a queued note's editor, a thread window's
compose box). The moment none
has focus, the page goes back to its own visual viewport at once (the footer
drops back to the bottom without waiting for the host's next report, which can
come late after a keyboard closes), and later reports change nothing until a
field takes focus again; the latest one is kept and applies from that moment.

The page passes what shows on to the artifact as `{type:
"review-surface:visibleArea", top, bottom}` in the artifact's own coordinates
(`top` is never below 0). Because a phone keyboard animates in after its field
is focused, and iOS may report the viewport before it has finished, the page
measures again about 150, 400 and 800 ms after a note or report box opens or
its text field takes focus. On a phone (narrower than 640px) a box stands
under the element it is about, kept inside what shows; when that element is as
tall as what shows, the box opens by the tap instead.

The report box is drawn inside the page's `.review-surface-annotation-root`
element, with the note boxes, so a host taking its own picture of the page can
leave it out by skipping that element. A page opened on its own and a thread
window offer no report mode.

A host can also take items out of the page's ⋮ menu. `REVIEW_SURFACE_MENU_HIDE`
and `REVIEW_SURFACE_MENU_DISABLE` are comma-separated lists of `publish-link`,
`send-page-and-end` and `end-session`; unknown names are logged and ignored.
A hidden item is not drawn. A disabled item stays in the menu, greyed, with
the tooltip "This feature is under revision", and does nothing when chosen.
`send-page-and-end` also covers the conversation panel's Send & End button,
and with `end-session` hidden or disabled a page's own end-session request is
ignored too.

## Queued notes

Notes you queue on a page and have not sent yet are kept by the page server,
in one file per page under `<state-dir>/queues/` (`~/.review-surface/queues/`
by default). They survive closing the tab, clearing the browser's cache, a
long break and a server restart, and every browser or device that opens the
page shows the same queue: a change on one shows on the others' open pages
within a second. Two devices changing the queue at once never overwrite each
other: notes added on either side are kept, and a note you edit on one device
stays even if another device sends or removes it meanwhile, so an edited note
can reach the agent twice. A note leaves the store when it is sent or removed.
A page keeps at most 200 queued notes (256 KB). Attached files stay on disk
for as long as a queued note uses them.

## Images

An image drawn larger than about 200px shows an expand button in its top-right
corner when you point at it. The button opens the image full size over the
page; Esc or a click closes it. A click on the image itself still annotates it.

A link to an image file (a path ending in `.png`, `.jpg`, `.jpeg`, `.gif`,
`.webp`, `.avif` or `.svg`, in any case) opens the image in the same full-size
view instead of replacing the page with the bare image. A click with a
modifier key, a link with a `target` or `download`, and a click held by a note
box with words in it keep their usual behaviour.
