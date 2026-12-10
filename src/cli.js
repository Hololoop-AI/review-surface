import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { access, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { AxiError, installSessionStartHooks, RESERVED_COMMANDS, runAxiCli } from "axi-sdk-js";

import { createDesignOutput, DESIGN_PRIORITY_RULE, DESIGN_SYSTEM_HINT } from "./design-reference.js";
import {
  buildSelfContainedHtml,
  exportFileName,
  exportWarningSummaries,
  splitExportWarnings,
} from "./export-bundle.js";
import { publishToHtmlApp } from "./html-app.js";
import {
  clientHost,
  defaultPort,
  ensureStateDir,
  hostForUrl,
  serverLogFile,
  stateDir as stateDirectory,
  stateFile,
} from "./paths.js";
import {
  computeVsCodePluginLocationsUpdate,
  linkCursorLocalPlugin,
  readPluginManifest,
  resolveCursorLocalPluginsDir,
  resolvePluginRoot,
  resolveVsCodeSettingsFile,
  spawnPluginClientSync,
  writeTextFileAtomically,
} from "./plugin.js";
import { findPlaybook, listPlaybooks, playbookIds, PLAYBOOK_ROUTER_HELP } from "./playbooks.js";
import { analyzeSelfPaint, SELF_PAINT_WARNING } from "./self-paint.js";
import { parseFrameAncestorOrigin, resolveDesignAssetPath, serve } from "./server.js";
import { eventLogFile } from "./event-log.js";
import {
  canonicalPageRef,
  LINK_TYPES,
  linksFile,
  loadPageGraphInputs,
  loadSearchSources,
  parsePageQuery,
  queryPages,
  SEARCH_KINDS,
  searchEverything,
} from "./page-graph.js";
import { canonicalFile, sessionKey, SessionStore } from "./session-store.js";
import { initDefaultTelemetry } from "./telemetry.js";

const COMMANDS = new Set([
  "open",
  "poll",
  "journal",
  "link",
  "message",
  "pages",
  "search",
  "end",
  "stop",
  "server",
  "playbook",
  "design",
  "setup",
  "export",
  "share",
]);
// SDK-reserved built-ins (e.g. `update`) must reach runAxiCli untouched; otherwise
// the bare-arg normalization below would rewrite them into the hidden `open` command.
const RESERVED = new Set(RESERVED_COMMANDS);
const DESCRIPTION =
  "Review Surface helps agents turn rich HTML artifacts into collaborative human review surfaces. Whenever you are about to give user a complex response that will be easier to understand via a rich / interactive page, consider using Review Surface. " +
  "First generate an interactive HTML artifact according to user request, then run `review-surface <html-file>` so the user can visually review it, annotate elements or selected text, queue prompts, and send feedback back through `review-surface poll`.";
export const POLL_WAKE_PATH_RULES = Object.freeze([
  "Keep the poll in the foreground by default and let it return the feedback directly to the agent.",
  "A background poll is allowed only through a harness-native tracked background-job facility whose completion result is guaranteed to resume or notify the same agent.",
  "Never use `nohup`, shell `&`, `disown`, redirected fire-and-forget processes, or a detached terminal without an explicit verified callback merely to keep polling alive.",
  "If the harness has no completion-aware background facility, use the foreground poll or first wire a verified wake callback into the surrounding supervisor.",
  "Do not tell the user the artifact is being monitored until that wake path is live.",
  "If the poll gets killed or times out before feedback arrives, re-run it - feedback remains queued until delivery. Poll delivery consumes the response, so read it completely.",
]);
export const POLL_SEND_AND_END_RULE =
  "`Send & End` ends the session. Its final feedback is still delivered once. After that response, polling stops, and the agent must not reopen the session uninvited.";
const CODEX_POLL_WAKE_PATH_GUIDANCE =
  "Codex detected: completed background tasks may not resume Codex automatically, so keep the poll attached to the active turn.";
// Inlined at build time from package.json; falls back to reading package.json so source-run tests work.
export const VERSION =
  process.env.REVIEW_SURFACE_BUILD_VERSION ||
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

export function detectInvokingAgent(env = process.env) {
  return ["CODEX_SANDBOX", "CODEX_THREAD_ID"].some((key) => Object.hasOwn(env, key)) ? "codex" : "generic";
}

export function shouldNarratePollWaitTicks({ isTTY }) {
  return Boolean(isTTY);
}

export function pollExecutionGuidance({ agent = "generic" } = {}) {
  const sharedGuidance = POLL_WAKE_PATH_RULES.join(" ");
  const agentGuidance = agent === "codex" ? ` ${CODEX_POLL_WAKE_PATH_GUIDANCE}` : "";
  return `${sharedGuidance}${agentGuidance}`;
}

// Mirrors the SDK's own version-flag detection so the fast path below prints exactly
// what `runAxiCli` would have printed, for exactly the same argv shapes.
export function isVersionOnlyArgv(argv) {
  return argv.length === 1 && (argv[0] === "--version" || argv[0] === "-v" || argv[0] === "-V");
}

export async function run(argv) {
  // `--version` sits on the agent-startup hot path (harnesses probe every tool's version
  // at session start), so it must never pay for state-dir creation or the telemetry
  // request drain in the `finally` below - that drain alone costs up to a full second.
  if (isVersionOnlyArgv(argv)) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  await ensureStateDir();
  const normalizedArgv = normalizeArgv(argv);
  const agent = detectInvokingAgent(process.env);
  const isTopLevelHelp = argv.length === 1 && argv[0] === "--help";
  const command = telemetryCommandName(argv);
  const telemetry = initDefaultTelemetry({
    app: "review-surface",
    version: VERSION,
    platform: process.platform,
    arch: process.arch,
  });
  telemetry.pageview(`/${command}`, { command });
  try {
    await runAxiCli({
      description: DESCRIPTION,
      version: VERSION,
      argv: isTopLevelHelp ? [] : normalizedArgv,
      topLevelHelp: createTopLevelHelp({ agent }),
      home: async () =>
        createHomeOutput({
          bin: process.argv[1] || "review-surface",
          sessions: isTopLevelHelp ? [] : await visibleSessions(),
          includeSessions: !isTopLevelHelp,
          agent,
        }),
      commands: {
        open: openCommand,
        poll: pollCommand,
        journal: journalCommand,
        link: linkCommand,
        message: messageCommand,
        pages: pagesCommand,
        search: searchCommand,
        end: endCommand,
        stop: stopCommand,
        playbook: playbookCommand,
        design: designCommand,
        setup: setupCommand,
        server: serverCommand,
        export: exportCommand,
        share: shareCommand,
      },
      getCommandHelp: (command) => getCommandHelp(command, { agent }),
    });
    telemetry.track("command", { command, status: "success" });
  } catch (error) {
    telemetry.track("command", { command, status: "error" });
    throw error;
  } finally {
    await telemetry.close(1_000);
  }
}

export function collapseHomeDirectory(file, home) {
  const normalizedFile = file.replaceAll("\\", "/");
  const normalizedHome = home.replaceAll("\\", "/");

  if (normalizedFile === normalizedHome) {
    return "~";
  }
  if (normalizedFile.startsWith(`${normalizedHome}/`)) {
    return `~/${normalizedFile.slice(normalizedHome.length + 1)}`;
  }
  return file;
}

export function normalizeArgv(argv) {
  const first = argv[0];
  if (!first || COMMANDS.has(first) || RESERVED.has(first)) {
    return argv;
  }
  if (first.startsWith("-")) {
    return argv.some((arg) => isHtmlPath(arg)) ? ["open", ...argv] : argv;
  }
  return ["open", ...argv];
}

export function telemetryCommandName(argv) {
  const normalized = normalizeArgv(argv);
  return normalized[0] && !normalized[0].startsWith("-") ? normalized[0] : "home";
}

export function createHomeOutput({ bin, sessions, includeSessions = true, agent = "generic" }) {
  return {
    bin: collapseHomeDirectory(bin, os.homedir()),
    description: DESCRIPTION,
    ...(includeSessions
      ? {
          sessions: sessions.map((session) => ({
            file: session.file,
            status: session.status,
            url: session.url,
            pending_prompts: session.pending_prompts || 0,
          })),
        }
      : {}),
    visual_guidance: [
      "Use visual hierarchy to make the most important decisions, risks, tradeoffs, and next actions obvious at a glance",
      "Use visual structure such as sections, cards, tables, diagrams, annotated snippets, and side-by-side comparisons instead of long prose",
      "Choose typography, spacing, color, and layout deliberately so the artifact has a clear point of view",
      "Prevent horizontal overflow at every nesting level: nested grid/flex children also need minmax(0, 1fr) tracks and min-width: 0, especially when badges, labels, or status text use wide pixel or monospace fonts; wrap, truncate, or contain long unbreakable text deliberately",
      "When the artifact would describe existing or current UI or state, show it instead: capture screenshots of the real pages (run the app read-only if needed) and embed them, rather than explaining the current look in prose; reserve prose for what cannot be shown such as rationale, trade-offs, and open questions",
    ],
    playbooks: listPlaybooks(),
    help: [
      "Run `review-surface <html-file>` to open or resume a Review Surface session. If the user explicitly ended the session from the browser, this refuses to reopen it and explains why instead of reopening uninvited - pass `--reopen` only when the user asks for further review or something important needs their visual attention",
      "Unless the user specifies another location, create HTML artifacts in the current working directory under `.review-surface/`",
      "Review Surface serves the html file through a local express.js server. If your html needs to reference other filesystem assets such as images, CSS, fonts, and local scripts, copy them into the same directory as the HTML file, then reference them with relative paths from that directory. Never prepend `/` to those asset paths - root paths won't work",
      `Run \`review-surface poll <html-file>\` to wait for user feedback. It long-polls and stays silent until the user sends feedback or ends the session, so leave it running - never kill it. Detected layout issues never return this poll: the browser files them in the user's Layout issues inbox in the Review Surface top bar, and they arrive as an ordinary tag "layout-warnings" prompt only when the user selects them and queues the fixes. Never edit the artifact to chase a layout issue the user has not queued. The only exception is a fatal artifact_failures response, which means the review surface itself could not be used. ${pollExecutionGuidance({ agent })} ${POLL_SEND_AND_END_RULE}`,
      'Rendered Mermaid diagrams in `.mermaid` containers become embedded, editable Excalidraw whiteboards in the browser (click a diagram to unlock editing; a Fullscreen action opens it over the whole viewport) - flowchart, sequence, class, ER, and state diagrams convert to editable shapes; other types embed as an image to draw on. Scenes autosave locally; an unmodified autosave silently re-converts when a reload changes the Mermaid source. If the reviewer edited the scene, they choose to re-convert and discard saved edits or keep editing the saved scene. Standalone and exported copies still render plain Mermaid. Queue feedback adds a prompt to the Conversation panel; when the user sends it, poll returns a tag "whiteboard" prompt carrying a bounded edit summary plus local scenePath (.excalidraw JSON) and previewPath (PNG) files - read the summary first, open the files only when needed, then apply the edits by updating the Mermaid source in the artifact (never try to write the scene back)',
      "Run `review-surface end <html-file>` to end a session as the agent - ending it this way still allows a plain reopen later. When the user ends it from the browser instead, a later `review-surface <html-file>` refuses to reopen it without `--reopen`",
      "Run `review-surface export <html-file> [--out <path>]` to write a portable copy of the artifact - one HTML file with its LOCAL assets inlined - so it opens with no Review Surface server and no sibling files. Remote CDN/font references are left as links, so it needs network to render those. Users can also export from the browser chrome's overflow menu",
      "Remote sharing is disabled in this build: artifacts never leave the machine via third-party hosts. Use `review-surface export <html-file>` for a portable single-file copy you can send over channels you control.",
      "Run `review-surface stop` to shut down the background server. Once started it stays up across every review page, so it never needs restarting between sessions",
      `Run \`review-surface playbook <playbook_id>\` for focused artifact guidance. ${PLAYBOOK_ROUTER_HELP}`,
      DESIGN_SYSTEM_HINT,
      "Use review-surface when the user asks for a visual artifact, HTML explainer, interactive prototype, review surface, product or technical plan, comparison, report, or browser-based feedback loop",
    ],
  };
}

export function createPlaybookOutput(args) {
  const id = args[0];
  if (!id) {
    return {
      playbooks: listPlaybooks(),
      help: ["Run `review-surface playbook <playbook_id>` for focused artifact guidance", PLAYBOOK_ROUTER_HELP],
    };
  }

  const playbook = findPlaybook(id);
  if (!playbook) {
    throw new AxiError(`Unknown playbook: ${id}`, "VALIDATION_ERROR", [
      `Run \`review-surface playbook\` to list known IDs: ${playbookIds().join(", ")}`,
    ]);
  }

  return { playbook };
}

export function createOpenOutput({ file, url, status, agent = "generic", selfPaintWarning = undefined }) {
  const selfPaintPrefix = selfPaintWarning
    ? `First fix the unpainted page surface flagged in self_paint_warning and save - Review Surface live-reloads the artifact automatically, so you do not need to re-run \`review-surface ${file}\`. `
    : "";
  return {
    session: { file, url, status },
    ...(selfPaintWarning ? { self_paint_warning: selfPaintWarning } : {}),
    next_step: `${selfPaintPrefix}Do not respond to the user just yet. Now you must run \`review-surface poll ${file}\`. This command long-polls until the user sends feedback or ends the session, and it stays silent the whole time - that is normal, never kill it. Layout issues the browser detects do not return this poll; they wait in the user's Layout issues inbox until the user queues them, then arrive as an ordinary tag "layout-warnings" prompt. Do not pass --timeout-ms during normal agent use. ${pollExecutionGuidance({ agent })} After applying feedback, run \`review-surface poll ${file} --agent-reply "<message for the user>"\` without --timeout-ms to show your response in Review Surface and wait for more feedback. If the user ends the session, stop polling and do not reopen it by re-running \`review-surface ${file}\` unless the user asks for further review or something genuinely important needs their visual attention - deliver routine updates directly in this conversation instead. When reopening is warranted, run \`review-surface ${file} --reopen\`.`,
  };
}

// Shown when a plain `review-surface <file>` targets a session the user explicitly ended from the
// browser. Reviving it silently would reopen a browser window the human deliberately closed, so
// this refuses and requires the explicit --reopen opt-in instead of erroring - the session
// staying closed is the correct, idempotent outcome unless the agent has a real reason to reopen.
export function createUserEndedOpenOutput({ file, url }) {
  return {
    session: { file, url, status: "user-ended" },
    next_step: `The user explicitly ended this Review Surface session from the browser, so \`review-surface ${file}\` did not reopen it. Do not reopen unless the user asks for further review or something genuinely important needs their visual attention - deliver routine updates directly in this conversation instead. When reopening is warranted, run \`review-surface ${file} --reopen\`.`,
  };
}

async function openCommand(args) {
  const file = firstPositionalArg(args, ["--frame-ancestor", "--supersedes"]);
  if (!file) {
    throw new AxiError("HTML file path is required", "VALIDATION_ERROR", ["Run `review-surface <html-file>`"]);
  }
  await assertHtmlFile(file);
  const supersedesFlag = flagValue(args, "--supersedes");
  const absolute = await canonicalFile(file);
  const selfPaintWarning = await selfPaintWarningForFile(absolute);
  const noGate = args.includes("--no-gate");
  const reopen = args.includes("--reopen");
  const frameAncestor = resolveFrameAncestorFlag(flagValue(args, "--frame-ancestor"));
  const baseUrl = await ensureServer({
    forceRestart: shouldForceRestartForLocalBuild(process.argv[1] || ""),
    reloadKey: sessionKey(absolute),
    frameAncestor,
  });
  const response = await postJson(`${baseUrl}/api/sessions`, {
    file: absolute,
    noGate,
    reopen,
    ...(supersedesFlag ? { supersedes: await canonicalPageRef(supersedesFlag) } : {}),
  });
  if (response.status === "user-ended") {
    return createUserEndedOpenOutput({ file: absolute, url: response.url });
  }
  if (shouldOpenBrowser(args, process.env)) {
    try {
      const open = (await import("open")).default;
      await open(response.url);
    } catch {
      response.status = "ready";
    }
  }
  const output = createOpenOutput({
    file: absolute,
    url: response.url,
    status: response.status || "opened",
    agent: detectInvokingAgent(process.env),
    selfPaintWarning,
  });
  return response.link ? { ...output, link: response.link } : output;
}

// A read failure here must not break the open - the server reports unreadable artifacts
// through its own fatal path, and the self-paint check always fails open.
async function selfPaintWarningForFile(absolute) {
  try {
    return analyzeSelfPaint(await readFile(absolute, "utf8")).painted ? undefined : SELF_PAINT_WARNING;
  } catch {
    return undefined;
  }
}

// `--frame-ancestor` is validated here so a bad origin fails on the command the user typed,
// with the CLI's error shape, instead of surfacing as a server that refused to start.
export function resolveFrameAncestorFlag(value) {
  if (value === null || value === undefined) return "";
  const origin = parseFrameAncestorOrigin(value);
  if (!origin) {
    throw new AxiError(`Invalid --frame-ancestor origin: ${value}`, "VALIDATION_ERROR", [
      "Pass a single http/https origin with an optional port, e.g. `--frame-ancestor http://127.0.0.1:7481`",
    ]);
  }
  return origin;
}

export function shouldOpenBrowser(args, env) {
  return !args.includes("--no-open") && env.REVIEW_SURFACE_NO_OPEN !== "1";
}

async function journalCommand(args) {
  const file = firstPositionalArg(args, ["--limit"]);
  if (!file) {
    throw new AxiError("HTML file path is required", "VALIDATION_ERROR", ["Run `review-surface journal <html-file>`"]);
  }
  const absolute = await canonicalFile(file);
  const limitFlag = flagValue(args, "--limit");
  const limit = limitFlag ? Number(limitFlag) : undefined;
  if (limitFlag && (!Number.isFinite(limit) || limit < 0)) {
    throw new AxiError("--limit must be a non-negative number", "VALIDATION_ERROR", [
      "Run `review-surface journal <html-file> --limit 5`",
    ]);
  }
  const store = new SessionStore(stateFile());
  const batches = await store.readFeedbackJournal(sessionKey(absolute), { limit });
  // Raw JSON on stdout like poll's --json path: machine consumers recover lost
  // deliveries from this output, so it must stay parseable as-is.
  process.stdout.write(`${JSON.stringify({ file: absolute, batches })}\n`);
  return "";
}

// The one write path for typed links. It goes through the server so the rules run under one
// lock and every recorded link lands on the event stream.
async function linkCommand(args) {
  const [type, from, to] = positionalArgs(args);
  if (!type || !from || !to) {
    throw new AxiError("A link type and two pages are required", "VALIDATION_ERROR", [
      `Run \`review-surface link <${LINK_TYPES.join("|")}> <page> <page>\``,
    ]);
  }
  const baseUrl = await ensureServer();
  let response;
  try {
    response = await fetch(`${baseUrl}/api/links`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type, from: await canonicalPageRef(from), to: await canonicalPageRef(to) }),
    });
  } catch {
    throw serverConnectionError();
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = response.status === 404 ? "NOT_FOUND" : "VALIDATION_ERROR";
    throw new AxiError(body.error || `Review Surface request failed: ${response.status}`, code, [
      "Run `review-surface pages --replaced any` to see every page and its links",
    ]);
  }
  return pageGraphOutput(args, body);
}

// An agent's quick message to the reader: a chat line in a thread on a page, not a page of its
// own. `--thread` adds to a thread it already started; the answer comes back through an ordinary
// `review-surface poll <thread file>`.
async function messageCommand(args) {
  const valueFlags = ["--title", "--thread"];
  const positional = positionalArgs(args, valueFlags);
  const thread = flagValue(args, "--thread");
  const [page, text] = thread ? [null, positional[0]] : positional;
  if (!text || (!thread && !page)) {
    throw new AxiError("A page and a message are required", "VALIDATION_ERROR", [
      'Run `review-surface message <page> "question" [--title <t>]`',
      'or `review-surface message --thread <thread> "more"`',
    ]);
  }
  const baseUrl = await ensureServer();
  let response;
  try {
    response = await fetch(`${baseUrl}/api/conversations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        thread
          ? { thread: await canonicalPageRef(thread), text }
          : { page: await canonicalPageRef(page), title: flagValue(args, "--title") || "", text },
      ),
    });
  } catch {
    throw serverConnectionError();
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AxiError(body.error || `Review Surface request failed: ${response.status}`, "VALIDATION_ERROR", [
      "Run `review-surface pages` to see the pages a message can go to",
    ]);
  }
  return pageGraphOutput(args, {
    thread: body,
    next_step: `The reader sees this in the threads footer of the page. Their answer arrives through \`review-surface poll ${body.file}\`; add to the thread with \`review-surface message --thread ${body.key} "..."\`.`,
  });
}

// TOON by default like every other command; `--json` prints raw JSON for machine consumers.
function pageGraphOutput(args, value) {
  if (!args.includes("--json")) return value;
  process.stdout.write(`${JSON.stringify(value)}\n`);
  return "";
}

// Read-only, straight from the state directory, like `journal`: no server needed.
async function pagesCommand(args) {
  let options;
  try {
    options = parsePageQuery({
      under: flagValue(args, "--under") || undefined,
      depth: flagValue(args, "--depth") ?? undefined,
      state: flagValue(args, "--state") || undefined,
      text: flagValue(args, "--text") || undefined,
      replaced: flagValue(args, "--replaced") || undefined,
    });
  } catch (error) {
    throw new AxiError(error.message, "VALIDATION_ERROR", ["Run `review-surface pages --help`"]);
  }
  if (options.under) options.under = await canonicalPageRef(options.under);
  const inputs = await pageGraphInputsFromDisk();
  let pages;
  try {
    pages = queryPages(inputs, options);
  } catch (error) {
    throw new AxiError(error.message, error.code === "NOT_FOUND" ? "NOT_FOUND" : "VALIDATION_ERROR");
  }
  return pageGraphOutput(args, { pages });
}

async function searchCommand(args) {
  const text = positionalArgs(args, ["--kind"])[0] || "";
  const kindFlag = flagValue(args, "--kind");
  const kinds = kindFlag ? kindFlag.split(",").map((kind) => kind.trim()) : undefined;
  const unknown = (kinds || []).filter((kind) => !SEARCH_KINDS.includes(kind));
  if (unknown.length > 0) {
    throw new AxiError(`Unknown kind ${unknown.join(", ")}`, "VALIDATION_ERROR", [
      `Use --kind with ${SEARCH_KINDS.join(", ")}`,
    ]);
  }
  const sources = await loadSearchSources(await pageGraphInputsFromDisk());
  return pageGraphOutput(args, { hits: searchEverything(sources, text, { kinds }) });
}

function pageGraphInputsFromDisk() {
  const file = stateFile();
  return loadPageGraphInputs({
    store: new SessionStore(file),
    linksPath: linksFile(file),
    eventsPath: eventLogFile(file),
  });
}

async function pollCommand(args) {
  const file = firstPositionalArg(args, ["--agent-reply", "--timeout-ms"]);
  const jsonOutput = args.includes("--json");
  if (!file) {
    throw new AxiError("HTML file path is required", "VALIDATION_ERROR", ["Run `review-surface poll <html-file>`"]);
  }
  const absolute = await canonicalFile(file);
  const baseUrl = await ensureServer();
  const agentReply = flagValue(args, "--agent-reply");
  if (agentReply) {
    await postJson(`${baseUrl}/api/${sessionKey(absolute)}/agent-reply`, { text: agentReply });
  }
  const timeoutMs = flagValue(args, "--timeout-ms");
  const timeoutQuery = timeoutMs ? `&timeoutMs=${encodeURIComponent(timeoutMs)}` : "";
  // The indefinite poll looks hung from the agent's side (stdout stays empty until the user
  // acts), so narrate the wait on stderr and leave re-run guidance behind if the agent's
  // harness kills the process anyway. stderr keeps the stdout JSON contract intact.
  // The one-shot banner is that "not hung" signal and stays unconditional; only the recurring
  // ticks - one line per minute, unbounded - are gated on an interactive stderr so piped,
  // merged agent captures do not accumulate them.
  const onPollSignal = (signal) => {
    process.stderr.write(`\n${pollInterruptedText(absolute)}\n`);
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  if (!timeoutMs) {
    // Register before the banner write below: a harness that kills the poll as soon as the
    // banner appears can deliver the signal before the next statement runs, and without a
    // handler the default disposition exits silently with no re-run guidance.
    process.on("SIGINT", onPollSignal);
    process.on("SIGTERM", onPollSignal);
  }
  const waitReporter = timeoutMs
    ? null
    : startPollWaitReporter({
        file: absolute,
        narrateTicks: shouldNarratePollWaitTicks({ isTTY: process.stderr.isTTY }),
      });
  try {
    const response = await fetchJson(`${baseUrl}/api/poll?file=${encodeURIComponent(absolute)}${timeoutQuery}`, {
      retries: 3,
      retryDelayMs: 500,
    });
    // Machine consumers (pipeline daemons) parse feedback programmatically;
    // TOON's minimal quoting makes that fragile, JSON does not.
    if (jsonOutput) {
      process.stdout.write(`${JSON.stringify({ file: absolute, ...response })}\n`);
      return;
    }
    return createPollOutput({ file: absolute, response, agent: detectInvokingAgent(process.env) });
  } finally {
    waitReporter?.stop();
    if (!timeoutMs) {
      process.off("SIGINT", onPollSignal);
      process.off("SIGTERM", onPollSignal);
    }
  }
}

export function pollWaitBannerText(file) {
  return (
    `[review-surface] Long-polling for user feedback on ${file}. This stays silent until the user sends feedback or ends the session - leave it running. ` +
    `Detected layout issues do NOT return this poll: they wait in the user's Layout issues inbox until the user queues them as ordinary feedback. ` +
    `If it gets killed or times out before feedback arrives, re-run \`review-surface poll ${file}\` - feedback remains queued until delivery. Poll delivery consumes the response, so read it completely.`
  );
}

export function pollWaitTickText(elapsedMs) {
  const minutes = Math.round(elapsedMs / 60_000);
  return `[review-surface] Still waiting for user feedback (${minutes}m). Leave this running until the user sends feedback or ends the session.`;
}

export function pollInterruptedText(file) {
  return (
    `[review-surface] Poll interrupted before user feedback arrived. The user may still be reviewing - ` +
    `re-run \`review-surface poll ${file}\` to keep waiting; feedback remains queued until delivery. Poll delivery consumes the response, so read it completely.`
  );
}

export function startPollWaitReporter({
  file,
  write = (line) => {
    process.stderr.write(line);
  },
  intervalMs = 60_000,
  narrateTicks = true,
}) {
  write(`${pollWaitBannerText(file)}\n`);
  if (!narrateTicks) return { stop: () => {} };
  let elapsedMs = 0;
  const timer = setInterval(() => {
    elapsedMs += intervalMs;
    write(`${pollWaitTickText(elapsedMs)}\n`);
  }, intervalMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}

/**
 * @returns {{
 *   session: { file: string, status: string, session_ended?: boolean, ended_by?: string },
 *   prompts?: any[],
 *   artifact_failures?: any[],
 *   next_step?: string,
 *   dom_snapshot?: string,
 * }}
 */
export function createPollOutput({ file, response, agent = "generic" }) {
  if (response.status === "missing") {
    throw new AxiError("No active Review Surface session for this file", "NOT_FOUND", [
      `Run \`review-surface ${file}\` first`,
    ]);
  }
  if (response.status === "feedback") {
    const artifactFailures = Array.isArray(response.artifact_failures) ? response.artifact_failures : [];
    const sessionEnded = Boolean(response.session_ended);
    const endedBy = typeof response.ended_by === "string" ? response.ended_by : undefined;
    return {
      session: {
        file,
        status: "feedback",
        ...(sessionEnded ? { session_ended: true, ...(endedBy ? { ended_by: endedBy } : {}) } : {}),
      },
      prompts: response.prompts || [],
      ...(artifactFailures.length > 0 ? { artifact_failures: artifactFailures } : {}),
      next_step: createFeedbackNextStep(file, artifactFailures, sessionEnded, endedBy, response.prompts || [], agent),
      dom_snapshot: response.dom_snapshot || "",
    };
  }
  // An archived thread: the reader put it away, so there is nothing to wait for until they write
  // in it again, which reopens it (review, round 28: the default next step said "poll again", and
  // an archived poll answers at once, so an agent following it would spin).
  if (response.status === "archived") {
    return {
      session: { file, status: "archived" },
      next_step: `The reader archived this thread. Stop polling ${file}: a new message from them reopens it, and the host that runs this thread wakes you then.`,
    };
  }
  if (response.status === "ended") {
    return {
      session: { file, status: "ended", ...(response.ended_by ? { ended_by: response.ended_by } : {}) },
      next_step: createEndedNextStep(file, response.ended_by),
    };
  }
  return {
    session: { file, status: response.status || "waiting" },
    next_step: `No user feedback arrived before the optional timeout. Run \`review-surface poll ${file}\` without --timeout-ms to wait indefinitely - feedback remains queued until delivery, so re-running the poll is safe while waiting. Poll delivery consumes the response, so read it completely.`,
  };
}

function createFeedbackNextStep(file, artifactFailures, sessionEnded, endedBy, prompts = [], agent = "generic") {
  const count = artifactFailures.length;
  const whiteboardNote = prompts.some((prompt) => prompt && prompt.tag === "whiteboard")
    ? `This feedback includes whiteboard edits (tag "whiteboard"): read the edit summary in the prompt text first, and only when it is not enough, open the target's scenePath (.excalidraw scene JSON) or previewPath (PNG) local files for detail. The artifact's Mermaid source stays authoritative - apply the edits by updating the Mermaid text in ${file} (Review Surface live-reloads it); never try to write the .excalidraw scene back. `
    : "";
  const layoutNote = prompts.some((prompt) => prompt && prompt.tag === "layout-warnings")
    ? `This feedback includes layout issues the user selected from the Review Surface Layout issues inbox (tag "layout-warnings"): the target lists the exact warning ids and targets. Apply every listed fix in one pass before saving so the user's review refreshes once. Queueing is a repair request, not a resolution - Review Surface only marks a warning resolved after a newer artifact load and a complete check at the same viewport no longer detects it. `
    : "";
  const attachmentNote = prompts.some((prompt) => Array.isArray(prompt?.attachments) && prompt.attachments.length)
    ? `Some prompts carry image attachments the user added: each is an object in the prompt's \`attachments\` array with an absolute local \`path\` (plus id, mime, and dimensions). Open those image files to see what the user is referring to. `
    : "";
  if (sessionEnded) {
    const failureNote =
      count > 0
        ? endedBy === "user"
          ? `${count} fatal artifact failure${count === 1 ? "" : "s"} arrived alongside this final feedback - the review surface itself could not be used. Repair ${file}, then open it directly and confirm it renders without reopening this ended Review Surface session. `
          : `${count} fatal artifact failure${count === 1 ? "" : "s"} arrived alongside this final feedback - the review surface itself could not be used. Repair ${file}, then run \`review-surface ${file}\` to open a fresh session. `
        : "";
    if (endedBy === "user") {
      const reopenNote =
        count > 0
          ? ""
          : ` Only run \`review-surface ${file} --reopen\` if the user explicitly asks for further review or something genuinely important needs their visual attention.`;
      return `${failureNote}${layoutNote}${whiteboardNote}${attachmentNote}This was the last feedback before the user ended the session. Stop polling ${file} and do not reopen it - deliver any remaining updates directly in this conversation instead.${reopenNote}`;
    }
    return `${failureNote}${layoutNote}${whiteboardNote}${attachmentNote}This was the last feedback before the Review Surface session ended. Stop polling ${file}. Deliver any remaining updates directly in this conversation, or run \`review-surface ${file}\` to open a fresh session if the user needs further visual review.`;
  }
  const speedNote = prompts.some((prompt) => prompt?.speed === "quick")
    ? `The reader asked for a quick answer on at least one message (speed "quick"): answer promptly and briefly, and say so if a full answer needs longer. `
    : "";
  // A message thread's file is only its placeholder (see \`review-surface message\`): there is
  // nothing to change in it, and an agent mid-run answers in the thread without blocking on a poll.
  if (count === 0 && isMessageThreadFile(file)) {
    return `The reader answered your message in thread ${file}. Use their answer in your work; there is nothing to change in that file, which is only the thread's placeholder. ${speedNote}${attachmentNote}To reply, run \`review-surface message --thread ${file} "<reply>"\`; poll the thread again only when you need their next answer.`;
  }
  // Enter in the page's own chat window: the reader is talking with the agent, not handing back
  // the page. A batch with any page feedback in it is a review as before.
  const directChat = count === 0 && prompts.length > 0 && prompts.every((prompt) => prompt?.channel === "chat");
  const prefix =
    count > 0
      ? artifactFailuresPrefix(file, artifactFailures)
      : directChat
        ? `The reader is chatting with you directly in the page's chat window. Answer them in the conversation and do not rewrite ${file} unless they ask you to; the full page review arrives separately, when they press Send page. `
        : `Apply the requested changes to ${file}. `;
  return `${prefix}${speedNote}${layoutNote}${whiteboardNote}${attachmentNote}Do not respond to the user just yet. Now you must run \`review-surface poll ${file} --agent-reply "<message for the user>"\` without --timeout-ms unless the user ended the session. The poll waits silently until the user sends more feedback or ends the session - never kill it. ${pollExecutionGuidance({ agent })}`;
}

/** @param {string} file */
function isMessageThreadFile(file) {
  return sameResolvedPath(path.dirname(path.resolve(file)), path.join(stateDirectory(), "conversations"));
}

// The narrow fatal path. Ordinary layout findings never reach the poll: they wait in the user's
// Layout issues inbox. Only failures that make the review itself unusable - the artifact document
// not being servable, or one of its own local assets failing to load - arrive without user action.
function artifactFailuresPrefix(file, artifactFailures) {
  const count = artifactFailures.length;
  const plural = count === 1 ? "" : "s";
  const details = artifactFailures
    .map((failure) => `${failure.kind}: ${failure.detail}`)
    .slice(0, 5)
    .join("; ");
  return `${count} fatal artifact failure${plural} detected - the review surface could not be used (${details}). Repair ${file} so it renders with all of its local assets, then re-check in the browser. Review Surface live-reloads the artifact automatically after you save, so you do not need to re-run \`review-surface ${file}\` for this. `;
}

function createEndedNextStep(file, endedBy) {
  if (endedBy === "user") {
    return `The user ended this Review Surface session. Stop polling ${file} - do not run \`review-surface ${file}\` to reopen it. Deliver any remaining updates directly in this conversation instead. Only reopen with \`review-surface ${file} --reopen\` if the user explicitly asks for further review or something genuinely important needs their visual attention.`;
  }
  return `This Review Surface session for ${file} has ended. Stop polling. Deliver any remaining updates directly in this conversation, or run \`review-surface ${file}\` to open a fresh session if the user needs further visual review.`;
}

async function endCommand(args) {
  const file = firstPositionalArg(args);
  if (!file) {
    throw new AxiError("HTML file path is required", "VALIDATION_ERROR", ["Run `review-surface end <html-file>`"]);
  }
  const absolute = await canonicalFile(file);
  const baseUrl = await ensureServer();
  const response = await postJson(`${baseUrl}/api/end`, { file: absolute });
  return { session: { file: absolute, status: response.status || "ended" } };
}

// Produce a portable copy of an artifact: one HTML file with its LOCAL assets (relative-path
// stylesheets, scripts, images, fonts) inlined as data URIs. Remote CDN/font references are left
// as-is for the browser to load, so the export needs network to render those. Review Surface makes no
// outbound requests - export is a pure local file transform, server-independent.
async function exportCommand(args) {
  const file = firstPositionalArg(args, ["--out"]);
  if (!file) {
    throw new AxiError("HTML file path is required", "VALIDATION_ERROR", ["Run `review-surface export <html-file>`"]);
  }
  await assertHtmlFile(file);
  const absolute = await canonicalFile(file);
  const root = path.dirname(absolute);
  const output = path.resolve(flagValue(args, "--out") || path.join(root, exportFileName(absolute)));
  const source = await readFile(absolute, "utf8");
  const { html, warnings } = await buildSelfContainedHtml(source, {
    baseDir: root,
    confineDir: root,
    resolveAbsolute: resolveDesignAssetPath,
  });
  await writeFile(output, html);
  return createExportOutput({
    source: absolute,
    output,
    html,
    warnings,
    selfPaintWarning: analyzeSelfPaint(source).painted ? undefined : SELF_PAINT_WARNING,
  });
}

export function createExportOutput({ source, output, html, warnings, selfPaintWarning = undefined }) {
  const allWarnings = Array.isArray(warnings) ? warnings : [];
  const { unresolved, notices } = splitExportWarnings(allWarnings);
  const result = {
    export: {
      source,
      output,
      bytes: Buffer.byteLength(html),
      unresolved_local_assets: unresolved.length,
      notices: notices.length,
    },
  };
  if (allWarnings.length) result.warnings = exportWarningSummaries(allWarnings);
  if (unresolved.length) result.unresolved_local_assets = exportWarningSummaries(unresolved);
  if (notices.length) result.notices = exportWarningSummaries(notices);
  if (unresolved.length) {
    result.next_step =
      "Some LOCAL assets could not be inlined and were left as references (see unresolved_local_assets); they will break once the file is moved. Remote CDN/font references are intentionally left as links and render where there is network access.";
  } else if (notices.length) {
    result.next_step = `Wrote ${output} with export notices (see notices). Open it directly or host it anywhere - it needs no Review Surface server. Local assets are inlined; remote CDN/font references are left as links, so it needs network to render those.`;
  } else {
    result.next_step = `Wrote ${output}. Open it directly or host it anywhere - it needs no Review Surface server. Local assets are inlined; remote CDN/font references are left as links, so it needs network to render those.`;
  }
  if (selfPaintWarning) {
    result.self_paint_warning = selfPaintWarning;
    result.next_step = `Fix the unpainted page surface flagged in self_paint_warning and re-run the export before sharing the file - an exported page renders over whatever surface hosts it. ${result.next_step}`;
  }
  return result;
}

function assetWarningSummaries(warnings) {
  return exportWarningSummaries(warnings);
}

// RETIRED: remote publishing is disabled in this build (see SECURITY-NOTES.md).
// The original upstream behavior, kept for reference of what the dead code below did:
// HTML as `export` (remote refs left as links), then POSTs it to ht-ml.app's `/v1/sites` API,
// sending the artifact to ht-ml.app's servers. The service is not part of Review Surface, needs no
// account or API key, and returns the share URL plus the secret update_key for
// managing the page later. Server-independent.
async function shareCommand(args) {
  // Retired, not broken: see SECURITY-NOTES.md. Export is the sanctioned path.
  return {
    status: "disabled",
    error: "remote share disabled: artifacts are served locally only",
    next_step: "Use `review-surface export <html-file>` for a portable single-file copy instead.",
  };

  // eslint-disable-next-line no-unreachable -- retired path kept for a future re-enable
  const file = firstPositionalArg(args, ["--password", "--token"]);
  if (!file) {
    throw new AxiError("HTML file path is required", "VALIDATION_ERROR", ["Run `review-surface share <html-file>`"]);
  }
  await assertHtmlFile(file);
  const absolute = await canonicalFile(file);
  const password = optionalFlagString(flagValue(args, "--password"));
  const token = optionalFlagString(flagValue(args, "--token"));
  const root = path.dirname(absolute);
  const source = await readFile(absolute, "utf8");
  const { html, warnings } = await buildSelfContainedHtml(source, {
    baseDir: root,
    confineDir: root,
    resolveAbsolute: resolveDesignAssetPath,
  });
  const site = await publishToHtmlApp(html, { password, token });
  return createShareOutput({
    source: absolute,
    site,
    warnings,
    passwordProtected: Boolean(password),
    selfPaintWarning: analyzeSelfPaint(source).painted ? undefined : SELF_PAINT_WARNING,
  });
}

export function createShareOutput({ source, site, warnings, passwordProtected = false, selfPaintWarning = undefined }) {
  const allWarnings = Array.isArray(warnings) ? warnings : [];
  const { unresolved, notices } = splitExportWarnings(allWarnings);
  const isPasswordProtected = Boolean(passwordProtected);
  const result = {
    share: {
      source,
      url: site.url,
      site_id: site.site_id,
      update_key: site.update_key,
      status: site.status || "active",
      public: !isPasswordProtected,
      visibility: isPasswordProtected ? "private" : "public",
      password_protected: isPasswordProtected,
      unresolved_local_assets: unresolved.length,
      notices: notices.length,
    },
  };
  const passwordNote = isPasswordProtected ? " This page is PASSWORD-PROTECTED; viewers also need the password." : "";
  if (allWarnings.length) result.warnings = exportWarningSummaries(allWarnings);
  if (unresolved.length) result.unresolved_local_assets = assetWarningSummaries(unresolved);
  if (notices.length) result.notices = assetWarningSummaries(notices);
  const noticeNote = notices.length ? " Export notices are available in notices." : "";
  const hostNote =
    "ht-ml.app (https://ht-ml.app), a third-party host not part of Review Surface, hosts the page, so it needs no Review Surface server.";
  if (unresolved.length) {
    result.next_step =
      `Published ${isPasswordProtected ? "a PASSWORD-PROTECTED page at " : ""}${site.url}, but some LOCAL assets could not be inlined and were left as references (see unresolved_local_assets); inspect the hosted page and fix missing local assets before sharing it.${passwordNote}${noticeNote} ` +
      `Remote CDN/font references are intentionally left as links and render where there is network access. ` +
      `The update_key is a secret shown only once; keep it to update or delete the page later (there is no recovery). ` +
      hostNote;
  } else if (isPasswordProtected) {
    result.next_step =
      `Published a PASSWORD-PROTECTED page: ${site.url} - share this URL with the user and provide the password separately; viewers also need the password. ` +
      `${noticeNote ? `${noticeNote} ` : ""}` +
      `The update_key is a secret shown only once; keep it to update or delete the page later (there is no recovery). ` +
      hostNote;
  } else {
    result.next_step =
      `Published a PUBLIC page that anyone with the link can view: ${site.url} - share this URL with the user. ` +
      `${noticeNote ? `${noticeNote} ` : ""}` +
      `The update_key is a secret shown only once; keep it to update or delete the page later (there is no recovery). ` +
      hostNote;
  }
  if (selfPaintWarning) {
    result.self_paint_warning = selfPaintWarning;
    result.next_step = `Fix the unpainted page surface flagged in self_paint_warning, then re-run the share command and share only its replacement URL - the hosted page renders over ht-ml.app's own surface. ${result.next_step}`;
  }
  return result;
}

// Explicitly shut down the running Review Surface server. Unlike `end` (which closes a single
// session), this stops the background process so it stops dangling between sessions.
export async function stopCommand(args) {
  const port = Number(flagValue(args, "--port") || defaultPort());
  const baseUrl = `http://${hostForUrl(clientHost())}:${port}`;
  return shutdownServerOnPort(port, { baseUrl, currentVersion: VERSION });
}

export async function shutdownServerOnPort(
  port,
  {
    baseUrl = `http://${hostForUrl(clientHost())}:${port}`,
    currentVersion = VERSION,
    fetchHealth: healthFetcher = fetchHealth,
    requestShutdown: shutdownRequester = requestShutdown,
    waitForPortFree: portFreeWaiter = waitForPortFree,
    killProcessOnPort: portKiller = killProcessOnPort,
    processMatchesReviewSurface = processOnPortMatchesReviewSurface,
  } = {},
) {
  const health = await healthFetcher(baseUrl);
  if (!health) {
    return { server: { status: "not-running", port } };
  }
  if (!(await canControlServerOnPort(port, health, processMatchesReviewSurface))) {
    return { server: { status: "not-review-surface", port } };
  }
  await shutdownRequester(baseUrl, { reason: "stop" });
  let freed = await portFreeWaiter(baseUrl, 3000);
  if (!freed && shouldKillProcessOnPort(currentVersion, health)) {
    portKiller(port);
    freed = await portFreeWaiter(baseUrl, 3000);
  }
  return { server: { status: freed ? "stopped" : "stopping", port } };
}

async function playbookCommand(args) {
  return createPlaybookOutput(args);
}

async function designCommand() {
  return createDesignOutput();
}

async function setupCommand(args) {
  if (args.length !== 1 || (args[0] !== "hooks" && args[0] !== "plugin")) {
    throw new AxiError("Unknown setup action", "VALIDATION_ERROR", [
      "Run `review-surface setup hooks`",
      "Run `review-surface setup plugin`",
    ]);
  }

  if (args[0] === "plugin") return setupPluginCommand();

  const errors = [];
  installSessionStartHooks({
    marker: "review-surface",
    binaryNames: ["review-surface"],
    distEntrypoints: ["dist/cli.mjs", "bin/review-surface.js"],
    homeDir: resolveHookHomeDir(),
    onError: (message) => errors.push(message),
  });
  installCopilotCliSessionStartHook({
    hookDir: resolveCopilotHookDir(process.env, resolveHookHomeDir()),
    onError: (message) => errors.push(message),
  });

  if (errors.length > 0) {
    throw new AxiError("Failed to install review-surface agent hooks", "SERVER_ERROR", errors);
  }

  return {
    hooks: { status: "installed", integrations: "Claude Code, Codex, OpenCode, GitHub Copilot CLI" },
    help: [
      "Restart your agent session to receive review-surface ambient context",
      "Run `review-surface setup plugin` to also register the Agent Plugin in VS Code, Cursor, and GitHub Copilot CLI",
    ],
  };
}

/**
 * Register this installed package as an Agent Plugin in every supported client that is
 * present. The package directory itself is the plugin root, so nothing is downloaded and
 * no marketplace is involved - clients read the same files `npm install` already wrote.
 *
 * Like `setup hooks`, this only ever runs from an explicit user invocation.
 *
 * @returns {Promise<Record<string, unknown>>} structured per-client outcome
 */
async function setupPluginCommand() {
  const pluginRoot = resolvePluginRoot();
  const manifest = readPluginManifest(pluginRoot);
  if (!manifest) {
    throw new AxiError("No plugin.json found in the review-surface package", "SERVER_ERROR", [
      `Expected a manifest at ${path.join(pluginRoot, "plugin.json")}`,
      "Reinstall review-surface, or run `npm run build:plugin` when working from a source checkout",
    ]);
  }

  const clients = [
    registerVsCodePlugin(pluginRoot, manifest.name),
    registerCursorPlugin(pluginRoot, manifest.name),
    registerCopilotPlugin(pluginRoot, manifest.name),
  ];

  const help = ["Restart or reload each client so it discovers the plugin"];
  if (clients.some((client) => client.status === "absent")) {
    help.push("Absent clients are skipped; re-run `review-surface setup plugin` after installing one");
  }
  if (clients.some((client) => client.status === "manual")) {
    help.push(`Register the plugin root manually where noted: ${pluginRoot}`);
  }

  return { plugin: { name: manifest.name, root: collapseHome(pluginRoot) }, clients, help };
}

/** @param {string} target absolute path @returns {string} path with $HOME collapsed to ~ */
function collapseHome(target) {
  const home = resolveHookHomeDir();
  return home && target.startsWith(home) ? `~${target.slice(home.length)}` : target;
}

/**
 * @param {string} pluginRoot absolute plugin root
 * @param {string} pluginName manifest name
 * @returns {{ client: string, status: string, detail: string }} outcome row
 */
function registerVsCodePlugin(pluginRoot, pluginName) {
  const settingsFile = resolveVsCodeSettingsFile(process.env, resolveHookHomeDir());
  const settingsDir = path.dirname(settingsFile);
  const hasSettingsFile = existsSync(settingsFile);
  if (!hasSettingsFile && !existsSync(settingsDir)) {
    return { client: "vscode", status: "absent", detail: "no VS Code user configuration found" };
  }

  let settings = {};
  if (hasSettingsFile) {
    try {
      settings = JSON.parse(readFileSync(settingsFile, "utf8"));
    } catch {
      // VS Code settings may legally contain comments or trailing commas. Rewriting a file
      // we cannot faithfully parse would destroy the user's configuration, so we bail out
      // and tell them the one line to add instead.
      return {
        client: "vscode",
        status: "manual",
        detail: `add "chat.pluginLocations": {"${pluginRoot}": true} to ${collapseHome(settingsFile)}`,
      };
    }
  }

  const [updated, changed] = computeVsCodePluginLocationsUpdate(settings, pluginRoot, pluginName);
  if (!changed) return { client: "vscode", status: "current", detail: collapseHome(settingsFile) };

  try {
    const writeTarget = hasSettingsFile ? realpathSync(settingsFile) : settingsFile;
    writeTextFileAtomically(writeTarget, `${JSON.stringify(updated, null, 2)}\n`);
  } catch (error) {
    return { client: "vscode", status: "failed", detail: String(error instanceof Error ? error.message : error) };
  }
  return { client: "vscode", status: "registered", detail: collapseHome(settingsFile) };
}

/**
 * @param {string} pluginRoot absolute plugin root
 * @param {string} pluginName manifest name
 * @returns {{ client: string, status: string, detail: string }} outcome row
 */
function registerCursorPlugin(pluginRoot, pluginName) {
  const cursorDir = path.join(resolveHookHomeDir(), ".cursor");
  if (!existsSync(cursorDir)) {
    return { client: "cursor", status: "absent", detail: "no ~/.cursor directory found" };
  }

  try {
    const { status, target, reason } = linkCursorLocalPlugin(
      resolveCursorLocalPluginsDir(resolveHookHomeDir()),
      pluginRoot,
      pluginName,
    );
    if (status === "occupied") {
      return { client: "cursor", status: "manual", detail: `${collapseHome(target)} exists and is not a symlink` };
    }
    if (status === "unsupported") {
      // Windows without Developer Mode is the common case. Say what to do instead of
      // leaking a bare EPERM, and leave the other clients registered.
      return {
        client: "cursor",
        status: "manual",
        detail: `cannot link ${collapseHome(target)} (${reason}); link it to ${pluginRoot} manually, or enable Developer Mode on Windows`,
      };
    }
    return {
      client: "cursor",
      status: status === "current" ? "current" : "registered",
      detail: collapseHome(target),
    };
  } catch (error) {
    return { client: "cursor", status: "failed", detail: String(error instanceof Error ? error.message : error) };
  }
}

/**
 * @param {string} pluginRoot absolute plugin root
 * @param {string} pluginName manifest name
 * @returns {{ client: string, status: string, detail: string }} outcome row
 */
function registerCopilotPlugin(pluginRoot, pluginName) {
  const listed = spawnPluginClientSync("copilot", ["plugins", "list", "--scope", "user", "--kind", "plugin", "--json"]);
  if (listed.error) {
    return { client: "copilot", status: "absent", detail: "copilot CLI not found on PATH" };
  }
  if (listed.status !== 0) {
    const detail = String(listed.stderr || listed.stdout || `exit ${listed.status}`).trim();
    return {
      client: "copilot",
      status: "manual",
      detail: `could not verify installed plugins: ${detail.split("\n")[0]}`,
    };
  }

  const records = parseCopilotPluginRecords(listed.stdout);
  if (!records) {
    return { client: "copilot", status: "manual", detail: "could not parse installed plugin records" };
  }

  const existing = records.find((record) => record.name === pluginName && (!record.kind || record.kind === "plugin"));
  if (existing) {
    const source = copilotPluginSourcePath(existing) || installedCopilotPluginSourcePath(pluginName);
    if (!source) {
      return { client: "copilot", status: "manual", detail: "could not verify the installed plugin source" };
    }
    if (sameResolvedPath(source, pluginRoot)) {
      return { client: "copilot", status: "current", detail: collapseHome(pluginRoot) };
    }
  }

  const installed = spawnPluginClientSync("copilot", ["plugin", "install", pluginRoot]);
  if (installed.status !== 0) {
    const detail = String(installed.stderr || installed.stdout || `exit ${installed.status}`).trim();
    return { client: "copilot", status: "failed", detail: detail.split("\n")[0] };
  }
  return { client: "copilot", status: "registered", detail: "copilot plugin install" };
}

/** @param {unknown} output @returns {Record<string, any>[] | null} */
function parseCopilotPluginRecords(output) {
  try {
    const parsed = JSON.parse(String(output));
    const records = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.plugins) ? parsed.plugins : parsed?.items;
    return Array.isArray(records) && records.every((record) => record && typeof record === "object") ? records : null;
  } catch {
    return null;
  }
}

/** @param {string} pluginName @returns {string | null} */
function installedCopilotPluginSourcePath(pluginName) {
  const configDir = process.env.COPILOT_HOME || path.join(resolveHookHomeDir(), ".copilot");
  try {
    const config = JSON.parse(readFileSync(path.join(configDir, "config.json"), "utf8"));
    const record = Array.isArray(config.installedPlugins)
      ? config.installedPlugins.find((candidate) => candidate?.name === pluginName)
      : null;
    return record ? copilotPluginSourcePath(record) : null;
  } catch {
    return null;
  }
}

/** @param {Record<string, any>} record @returns {string | null} */
function copilotPluginSourcePath(record) {
  const candidates = [
    record.sourcePath,
    record.source_path,
    record.pluginRoot,
    record.plugin_root,
    record.path,
    record.source?.path,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    if (candidate.startsWith("file:")) {
      try {
        return fileURLToPath(candidate);
      } catch {
        continue;
      }
    }
    if (path.isAbsolute(candidate)) return candidate;
  }
  return null;
}

/** @param {string} left @param {string} right @returns {boolean} */
function sameResolvedPath(left, right) {
  try {
    return realpathSync(left) === realpathSync(right);
  } catch {
    return path.resolve(left) === path.resolve(right);
  }
}

export function resolveHookHomeDir(env = process.env, fallback = os.homedir()) {
  return env.HOME || fallback;
}

export function resolveCopilotHookDir(env = process.env, homeDir = resolveHookHomeDir(env)) {
  return path.join(env.COPILOT_HOME || path.join(homeDir, ".copilot"), "hooks");
}

export function createCopilotCliAmbientContextScript(command = "review-surface") {
  return [
    'const { spawnSync } = require("node:child_process");',
    `const command = ${JSON.stringify(command)};`,
    'const result = spawnSync(command, [], { encoding: "utf8", shell: true });',
    'const detail = result.error ? result.error.message : (result.stderr || result.stdout || "exit " + (result.status ?? "unknown"));',
    "const text = String(result.status === 0 ? result.stdout : detail).trim();",
    'if (!text) { console.log("{}"); process.exit(0); }',
    'const prefix = result.status === 0 ? "## AXI ambient context: review-surface\\n" : "## AXI ambient context: review-surface\\nerror: review-surface ambient context failed: ";',
    "console.log(JSON.stringify({ additionalContext: prefix + text }));",
  ].join(" ");
}

export function createCopilotCliSessionStartHook(command = "review-surface", timeoutSec = 10) {
  const script = createCopilotCliAmbientContextScript(command);
  return {
    type: "command",
    bash: `node -e ${quoteForPosixShell(script)}`,
    powershell: `node -e ${quoteForPowerShell(script)}`,
    timeoutSec,
  };
}

export function computeCopilotCliHookUpdate(settings, hook = createCopilotCliSessionStartHook()) {
  const updated = structuredClone(settings && typeof settings === "object" ? settings : {});
  let changed = false;

  if (updated.version !== 1) {
    updated.version = 1;
    changed = true;
  }
  if (!updated.hooks || typeof updated.hooks !== "object" || Array.isArray(updated.hooks)) {
    updated.hooks = {};
    changed = true;
  }

  const current = Array.isArray(updated.hooks.sessionStart) ? updated.hooks.sessionStart : [];
  const unmanaged = current.filter((entry) => !isManagedCopilotCliHook(entry));
  const next = [...unmanaged, hook];

  if (!deepEqual(current, next)) {
    updated.hooks.sessionStart = next;
    changed = true;
  }

  return [changed ? updated : settings, changed];
}

export function installCopilotCliSessionStartHook({
  hookDir = resolveCopilotHookDir(),
  command = "review-surface",
  timeoutSec = 10,
  onError = undefined,
} = {}) {
  const target = path.join(hookDir, "review-surface.json");
  try {
    mkdirSync(path.dirname(target), { recursive: true });
    const current = existsSync(target) ? JSON.parse(readFileSync(target, "utf8")) : {};
    const [updated, changed] = computeCopilotCliHookUpdate(
      current,
      createCopilotCliSessionStartHook(command, timeoutSec),
    );
    if (changed) {
      writeFileSync(target, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    onError?.(`${target}: ${message}`);
  }
}

function isManagedCopilotCliHook(entry) {
  return (
    entry &&
    typeof entry === "object" &&
    (typeof entry.bash === "string" || typeof entry.powershell === "string" || typeof entry.command === "string") &&
    [entry.bash, entry.powershell, entry.command].some(
      (value) => typeof value === "string" && value.includes("review-surface"),
    )
  );
}

function quoteForPosixShell(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function quoteForPowerShell(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function serverCommand(args) {
  const port = Number(flagValue(args, "--port") || defaultPort());
  const debug = args.includes("--verbose") || process.env.REVIEW_SURFACE_DEBUG === "1";
  const server = await serve({ port, stateFile: stateFile(), version: VERSION, debug });
  await server.done;
  return "";
}

async function visibleSessions() {
  const store = new SessionStore(stateFile());
  return (await store.listSessions()).filter((session) => session.status !== "ended");
}

async function assertHtmlFile(file) {
  if (!isHtmlPath(file)) {
    throw new AxiError("Review Surface expects an HTML file", "VALIDATION_ERROR", ["Run `review-surface <html-file>`"]);
  }
  try {
    await access(file);
  } catch {
    throw new AxiError(`File not found: ${file}`, "NOT_FOUND", [
      "Create the HTML artifact first, then run `review-surface <html-file>`",
    ]);
  }
}

function isHtmlPath(file) {
  return file.toLowerCase().endsWith(".html") || file.toLowerCase().endsWith(".htm");
}

// `reloadKey` names the session this invocation is about to open. A version-driven replacement
// reloads that chrome only; every other open review page is told it is outdated and left alone.
async function ensureServer({ forceRestart = false, reloadKey = "", frameAncestor = "" } = {}) {
  const port = defaultPort();
  const baseUrl = `http://${hostForUrl(clientHost())}:${port}`;
  const existing = await fetchHealth(baseUrl);
  if (existing && !shouldRestartServer(VERSION, existing, forceRestart)) {
    assertFrameAncestorMatches(frameAncestor, existing);
    return baseUrl;
  }
  if (existing) {
    if (!(await canControlServerOnPort(port, existing, processOnPortMatchesReviewSurface))) {
      throw new AxiError(`Port ${port} is occupied by a non-Review Surface server`, "SERVER_ERROR", [
        `Stop the process using port ${port}, or set REVIEW_SURFACE_PORT to another port`,
      ]);
    }
    // Stale server from an older release is squatting on the port. Ask it to shut down
    // gracefully so the upgraded client doesn't keep handing users an old chrome.
    await requestShutdown(baseUrl, { reloadKey, reason: serverReplacementReason(VERSION, existing, forceRestart) });
    const freed = await waitForPortFree(baseUrl, 2000);
    if (!freed) {
      // Pre-handshake servers (any release older than this change) don't expose /shutdown
      // so the POST 404'd. Fall back to SIGTERM by PID so the very first upgrade still
      // works, then keep waiting.
      if (shouldKillProcessOnPort(VERSION, existing)) {
        killProcessOnPort(port);
        await waitForPortFree(baseUrl, 3000);
      }
    }
  }
  await startServer(port, frameAncestor);
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const health = await fetchHealth(baseUrl);
    if (health && !shouldRestartServer(VERSION, health)) {
      return baseUrl;
    }
    await delay(100);
  }
  throw new AxiError("Review Surface server did not start", "SERVER_ERROR", [
    `Run \`review-surface server --port ${port}\` to inspect server startup`,
  ]);
}

// The framing opt-in belongs to the server process, not to one session: the server is
// shared by every open review and reads REVIEW_SURFACE_FRAME_ANCESTOR once at startup.
// So a `--frame-ancestor` that disagrees with the server already running is refused with
// the one instruction that can resolve it, rather than silently ignored.
export function assertFrameAncestorMatches(frameAncestor, healthBody) {
  if (!frameAncestor) return;
  const running = String(healthBody?.frame_ancestor || "");
  if (running === frameAncestor) return;
  throw new AxiError(
    running
      ? `The running Review Surface server already allows a different frame ancestor (${running})`
      : "The running Review Surface server was started without a frame ancestor",
    "SERVER_ERROR",
    ["Run `review-surface stop`, then re-run this command so the server starts with the requested frame ancestor"],
  );
}

// Pure helper so the upgrade-detection logic is unit-testable without spinning up HTTP.
// Returns true when the running server is a different (or pre-handshake) version than
// what this CLI was built with - i.e. the user just upgraded and the stale server needs
// to step aside.
export function shouldRestartServer(currentVersion, healthBody, forceRestart = false) {
  if (!healthBody || typeof healthBody !== "object") return false;
  if (forceRestart && healthBody.app === "review-surface") return true;
  if (typeof healthBody.version !== "string" || healthBody.version === "") return true;
  return healthBody.version !== currentVersion;
}

// Which branch of `shouldRestartServer` actually fired, because that is what the other open
// review pages are told. A local-build force replaces a server of the SAME version, so calling it
// an upgrade would be false on both counts; only a version this CLI does not match is one.
export function serverReplacementReason(currentVersion, healthBody, forceRestart = false) {
  if (!shouldRestartServer(currentVersion, healthBody, forceRestart)) return "";
  const runningVersion = healthBody.version;
  if (typeof runningVersion !== "string" || runningVersion === "" || runningVersion !== currentVersion) {
    return "upgrade";
  }
  return "local-build";
}

export function shouldForceRestartForLocalBuild(executablePath, sourceServerExists = localSourceServerExists()) {
  const localBuildEntry = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
  return sourceServerExists && path.resolve(executablePath) === path.resolve(localBuildEntry);
}

function localSourceServerExists() {
  return existsSync(fileURLToPath(new URL("../src/server.js", import.meta.url)));
}

export function shouldKillProcessOnPort(currentVersion, healthBody) {
  if (!healthBody || typeof healthBody !== "object") return false;
  if (typeof healthBody.version !== "string" || healthBody.version === "") return true;
  if (healthBody.app !== "review-surface") return false;
  return healthBody.version !== currentVersion;
}

async function canControlServerOnPort(port, healthBody, processMatchesReviewSurface) {
  if (!healthBody || typeof healthBody !== "object") return false;
  if (healthBody.app === "review-surface") return true;
  if (typeof healthBody.version === "string" && healthBody.version !== "") return false;
  return processMatchesReviewSurface(port);
}

async function fetchHealth(baseUrl) {
  try {
    const response = await fetch(`${baseUrl}/health`);
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

// `reason` is what every other open review page is told: this CLI has exactly two callers, and
// each knows which of them it is.
async function requestShutdown(baseUrl, { reloadKey = "", reason = "" } = {}) {
  const body = {};
  if (reloadKey) body.reload_key = reloadKey;
  if (reason) body.reason = reason;
  try {
    await fetch(`${baseUrl}/shutdown`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    // Best effort. If the server died before answering, the port will free up on its own.
  }
}

async function waitForPortFree(baseUrl, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await fetchHealth(baseUrl))) return true;
    await delay(100);
  }
  return false;
}

// Last-resort fallback for the bootstrap upgrade case: a pre-handshake server is squatting
// on the port and doesn't expose /shutdown, so we resolve its PID via lsof and SIGTERM it.
// macOS/Linux only - Windows users would need to kill manually, but review-surface isn't
// shipped for Windows today.
function killProcessOnPort(port) {
  try {
    const result = spawnSync("lsof", ["-t", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
    if (result.status !== 0) return;
    for (const line of result.stdout.split("\n")) {
      const pid = Number(line.trim());
      if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
        try {
          process.kill(pid, "SIGTERM");
        } catch {
          // Process already gone or permission denied - either way nothing we can do.
        }
      }
    }
  } catch {
    // lsof missing or unsupported platform - the outer caller will surface SERVER_ERROR.
  }
}

function processOnPortMatchesReviewSurface(port) {
  try {
    const pids = spawnSync("lsof", ["-t", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
    if (pids.status !== 0) return false;
    for (const line of pids.stdout.split("\n")) {
      const pid = Number(line.trim());
      if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) continue;
      const command = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
      if (command.status === 0 && /review-surface/.test(command.stdout)) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

async function startServer(port, frameAncestor = "") {
  await ensureStateDir();
  const entry = resolveServerEntry();
  let logFd = null;
  try {
    logFd = openSync(serverLogFile(), "a");
  } catch {
    // If logging cannot be initialized, keep the server behavior unchanged.
  }
  try {
    const child = spawn(
      process.execPath,
      [entry, "server", "--port", String(port)],
      createServerSpawnOptions(logFd, frameAncestor),
    );
    child.unref();
  } finally {
    if (logFd !== null) closeSync(logFd);
  }
}

// The detached server child must point at a node-executable entry that actually invokes
// run(). In source layout that's `../bin/review-surface.js` (which calls run on import). In the
// published bundle, only `dist/cli.mjs` ships and it self-invokes via the bundled bin
// wrapper. Pick whichever exists.
export function resolveServerEntry() {
  const binEntry = fileURLToPath(new URL("../bin/review-surface.js", import.meta.url));
  if (existsSync(binEntry)) return binEntry;
  return fileURLToPath(import.meta.url);
}

/**
 * The detached server inherits this process's environment, which is how a per-launch
 * option reaches a background process: `--frame-ancestor` is handed over as
 * REVIEW_SURFACE_FRAME_ANCESTOR on the server the CLI is about to spawn. A server that
 * is already running keeps the value it started with (see assertFrameAncestorMatches).
 *
 * @param {number | null} logFd
 * @param {string} frameAncestor
 * @returns {import("node:child_process").SpawnOptions}
 */
export function createServerSpawnOptions(logFd = null, frameAncestor = "") {
  const stdio = /** @type {import("node:child_process").StdioOptions} */ (
    logFd === null ? "ignore" : ["ignore", logFd, logFd]
  );
  return {
    detached: true,
    stdio,
    env: {
      ...process.env,
      REVIEW_SURFACE_NO_OPEN: "1",
      ...(frameAncestor ? { REVIEW_SURFACE_FRAME_ANCESTOR: frameAncestor } : {}),
    },
  };
}

export async function fetchJson(url, { retries = 0, retryDelayMs = 250 } = {}) {
  let response;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      response = await fetch(url);
      break;
    } catch (error) {
      if (error instanceof AxiError) throw error;
      if (attempt >= retries) throw serverConnectionError();
      await delay(retryDelayMs);
    }
  }

  if (!response) throw serverConnectionError();
  if (!response.ok) {
    throw new AxiError(`Review Surface request failed: ${response.status}`, "SERVER_ERROR");
  }
  try {
    return await response.json();
  } catch {
    throw pollResponseInterruptedError();
  }
}

async function postJson(url, body) {
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw serverConnectionError();
  }
  if (!response.ok) {
    throw new AxiError(`Review Surface request failed: ${response.status}`, "SERVER_ERROR");
  }
  return response.json();
}

function serverConnectionError() {
  return new AxiError("Review Surface server connection failed", "SERVER_ERROR", [
    "Run `review-surface server --verbose` or inspect `~/.review-surface/server.log` (`REVIEW_SURFACE_STATE_DIR/server.log` when set) for server startup or crash diagnostics",
    "Re-run the last `review-surface poll <html-file>` command after the server is healthy",
  ]);
}

function pollResponseInterruptedError() {
  return new AxiError("Review Surface poll response was interrupted", "SERVER_ERROR", [
    "Run `review-surface server --verbose` or inspect `~/.review-surface/server.log` (`REVIEW_SURFACE_STATE_DIR/server.log` when set) for server startup or crash diagnostics",
    "Re-run the last `review-surface poll <html-file>` command after the server is healthy",
  ]);
}

function firstPositionalArg(args, valueFlags = []) {
  const flags = new Set(valueFlags);
  let positionalMode = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!positionalMode && arg === "--") {
      positionalMode = true;
      continue;
    }
    if (!positionalMode && isValueFlagToken(arg, flags)) {
      if (!arg.includes("=")) i += 1;
      continue;
    }
    if (!positionalMode && arg.startsWith("-")) {
      continue;
    }
    return arg;
  }
  return null;
}

function positionalArgs(args, valueFlags = []) {
  const flags = new Set(valueFlags);
  const out = [];
  let positionalMode = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!positionalMode && arg === "--") {
      positionalMode = true;
    } else if (!positionalMode && isValueFlagToken(arg, flags)) {
      if (!arg.includes("=")) i += 1;
    } else if (positionalMode || !arg.startsWith("-")) {
      out.push(arg);
    }
  }
  return out;
}

function flagValue(args, flag) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--") return null;
    if (arg === flag) return args[i + 1] || null;
    if (arg.startsWith(`${flag}=`)) return arg.slice(flag.length + 1) || null;
  }
  return null;
}

function optionalFlagString(value) {
  const trimmed = String(value ?? "").trim();
  return trimmed || undefined;
}

function isValueFlagToken(arg, flags) {
  for (const flag of flags) {
    if (arg === flag || arg.startsWith(`${flag}=`)) return true;
  }
  return false;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getCommandHelp(command, { agent = "generic" } = {}) {
  return createCommandHelp({ agent })[command] || null;
}

function createTopLevelHelp({ agent = "generic" } = {}) {
  return `review-surface - Review Surface AXI\n\nUsage:\n  review-surface\n  review-surface <html-file> [--no-open] [--no-gate] [--reopen]\n  review-surface poll <html-file> [--agent-reply "..."]\n  review-surface journal <html-file> [--limit <n>]\n  review-surface link <child-of|supersedes|derived-from|thread-of> <page> <page> [--json]\n  review-surface message <page> "text" [--title <t>] [--thread <thread>]\n  review-surface pages [--under <page>] [--depth <n>] [--state <states>] [--text <t>] [--replaced no|yes|any] [--json]\n  review-surface search <text> [--kind <kinds>] [--json]\n  review-surface end <html-file>\n  review-surface export <html-file> [--out <path>]\n  review-surface share <html-file> [--password <pw>] [--token <t>]\n  review-surface stop\n  review-surface playbook [playbook_id]\n  review-surface design\n  review-surface setup hooks\n  review-surface setup plugin\n\n${DESIGN_SYSTEM_HINT}\n\nNote: poll long-polls indefinitely by default until the user sends feedback or ends the session, staying silent while it waits - never kill it. Layout issues the browser detects are passive: they collect in the user's Layout issues inbox in the Review Surface top bar and reach the agent only when the user selects them and queues the fixes, as an ordinary tag "layout-warnings" prompt. Do not pass --timeout-ms during normal agent use; it is for tests and debugging only. ${pollExecutionGuidance({ agent })} ${POLL_SEND_AND_END_RULE}\n\n`;
}

function createCommandHelp({ agent = "generic" } = {}) {
  return {
    open: `Usage: review-surface <html-file> [--no-open] [--no-gate] [--reopen] [--frame-ancestor <origin>] [--supersedes <page>]\n\nOpen or resume a Review Surface review session for an HTML artifact. Use --no-open when you need to ensure the server/session exists without opening another browser window. Use --no-gate to skip the open-time layout curtain for this browser open. If the user explicitly ended the session from the browser, this refuses to reopen it and returns guidance instead - pass --reopen to force it open when the user asks for further review or something important needs their visual attention. Sessions ended by the agent (\`review-surface end\`) reopen normally without the flag. Use --frame-ancestor to let one named local origin embed the review chrome in an iframe (see \`review-surface server\` help for what it changes and why it belongs to the server, not the session). Pass --supersedes <page> when this page continues a thread that already has a page (a new round of the same discussion): the open records that this page supersedes that one, so the older page drops out of \`review-surface pages\` and this page takes its place in the tree. A refused link is reported in the output's link field and never fails the open.\n`,
    poll: `Usage: review-surface poll <html-file> [--agent-reply "..."]\n\nThis command long-polls indefinitely for queued user prompts. It stays silent while it waits - that is normal, never kill it. Browser-detected layout issues do NOT return this poll: they are filed passively in the user's Layout issues inbox and arrive as an ordinary tag "layout-warnings" prompt only after the user selects them and queues the fixes. Warning lifecycle: an issue stays unresolved and counted while queued, becomes recurring if a newer artifact revision still shows it, and is resolved only after a newer artifact load plus a complete diagnostic pass at the same viewport no longer detects it. A failed or incomplete pass preserves it as unverified rather than clearing it. The only response that arrives without user action is artifact_failures - a fatal failure that made the review surface itself unusable. Do not pass --timeout-ms during normal agent use; it is for tests and debugging only. ${pollExecutionGuidance({ agent })} Use --agent-reply after applying prior feedback to display your response in Review Surface before waiting again. ${POLL_SEND_AND_END_RULE}\n`,
    journal: `Usage: review-surface journal <html-file> [--limit <n>]\n\nPrint the session's accepted feedback batches from the append-only journal as JSON, oldest first. Every batch the user ever sent is journaled at accept time and never removed by delivery, so this is the recovery path when a delivered poll response was lost or mangled downstream - re-read the most recent batch here instead of asking the user to resubmit. --limit keeps only the newest <n> batches.\n`,
    link: `Usage: review-surface link <child-of|supersedes|derived-from|thread-of> <page> <page> [--json]\n\nRecord one typed link between two pages already opened with review-surface: \`child-of <page> <parent>\` files a page under a parent (a later child-of moves it), \`supersedes <new> <old>\` marks the old page replaced, \`derived-from <page> <source>\` records where a page came from. \`thread-of <thread> <page>\` makes a page a conversation thread on another page: the threads footer on that page lists it and opens it in a window over the page, and every other page's footer lists it while it is live. Linking the same thread to a further page continues it there; the first page stays the one it started on. A page is a session key, a file path, or a unique path suffix. Refused, with nothing written: an unknown type, a self-link, a nesting cycle, a supersede cycle, a page already replaced by another page, a thread of a thread (or a page with threads becoming one), and a page name that matches more than one page. Prints the result as TOON, or as raw JSON with --json.\n`,
    message: `Usage: review-surface message <page> "text" [--title <t>] [--json]\n       review-surface message --thread <thread> "text" [--json]\n\nSend the reader a quick message - a question, an FYI - without writing a page. It starts a message thread on <page> (shown in that page's threads footer, unread until opened, and in every other page's footer while it is live) with your text as its first line, or adds to a thread you started with --thread. The reader answers in the thread; read the answer with \`review-surface poll <thread file>\`, the file this command prints. An answer may carry speed "quick" when the reader asked for a fast reply. A page is a session key, a file path, or a unique path suffix.\n`,
    pages: `Usage: review-surface pages [--under <page>] [--depth <n>] [--state <states>] [--text <t>] [--replaced no|yes|any] [--json]\n\nPrint every review page with its links (TOON, or raw JSON with --json) (parent, children, replaced_by, replaces, derived_from). --under keeps pages inside one page, --depth limits how deep (1 = direct children; without --under, 0 = top level), --state filters by comma-separated state, --text matches title or path, --replaced defaults to no, hiding replaced pages. States come from what the session recorded, never from a page's title: ended (the session ended), agent-working (feedback queued or the user spoke last), needs-you (the agent replied last), new (nothing exchanged yet), quiet (no activity for 7 days).\n`,
    search: `Usage: review-surface search <text> [--kind page,feedback,reply,event] [--json]\n\nOne raw search across everything Review Surface records, ignoring the page tree: every page (replaced ones included), every feedback batch in the journal, every agent reply, and every event in the event log. Prints the hits newest first, as TOON or as raw JSON with --json.\n`,
    end: `Usage: review-surface end <html-file>\n\nEnd a Review Surface session as the agent. A session ended this way still reopens normally on the next \`review-surface <html-file>\`, unlike a user ending it from the browser, which requires --reopen.\n`,
    export: `Usage: review-surface export <html-file> [--out <path>]\n\nWrite a portable copy of an artifact: one HTML file with its LOCAL assets inlined (relative-path stylesheets, scripts, images, and fonts become inline <style>/<script> blocks and data URIs). Remote CDN/font references (https URLs) are left as links for the browser to load, so the file needs network to render those. Review Surface makes no outbound requests - it only reads local files, confined to the artifact's directory. Defaults to writing <name>.export.html next to the source; pass --out to choose a path. The Review Surface annotation SDK is never included in an export.\n`,
    share: `Usage: review-surface share <html-file>

Disabled in this build: remote sharing is retired — artifacts never leave the machine via third-party hosts (see SECURITY-NOTES.md). Use 'review-surface export <html-file>' to produce a portable single-file copy and deliver it over a channel you control.
`,
    stop: `Usage: review-surface stop [--port <port>]\n\nShut down the background Review Surface server. Once started it otherwise stays up, one server for every review page. Setting REVIEW_SURFACE_IDLE_TIMEOUT_MS=<ms> opts into self-shutdown after that long with no browser or poll connected, and immediately when the last session ends with nothing connected.\n`,
    playbook: `Usage: review-surface playbook [playbook_id]\n\nList focused artifact guidance playbooks, or show one playbook by ID. Known IDs: diagram, table, comparison, plan, code, input, slides.\n\n${PLAYBOOK_ROUTER_HELP}\n\nExamples:\n  review-surface playbook\n  review-surface playbook diagram\n  review-surface playbook input\n`,
    design: `Usage: review-surface design\n\nShow a copy-pasteable CDN snippet for Tailwind CSS browser runtime v4 + DaisyUI v5 + themes, Mermaid diagram tooling, a content-to-playbook router, an optional layout safety CSS snippet, plus technical reference for DaisyUI components. ${PLAYBOOK_ROUTER_HELP} Review Surface artifacts stay portable HTML. This CDN snippet is the design fallback, not the default: inspect the subject project before falling back, and paste the layout safety CSS only when useful for dense nested grid/flex layouts, badges, wide fonts, or local media. ${DESIGN_PRIORITY_RULE}\n`,
    setup: `Usage: review-surface setup hooks\n       review-surface setup plugin\n\nhooks: install or repair agent SessionStart hooks for review-surface ambient context in Claude Code, Codex, OpenCode, and GitHub Copilot CLI. Restart your agent session afterward to receive the context. This is the primary integration - it carries live session state.\n\nplugin: register the installed review-surface package as an Agent Plugin (agent-plugins.org) in VS Code, Cursor, and GitHub Copilot CLI. The installed package directory is itself the plugin root, so nothing is downloaded and no marketplace is involved. Reload each client afterward. Codex users should use \`setup hooks\` instead.\n\nBoth actions are explicit opt-in, idempotent, and repair a stale path after a reinstall.\n`,
    server: `Usage: review-surface server [--port 4387] [--verbose]\n\nRun the local Review Surface server. Pass --verbose (or set REVIEW_SURFACE_DEBUG=1) to log session and watcher events to stderr. Detached server output is appended to ~/.review-surface/server.log, or REVIEW_SURFACE_STATE_DIR/server.log when set, for startup and crash diagnostics.\n\nREVIEW_SURFACE_HOST sets the bind address (default 127.0.0.1; a wildcard 0.0.0.0 or :: binds every interface). Binding beyond loopback exposes an unauthenticated server that can read and serve arbitrary local files to anything that can reach it, so only do so on a trusted network. REVIEW_SURFACE_LINK_HOST sets the hostname written into generated session links (default: the bind address, or loopback when bound to a wildcard). See README's Allowed hosts section for Host allowlisting and REVIEW_SURFACE_ALLOWED_HOSTS. REVIEW_SURFACE_NO_OPEN=1 (or --no-open) suppresses the local browser launch.\n\nREVIEW_SURFACE_FRAME_ANCESTOR names the single extra origin allowed to frame the review chrome, for a local host app that embeds a session (e.g. http://127.0.0.1:7481); scheme http/https, one host, optional port, nothing else, or the server refuses to start. Unset (the default) the chrome answers X-Frame-Options: DENY and frame-ancestors 'none'; set, it answers frame-ancestors 'self' <origin> and no X-Frame-Options, since XFO cannot name one origin. The server reads it once at startup and shares it across every session, so \`review-surface <html-file> --frame-ancestor <origin>\` only takes effect on a server this command starts - run \`review-surface stop\` first if one is already running with a different setting.\n`,
  };
}

export { createDesignOutput };
