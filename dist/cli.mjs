#!/usr/bin/env node
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/cli.js
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync as existsSync3, mkdirSync as mkdirSync2, openSync, readFileSync as readFileSync3, realpathSync, writeFileSync as writeFileSync2 } from "node:fs";
import { access, readFile as readFile8, writeFile as writeFile6 } from "node:fs/promises";
import os3 from "node:os";
import path11 from "node:path";
import { fileURLToPath as fileURLToPath4 } from "node:url";
import { AxiError, installSessionStartHooks, RESERVED_COMMANDS, runAxiCli } from "axi-sdk-js";

// src/design-reference.js
import { readFileSync } from "node:fs";

// src/playbooks.js
var PLAYBOOK_ROUTER_INSTRUCTION = "MUST open each matching playbook before writing HTML. Match against the use_when trigger; one artifact often combines several playbooks.";
var PLAYBOOK_ROUTER_HELP = "One artifact often combines several playbooks (for example a plan that includes a comparison and a diagram), so MUST open each matching playbook before writing HTML.";
var PLAYBOOKS = [
  {
    id: "diagram",
    use_when: "Map relationships, flows, state, and architecture",
    choose: [
      "Use Mermaid when automatic node placement and edge routing matter more than rich card content.",
      "Use CSS grid, SVG, or positioned HTML when each item needs prose, code, controls, or detailed annotations.",
      "Use a hybrid shape for large systems: a small overview diagram followed by detailed module cards."
    ],
    structure: [
      "Lead with the question the diagram answers, not with the implementation detail that produced it.",
      "Keep the first visual to the core relationship, then put dense evidence or file references below it.",
      "For complex systems, separate topology from detail so the overview stays readable."
    ],
    design_rules: [
      "Use page-scoped class names and avoid generic names like .node that can collide with diagram libraries.",
      "Prefer top-down flow for multi-step diagrams unless the flow is genuinely linear and short.",
      "Quote labels that contain punctuation or code-like names, and use explicit line breaks where the renderer supports them.",
      "Initialize Mermaid to match the page theme and re-render when the theme changes: pick the Mermaid theme from the effective page appearance (light or dark) at render time, and use the theme-aware `review-surface design` Mermaid snippet rather than hardcoding a single theme, since Mermaid does not restyle an already-rendered SVG when the viewer toggles the page theme."
    ],
    pitfalls: [
      "Do not cram every file or function into one diagram when a layered explanation would be clearer.",
      "Do not hand-build boxes-and-arrows from div/flexbox for a flow: it does not auto-route edges and reads worse than Mermaid; reach for Mermaid or SVG for richly annotated nodes.",
      "Do not let default diagram colors clash with the page palette or dark mode.",
      "Do not present unverified architecture claims as facts. Cite the files or commands that support them."
    ],
    review_surface_notes: [
      "A Review Surface diagram should invite precise annotation: make modules, edges, and captions easy to click and discuss.",
      "When a relationship is uncertain, label it as a question so the user can resolve it in the review loop."
    ]
  },
  {
    id: "table",
    use_when: "Turn dense records into scan-friendly review surfaces",
    choose: [
      "Use a table when rows share the same fields and the user needs to compare evidence quickly.",
      "Use cards when each record has a different shape or needs a long explanation.",
      "Use summaries above the table when counts, risk levels, or statuses change how the table should be read."
    ],
    structure: [
      "Start with a short summary of what the rows prove or require.",
      "Group columns by the decision they support: identity, evidence, status, action.",
      "Keep raw details available, but make the primary status visible without reading every cell."
    ],
    design_rules: [
      "Use semantic table markup when the data is tabular.",
      "Protect long paths, code symbols, URLs, and prose from overflowing on narrow screens.",
      "Use restrained color for status and severity so the table remains readable when printed or skimmed."
    ],
    pitfalls: [
      "Do not paste a terminal table into HTML and call it done.",
      "Do not hide the important conclusion below a large undifferentiated grid.",
      "Do not use color as the only status signal."
    ],
    review_surface_notes: [
      "A Review Surface table should make individual rows easy annotation targets.",
      "If a row implies a follow-up change, include an action control that queues a specific prompt."
    ]
  },
  {
    id: "comparison",
    use_when: "Show options, tradeoffs, and current vs target behavior",
    choose: [
      "Use before and after when the same system is changing over time.",
      "Use option cards when the user needs to choose between mutually exclusive directions.",
      "Use a scorecard only when the criteria are explicit and comparable."
    ],
    structure: [
      "Name the decision at the top of the artifact.",
      "Show the concrete behavior or artifact shape for each side, not just abstract pros and cons.",
      "End with a recommendation only when the evidence actually supports one."
    ],
    design_rules: [
      "Keep corresponding details aligned so differences are visible without hunting.",
      "Use visual hierarchy to separate primary tradeoffs from secondary notes.",
      "Make the cost of each option as visible as the benefit."
    ],
    pitfalls: [
      "Do not make every option look equally recommended if one is clearly preferred.",
      "Do not compare vague summaries when concrete examples are available.",
      "Do not bury assumptions that would change the recommendation."
    ],
    review_surface_notes: [
      "A Review Surface comparison should let the user annotate the exact option or tradeoff they want changed.",
      "If the goal is selection, provide controls that queue the chosen option with rationale."
    ]
  },
  {
    id: "plan",
    use_when: "Explain a product or technical plan before implementation",
    choose: [
      "Use this when the user needs to inspect a feature approach before implementation begins.",
      "Use it when the user explicitly asked for a PRD, technical design, implementation plan or proposal.",
      "Use a lighter comparison or diagram playbook when the plan is only a single small design choice."
    ],
    structure: [
      "Start with the goal, the current state, and desired behavior.",
      "Then describe a proposed approach, focusing on high level decisions.",
      "At the end, list any risks you see, and open questions you have, and follow the 'comparison' playbook to provide options for the user to choose from."
    ],
    design_rules: [
      "Verify each claim against the codebase before presenting it as fact.",
      "When discussing frontend experiences, prefer visually mocking the experience under a consistent design system as the real product over describing it with text.",
      "The plan needs to be self-contained enough that another developer can read it and fully implement the proposal."
    ],
    pitfalls: [
      "Do not leave resolved open questions in the artifact. Update existing content to reflect the decision and remove the open question.",
      "Do not only focus on ambiguous decisions and omit the actual proposal.",
      "Do not omit failure modes, migration concerns, or backwards compatibility questions."
    ],
    review_surface_notes: [
      "A Review Surface plan should make a plan and its uncertainties easy to annotate before code exists."
    ]
  },
  {
    id: "code",
    use_when: "Render source code, code files, patches, PR diffs, and before/after code inside Review Surface artifacts",
    choose: [
      "Use this whenever an artifact shows source code: a snippet, full file, patch, PR diff, local change set, or before/after code.",
      "Use File for one code file, FileDiff for old/new versions or parsed patch metadata, and CodeView only when several files or diffs need coordinated navigation.",
      "Choose split layout for careful side-by-side review when width allows; choose unified layout when space is tight, changes are mostly additive, or mobile readability matters."
    ],
    structure: [
      "Place the path, language, and reason to inspect the code immediately before each rendered file or diff.",
      "Keep evidence close to each claim with file paths, line references, or annotations next to the relevant code.",
      "For multi-file changes, group files by user-facing area or task instead of dumping a raw patch in repository order."
    ],
    design_rules: [
      `Rendering MUST use @pierre/diffs, not hand-rolled <pre> blocks or another diff library. This verified no-build standalone HTML snippet renders one file and one split diff from esm.sh:
\`\`\`html
<div id="file"></div>
<div id="diff"></div>
<script type="module">
  import { File, FileDiff } from "https://esm.sh/@pierre/diffs@1.2.10?bundle";

  const theme = { light: "github-light", dark: "github-dark" };
  const options = { theme, themeType: "dark", overflow: "wrap" };
  const oldFile = {
    name: "src/greeting.ts",
    contents: "export function greet(name: string) {\\n  return \\"Hello \\" + name;\\n}\\n\\nconsole.log(greet(\\"Review Surface\\"));\\n",
  };
  const newFile = {
    name: "src/greeting.ts",
    contents: "export function greet(name: string) {\\n  return \\"Hello, \\" + name + \\"!\\";\\n}\\n\\nconsole.log(greet(\\"Review Surface\\"));\\n",
  };

  new File(options).render({
    containerWrapper: document.querySelector("#file"),
    file: newFile,
  });

  new FileDiff({ ...options, diffStyle: "split" }).render({
    containerWrapper: document.querySelector("#diff"),
    oldFile,
    newFile,
  });

</script>
\`\`\``,
      "Pick a Shiki theme pair that matches the artifact's DaisyUI or Tailwind direction and light or dark mode; replace the GitHub pair above when the page is not GitHub-like.",
      'Use FileDiff diffStyle: "split" for side-by-side review and diffStyle: "unified" for stacked reading; keep overflow: "wrap" unless horizontal alignment is essential.',
      "Use @pierre/diffs line annotations, selections, and headers when calling out specific lines so notes stay attached to code."
    ],
    pitfalls: [
      "Do not render code as static screenshots, plain <pre> blocks, or markdown pasted into HTML.",
      "Do not choose an arbitrary default Shiki theme that clashes with the page palette or dark mode.",
      "Do not show huge unrelated files when a focused render range, parsed patch file, or grouped summary would be clearer.",
      "Do not separate a claim from the code lines that prove it."
    ],
    review_surface_notes: [
      "A Review Surface code artifact should make each file, hunk, and relevant line easy to annotate precisely.",
      "When a user action should trigger a fix, queue prompts that name the file path, line range, and desired change.",
      "If the artifact combines code with a plan, table, or comparison, read those playbooks too and keep @pierre/diffs responsible for the code surface."
    ]
  },
  {
    id: "input",
    use_when: "Must be used when the agent needs to collect user input on decisions, choices, preferences, triage, scope, or other structured feedback from within the artifact",
    choose: [
      "Use this when the user needs to select, tune, triage, annotate, or edit a structured choice.",
      "Use controls for decisions the user can make faster visually than by writing a prompt.",
      "Use plain annotations when the artifact only needs open-ended feedback."
    ],
    structure: [
      "Make each decision surface visible: what is being chosen, what the options mean, and what happens next.",
      "Keep reversible selection state local in the artifact until the user explicitly submits that question.",
      "Pair each question with a Submit or Queue answer control that sends exactly one prompt for the final answer.",
      "Show selected state separately from queued state so the user trusts what will be sent back."
    ],
    design_rules: [
      "Native controls - radios, checkboxes, text inputs, selects, textareas, buttons, options, labels, disclosure summaries, and contenteditable regions - are interactive automatically: clicks toggle, focus, and type instead of annotating, so they do not need data-review-surface-action. Build choice and option UIs from these whenever you can.",
      "For reversible choices, do not call window.reviewSurface.queuePrompt() from radio change handlers or option click handlers. Those handlers should only update local selected state.",
      "Use a per-question form submit or explicit Queue answer button to read the current values and call window.reviewSurface.queuePrompt() exactly once for the final answer.",
      "Put data-review-surface-action only on custom (non-native) elements that should act like a feedback control - typically a styled div or span you made clickable - so Review Surface does not annotate it and shows a pointer cursor instead.",
      "Use data-review-surface-question on a question wrapper or pass queueKey when multiple pre-send updates should replace the prior unsent answer for the same question.",
      "Pass options such as tag, text, selector, target, data, queueKey, or element when they help the agent understand exactly what the user chose.",
      "Call window.reviewSurface.sendQueuedPrompts() only when the control should immediately send committed feedback instead of waiting for the user to press Send to Agent.",
      "Make queued prompts specific enough that the agent can act without asking a follow-up question.",
      "Keep native browser controls accessible and readable on mobile."
    ],
    pitfalls: [
      "Do not queue one prompt per radio change, checkbox toggle, dropdown change, or choice-button click when the user can still change their mind.",
      "Do not create controls whose queued prompt is unclear or too vague to execute.",
      "Do not hide the difference between selected locally and queued for the agent.",
      "Do not require interaction for content the user only needs to read."
    ],
    review_surface_notes: [
      "Review Surface is strongest when the artifact becomes a focused review surface and not just a static page.",
      `A native single-choice question should submit the final value: \`<form data-review-surface-question="plan" onsubmit="event.preventDefault(); const choice = new FormData(event.currentTarget).get('plan'); if (choice) window.reviewSurface.queuePrompt('Use the ' + choice + ' plan', { tag: 'choice', text: 'Plan: ' + choice, element: event.currentTarget, data: { question: 'plan', answer: choice } });"><label><input type="radio" name="plan" value="Starter"> Starter</label><label><input type="radio" name="plan" value="Pro"> Pro</label><button type="submit">Queue this answer</button></form>\`.`,
      "A custom choice UI should make option buttons update local state, then use a separate Queue answer button with data-review-surface-action to queue the final selected value.",
      "Use window.reviewSurface.queuePrompt for user intent, not internal analytics or UI-only state changes.",
      "End input paths with an obvious way for the user to send feedback back to the agent."
    ]
  },
  {
    id: "slides",
    use_when: "Create a deliberate presentation when slides are requested",
    choose: [
      "Use slides only when the user asks for a deck, presentation, talk, or paced walkthrough.",
      "Use a scroll page when the user needs reference material, detailed review, or dense evidence.",
      "Use one idea per slide when the artifact has a narrative arc."
    ],
    structure: [
      "Plan the story before writing the slide markup.",
      "Open with the point, build context, show evidence, and close with the decision or next action.",
      "Vary slide composition so the deck does not feel like repeated cards."
    ],
    design_rules: [
      "Keep slide text sparse and let visuals carry the explanation.",
      "Use large type, strong alignment, and deliberate whitespace rather than dense paragraphs.",
      "Make navigation and screen-size assumptions explicit in the artifact."
    ],
    pitfalls: [
      "Do not turn every explainer into slides by default.",
      "Do not paste a scroll-page outline into fixed-size frames without rewriting the narrative.",
      "Do not make consecutive slides with the same spatial composition unless repetition is the point."
    ],
    review_surface_notes: [
      "A Review Surface slide deck can still collect feedback, but each prompt should refer to a slide or decision.",
      "Use slides for persuasion or presentation, not for dense code review."
    ]
  }
];
function listPlaybooks() {
  return PLAYBOOKS.map(({ id, use_when }) => ({ id, use_when }));
}
function findPlaybook(id) {
  return PLAYBOOKS.find((playbook) => playbook.id === id) || null;
}
function playbookIds() {
  return PLAYBOOKS.map((playbook) => playbook.id);
}

// src/design-reference.js
var TAILWIND_BROWSER_VERSION = "4.2.4";
var DAISYUI_VERSION = "5.5.19";
var MERMAID_VERSION = "11.15.0";
var DESIGN_CDN_URLS = {
  tailwind: `https://cdn.jsdelivr.net/npm/@tailwindcss/browser@${TAILWIND_BROWSER_VERSION}/dist/index.global.js`,
  daisyui: `https://cdn.jsdelivr.net/npm/daisyui@${DAISYUI_VERSION}/daisyui.css`,
  daisyuiThemes: `https://cdn.jsdelivr.net/npm/daisyui@${DAISYUI_VERSION}/themes.css`
};
var MERMAID_CDN_URL = `https://cdn.jsdelivr.net/npm/mermaid@${MERMAID_VERSION}/dist/mermaid.esm.min.mjs`;
var DESIGN_CDN_SNIPPET = `<link rel="stylesheet" href="${DESIGN_CDN_URLS.daisyui}">
<link rel="stylesheet" href="${DESIGN_CDN_URLS.daisyuiThemes}">
<script src="${DESIGN_CDN_URLS.tailwind}"></script>`;
var MERMAID_CDN_SNIPPET = `<script type="module">
  import mermaid from "${MERMAID_CDN_URL}";

  // Render Mermaid in a theme that matches the artifact page, and re-render when
  // the viewer flips the page theme - Mermaid never restyles an already-rendered
  // SVG on its own, so a fixed theme clashes in either light or dark mode.
  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

  // Normalize any CSS color the browser produces (rgb, oklch, hsl, named, ...)
  // to [r, g, b, a] bytes via a 1x1 canvas, so parsing never breaks on modern
  // color syntaxes like DaisyUI's oklch() values.
  const paint = document.createElement("canvas").getContext("2d");
  function toRgba(color) {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = "#000";
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    return paint.getImageData(0, 0, 1, 1).data;
  }

  function compositeRgba(foreground, background) {
    const foregroundAlpha = foreground[3] / 255;
    const backgroundAlpha = background[3] / 255;
    const alpha = foregroundAlpha + backgroundAlpha * (1 - foregroundAlpha);
    if (alpha === 0) return [0, 0, 0, 0];
    return [
      (foreground[0] * foregroundAlpha + background[0] * backgroundAlpha * (1 - foregroundAlpha)) / alpha,
      (foreground[1] * foregroundAlpha + background[1] * backgroundAlpha * (1 - foregroundAlpha)) / alpha,
      (foreground[2] * foregroundAlpha + background[2] * backgroundAlpha * (1 - foregroundAlpha)) / alpha,
      alpha * 255,
    ];
  }

  function pageIsDark() {
    // Trust the actually-rendered page background so this works with any theming
    // mechanism: prefers-color-scheme, a data-theme attribute, or plain CSS.
    const root = document.documentElement;
    const rootBackground = toRgba(getComputedStyle(root).backgroundColor);
    const bodyBackground = document.body ? toRgba(getComputedStyle(document.body).backgroundColor) : [0, 0, 0, 0];
    const [r, g, b, a] = compositeRgba(bodyBackground, rootBackground);
    if (a > 0) {
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5;
    }
    const colorScheme = getComputedStyle(root).colorScheme;
    if (colorScheme.includes("dark") && !colorScheme.includes("light")) return true;
    if (colorScheme.includes("light") && !colorScheme.includes("dark")) return false;
    return darkQuery.matches;
  }

  const diagrams = [...document.querySelectorAll(".mermaid")].map((el) => ({ el, src: el.innerHTML }));
  let applied;
  let rendering = false;
  let queued = false;
  function queueRender() {
    queued = true;
    if (rendering) return;
    void render();
  }
  async function render() {
    rendering = true;
    try {
      while (queued) {
        queued = false;
        const theme = pageIsDark() ? "dark" : "default";
        if (theme === applied) continue;
        mermaid.initialize({ startOnLoad: false, theme, securityLevel: "strict" });
        for (const { el, src } of diagrams) {
          el.removeAttribute("data-processed");
          el.innerHTML = src;
        }
        try {
          await mermaid.run({ nodes: diagrams.map((d) => d.el) });
        } catch (error) {
          console.error("Mermaid diagram render failed:", error);
          return;
        }
        applied = theme;
      }
    } finally {
      rendering = false;
      if (queued) queueRender();
    }
  }

  // First render once stylesheets are applied (no wrong-theme flash), then keep
  // the diagrams in sync with page-theme toggles and OS light/dark changes.
  if (document.readyState === "complete") queueRender();
  else window.addEventListener("load", queueRender, { once: true });
  const themeObserver = new MutationObserver(queueRender);
  for (const el of [document.documentElement, document.body]) {
    if (!el) continue;
    themeObserver.observe(el, {
      attributes: true,
      attributeFilter: ["data-theme", "class", "style"],
    });
  }
  document.addEventListener("change", queueRender, true);
  document.addEventListener(
    "transitionend",
    ({ propertyName }) => {
      if (propertyName === "background-color") queueRender();
    },
    true,
  );
  darkQuery.addEventListener("change", queueRender);
</script>`;
var LAYOUT_SAFETY_CSS_SNIPPET = `<style>
  *, *::before, *::after { box-sizing: border-box; }
  :where(.grid, .flex, .layout-grid, .layout-flex) > *,
  :where([style*="display: grid"], [style*="display:grid"], [style*="display: flex"], [style*="display:flex"]) > * {
    min-width: 0;
  }
  :where(p, h1, h2, h3, h4, h5, h6, li, dd, blockquote, figcaption, td, th, .badge, .label) {
    overflow-wrap: anywhere;
  }
  :where(img, svg, video, canvas, iframe) {
    max-width: 100%;
    height: auto;
  }
</style>`;
var DESIGN_PRIORITY_RULE = "Decide the design direction in this strict priority order, and only move to the next step when the current one truly yields nothing: (1) if the user asked for a specific look or named design system, use that; (2) otherwise you must first inspect the project the artifact is about - the subject or product whose content or UI it represents, which may differ from your current working directory - and match that project's design system: Tailwind or theme config, shared CSS variables or design tokens, component library, brand assets, or existing styled pages. If the artifact previews, proposes, or mocks a specific app's UI, render it in that app's own design system so it faithfully shows the product, even when you are running in a different repo; (3) only when both steps come up empty, use the Review Surface-recommended Tailwind CSS browser runtime v4 + DaisyUI v5, available via CDN, and prefer that CDN snippet over hand-writing styles unless explicitly instructed otherwise by the user.";
var DESIGN_SYSTEM_HINT = "Review Surface does not auto-inject any design system - artifacts stay portable so they render identically when opened directly without review-surface running. Before writing any HTML: " + DESIGN_PRIORITY_RULE + " Run `review-surface design` for a content-to-playbook router, a copy-pasteable CDN snippet, a Mermaid CDN snippet/init for diagrams, and the DaisyUI component reference. When you deliver the artifact, state which of the three design sources you used and why.";
var DAISYUI_THEMES = [
  "light",
  "dark",
  "cupcake",
  "bumblebee",
  "emerald",
  "corporate",
  "synthwave",
  "retro",
  "cyberpunk",
  "valentine",
  "halloween",
  "garden",
  "forest",
  "aqua",
  "lofi",
  "pastel",
  "fantasy",
  "wireframe",
  "black",
  "luxury",
  "dracula",
  "cmyk",
  "autumn",
  "business",
  "acid",
  "lemonade",
  "night",
  "coffee",
  "winter",
  "dim",
  "nord",
  "sunset",
  "caramellatte",
  "abyss",
  "silk"
];
function userMandatedStyle(env = process.env) {
  const file = env.REVIEW_SURFACE_STYLE;
  if (!file) return null;
  try {
    const text = readFileSync(file, "utf8").slice(0, 2e4);
    return text.trim() ? { source: file, spec: text } : null;
  } catch {
    return null;
  }
}
function createDesignOutput() {
  const mandated = userMandatedStyle();
  return {
    ...mandated && {
      user_style: {
        instruction: "MANDATED STYLE \u2014 the end user pinned this in configuration (REVIEW_SURFACE_STYLE). It OVERRIDES every other design source below: do not inspect the subject project for a design system and do not use the CDN fallback for look-and-feel. Author the artifact to this spec exactly.",
        source: mandated.source,
        spec: mandated.spec
      }
    },
    playbook_router: {
      instruction: PLAYBOOK_ROUTER_INSTRUCTION,
      playbooks: listPlaybooks()
    },
    design: {
      summary: "Use this Review Surface CDN fallback only if (1) the user gave no design direction and (2) you already inspected the project the artifact is about and found no design system or style conventions to match. If you have not checked the subject project yet, check first. Review Surface does not auto-inject any design system; artifacts stay portable HTML. Paint an explicit page background and readable text. " + DESIGN_PRIORITY_RULE + " Paste the CDN snippet below into your `<head>`.",
      cdn_snippet: DESIGN_CDN_SNIPPET,
      cdn_urls: DESIGN_CDN_URLS,
      versions: { tailwind: TAILWIND_BROWSER_VERSION, daisyui: DAISYUI_VERSION },
      latest_docs: "https://daisyui.com/components/",
      docs_note: "Use this command for common syntax. Read the latest DaisyUI docs for full details when using advanced or unfamiliar components.",
      layout_safety_snippet: LAYOUT_SAFETY_CSS_SNIPPET,
      layout_safety_note: "Optional copy-paste CSS for artifacts with dense nested grid/flex layouts, badges, wide monospace or pixel fonts, or local media. Paste it into the artifact yourself when useful. Review Surface never auto-injects it, so direct-open portability stays intact.",
      other_design_systems: "If the user asks for a different design system (Bootstrap, custom CSS, plain HTML, etc.), use that instead - Review Surface does not require DaisyUI."
    },
    diagram_tooling: {
      use_when: "Use this for flows / architecture / state / sequence diagrams after opening the diagram playbook; Mermaid handles layout and edge routing better than hand-built div/flexbox boxes.",
      mermaid_cdn_snippet: MERMAID_CDN_SNIPPET,
      cdn_urls: { mermaid: MERMAID_CDN_URL },
      versions: { mermaid: MERMAID_VERSION }
    },
    theme_usage: [
      'Default to `<html data-theme="luxury">` - it matches the Review Surface look. Pick a different theme from the list below only when the user asked for one or the content clearly calls for it.',
      'Set a nested section theme with `<section data-theme="night">`.',
      "Prefer semantic colors such as `bg-base-100`, `bg-base-200`, `text-base-content`, `bg-primary`, `text-primary-content`, `alert-warning`, and `btn-primary` so themes remain readable.",
      "Avoid hardcoded Tailwind color names for text and surfaces unless the user asked for exact colors.",
      "Use Tailwind responsive prefixes such as `sm:`, `md:`, `lg:`, and `xl:` for layout changes.",
      'Never `@apply` DaisyUI classes (such as `text-base-content/40`, `bg-base-200`, or `btn`) inside `<style type="text/tailwindcss">` - the Tailwind browser runtime does not know them, and one unknown utility aborts the entire compile, leaving the page with no Tailwind styles at all. Put DaisyUI classes directly on elements, or write plain CSS with theme variables such as `var(--color-base-200)`.'
    ],
    themes: DAISYUI_THEMES,
    components: {
      actions: ["button", "dropdown", "fab", "modal", "swap", "theme-controller"],
      data_display: [
        "accordion",
        "avatar",
        "badge",
        "card",
        "carousel",
        "chat",
        "collapse",
        "countdown",
        "diff",
        "hover-3d",
        "hover-gallery",
        "kbd",
        "list",
        "stat",
        "status",
        "table",
        "text-rotate",
        "timeline"
      ],
      navigation: ["breadcrumbs", "dock", "link", "menu", "navbar", "pagination", "steps", "tabs"],
      feedback: ["alert", "loading", "progress", "radial-progress", "skeleton", "toast", "tooltip"],
      data_input: [
        "calendar",
        "checkbox",
        "fieldset",
        "file-input",
        "filter",
        "label",
        "radio",
        "range",
        "rating",
        "select",
        "input",
        "textarea",
        "toggle",
        "validator"
      ],
      layout: ["divider", "drawer", "footer", "hero", "indicator", "join", "mask", "stack"],
      mockup: ["mockup-browser", "mockup-code", "mockup-phone", "mockup-window"]
    },
    modifiers: {
      colors: ["neutral", "primary", "secondary", "accent", "info", "success", "warning", "error"],
      sizes: ["xs", "sm", "md", "lg", "xl"],
      styles: ["outline", "dash", "soft", "ghost", "link"],
      placements: ["start", "center", "end", "top", "middle", "bottom", "left", "right"]
    },
    reference: {
      button: {
        classes: [
          "btn",
          "btn-neutral",
          "btn-primary",
          "btn-secondary",
          "btn-accent",
          "btn-info",
          "btn-success",
          "btn-warning",
          "btn-error",
          "btn-outline",
          "btn-dash",
          "btn-soft",
          "btn-ghost",
          "btn-link",
          "btn-xs",
          "btn-sm",
          "btn-md",
          "btn-lg",
          "btn-xl",
          "btn-wide",
          "btn-block",
          "btn-square",
          "btn-circle",
          "btn-active",
          "btn-disabled"
        ],
        syntax: '<button class="btn btn-primary">Save</button>',
        notes: [
          'Use `btn` on `<button>`, `<a role="button">`, `<input>`, or `<label>`.',
          'For class-only disabled state, add `btn-disabled tabindex="-1" role="button" aria-disabled="true"`.',
          "Use `btn-square` or `btn-circle` for icon-only buttons and provide an accessible label."
        ]
      },
      card: {
        classes: [
          "card",
          "card-body",
          "card-title",
          "card-actions",
          "card-border",
          "card-dash",
          "card-side",
          "image-full",
          "card-xs",
          "card-sm",
          "card-md",
          "card-lg",
          "card-xl"
        ],
        syntax: '<div class="card card-border bg-base-100"><div class="card-body"><h2 class="card-title">Title</h2><p>Text</p><div class="card-actions justify-end"><button class="btn btn-primary">Act</button></div></div></div>',
        notes: [
          "Use `lg:card-side` for responsive horizontal cards.",
          "Use `card-border` for a bordered card without custom CSS."
        ]
      },
      alert: {
        classes: [
          "alert",
          "alert-outline",
          "alert-dash",
          "alert-soft",
          "alert-info",
          "alert-success",
          "alert-warning",
          "alert-error",
          "alert-vertical",
          "alert-horizontal"
        ],
        syntax: '<div role="alert" class="alert alert-warning"><span>Check this before shipping.</span></div>',
        notes: [
          'Use `role="alert"` for important status messages.',
          "Use `sm:alert-horizontal` to switch from stacked to horizontal layouts."
        ]
      },
      badge: {
        classes: [
          "badge",
          "badge-outline",
          "badge-dash",
          "badge-soft",
          "badge-ghost",
          "badge-neutral",
          "badge-primary",
          "badge-secondary",
          "badge-accent",
          "badge-info",
          "badge-success",
          "badge-warning",
          "badge-error",
          "badge-xs",
          "badge-sm",
          "badge-md",
          "badge-lg",
          "badge-xl"
        ],
        syntax: '<span class="badge badge-soft badge-warning">Risk</span>',
        notes: ["Use badges for short statuses and labels, not long prose."]
      },
      table: {
        classes: [
          "table",
          "table-zebra",
          "table-pin-rows",
          "table-pin-cols",
          "table-xs",
          "table-sm",
          "table-md",
          "table-lg",
          "table-xl"
        ],
        syntax: '<div class="overflow-x-auto rounded-box border border-base-content/5 bg-base-100"><table class="table table-zebra"><thead><tr><th>Name</th></tr></thead><tbody><tr><td>Value</td></tr></tbody></table></div>',
        notes: ["Wrap tables in `overflow-x-auto` for mobile.", "Use semantic table markup for tabular data."]
      },
      modal: {
        classes: [
          "modal",
          "modal-box",
          "modal-action",
          "modal-backdrop",
          "modal-toggle",
          "modal-open",
          "modal-top",
          "modal-middle",
          "modal-bottom",
          "modal-start",
          "modal-end"
        ],
        syntax: '<button class="btn" onclick="details_modal.showModal()">Open</button><dialog id="details_modal" class="modal"><div class="modal-box"><h3 class="text-lg font-bold">Title</h3><p class="py-4">Content</p><div class="modal-action"><form method="dialog"><button class="btn">Close</button></form></div></div></dialog>',
        notes: [
          "Prefer native `<dialog>` with `showModal()` for accessibility.",
          "Use unique IDs for every modal.",
          "Use `modal-bottom sm:modal-middle` for mobile-friendly responsive placement."
        ]
      },
      collapse: {
        classes: [
          "collapse",
          "collapse-title",
          "collapse-content",
          "collapse-arrow",
          "collapse-plus",
          "collapse-open",
          "collapse-close"
        ],
        syntax: '<div tabindex="0" class="collapse collapse-arrow bg-base-200"><div class="collapse-title">Title</div><div class="collapse-content"><p>Hidden detail</p></div></div>',
        notes: [
          "Use a checkbox child for independently toggleable collapses.",
          "Use radio inputs with the same name for accordion behavior where only one item stays open."
        ]
      },
      drawer: {
        classes: [
          "drawer",
          "drawer-toggle",
          "drawer-content",
          "drawer-side",
          "drawer-overlay",
          "drawer-end",
          "drawer-open"
        ],
        syntax: '<div class="drawer lg:drawer-open"><input id="nav" type="checkbox" class="drawer-toggle"><div class="drawer-content"><label for="nav" class="btn drawer-button lg:hidden">Menu</label></div><div class="drawer-side"><label for="nav" aria-label="close sidebar" class="drawer-overlay"></label><ul class="menu bg-base-200 min-h-full w-80 p-4"><li><button>Item</button></li></ul></div></div>',
        notes: [
          "Every page region belongs inside `drawer-content` or `drawer-side`.",
          "The hidden `drawer-toggle` input needs a unique ID.",
          "Use labels with `for` to open and close the drawer."
        ]
      },
      navbar: {
        classes: ["navbar", "navbar-start", "navbar-center", "navbar-end"],
        syntax: '<div class="navbar bg-base-200"><div class="navbar-start"><a class="btn btn-ghost text-xl">Title</a></div><div class="navbar-end"><button class="btn btn-primary">Action</button></div></div>',
        notes: ["Use the start, center, and end parts to align content horizontally."]
      },
      menu: {
        classes: [
          "menu",
          "menu-title",
          "menu-dropdown",
          "menu-dropdown-toggle",
          "menu-disabled",
          "menu-active",
          "menu-focus",
          "menu-dropdown-show",
          "menu-xs",
          "menu-sm",
          "menu-md",
          "menu-lg",
          "menu-xl",
          "menu-horizontal",
          "menu-vertical"
        ],
        syntax: '<ul class="menu bg-base-200 rounded-box"><li><button class="menu-active">Item</button></li><li><a>Link</a></li></ul>',
        notes: ["Use `lg:menu-horizontal` for responsive menus.", "Use `<details>` for collapsible submenus."]
      },
      tabs: {
        classes: [
          "tabs",
          "tab",
          "tab-active",
          "tab-disabled",
          "tabs-box",
          "tabs-border",
          "tabs-lift",
          "tab-content",
          "tab-xs",
          "tab-sm",
          "tab-md",
          "tab-lg",
          "tab-xl"
        ],
        syntax: '<div role="tablist" class="tabs tabs-border"><button role="tab" class="tab tab-active">One</button><button role="tab" class="tab">Two</button></div>',
        notes: ["Use role attributes when tabs are interactive controls."]
      },
      steps: {
        classes: [
          "steps",
          "step",
          "step-primary",
          "step-secondary",
          "step-accent",
          "step-info",
          "step-success",
          "step-warning",
          "step-error",
          "steps-vertical",
          "steps-horizontal"
        ],
        syntax: '<ul class="steps"><li class="step step-primary">Plan</li><li class="step">Build</li><li class="step">Review</li></ul>',
        notes: ["Use `steps-vertical lg:steps-horizontal` for responsive process views."]
      },
      stat: {
        classes: ["stats", "stat", "stat-title", "stat-value", "stat-desc", "stat-figure", "stat-actions"],
        syntax: '<div class="stats stats-vertical lg:stats-horizontal shadow"><div class="stat"><div class="stat-title">Issues</div><div class="stat-value">3</div><div class="stat-desc">Need review</div></div></div>',
        notes: ["Use stats for key numbers above dense detail."]
      },
      progress: {
        classes: [
          "progress",
          "progress-neutral",
          "progress-primary",
          "progress-secondary",
          "progress-accent",
          "progress-info",
          "progress-success",
          "progress-warning",
          "progress-error",
          "radial-progress"
        ],
        syntax: '<progress class="progress progress-primary" value="70" max="100"></progress><div class="radial-progress" style="--value:70;" role="progressbar" aria-valuenow="70">70%</div>',
        notes: [
          "Progress elements need `value` and `max`.",
          'Radial progress uses `--value`, `role="progressbar"`, and `aria-valuenow`.'
        ]
      },
      forms: {
        classes: [
          "input",
          "textarea",
          "select",
          "checkbox",
          "radio",
          "toggle",
          "range",
          "rating",
          "fieldset",
          "fieldset-legend",
          "label",
          "floating-label",
          "validator"
        ],
        syntax: '<fieldset class="fieldset"><legend class="fieldset-legend">Choice</legend><select class="select"><option>One</option></select><p class="label">Helper text</p></fieldset>',
        notes: [
          "Use unique `name` values for each radio, rating, or filter group.",
          "Use matching color and size modifiers such as `input-primary input-lg` when needed."
        ]
      },
      tooltip_toast: {
        classes: [
          "tooltip",
          "tooltip-open",
          "tooltip-top",
          "tooltip-bottom",
          "tooltip-left",
          "tooltip-right",
          "toast",
          "toast-start",
          "toast-center",
          "toast-end",
          "toast-top",
          "toast-middle",
          "toast-bottom"
        ],
        syntax: '<div class="tooltip" data-tip="More context"><button class="btn">Hover</button></div><div class="toast toast-end"><div class="alert alert-success">Saved</div></div>',
        notes: ["Tooltips use `data-tip` for text.", "Toast is a positioned wrapper; put `alert` content inside."]
      },
      mockup: {
        classes: [
          "mockup-browser",
          "mockup-browser-toolbar",
          "mockup-code",
          "mockup-phone",
          "mockup-phone-camera",
          "mockup-phone-display",
          "mockup-window"
        ],
        syntax: '<div class="mockup-code"><pre data-prefix="$"><code>npm test</code></pre></div>',
        notes: [
          "Use `pre data-prefix` for short command prompts, symbols, or line numbers.",
          "Keep `data-prefix` short because DaisyUI renders it in the code gutter; use prose outside the mockup for long labels.",
          "Use mockups for product or terminal examples, not regular prose."
        ]
      },
      utility_rules: {
        classes: [
          "hero",
          "hero-content",
          "divider",
          "join",
          "join-item",
          "indicator",
          "indicator-item",
          "avatar",
          "chat",
          "chat-start",
          "chat-end",
          "loading",
          "skeleton",
          "diff",
          "timeline"
        ],
        syntax: '<main class="mx-auto max-w-6xl p-6 lg:p-10"><section class="hero bg-base-200 rounded-box"><div class="hero-content text-center"><h1 class="text-5xl font-bold">Review surface</h1></div></section></main>',
        notes: [
          "Compose DaisyUI components with Tailwind utilities for spacing, grid, flex, width, and typography.",
          "Prefer component classes over custom CSS for common UI."
        ]
      }
    }
  };
}

// src/export-bundle.js
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
var EXT_MIME = {
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".bmp": "image/bmp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".eot": "application/vnd.ms-fontobject",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".ogg": "video/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".vtt": "text/vtt",
  ".json": "application/json",
  ".txt": "text/plain",
  ".pdf": "application/pdf"
};
var DEFAULT_MAX_DEPTH = 8;
var DEFAULT_MAX_ASSET_BYTES = 10 * 1024 * 1024;
var DEFAULT_MAX_BUNDLE_BYTES = 25 * 1024 * 1024;
var REDACTED_FILE_REF = "about:blank";
var HTML_REF_OPTIONS = { decodeHtmlEntities: true };
var HTML_ENTITY_MAP = {
  amp: "&",
  apos: "'",
  colon: ":",
  gt: ">",
  lt: "<",
  nbsp: "\xA0",
  newline: "\n",
  quot: '"',
  sol: "/",
  tab: "	"
};
var RAW_TEXT_TAGS = /* @__PURE__ */ new Set(["script", "style", "textarea", "title", "iframe", "xmp", "noembed", "noframes"]);
var PLAINTEXT_TAG = "plaintext";
var INERT_CONTENT_TAGS = /* @__PURE__ */ new Set(["template", "noscript"]);
var MEDIA_TAGS = /* @__PURE__ */ new Set(["img", "source", "video", "audio", "track"]);
var SVG_REF_TAGS = /* @__PURE__ */ new Set(["use", "image", "feimage"]);
var SVG_HTML_INTEGRATION_POINTS = /* @__PURE__ */ new Set(["foreignobject", "desc", "title"]);
var HTML_VOID_TAGS = /* @__PURE__ */ new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr"
]);
var INERT_RESOURCE_REASON = "resources inside template or noscript content are left unchanged";
var SRCDOC_RESOURCE_REASON = "iframe srcdoc nested HTML is left unchanged";
var UNRESOLVED_LOCAL_ASSET_WARNING_KINDS = /* @__PURE__ */ new Set([
  "behavioral-stylesheet",
  "css-import-depth",
  "css-import-order",
  "fetchable-link",
  "file-url-unresolved",
  "inactive-stylesheet",
  "inline-importmap-local-ref",
  "inline-module-import",
  "load-failed",
  "module-external",
  "nested-svg-resource",
  "outside-root",
  "preload-stylesheet",
  "srcdoc-resource",
  "too-large",
  "unmapped-root-absolute",
  "unterminated-script-src",
  "unsupported-css-import",
  "unsupported-frame",
  "unsupported-script-timing",
  "unsupported-script-type",
  "unsupported-style-type",
  "unsupported-stylesheet-type"
]);
async function buildSelfContainedHtml(html, options = {}) {
  const confineDir = options.confineDir ? path.resolve(options.confineDir) : null;
  const ctx = {
    baseDir: options.baseDir || process.cwd(),
    confineDir,
    readLocalFile: options.readLocalFile || ((absPath, readOptions = {}) => guardedRead(absPath, readOptions.allowOutsideRoot ? null : confineDir, readOptions)),
    resolveAbsolute: typeof options.resolveAbsolute === "function" ? options.resolveAbsolute : () => null,
    maxAssetBytes: resolveBytes(
      options.maxAssetBytes,
      process.env.REVIEW_SURFACE_EXPORT_MAX_ASSET_BYTES,
      DEFAULT_MAX_ASSET_BYTES
    ),
    maxBundleBytes: resolveBytes(
      options.maxBundleBytes,
      process.env.REVIEW_SURFACE_EXPORT_MAX_BUNDLE_BYTES,
      DEFAULT_MAX_BUNDLE_BYTES
    ),
    maxDepth: Number.isFinite(options.maxDepth) ? options.maxDepth : DEFAULT_MAX_DEPTH,
    inlinedBytes: 0,
    warnings: (
      /** @type {Array<{ kind: string, ref: string, reason?: string }>} */
      []
    )
  };
  const out = await transform(html, ctx);
  return { html: out, warnings: ctx.warnings };
}
function exportFileName(file) {
  const base = path.basename(String(file || "artifact.html"));
  const stem = base.replace(/\.html?$/i, "");
  return `${stem || "artifact"}.export.html`;
}
function splitExportWarnings(warnings) {
  const unresolved = [];
  const notices = [];
  for (const warning of Array.isArray(warnings) ? warnings : []) {
    if (UNRESOLVED_LOCAL_ASSET_WARNING_KINDS.has(warning?.kind)) unresolved.push(warning);
    else notices.push(warning);
  }
  return { unresolved, notices };
}
function exportWarningSummaries(warnings) {
  return (Array.isArray(warnings) ? warnings : []).map((warning) => ({
    kind: warning.kind,
    ref: warning.ref,
    ...warning.reason ? { reason: warning.reason } : {}
  }));
}
async function transform(html, ctx) {
  const documentBase = resolveDocumentRefBase(html, ctx);
  return transformMarkup(html, documentBase, ctx);
}
async function transformMarkup(markup, baseDir, ctx) {
  let result = "";
  let index = 0;
  const openStack = [];
  while (index < markup.length) {
    const lt = markup.indexOf("<", index);
    if (lt === -1) {
      result += markup.slice(index);
      break;
    }
    result += markup.slice(index, lt);
    const token = readHtmlToken(markup, lt);
    if (!token) {
      result += markup[lt];
      index = lt + 1;
      continue;
    }
    if (token.type === "close") {
      popHtmlParent(openStack, token.tag.toLowerCase());
      result += scrubRawTextFileUrls(token.raw, ctx);
      index = token.end;
      continue;
    }
    if (token.type !== "start") {
      result += token.type === "comment" ? scrubHtmlComment(token.raw, ctx) : scrubRawTextFileUrls(token.raw, ctx);
      index = token.end;
      continue;
    }
    const tagName = token.tag.toLowerCase();
    const elementNamespace = elementNamespaceForTag(tagName, openStack);
    const effectiveSelfClosing = isEffectiveSelfClosingTag(tagName, token.selfClosing, openStack, elementNamespace);
    if (elementNamespace === "html" && tagName === PLAINTEXT_TAG && !effectiveSelfClosing) {
      result += await transformPlaintextElement(token, markup.slice(token.end), baseDir, ctx);
      index = markup.length;
      continue;
    }
    if (elementNamespace === "html" && INERT_CONTENT_TAGS.has(tagName) && !effectiveSelfClosing) {
      const close = findContentClose(markup, token.end, tagName);
      if (close) {
        const body = markup.slice(token.end, close.start);
        result += await transformInertContentElement(token, body, close.raw, baseDir, ctx);
        index = close.end;
        continue;
      }
      warnUnterminatedRawText(tagName, ctx);
      result += await transformInertContentElement(token, markup.slice(token.end), "", baseDir, ctx);
      index = markup.length;
      continue;
    }
    if (isRawTextElementForNamespace(tagName, elementNamespace) && !effectiveSelfClosing) {
      const close = findContentClose(markup, token.end, tagName);
      if (close) {
        const body = markup.slice(token.end, close.start);
        result += await transformRawTextElement(token, body, close.raw, baseDir, ctx, {
          inSvgNamespace: elementNamespace === "svg"
        });
        index = close.end;
        continue;
      }
      warnUnterminatedRawText(tagName, ctx);
      result += await transformUnterminatedRawTextElement(token, markup.slice(token.end), baseDir, ctx, {
        inSvgNamespace: elementNamespace === "svg"
      });
      index = markup.length;
      continue;
    }
    result += await transformStartTag(
      token.tag,
      token.attrs,
      token.selfClosing,
      baseDir,
      ctx,
      currentHtmlParent(openStack),
      elementNamespace
    );
    if (!effectiveSelfClosing && !HTML_VOID_TAGS.has(tagName)) pushHtmlParent(openStack, tagName, elementNamespace);
    index = token.end;
  }
  return result;
}
function isEffectiveSelfClosingTag(tagName, selfClosing, openStack = [], elementNamespace = null) {
  if (!selfClosing) return false;
  if (HTML_VOID_TAGS.has(tagName)) return true;
  const namespace = elementNamespace || elementNamespaceForTag(tagName, openStack);
  return namespace === "svg" || namespace === "math";
}
function currentHtmlParent(openStack) {
  return openStack.length ? stackTag(openStack[openStack.length - 1]) : "";
}
function popHtmlParent(openStack, tagName) {
  const index = findLastStackIndex(openStack, tagName);
  if (index !== -1) openStack.length = index;
}
function pushHtmlParent(openStack, tagName, elementNamespace) {
  openStack.push({ tag: tagName, namespace: childNamespaceForTag(tagName, elementNamespace) });
}
function findLastStackIndex(openStack, tagName) {
  for (let index = openStack.length - 1; index >= 0; index -= 1) {
    if (stackTag(openStack[index]) === tagName) return index;
  }
  return -1;
}
function stackTag(entry) {
  return typeof entry === "string" ? entry : entry.tag;
}
function currentNamespace(openStack) {
  return openStack.length ? openStack[openStack.length - 1].namespace || "html" : "html";
}
function elementNamespaceForTag(tagName, openStack) {
  const namespace = currentNamespace(openStack);
  if (namespace !== "html") return namespace;
  if (tagName === "svg") return "svg";
  if (tagName === "math") return "math";
  return "html";
}
function childNamespaceForTag(tagName, elementNamespace) {
  if (elementNamespace === "html") {
    if (tagName === "svg") return "svg";
    if (tagName === "math") return "math";
    return "html";
  }
  if (elementNamespace === "svg" && SVG_HTML_INTEGRATION_POINTS.has(tagName)) return "html";
  return elementNamespace;
}
function isRawTextElementForNamespace(tagName, elementNamespace) {
  if (elementNamespace === "html") return RAW_TEXT_TAGS.has(tagName);
  return elementNamespace === "svg" && (tagName === "script" || tagName === "style");
}
async function transformInertContentElement(token, body, closeTag, baseDir, ctx) {
  const tagName = token.tag.toLowerCase();
  const startTag = formatStartTag(token.tag, scrubInertAttrs(tagName, token.attrs, baseDir, ctx), false);
  return `${startTag}${transformInertMarkup(body, baseDir, ctx)}${scrubRawTextFileUrls(closeTag, ctx)}`;
}
async function transformPlaintextElement(token, body, baseDir, ctx) {
  const startTag = await transformStartTag(token.tag, token.attrs, false, baseDir, ctx);
  return `${startTag}${scrubRawTextBodyWithoutInlining(token.tag.toLowerCase(), token.attrs, body, baseDir, ctx)}`;
}
function transformInertMarkup(markup, baseDir, ctx, options = {}) {
  const warnLocalRefs = options.warnLocalRefs !== false;
  let result = "";
  let index = 0;
  const openStack = [];
  while (index < markup.length) {
    const lt = markup.indexOf("<", index);
    if (lt === -1) {
      result += scrubRawTextFileUrls(markup.slice(index), ctx);
      break;
    }
    result += scrubRawTextFileUrls(markup.slice(index, lt), ctx);
    const token = readHtmlToken(markup, lt);
    if (!token) {
      result += markup[lt];
      index = lt + 1;
      continue;
    }
    if (token.type !== "start") {
      if (token.type === "close") popHtmlParent(openStack, token.tag.toLowerCase());
      result += token.type === "comment" ? scrubHtmlComment(token.raw, ctx) : scrubRawTextFileUrls(token.raw, ctx);
      index = token.end;
      continue;
    }
    const tagName = token.tag.toLowerCase();
    const elementNamespace = elementNamespaceForTag(tagName, openStack);
    const effectiveSelfClosing = isEffectiveSelfClosingTag(tagName, token.selfClosing, openStack, elementNamespace);
    if (elementNamespace === "html" && tagName === PLAINTEXT_TAG && !effectiveSelfClosing) {
      if (warnLocalRefs) warnInertStartTagRefs(tagName, token.attrs, baseDir, ctx, options, elementNamespace);
      result += transformInertRawTextElement(token, markup.slice(token.end), "", baseDir, ctx, {
        ...options,
        warnLocalRefs: false
      });
      index = markup.length;
      continue;
    }
    if ((elementNamespace === "html" && INERT_CONTENT_TAGS.has(tagName) || isRawTextElementForNamespace(tagName, elementNamespace)) && !effectiveSelfClosing) {
      const close = findContentClose(markup, token.end, tagName);
      const bodyEnd = close ? close.start : markup.length;
      const body = markup.slice(token.end, bodyEnd);
      if (!close) warnUnterminatedRawText(tagName, ctx);
      if (INERT_CONTENT_TAGS.has(tagName)) {
        const attrs = scrubInertAttrs(tagName, token.attrs, baseDir, ctx, options);
        result += `${formatStartTag(token.tag, attrs, false)}${transformInertMarkup(body, baseDir, ctx, options)}${close ? scrubRawTextFileUrls(close.raw, ctx) : ""}`;
      } else {
        result += transformInertRawTextElement(token, body, close ? close.raw : "", baseDir, ctx, {
          ...options,
          inSvgNamespace: elementNamespace === "svg"
        });
      }
      index = close ? close.end : markup.length;
      continue;
    }
    if (warnLocalRefs) warnInertStartTagRefs(tagName, token.attrs, baseDir, ctx, options, elementNamespace);
    result += formatStartTag(
      token.tag,
      scrubInertAttrs(tagName, token.attrs, baseDir, ctx, { ...options, warnLocalRefs: false }),
      token.selfClosing
    );
    if (!effectiveSelfClosing && !HTML_VOID_TAGS.has(tagName)) pushHtmlParent(openStack, tagName, elementNamespace);
    index = token.end;
  }
  return result;
}
async function transformRawTextElement(token, body, closeTag, baseDir, ctx, options = {}) {
  const tagName = token.tag.toLowerCase();
  const safeCloseTag = scrubRawTextFileUrls(closeTag, ctx);
  const namespace = options.inSvgNamespace ? "svg" : "html";
  if (tagName === "style") {
    const startTag = await transformStartTag(token.tag, token.attrs, false, baseDir, ctx, "", namespace);
    if (!isCssStyleElementType(token.attrs)) {
      return `${startTag}${scrubUnsupportedStyleElementBody(body, baseDir, ctx)}${safeCloseTag}`;
    }
    return `${startTag}${escapeRawText(await inlineCss(body, baseDir, ctx, 0, baseDir), "style")}${safeCloseTag}`;
  }
  if (tagName === "script" && options.inSvgNamespace)
    return inlineSvgScript(token.tag, token.attrs, body, safeCloseTag, baseDir, ctx);
  if (tagName === "script") return inlineScript(token.tag, token.attrs, body, safeCloseTag, baseDir, ctx);
  return `${await transformStartTag(token.tag, token.attrs, false, baseDir, ctx, "", namespace)}${scrubRawTextBodyWithoutInlining(
    tagName,
    token.attrs,
    body,
    baseDir,
    ctx
  )}${safeCloseTag}`;
}
async function transformUnterminatedRawTextElement(token, body, baseDir, ctx, options = {}) {
  const tagName = token.tag.toLowerCase();
  if (tagName === "style") {
    const startTag2 = await transformStartTag(
      token.tag,
      token.attrs,
      false,
      baseDir,
      ctx,
      "",
      options.inSvgNamespace ? "svg" : "html"
    );
    if (!isCssStyleElementType(token.attrs))
      return `${startTag2}${scrubUnsupportedStyleElementBody(body, baseDir, ctx)}`;
    return `${startTag2}${escapeRawText(await inlineCss(body, baseDir, ctx, 0, baseDir), "style")}`;
  }
  if (tagName === "script") {
    if (options.inSvgNamespace) return inlineSvgScript(token.tag, token.attrs, body, "", baseDir, ctx);
    const src = getAttr(token.attrs, "src");
    if (!src) return inlineScript(token.tag, token.attrs, body, "", baseDir, ctx);
    warnUnterminatedScriptSrc(src, baseDir, ctx, HTML_REF_OPTIONS);
    const startTag2 = await transformStartTag(
      token.tag,
      replaceUnresolvedAttrRef(token.attrs, "src", src),
      false,
      baseDir,
      ctx,
      "",
      options.inSvgNamespace ? "svg" : "html"
    );
    return `${startTag2}${escapeRawText(scrubRawTextFileUrls(body, ctx), "script")}`;
  }
  const startTag = await transformStartTag(
    token.tag,
    token.attrs,
    false,
    baseDir,
    ctx,
    "",
    options.inSvgNamespace ? "svg" : "html"
  );
  return `${startTag}${scrubRawTextBodyWithoutInlining(token.tag.toLowerCase(), token.attrs, body, baseDir, ctx)}`;
}
function transformInertRawTextElement(token, body, closeTag, baseDir, ctx, options = {}) {
  if (options.warnLocalRefs !== false)
    warnInertStartTagRefs(
      token.tag.toLowerCase(),
      token.attrs,
      baseDir,
      ctx,
      options,
      options.inSvgNamespace ? "svg" : "html"
    );
  const startTag = formatStartTag(
    token.tag,
    scrubInertAttrs(token.tag.toLowerCase(), token.attrs, baseDir, ctx, { ...options, warnLocalRefs: false }),
    false
  );
  return `${startTag}${scrubRawTextBodyWithoutInlining(
    token.tag.toLowerCase(),
    token.attrs,
    body,
    baseDir,
    ctx,
    options
  )}${scrubRawTextFileUrls(closeTag, ctx)}`;
}
function scrubRawTextBodyWithoutInlining(tagName, attrs, body, baseDir, ctx, options = {}) {
  if (tagName === "style") {
    const warningKind = options.warnLocalRefs === false ? null : options.localWarningKind || "inert-resource";
    return scrubCssRefsWithoutInlining(body, baseDir, ctx, {
      localWarningKind: warningKind,
      localWarningReason: options.localWarningReason || INERT_RESOURCE_REASON
    });
  }
  if (tagName === "script") {
    let scrubbed = body;
    const warnActiveScriptDependencies = options.localWarningKind === "srcdoc-resource";
    if (isModuleScript(attrs)) {
      scrubbed = redactInlineModuleFileRefs(scrubbed, ctx, { warnUnresolved: warnActiveScriptDependencies });
      if (warnActiveScriptDependencies) warnInlineModuleImports(scrubbed, baseDir, ctx);
      scrubbed = scrubClassicScriptFileUrlComments(scrubbed, ctx);
    }
    if (isImportMapScript(attrs)) {
      scrubbed = redactInlineImportMapFileRefs(scrubbed, ctx, { warnUnresolved: warnActiveScriptDependencies });
      if (warnActiveScriptDependencies) warnInlineImportMapLocalRefs(scrubbed, baseDir, ctx);
    }
    if (warnActiveScriptDependencies && isClassicScript(attrs)) warnClassicScriptDynamicImports(scrubbed, baseDir, ctx);
    return escapeRawText(scrubRawTextFileUrls(scrubbed, ctx), "script");
  }
  return scrubRawTextFileUrls(body, ctx);
}
async function transformStartTag(tag, attrs, selfClosing, baseDir, ctx, parentTag = "", namespace = "html") {
  const tagName = tag.toLowerCase();
  const elementNamespace = namespace || "html";
  const inHtmlNamespace = elementNamespace === "html";
  const inSvgNamespace = elementNamespace === "svg";
  let next = attrs;
  if (inHtmlNamespace && MEDIA_TAGS.has(tagName)) {
    next = await inlineMediaAttrs(tagName, next, baseDir, ctx, parentTag);
  }
  if (SVG_REF_TAGS.has(tagName) && inSvgNamespace) {
    next = await inlineAttr(next, "href", baseDir, ctx);
    next = await inlineAttr(next, "xlink:href", baseDir, ctx);
  }
  if (tagName === "script" && inSvgNamespace) {
    next = await inlineSvgScriptAttrs(next, baseDir, ctx);
  }
  if (inHtmlNamespace) next = await inlineRenderResourceAttrs(tagName, next, baseDir, ctx);
  next = await inlineStyleAttr(next, baseDir, ctx);
  const isCspMetaTag = inHtmlNamespace && tagName === "meta" && isCspMeta(next);
  if (isCspMetaTag) warnCspMeta(next, ctx);
  if (inHtmlNamespace && tagName === "base") warnBaseHref(next, ctx);
  if (inHtmlNamespace && tagName === "link") {
    const linked = await inlineLink(next, baseDir, ctx);
    if (linked.replacement) return linked.replacement;
    next = linked.attrs;
  }
  next = scrubFileUrlAttrs(next, ctx, { skipNames: fileUrlScrubSkipNames(tagName, isCspMetaTag) });
  return formatStartTag(tag, next, selfClosing);
}
function fileUrlScrubSkipNames(tagName, isCspMetaTag) {
  const names = [];
  if (isCspMetaTag) names.push("content");
  if (tagName === "iframe") names.push("srcdoc");
  return names;
}
function warnBaseHref(attrs, ctx) {
  const attr = findHtmlAttr(attrs, "href");
  if (!attr || !attr.hasValue) return;
  const descriptor = resolveRef(attr.value, localRefBase(ctx.baseDir), ctx, HTML_REF_OPTIONS);
  if (descriptor.kind === "unmapped-root") warnUnresolvedDescriptor(descriptor, attr.value, ctx);
}
function scrubFileUrlAttrs(attrs, ctx, options = {}) {
  let result = attrs;
  const parsed = parseHtmlAttrs(attrs);
  const skipNames = new Set((options.skipNames || []).map((name) => String(name).toLowerCase()));
  for (let index = parsed.length - 1; index >= 0; index -= 1) {
    const attr = parsed[index];
    if (skipNames.has(attr.name.toLowerCase())) continue;
    if (!attr.hasValue || !containsFileUrl(attr.value)) continue;
    ctx.warnings.push({ kind: "file-url-redacted", ref: attr.value });
    result = replaceAttrTokenValue(result, attr, REDACTED_FILE_REF, { preserveEntities: true });
  }
  return result;
}
function scrubInertAttrs(tagName, attrs, baseDir, ctx, options = {}) {
  let result = scrubInertStyleAttr(attrs, baseDir, ctx, options);
  if (tagName === "iframe") result = scrubFrameSrcdoc(result, baseDir, ctx, options);
  const isCspMetaTag = tagName === "meta" && isCspMeta(result);
  if (isCspMetaTag) warnCspMeta(result, ctx);
  result = scrubFileUrlAttrs(result, ctx, { skipNames: fileUrlScrubSkipNames(tagName, isCspMetaTag) });
  return result;
}
function scrubInertStyleAttr(attrs, baseDir, ctx, options = {}) {
  const attr = findHtmlAttr(attrs, "style");
  if (!attr || !attr.hasValue) return attrs;
  const decoded = decodeHtmlCharacterReferences(attr.value);
  const scrubbed = scrubCssRefsWithoutInlining(decoded, baseDir, ctx, {
    localWarningKind: options.warnLocalRefs === false ? null : options.localWarningKind || "inert-resource",
    localWarningReason: options.localWarningReason || INERT_RESOURCE_REASON
  });
  return scrubbed === decoded ? attrs : replaceAttrTokenValue(attrs, attr, scrubbed);
}
async function inlineRenderResourceAttrs(tagName, attrs, baseDir, ctx) {
  if (tagName === "object") return inlineRenderAttr(attrs, "data", baseDir, ctx, { nestedHtml: true });
  if (tagName === "embed") return inlineRenderAttr(attrs, "src", baseDir, ctx, { nestedHtml: true });
  if (tagName === "input") {
    if (getDecisionAttr(attrs, "type").trim().toLowerCase() !== "image") return attrs;
    return inlineRenderAttr(attrs, "src", baseDir, ctx);
  }
  if (tagName === "iframe")
    return scrubFrameSrcdoc(warnFrameSrc(attrs, baseDir, ctx), baseDir, ctx, {
      localWarningKind: "srcdoc-resource",
      localWarningReason: SRCDOC_RESOURCE_REASON
    });
  return attrs;
}
async function inlineRenderAttr(attrs, name, baseDir, ctx, options = {}) {
  const value = getAttr(attrs, name);
  if (!value) return attrs;
  if (options.nestedHtml && (isHtmlDocumentRef(value) || isHtmlDocumentType(attrs))) {
    warnUnsupportedFrame(value, baseDir, ctx, HTML_REF_OPTIONS);
    return replaceUnresolvedAttrRef(attrs, name, value);
  }
  return inlineAttr(attrs, name, baseDir, ctx);
}
async function inlineStyleAttr(attrs, baseDir, ctx) {
  const attr = findHtmlAttr(attrs, "style");
  if (!attr || !attr.hasValue) return attrs;
  const decoded = decodeHtmlCharacterReferences(attr.value);
  const rewritten = await inlineCssUrls(decoded, baseDir, ctx, baseDir, { decodeHtmlEntities: false });
  return rewritten === decoded ? attrs : replaceAttrTokenValue(attrs, attr, rewritten);
}
async function inlineLink(attrs, baseDir, ctx) {
  const rel = getTokenListAttr(attrs, "rel");
  const href = getAttr(attrs, "href");
  if (!href) return { attrs };
  if (rel.includes("stylesheet")) {
    if (!isCssStylesheetType(attrs)) {
      warnUnsupportedStylesheetType(href, baseDir, ctx, HTML_REF_OPTIONS);
      return { attrs: replaceUnresolvedAttrRef(attrs, "href", href) };
    }
    if (isInactiveStylesheet(attrs, rel)) {
      warnInactiveStylesheet(href, baseDir, ctx, HTML_REF_OPTIONS);
      return { attrs: replaceUnresolvedAttrRef(attrs, "href", href) };
    }
    if (hasStylesheetBehaviorAttrs(attrs)) {
      warnBehavioralStylesheet(href, baseDir, ctx, HTML_REF_OPTIONS);
      return { attrs: replaceUnresolvedAttrRef(attrs, "href", href) };
    }
    const loaded = await loadText(href, baseDir, ctx, HTML_REF_OPTIONS);
    if (!loaded) return { attrs: replaceUnresolvedAttrRef(attrs, "href", href) };
    const css = await inlineCss(loaded.text, loaded.baseDir, ctx, 0, baseDir);
    const media = scrubGeneratedHtmlAttrValue(getDecisionAttr(attrs, "media"), ctx);
    return {
      replacement: `<style${media ? ` media="${escapeAttr(media)}"` : ""}>${escapeRawText(css, "style")}</style>`
    };
  }
  if (rel.includes("preload") && getDecisionAttr(attrs, "as").trim().toLowerCase() === "style") {
    warnPreloadStylesheet(href, baseDir, ctx, HTML_REF_OPTIONS);
    return { attrs: replaceUnresolvedAttrRef(attrs, "href", href) };
  }
  if (rel.some((value) => ["icon", "shortcut", "apple-touch-icon", "mask-icon"].includes(value))) {
    const dataUri = await loadDataUri(href, baseDir, ctx, HTML_REF_OPTIONS);
    if (!dataUri) return { attrs: replaceUnresolvedAttrRef(attrs, "href", href) };
    return { attrs: replaceAttrValue(attrs, "href", dataUri) };
  }
  if (isFetchableLinkRel(rel)) {
    warnFetchableLink(href, baseDir, ctx, HTML_REF_OPTIONS);
    return { attrs: replaceUnresolvedAttrRef(attrs, "href", href) };
  }
  return { attrs };
}
function isFetchableLinkRel(rel) {
  return rel.some((value) => ["preload", "modulepreload", "prefetch", "manifest"].includes(value));
}
function isInactiveStylesheet(attrs, rel) {
  return hasAttr(attrs, "disabled") || rel.includes("alternate");
}
function hasStylesheetBehaviorAttrs(attrs) {
  return parseHtmlAttrs(attrs).some((attr) => attr.name.toLowerCase().startsWith("on"));
}
function scrubGeneratedHtmlAttrValue(value, ctx) {
  const text = String(value || "");
  if (!text || !containsFileUrl(text)) return text;
  ctx.warnings.push({ kind: "file-url-redacted", ref: text });
  return REDACTED_FILE_REF;
}
function isCssStylesheetType(attrs) {
  const type = getDecisionAttr(attrs, "type").trim().toLowerCase();
  if (!type) return true;
  return type.split(";")[0].trim() === "text/css";
}
function isCssStyleElementType(attrs) {
  return isCssStylesheetType(attrs);
}
function warnCspMeta(attrs, ctx) {
  if (!isCspMeta(attrs)) return;
  ctx.warnings.push({
    kind: "csp-meta",
    ref: getAttr(attrs, "content") || "Content-Security-Policy",
    reason: "author-set CSP meta is left unchanged and may block inlined export assets"
  });
}
function isCspMeta(attrs) {
  return getDecisionAttr(attrs, "http-equiv").trim().toLowerCase() === "content-security-policy";
}
async function inlineScript(tag, attrs, body, closeTag, baseDir, ctx) {
  const src = getAttr(attrs, "src");
  if (!src) {
    let inlineBody = body;
    if (isModuleScript(attrs)) {
      inlineBody = redactInlineModuleFileRefs(inlineBody, ctx, { warnUnresolved: true });
      warnInlineModuleImports(inlineBody, baseDir, ctx);
      inlineBody = scrubClassicScriptFileUrlComments(inlineBody, ctx);
    }
    if (isImportMapScript(attrs)) {
      inlineBody = redactInlineImportMapFileRefs(inlineBody, ctx, { warnUnresolved: true });
      warnInlineImportMapLocalRefs(inlineBody, baseDir, ctx);
    }
    if (isClassicScript(attrs)) {
      warnClassicScriptDynamicImports(inlineBody, baseDir, ctx);
      inlineBody = scrubClassicScriptFileUrlComments(inlineBody, ctx);
    }
    if (!isClassicScript(attrs) && !isModuleScript(attrs)) inlineBody = scrubRawTextFileUrls(inlineBody, ctx);
    return `${await transformStartTag(tag, attrs, false, baseDir, ctx)}${escapeRawText(inlineBody, "script")}${closeTag}`;
  }
  if (isInjectedReviewSurfaceSdkSrc(src)) return "";
  if (isModuleScript(attrs)) {
    warnExternalModuleScript(src, baseDir, ctx, HTML_REF_OPTIONS);
    const startTag2 = await transformStartTag(tag, replaceUnresolvedAttrRef(attrs, "src", src), false, baseDir, ctx);
    return `${startTag2}${escapeRawText(scrubRawTextFileUrls(body, ctx), "script")}${closeTag}`;
  }
  if (!isClassicScript(attrs)) {
    warnUnsupportedScriptType(src, baseDir, ctx, HTML_REF_OPTIONS);
    const startTag2 = await transformStartTag(tag, replaceUnresolvedAttrRef(attrs, "src", src), false, baseDir, ctx);
    return `${startTag2}${escapeRawText(scrubRawTextFileUrls(body, ctx), "script")}${closeTag}`;
  }
  if (hasAttr(attrs, "defer") || hasAttr(attrs, "async")) {
    warnUnsupportedScriptTiming(src, baseDir, ctx, HTML_REF_OPTIONS);
    const startTag2 = await transformStartTag(tag, replaceUnresolvedAttrRef(attrs, "src", src), false, baseDir, ctx);
    return `${startTag2}${escapeRawText(scrubRawTextFileUrls(body, ctx), "script")}${closeTag}`;
  }
  const loaded = await loadText(src, baseDir, ctx, HTML_REF_OPTIONS);
  if (!loaded) {
    const startTag2 = await transformStartTag(tag, replaceUnresolvedAttrRef(attrs, "src", src), false, baseDir, ctx);
    return `${startTag2}${escapeRawText(scrubRawTextFileUrls(body, ctx), "script")}${closeTag}`;
  }
  const cleanedAttrs = removeAttrs(attrs, ["src", "integrity", "crossorigin"]);
  const startTag = await transformStartTag(tag, cleanedAttrs, false, baseDir, ctx);
  warnClassicScriptDynamicImports(loaded.text, loaded.baseDir, ctx);
  return `${startTag}${escapeRawText(scrubClassicScriptFileUrlComments(loaded.text, ctx), "script")}${closeTag}`;
}
async function inlineSvgScript(tag, attrs, body, closeTag, baseDir, ctx) {
  const startTag = await transformStartTag(tag, attrs, false, baseDir, ctx, "", "svg");
  const executable = isClassicScript(attrs) || isModuleScript(attrs);
  if (isClassicScript(attrs)) warnClassicScriptDynamicImports(body, baseDir, ctx);
  const scrubbed = executable ? scrubClassicScriptFileUrlComments(body, ctx) : scrubRawTextFileUrls(body, ctx);
  return `${startTag}${escapeRawText(scrubbed, "script")}${closeTag}`;
}
async function inlineSvgScriptAttrs(attrs, baseDir, ctx) {
  let next = attrs;
  next = await inlineSvgScriptAttr(next, "href", baseDir, ctx);
  next = await inlineSvgScriptAttr(next, "xlink:href", baseDir, ctx);
  return next;
}
async function inlineSvgScriptAttr(attrs, name, baseDir, ctx) {
  const value = getAttr(attrs, name);
  if (!value) return attrs;
  const descriptor = resolveRef(value, baseDir, ctx, HTML_REF_OPTIONS);
  if (descriptor.kind !== "file") {
    warnUnresolvedDescriptor(descriptor, value, ctx);
    return replaceUnresolvedAttrRef(attrs, name, value);
  }
  const buffer = await readBudgeted(descriptor, value, ctx);
  if (!buffer) return replaceUnresolvedAttrRef(attrs, name, value);
  const rawText = buffer.toString("utf8");
  if (isClassicScript(attrs)) warnClassicScriptDynamicImports(rawText, path.dirname(descriptor.path), ctx);
  const text = scrubClassicScriptFileUrlComments(rawText, ctx);
  const dataUri = `${toDataUri(Buffer.from(text, "utf8"), pickMime(descriptor.path))}${fragmentSuffix(
    normalizeRefForResolution(value, HTML_REF_OPTIONS)
  )}`;
  return replaceAttrValue(attrs, name, dataUri);
}
async function inlineMediaAttrs(tagName, attrs, baseDir, ctx, parentTag = "") {
  let next = attrs;
  if (tagName === "track" && parentTag !== "video" && parentTag !== "audio") return next;
  if (tagName !== "source" || parentTag === "video" || parentTag === "audio") {
    next = await inlineAttr(next, "src", baseDir, ctx);
  }
  if (tagName === "video") next = await inlineAttr(next, "poster", baseDir, ctx);
  if (tagName === "img" || tagName === "source" && parentTag === "picture") {
    next = await inlineSrcset(next, baseDir, ctx);
  }
  return next;
}
async function inlineAttr(attrs, name, baseDir, ctx) {
  const value = getAttr(attrs, name);
  if (!value) return attrs;
  const dataUri = await loadDataUri(value, baseDir, ctx, HTML_REF_OPTIONS);
  if (!dataUri) return replaceUnresolvedAttrRef(attrs, name, value);
  return replaceAttrValue(attrs, name, dataUri);
}
async function inlineSrcset(attrs, baseDir, ctx) {
  const value = getAttr(attrs, "srcset");
  if (!value) return attrs;
  const candidates = parseSrcsetCandidates(value);
  let result = "";
  let lastIndex = 0;
  let changed = false;
  for (const candidate of candidates) {
    result += value.slice(lastIndex, candidate.urlStart);
    const ref = value.slice(candidate.urlStart, candidate.urlEnd);
    if (isInert(decodeHtmlCharacterReferences(ref.trim()))) {
      result += ref;
    } else {
      const dataUri = await loadDataUri(ref, baseDir, ctx, HTML_REF_OPTIONS);
      if (dataUri) {
        changed = true;
        result += dataUri;
      } else if (shouldRedactUnresolvedRef(ref)) {
        changed = true;
        result += REDACTED_FILE_REF;
      } else {
        result += ref;
      }
    }
    lastIndex = candidate.urlEnd;
  }
  result += value.slice(lastIndex);
  return changed ? replaceAttrValuePreservingEntities(attrs, "srcset", result) : attrs;
}
function parseSrcsetCandidates(value) {
  const candidates = [];
  let index = 0;
  while (index < value.length) {
    while (index < value.length && (isHtmlSpace(value[index]) || value[index] === ",")) index += 1;
    if (index >= value.length) break;
    const urlStart = index;
    const dataUrl = value.slice(index, index + "data:".length).toLowerCase() === "data:";
    let sawDataPayloadComma = false;
    while (index < value.length) {
      const char = value[index];
      if (isHtmlSpace(char)) break;
      if (char === ",") {
        if (!dataUrl) break;
        if (!sawDataPayloadComma) {
          sawDataPayloadComma = true;
        } else if (isSrcsetCandidateSeparator(value, index)) {
          break;
        }
      }
      index += 1;
    }
    let urlEnd = index;
    while (urlEnd > urlStart && value[urlEnd - 1] === ",") urlEnd -= 1;
    if (urlEnd > urlStart) candidates.push({ urlStart, urlEnd });
    while (index < value.length && value[index] !== ",") index += 1;
    if (index < value.length && value[index] === ",") index += 1;
  }
  return candidates;
}
function isSrcsetCandidateSeparator(value, commaIndex) {
  let cursor = commaIndex + 1;
  while (cursor < value.length && isHtmlSpace(value[cursor])) cursor += 1;
  return cursor >= value.length || cursor > commaIndex + 1;
}
function isHtmlSpace(char) {
  return /[\t\n\f\r ]/.test(char);
}
async function inlineCss(css, baseDir, ctx, depth, outputBaseDir) {
  const withImports = await inlineCssImports(css, baseDir, ctx, depth, outputBaseDir);
  return inlineCssUrls(withImports.css, baseDir, ctx, outputBaseDir);
}
async function inlineCssImports(css, baseDir, ctx, depth, outputBaseDir) {
  const prelude = collectCssPrelude(css);
  const imports = prelude.segments.filter((segment) => segment.type === "import");
  const startBytes = ctx.inlinedBytes;
  const prepared = /* @__PURE__ */ new Map();
  const classifications = /* @__PURE__ */ new Map();
  let complete = true;
  let failureIndex = -1;
  let failureCause = "";
  if (prelude.hasNamespace && imports.length > 0) {
    complete = false;
    failureIndex = 0;
    failureCause = "namespace";
  } else {
    for (let importIndex = 0; importIndex < imports.length; importIndex += 1) {
      const item = imports[importIndex];
      const classification = classifyCssImport(item.parsed, baseDir, ctx, depth);
      classifications.set(item, classification);
      if (classification.kind !== "candidate") {
        complete = false;
        failureIndex = importIndex;
        failureCause = classification.kind;
        break;
      }
      const loaded = await loadTextFromDescriptor(classification.descriptor, item.parsed.ref, ctx);
      if (!loaded) {
        complete = false;
        failureIndex = importIndex;
        failureCause = "load";
        break;
      }
      const inner = await prepareCssImportInline(loaded.text, loaded.baseDir, ctx, depth + 1, outputBaseDir);
      if (!inner.inlineable) {
        complete = false;
        failureIndex = importIndex;
        failureCause = inner.reason || "nested";
        break;
      }
      prepared.set(item, item.parsed.media ? `@media ${item.parsed.media}{${inner.css}}` : inner.css);
    }
  }
  if (!complete) ctx.inlinedBytes = startBytes;
  let result = "";
  for (const segment of prelude.segments) {
    if (segment.type !== "import") {
      result += segment.text;
      continue;
    }
    if (complete) {
      result += prepared.has(segment) ? prepared.get(segment) : segment.rule;
      continue;
    }
    warnExternalizedCssImport(
      segment,
      baseDir,
      ctx,
      depth,
      imports.indexOf(segment),
      failureIndex,
      failureCause,
      classifications.get(segment)
    );
    result += rebaseCssImportRule(segment.rule, segment.parsed, baseDir, outputBaseDir);
  }
  const body = rewriteLateCssImports(css.slice(prelude.bodyStart), baseDir, ctx, outputBaseDir);
  return { css: result + body.css, complete: complete && body.complete, hasNamespace: prelude.hasNamespace };
}
async function prepareCssImportInline(css, baseDir, ctx, depth, outputBaseDir) {
  const withImports = await inlineCssImports(css, baseDir, ctx, depth, outputBaseDir);
  if (!withImports.complete)
    return { inlineable: false, css: "", reason: withImports.hasNamespace ? "namespace" : "nested" };
  if (withImports.hasNamespace) return { inlineable: false, css: "", reason: "namespace" };
  return { inlineable: true, css: await inlineCssUrls(withImports.css, baseDir, ctx, outputBaseDir) };
}
function collectCssPrelude(css) {
  const segments = [];
  let index = 0;
  while (index < css.length) {
    const start = index;
    const commentEnd = css.startsWith("/*", index) ? findCssCommentEnd(css, index) : -1;
    if (commentEnd !== -1) {
      segments.push({ type: "text", text: css.slice(index, commentEnd) });
      index = commentEnd;
      continue;
    }
    if (/\s/.test(css[index])) {
      index += 1;
      while (index < css.length && /\s/.test(css[index])) index += 1;
      segments.push({ type: "text", text: css.slice(start, index) });
      continue;
    }
    if (startsCssKeyword(css, index, "@import")) {
      const ruleEnd = findCssAtRuleEnd(css, index);
      if (ruleEnd === -1) break;
      const rule = css.slice(index, ruleEnd + 1);
      const parsed = parseCssImportRule(rule);
      if (!parsed) break;
      segments.push({ type: "import", rule, parsed });
      index = ruleEnd + 1;
      continue;
    }
    if (startsCssKeyword(css, index, "@charset")) {
      const ruleEnd = findCssAtRuleEnd(css, index);
      if (ruleEnd === -1) break;
      segments.push({ type: "text", text: css.slice(index, ruleEnd + 1) });
      index = ruleEnd + 1;
      continue;
    }
    if (startsCssKeyword(css, index, "@layer")) {
      const statementEnd = findCssPreludeStatementEnd(css, index);
      if (statementEnd !== -1 && css[statementEnd] === ";") {
        segments.push({ type: "text", text: css.slice(index, statementEnd + 1) });
        index = statementEnd + 1;
        continue;
      }
    }
    if (startsCssKeyword(css, index, "@namespace")) {
      const ruleEnd = findCssAtRuleEnd(css, index);
      if (ruleEnd === -1) break;
      segments.push({ type: "namespace", text: css.slice(index, ruleEnd + 1) });
      index = ruleEnd + 1;
      continue;
    }
    break;
  }
  return { segments, bodyStart: index, hasNamespace: segments.some((segment) => segment.type === "namespace") };
}
function classifyCssImport(parsed, baseDir, ctx, depth) {
  if (depth >= ctx.maxDepth) return { kind: "depth" };
  if (parsed.media && !isPlainCssMediaQueryList(parsed.media)) return { kind: "unsupported" };
  const descriptor = resolveRef(parsed.ref, baseDir, ctx, { cssSyntax: true });
  return descriptor.kind === "file" ? { kind: "candidate", descriptor } : { kind: descriptor.kind, descriptor };
}
function warnExternalizedCssImport(item, baseDir, ctx, depth, importIndex, failureIndex, failureCause, classification) {
  classification = classification || classifyCssImport(item.parsed, baseDir, ctx, depth);
  if (classification.kind === "candidate") {
    if (importIndex === failureIndex && failureCause === "load") return;
    warnCssImportOrder(item.parsed.ref, classification.descriptor, ctx);
    return;
  }
  if (classification.kind === "depth") {
    warnCssImportDepth(item.parsed.ref, baseDir, ctx);
  } else if (classification.kind === "unsupported") {
    warnUnsupportedCssImport(item.parsed.ref, baseDir, ctx, item.parsed.media);
  } else {
    warnUnresolvedDescriptor(classification.descriptor || { kind: classification.kind }, item.parsed.ref, ctx);
  }
}
function rewriteLateCssImports(css, baseDir, ctx, outputBaseDir) {
  let result = "";
  let index = 0;
  let complete = true;
  while (index < css.length) {
    const commentEnd = css.startsWith("/*", index) ? findCssCommentEnd(css, index) : -1;
    if (commentEnd !== -1) {
      result += scrubCssComment(css.slice(index, commentEnd), ctx);
      index = commentEnd;
      continue;
    }
    if (css[index] === '"' || css[index] === "'") {
      const stringEnd = findCssStringEnd(css, index);
      result += css.slice(index, stringEnd);
      index = stringEnd;
      continue;
    }
    if (startsCssKeyword(css, index, "@import")) {
      const ruleEnd = findCssAtRuleEnd(css, index);
      if (ruleEnd === -1) {
        result += css.slice(index);
        break;
      }
      const rule = css.slice(index, ruleEnd + 1);
      const parsed = parseCssImportRule(rule);
      if (parsed) {
        complete = false;
        warnLateCssImport(parsed.ref, baseDir, ctx);
        result += rebaseCssImportRule(rule, parsed, baseDir, outputBaseDir);
      } else {
        result += rule;
      }
      index = ruleEnd + 1;
      continue;
    }
    result += css[index];
    index += 1;
  }
  return { css: result, complete };
}
async function inlineCssUrls(css, baseDir, ctx, outputBaseDir, options = {}) {
  let result = "";
  let index = 0;
  while (index < css.length) {
    const commentEnd = css.startsWith("/*", index) ? findCssCommentEnd(css, index) : -1;
    if (commentEnd !== -1) {
      result += scrubCssComment(css.slice(index, commentEnd), ctx);
      index = commentEnd;
      continue;
    }
    if (css[index] === '"' || css[index] === "'") {
      const stringEnd = findCssStringEnd(css, index);
      result += css.slice(index, stringEnd);
      index = stringEnd;
      continue;
    }
    if (startsCssKeyword(css, index, "@import")) {
      const ruleEnd = findCssAtRuleEnd(css, index);
      if (ruleEnd === -1) {
        result += css.slice(index);
        break;
      }
      const rule = css.slice(index, ruleEnd + 1);
      const parsed = parseCssImportRule(rule);
      result += scrubCopiedCssImportRule(rule, parsed, baseDir, ctx, options);
      index = ruleEnd + 1;
      continue;
    }
    if (startsCssKeyword(css, index, "@namespace")) {
      const ruleEnd = findCssAtRuleEnd(css, index);
      if (ruleEnd === -1) {
        result += css.slice(index);
        break;
      }
      result += rebaseCssNamespaceRule(css.slice(index, ruleEnd + 1), baseDir, outputBaseDir, ctx);
      index = ruleEnd + 1;
      continue;
    }
    const conditionalBlock = parseCssConditionalAtRuleBlock(css, index);
    if (conditionalBlock) {
      result += scrubCssNonFetchPrelude(css.slice(index, conditionalBlock.bodyStart), baseDir, ctx, options);
      result += await inlineCssUrls(
        css.slice(conditionalBlock.bodyStart, conditionalBlock.bodyEnd),
        baseDir,
        ctx,
        outputBaseDir,
        options
      );
      result += css.slice(conditionalBlock.bodyEnd, conditionalBlock.end);
      index = conditionalBlock.end;
      continue;
    }
    const imageSet = parseCssImageSetFunction(css, index);
    if (imageSet) {
      result += css.slice(index, imageSet.argsStart);
      result += await inlineCssImageSetArgs(
        css.slice(imageSet.argsStart, imageSet.argsEnd),
        baseDir,
        ctx,
        outputBaseDir,
        options
      );
      result += css.slice(imageSet.argsEnd, imageSet.end);
      index = imageSet.end;
      continue;
    }
    const token = parseCssUrlToken(css, index);
    if (!token) {
      result += css[index];
      index += 1;
      continue;
    }
    result += await rewriteCssUrlToken(token, baseDir, ctx, outputBaseDir, options);
    index = token.end;
  }
  return result;
}
function scrubCopiedCssImportRule(rule, parsed, baseDir, ctx, options = {}) {
  if (!parsed) return rule;
  const scrubbed = scrubCssRefWithoutInlining(parsed.ref, baseDir, ctx, {
    ...options,
    localWarningKind: null,
    seen: /* @__PURE__ */ new Set()
  });
  return scrubbed.replacement ? `${rule.slice(0, parsed.refStart)}${scrubbed.replacement}${rule.slice(parsed.refEnd)}` : rule;
}
async function rewriteCssUrlToken(token, baseDir, ctx, outputBaseDir, options = {}) {
  const trimmed = token.ref.trim();
  const refForResolution = options.decodeHtmlEntities ? decodeHtmlCharacterReferences(trimmed) : trimmed;
  if (isInert(refForResolution)) return token.raw;
  const dataUri = await loadDataUri(trimmed, baseDir, ctx, { ...options, cssSyntax: true });
  return dataUri ? `url(${token.quote}${dataUri}${token.quote})` : rebaseCssUrlToken(token, baseDir, outputBaseDir);
}
async function inlineCssImageSetArgs(args, baseDir, ctx, outputBaseDir, options = {}) {
  let result = "";
  let index = 0;
  let depth = 0;
  while (index < args.length) {
    const commentEnd = args.startsWith("/*", index) ? findCssCommentEnd(args, index) : -1;
    if (commentEnd !== -1) {
      result += scrubCssComment(args.slice(index, commentEnd), ctx);
      index = commentEnd;
      continue;
    }
    if (depth === 0) {
      const token = parseCssUrlToken(args, index);
      if (token) {
        result += await rewriteCssUrlToken(token, baseDir, ctx, outputBaseDir, options);
        index = token.end;
        continue;
      }
    }
    if (args[index] === '"' || args[index] === "'") {
      const token = parseCssString(args, index);
      if (depth === 0) {
        const rewritten = await rewriteCssStringUrlOperand(token.value, baseDir, ctx, outputBaseDir, options);
        result += rewritten.changed ? quoteCssString(rewritten.value, args[index]) : args.slice(index, token.end);
      } else {
        result += args.slice(index, token.end);
      }
      index = token.end;
      continue;
    }
    if (args[index] === "(") depth += 1;
    if (args[index] === ")") depth = Math.max(0, depth - 1);
    result += args[index];
    index += 1;
  }
  return result;
}
function scrubCssRefsWithoutInlining(css, baseDir, ctx, options = {}) {
  return scrubCssRefsWithoutInliningInner(css, baseDir, ctx, { ...options, seen: /* @__PURE__ */ new Set() });
}
function scrubCssRefsWithoutInliningInner(css, baseDir, ctx, options) {
  let result = "";
  let index = 0;
  while (index < css.length) {
    const commentEnd = css.startsWith("/*", index) ? findCssCommentEnd(css, index) : -1;
    if (commentEnd !== -1) {
      result += scrubCssComment(css.slice(index, commentEnd), ctx);
      index = commentEnd;
      continue;
    }
    if (startsCssKeyword(css, index, "@import")) {
      const ruleEnd = findCssAtRuleEnd(css, index);
      if (ruleEnd === -1) {
        result += css.slice(index);
        break;
      }
      const rule = css.slice(index, ruleEnd + 1);
      const parsed = parseCssImportRule(rule);
      const scrubbed = parsed ? scrubCssRefWithoutInlining(parsed.ref, baseDir, ctx, options) : null;
      result += scrubbed && scrubbed.replacement ? `${rule.slice(0, parsed.refStart)}${scrubbed.replacement}${rule.slice(parsed.refEnd)}` : rule;
      index = ruleEnd + 1;
      continue;
    }
    if (startsCssKeyword(css, index, "@namespace")) {
      const ruleEnd = findCssAtRuleEnd(css, index);
      if (ruleEnd === -1) {
        result += css.slice(index);
        break;
      }
      result += rebaseCssNamespaceRule(css.slice(index, ruleEnd + 1), baseDir, baseDir, ctx);
      index = ruleEnd + 1;
      continue;
    }
    const conditionalBlock = parseCssConditionalAtRuleBlock(css, index);
    if (conditionalBlock) {
      result += scrubCssNonFetchPrelude(css.slice(index, conditionalBlock.bodyStart), baseDir, ctx, options);
      result += scrubCssRefsWithoutInliningInner(
        css.slice(conditionalBlock.bodyStart, conditionalBlock.bodyEnd),
        baseDir,
        ctx,
        options
      );
      result += css.slice(conditionalBlock.bodyEnd, conditionalBlock.end);
      index = conditionalBlock.end;
      continue;
    }
    const imageSet = parseCssImageSetFunction(css, index);
    if (imageSet) {
      result += css.slice(index, imageSet.argsStart);
      result += scrubCssImageSetArgsWithoutInlining(
        css.slice(imageSet.argsStart, imageSet.argsEnd),
        baseDir,
        ctx,
        options
      );
      result += css.slice(imageSet.argsEnd, imageSet.end);
      index = imageSet.end;
      continue;
    }
    if (css[index] === '"' || css[index] === "'") {
      const stringEnd = findCssStringEnd(css, index);
      result += css.slice(index, stringEnd);
      index = stringEnd;
      continue;
    }
    const token = parseCssUrlToken(css, index);
    if (token) {
      const scrubbed = scrubCssRefWithoutInlining(token.ref, baseDir, ctx, options);
      result += scrubbed.replacement ? `url(${token.quote}${scrubbed.replacement}${token.quote})` : token.raw;
      index = token.end;
      continue;
    }
    result += css[index];
    index += 1;
  }
  return result;
}
function scrubCssNonFetchPrelude(css, baseDir, ctx, options = {}) {
  return scrubCssRefsWithoutInliningInner(css, baseDir, ctx, {
    ...options,
    localWarningKind: null,
    seen: options.seen || /* @__PURE__ */ new Set()
  });
}
function scrubCssImageSetArgsWithoutInlining(args, baseDir, ctx, options) {
  let result = "";
  let index = 0;
  let depth = 0;
  while (index < args.length) {
    const commentEnd = args.startsWith("/*", index) ? findCssCommentEnd(args, index) : -1;
    if (commentEnd !== -1) {
      result += scrubCssComment(args.slice(index, commentEnd), ctx);
      index = commentEnd;
      continue;
    }
    if (depth === 0) {
      const token = parseCssUrlToken(args, index);
      if (token) {
        const scrubbed = scrubCssRefWithoutInlining(token.ref, baseDir, ctx, options);
        result += scrubbed.replacement ? `url(${token.quote}${scrubbed.replacement}${token.quote})` : token.raw;
        index = token.end;
        continue;
      }
    }
    if (args[index] === '"' || args[index] === "'") {
      const token = parseCssString(args, index);
      if (depth === 0) {
        const scrubbed = scrubCssRefWithoutInlining(token.value, baseDir, ctx, options);
        result += scrubbed.replacement ? quoteCssString(scrubbed.replacement, args[index]) : args.slice(index, token.end);
      } else {
        result += args.slice(index, token.end);
      }
      index = token.end;
      continue;
    }
    if (args[index] === "(") depth += 1;
    if (args[index] === ")") depth = Math.max(0, depth - 1);
    result += args[index];
    index += 1;
  }
  return result;
}
function scrubCssRefWithoutInlining(ref, baseDir, ctx, options) {
  const refOptions = { cssSyntax: true, decodeHtmlEntities: Boolean(options.decodeHtmlEntities) };
  if (shouldRedactUnresolvedRef(ref, refOptions)) {
    if (shouldWarnRedactedLocalRefAsUnresolved(options)) {
      pushCssScrubWarning(ctx, options, {
        kind: options.localWarningKind,
        ref,
        reason: options.localWarningReason || SRCDOC_RESOURCE_REASON
      });
    }
    pushCssScrubWarning(ctx, options, { kind: "file-url-redacted", ref });
    return { replacement: REDACTED_FILE_REF };
  }
  if (!options.localWarningKind) return { replacement: "" };
  const descriptor = resolveRef(ref, baseDir, ctx, refOptions);
  if (descriptor.kind === "file") {
    pushCssScrubWarning(ctx, options, {
      kind: options.localWarningKind,
      ref,
      reason: options.localWarningReason
    });
  } else if (descriptor.kind === "escape" || descriptor.kind === "unmapped-root") {
    pushCssScrubWarning(ctx, options, unresolvedDescriptorWarning(descriptor, ref));
  }
  return { replacement: "" };
}
function shouldWarnRedactedLocalRefAsUnresolved(options = {}) {
  return options.localWarningKind === "srcdoc-resource" || options.localWarningKind === "nested-svg-resource";
}
function pushCssScrubWarning(ctx, options, warning) {
  const key = `${warning.kind}\0${warning.ref}`;
  if (options.seen.has(key)) return;
  options.seen.add(key);
  ctx.warnings.push(warning);
}
function findCssResourceRefs(css) {
  const refs = [];
  let index = 0;
  while (index < css.length) {
    const commentEnd = css.startsWith("/*", index) ? findCssCommentEnd(css, index) : -1;
    if (commentEnd !== -1) {
      index = commentEnd;
      continue;
    }
    if (css[index] === '"' || css[index] === "'") {
      index = findCssStringEnd(css, index);
      continue;
    }
    if (startsCssKeyword(css, index, "@import")) {
      const ruleEnd = findCssAtRuleEnd(css, index);
      if (ruleEnd === -1) break;
      const parsed = parseCssImportRule(css.slice(index, ruleEnd + 1));
      if (parsed) refs.push(parsed.ref);
      index = ruleEnd + 1;
      continue;
    }
    if (startsCssKeyword(css, index, "@namespace")) {
      const ruleEnd = findCssAtRuleEnd(css, index);
      if (ruleEnd === -1) break;
      index = ruleEnd + 1;
      continue;
    }
    const conditionalBlock = parseCssConditionalAtRuleBlock(css, index);
    if (conditionalBlock) {
      refs.push(...findCssResourceRefs(css.slice(conditionalBlock.bodyStart, conditionalBlock.bodyEnd)));
      index = conditionalBlock.end;
      continue;
    }
    const imageSet = parseCssImageSetFunction(css, index);
    if (imageSet) {
      refs.push(...findCssImageSetArgRefs(css.slice(imageSet.argsStart, imageSet.argsEnd)));
      index = imageSet.end;
      continue;
    }
    const token = parseCssUrlToken(css, index);
    if (token) {
      refs.push(token.ref);
      index = token.end;
      continue;
    }
    index += 1;
  }
  return refs;
}
function findCssImageSetArgRefs(args) {
  const refs = [];
  let index = 0;
  let depth = 0;
  while (index < args.length) {
    const commentEnd = args.startsWith("/*", index) ? findCssCommentEnd(args, index) : -1;
    if (commentEnd !== -1) {
      index = commentEnd;
      continue;
    }
    if (depth === 0) {
      const token = parseCssUrlToken(args, index);
      if (token) {
        refs.push(token.ref);
        index = token.end;
        continue;
      }
    }
    if (args[index] === '"' || args[index] === "'") {
      const token = parseCssString(args, index);
      if (depth === 0) refs.push(token.value);
      index = token.end;
      continue;
    }
    if (args[index] === "(") depth += 1;
    if (args[index] === ")") depth = Math.max(0, depth - 1);
    index += 1;
  }
  return refs;
}
async function rewriteCssStringUrlOperand(ref, baseDir, ctx, outputBaseDir, options = {}) {
  const trimmed = String(ref || "").trim();
  const refForResolution = normalizeRefForResolution(trimmed, { ...options, cssSyntax: true }).trim();
  if (isInert(refForResolution)) return { changed: false, value: ref };
  const dataUri = await loadDataUri(trimmed, baseDir, ctx, { ...options, cssSyntax: true });
  if (dataUri) return { changed: true, value: dataUri };
  if (shouldRedactUnresolvedRef(trimmed, { ...options, cssSyntax: true }))
    return { changed: true, value: REDACTED_FILE_REF };
  const rebased = rebaseLocalCssRef(trimmed, baseDir, outputBaseDir, { ...options, cssSyntax: true });
  return rebased ? { changed: true, value: rebased } : { changed: false, value: ref };
}
function rebaseCssUrlToken(token, baseDir, outputBaseDir) {
  if (shouldRedactUnresolvedRef(token.ref, { cssSyntax: true })) {
    return `url(${token.quote}${REDACTED_FILE_REF}${token.quote})`;
  }
  const rebased = rebaseLocalCssRef(token.ref, baseDir, outputBaseDir, { cssSyntax: true });
  return rebased ? `url(${token.quote}${rebased}${token.quote})` : token.raw;
}
function rebaseCssImportRule(rule, parsed, baseDir, outputBaseDir) {
  if (shouldRedactUnresolvedRef(parsed.ref, { cssSyntax: true })) {
    return `${rule.slice(0, parsed.refStart)}${REDACTED_FILE_REF}${rule.slice(parsed.refEnd)}`;
  }
  const rebased = rebaseLocalCssRef(parsed.ref, baseDir, outputBaseDir, { cssSyntax: true });
  if (!rebased) return rule;
  return `${rule.slice(0, parsed.refStart)}${rebased}${rule.slice(parsed.refEnd)}`;
}
function rebaseCssNamespaceRule(rule, baseDir, outputBaseDir, ctx) {
  const parsed = parseCssNamespaceRule(rule);
  if (!parsed) return rule;
  if (shouldRedactUnresolvedRef(parsed.ref, { cssSyntax: true })) {
    ctx.warnings.push({ kind: "file-url-redacted", ref: parsed.ref });
    return `${rule.slice(0, parsed.refStart)}${REDACTED_FILE_REF}${rule.slice(parsed.refEnd)}`;
  }
  const rebased = rebaseLocalCssRef(parsed.ref, baseDir, outputBaseDir, { cssSyntax: true });
  if (!rebased) return rule;
  return `${rule.slice(0, parsed.refStart)}${rebased}${rule.slice(parsed.refEnd)}`;
}
function rebaseLocalCssRef(ref, baseDir, outputBaseDir, options = {}) {
  const trimmed = normalizeRefForResolution(ref, options).trim();
  const base = normalizeRefBase(baseDir);
  const outputBase = normalizeRefBase(outputBaseDir);
  if (base.kind !== "local" || outputBase.kind !== "local") return "";
  if (path.resolve(base.dir) === path.resolve(outputBase.dir)) return "";
  if (!isRelativeLocalRef(trimmed)) return "";
  const { pathPart, suffix } = splitRefSuffix(trimmed);
  if (!pathPart) return "";
  const absPath = path.resolve(base.dir, decodeLocalPath(pathPart));
  const relative = path.relative(path.resolve(outputBase.dir), absPath);
  if (!relative || path.isAbsolute(relative)) return "";
  return `${encodeRelativeRef(relative.split(path.sep).join("/"))}${suffix}`;
}
function isRelativeLocalRef(ref) {
  if (isInert(ref)) return false;
  if (ref.startsWith("/") || ref.startsWith("//") || /^https?:\/\//i.test(ref)) return false;
  return !/^[a-z][a-z0-9+.-]*:/i.test(ref);
}
function splitRefSuffix(ref) {
  const match = String(ref).match(/^([^?#]*)(.*)$/s);
  return { pathPart: match ? match[1] : ref, suffix: match ? match[2] : "" };
}
function encodeRelativeRef(ref) {
  return String(ref).split("/").map((part) => encodeURIComponent(part)).join("/");
}
function parseCssImportRule(rule) {
  let index = cssKeywordEnd(rule, 0, "@import");
  if (index === -1) return null;
  index = skipCssWhitespaceAndComments(rule, index);
  let ref;
  let refStart;
  let refEnd;
  if (startsCssKeyword(rule, index, "url")) {
    const token = parseCssUrlToken(rule, index);
    if (!token) return null;
    ref = token.ref.trim();
    refStart = token.refStart;
    refEnd = token.refEnd;
    index = token.end;
  } else if (rule[index] === '"' || rule[index] === "'") {
    refStart = index + 1;
    const token = parseCssString(rule, index);
    ref = token.value;
    refEnd = token.end - 1;
    index = token.end;
  } else {
    return null;
  }
  const semicolon = rule.lastIndexOf(";");
  if (semicolon === -1) return null;
  const media = rule.slice(skipCssWhitespaceAndComments(rule, index), semicolon).trim();
  return { ref, media, refStart, refEnd };
}
function parseCssNamespaceRule(rule) {
  let index = cssKeywordEnd(rule, 0, "@namespace");
  if (index === -1) return null;
  index = skipCssWhitespaceAndComments(rule, index);
  let parsed = parseCssNamespaceRef(rule, index);
  if (parsed) return parsed;
  const prefix = consumeCssIdentifier(rule, index);
  if (!prefix) return null;
  index = skipCssWhitespaceAndComments(rule, prefix.end);
  parsed = parseCssNamespaceRef(rule, index);
  return parsed;
}
function parseCssNamespaceRef(rule, index) {
  if (startsCssKeyword(rule, index, "url")) {
    const token = parseCssUrlToken(rule, index);
    if (!token) return null;
    return { ref: token.ref.trim(), refStart: token.refStart, refEnd: token.refEnd };
  }
  if (rule[index] === '"' || rule[index] === "'") {
    const token = parseCssString(rule, index);
    return { ref: token.value, refStart: index + 1, refEnd: token.end - 1 };
  }
  return null;
}
function parseCssUrlToken(css, index) {
  const keywordEnd = cssKeywordEnd(css, index, "url");
  const paren = keywordEnd === -1 ? -1 : skipCssWhitespaceAndComments(css, keywordEnd);
  if (keywordEnd === -1 || css[paren] !== "(") return null;
  let cursor = skipCssWhitespaceAndComments(css, paren + 1);
  let quote = "";
  let ref;
  let refStart;
  let refEnd;
  if (css[cursor] === '"' || css[cursor] === "'") {
    refStart = cursor + 1;
    const token = parseCssString(css, cursor);
    quote = css[cursor];
    ref = token.value;
    refEnd = token.end - 1;
    cursor = skipCssWhitespaceAndComments(css, token.end);
    if (css[cursor] !== ")") return null;
    cursor += 1;
  } else {
    const start = cursor;
    while (cursor < css.length && css[cursor] !== ")") {
      if (css[cursor] === '"' || css[cursor] === "'") return null;
      if (css.startsWith("/*", cursor) || /\s/.test(css[cursor])) {
        const close = skipCssWhitespaceAndComments(css, cursor);
        if (css[close] !== ")") return null;
        ref = css.slice(start, cursor);
        refStart = start;
        refEnd = cursor;
        cursor = close + 1;
        return { raw: css.slice(index, cursor), ref, quote, end: cursor, refStart, refEnd };
      }
      cursor = css[cursor] === "\\" ? readCssEscape(css, cursor).end : cursor + 1;
    }
    if (css[cursor] !== ")") return null;
    ref = css.slice(start, cursor);
    refStart = start;
    refEnd = cursor;
    cursor += 1;
  }
  return { raw: css.slice(index, cursor), ref, quote, end: cursor, refStart, refEnd };
}
function parseCssImageSetFunction(css, index) {
  let keywordEnd = cssKeywordEnd(css, index, "image-set");
  if (keywordEnd === -1) keywordEnd = cssKeywordEnd(css, index, "-webkit-image-set");
  const paren = keywordEnd === -1 ? -1 : skipCssWhitespaceAndComments(css, keywordEnd);
  if (keywordEnd === -1 || css[paren] !== "(") return null;
  const close = findCssFunctionEnd(css, paren);
  return close === -1 ? null : { argsStart: paren + 1, argsEnd: close, end: close + 1 };
}
function parseCssConditionalAtRuleBlock(css, index) {
  if (!startsCssKeyword(css, index, "@supports") && !startsCssKeyword(css, index, "@media") && !startsCssKeyword(css, index, "@container")) {
    return null;
  }
  const open3 = findCssAtRuleBlockStart(css, index);
  if (open3 === -1) return null;
  const close = findCssBlockEnd(css, open3);
  if (close === -1) return null;
  return { bodyStart: open3 + 1, bodyEnd: close, end: close + 1 };
}
function findCssAtRuleBlockStart(css, index) {
  let cursor = index;
  let parenDepth = 0;
  while (cursor < css.length) {
    if (css.startsWith("/*", cursor)) {
      cursor = findCssCommentEnd(css, cursor);
      continue;
    }
    if (css[cursor] === '"' || css[cursor] === "'") {
      cursor = findCssStringEnd(css, cursor);
      continue;
    }
    if (css[cursor] === "(") {
      parenDepth += 1;
      cursor += 1;
      continue;
    }
    if (css[cursor] === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      cursor += 1;
      continue;
    }
    if (css[cursor] === ";" && parenDepth === 0) return -1;
    if (css[cursor] === "{" && parenDepth === 0) return cursor;
    cursor += 1;
  }
  return -1;
}
function findCssBlockEnd(css, openParen) {
  let cursor = openParen;
  let depth = 0;
  while (cursor < css.length) {
    if (css.startsWith("/*", cursor)) {
      cursor = findCssCommentEnd(css, cursor);
      continue;
    }
    if (css[cursor] === '"' || css[cursor] === "'") {
      cursor = findCssStringEnd(css, cursor);
      continue;
    }
    if (css[cursor] === "{") depth += 1;
    if (css[cursor] === "}") {
      depth -= 1;
      if (depth === 0) return cursor;
    }
    cursor += 1;
  }
  return -1;
}
function findCssFunctionEnd(css, openParen) {
  let cursor = openParen;
  let depth = 0;
  while (cursor < css.length) {
    if (css.startsWith("/*", cursor)) {
      cursor = findCssCommentEnd(css, cursor);
      continue;
    }
    if (css[cursor] === '"' || css[cursor] === "'") {
      cursor = findCssStringEnd(css, cursor);
      continue;
    }
    if (css[cursor] === "(") depth += 1;
    if (css[cursor] === ")") {
      depth -= 1;
      if (depth === 0) return cursor;
    }
    cursor += 1;
  }
  return -1;
}
function parseCssString(css, index) {
  const quote = css[index];
  let cursor = index + 1;
  let value = "";
  while (cursor < css.length) {
    const char = css[cursor];
    if (char === "\\") {
      value += css.slice(cursor, Math.min(cursor + 2, css.length));
      cursor += 2;
      continue;
    }
    if (char === quote) {
      return { value, end: cursor + 1 };
    }
    value += char;
    cursor += 1;
  }
  return { value, end: css.length };
}
function findCssStringEnd(css, index) {
  return parseCssString(css, index).end;
}
function findCssCommentEnd(css, index) {
  const end = css.indexOf("*/", index + 2);
  return end === -1 ? css.length : end + 2;
}
function scrubHtmlComment(raw, ctx) {
  const text = String(raw);
  const closed = text.endsWith("-->");
  const bodyEnd = closed ? text.length - 3 : text.length;
  return `${text.slice(0, 4)}${scrubFileUrlsInCommentBody(text.slice(4, bodyEnd), ctx)}${closed ? "-->" : ""}`;
}
function scrubCssComment(raw, ctx) {
  const text = String(raw);
  const closed = text.endsWith("*/");
  const bodyEnd = closed ? text.length - 2 : text.length;
  return `${text.slice(0, 2)}${scrubFileUrlsInCommentBody(text.slice(2, bodyEnd), ctx)}${closed ? "*/" : ""}`;
}
function scrubFileUrlsInCommentBody(text, ctx) {
  const input = String(text);
  let result = "";
  let index = 0;
  while (index < input.length) {
    if (isTextUrlDelimiter(input[index])) {
      result += input[index];
      index += 1;
      continue;
    }
    const start = index;
    while (index < input.length && !isTextUrlDelimiter(input[index])) index += 1;
    result += scrubFileUrlsInTextToken(input.slice(start, index), ctx);
  }
  return result;
}
function isTextUrlDelimiter(char) {
  return `	
\f\r "'<>()=[]{}`.includes(char);
}
function scrubFileUrlsInTextToken(token, ctx) {
  for (let index = 0; index < token.length; index += 1) {
    if (index > 0 && /[a-z0-9+.-]/i.test(token[index - 1])) continue;
    const ref = token.slice(index);
    if (!isFileSchemeRef(ref, { cssSyntax: true, decodeHtmlEntities: true })) continue;
    ctx.warnings.push({ kind: "file-url-redacted", ref });
    return `${token.slice(0, index)}${REDACTED_FILE_REF}`;
  }
  return token;
}
function scrubRawTextFileUrls(text, ctx) {
  return scrubFileUrlsInCommentBody(text, ctx);
}
function scrubClassicScriptFileUrlComments(source, ctx) {
  const input = String(source);
  let result = "";
  let index = 0;
  while (index < input.length) {
    if (input.startsWith("//", index)) {
      const end = input.indexOf("\n", index + 2);
      const bodyEnd = end === -1 ? input.length : end;
      result += `//${scrubFileUrlsInCommentBody(input.slice(index + 2, bodyEnd), ctx)}`;
      if (end === -1) {
        index = input.length;
      } else {
        result += "\n";
        index = end + 1;
      }
      continue;
    }
    if (input.startsWith("/*", index)) {
      const end = input.indexOf("*/", index + 2);
      const bodyEnd = end === -1 ? input.length : end;
      result += `/*${scrubFileUrlsInCommentBody(input.slice(index + 2, bodyEnd), ctx)}${end === -1 ? "" : "*/"}`;
      index = end === -1 ? input.length : end + 2;
      continue;
    }
    if (input.startsWith("<!--", index)) {
      const end = input.indexOf("\n", index + 4);
      const bodyEnd = end === -1 ? input.length : end;
      result += `<!--${scrubFileUrlsInCommentBody(input.slice(index + 4, bodyEnd), ctx)}`;
      if (end === -1) {
        index = input.length;
      } else {
        result += "\n";
        index = end + 1;
      }
      continue;
    }
    if (input.startsWith("-->", index) && isJsHtmlCloseCommentStart(input, index)) {
      const end = input.indexOf("\n", index + 3);
      const bodyEnd = end === -1 ? input.length : end;
      result += `-->${scrubFileUrlsInCommentBody(input.slice(index + 3, bodyEnd), ctx)}`;
      if (end === -1) {
        index = input.length;
      } else {
        result += "\n";
        index = end + 1;
      }
      continue;
    }
    if (input[index] === '"' || input[index] === "'") {
      const end = parseJsString(input, index).end;
      result += input.slice(index, end);
      index = end;
      continue;
    }
    if (input[index] === "`") {
      const end = skipJsTemplate(input, index);
      result += input.slice(index, end);
      index = end;
      continue;
    }
    if (input[index] === "/" && isLikelyJsRegexStart(input, index)) {
      const end = skipJsRegex(input, index);
      result += input.slice(index, end);
      index = end;
      continue;
    }
    result += input[index];
    index += 1;
  }
  return result;
}
function isJsHtmlCloseCommentStart(input, index) {
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const char = input[cursor];
    if (char === "\n" || char === "\r") return true;
    if (char !== " " && char !== "	" && char !== "\f" && char !== "\v") return false;
  }
  return true;
}
function findCssAtRuleEnd(css, index) {
  let cursor = index;
  let parenDepth = 0;
  while (cursor < css.length) {
    if (css.startsWith("/*", cursor)) {
      cursor = findCssCommentEnd(css, cursor);
      continue;
    }
    if (css[cursor] === '"' || css[cursor] === "'") {
      cursor = findCssStringEnd(css, cursor);
      continue;
    }
    if (css[cursor] === "(") {
      parenDepth += 1;
      cursor += 1;
      continue;
    }
    if (css[cursor] === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      cursor += 1;
      continue;
    }
    if (css[cursor] === ";" && parenDepth === 0) return cursor;
    cursor += 1;
  }
  return -1;
}
function findCssPreludeStatementEnd(css, index) {
  let cursor = index;
  let parenDepth = 0;
  while (cursor < css.length) {
    if (css.startsWith("/*", cursor)) {
      cursor = findCssCommentEnd(css, cursor);
      continue;
    }
    if (css[cursor] === '"' || css[cursor] === "'") {
      cursor = findCssStringEnd(css, cursor);
      continue;
    }
    if (css[cursor] === "(") {
      parenDepth += 1;
      cursor += 1;
      continue;
    }
    if (css[cursor] === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      cursor += 1;
      continue;
    }
    if ((css[cursor] === ";" || css[cursor] === "{") && parenDepth === 0) return cursor;
    cursor += 1;
  }
  return -1;
}
function skipCssWhitespace(css, index) {
  let cursor = index;
  while (cursor < css.length && /\s/.test(css[cursor])) cursor += 1;
  return cursor;
}
function skipCssWhitespaceAndComments(css, index) {
  let cursor = index;
  while (cursor < css.length) {
    const next = skipCssWhitespace(css, cursor);
    if (!css.startsWith("/*", next)) return next;
    cursor = findCssCommentEnd(css, next);
  }
  return cursor;
}
function startsCssKeyword(css, index, keyword) {
  return cssKeywordEnd(css, index, keyword) !== -1;
}
function cssKeywordEnd(css, index, keyword) {
  if (!hasCssIdentifierBoundaryBefore(css, index)) return -1;
  const expected = String(keyword).toLowerCase();
  if (expected.startsWith("@")) {
    if (css[index] !== "@") return -1;
    const ident2 = consumeCssIdentifier(css, index + 1);
    if (!ident2 || `@${ident2.value.toLowerCase()}` !== expected) return -1;
    return ident2.end;
  }
  const ident = consumeCssIdentifier(css, index);
  if (!ident || ident.value.toLowerCase() !== expected) return -1;
  return ident.end;
}
function hasCssIdentifierBoundaryBefore(css, index) {
  const before = css[index - 1] || "";
  return before !== "\\" && !isCssIdentChar(before);
}
function isPlainCssMediaQueryList(tail) {
  return !startsUnsupportedCssImportTail(tail);
}
function startsUnsupportedCssImportTail(tail) {
  const index = skipCssWhitespaceAndComments(tail, 0);
  const ident = consumeCssIdentifier(tail, index);
  if (!ident) return false;
  const cursor = ident.end;
  const value = ident.value.toLowerCase();
  if (value === "layer") return true;
  return tail[cursor] === "(";
}
function isCssIdentChar(char) {
  return Boolean(char) && /[a-z0-9_-]/i.test(char);
}
function consumeCssIdentifier(css, index) {
  let cursor = index;
  let value = "";
  while (cursor < css.length) {
    if (css[cursor] === "\\") {
      const escaped = readCssEscape(css, cursor);
      value += escaped.value;
      cursor = escaped.end;
      continue;
    }
    if (!isCssIdentChar(css[cursor])) break;
    value += css[cursor];
    cursor += 1;
  }
  return cursor === index ? null : { value, end: cursor };
}
function readCssEscape(input, index) {
  if (index + 1 >= input.length) return { value: "\\", end: index + 1 };
  const next = input[index + 1];
  if (next === "\r" && input[index + 2] === "\n") return { value: "", end: index + 3 };
  if (/[\n\r\f]/.test(next)) return { value: "", end: index + 2 };
  if (/[\da-f]/i.test(next)) {
    let cursor = index + 1;
    let hex = "";
    while (cursor < input.length && hex.length < 6 && /[\da-f]/i.test(input[cursor])) {
      hex += input[cursor];
      cursor += 1;
    }
    const value = decodeNumericCharacterReference(Number.parseInt(hex, 16), "");
    if (cursor < input.length && /[\t\n\f\r ]/.test(input[cursor])) cursor += 1;
    return { value, end: cursor };
  }
  return { value: next, end: index + 2 };
}
function readHtmlToken(html, index) {
  if (html[index] !== "<") return null;
  if (html.startsWith("<!--", index)) {
    const end2 = html.indexOf("-->", index + 4);
    const tokenEnd = end2 === -1 ? html.length : end2 + 3;
    return { type: "comment", raw: html.slice(index, tokenEnd), end: tokenEnd };
  }
  const next = html[index + 1] || "";
  if (next === "!" || next === "?") {
    const end2 = findHtmlTagEnd(html, index);
    if (end2 === -1) return null;
    return { type: "special", raw: html.slice(index, end2 + 1), end: end2 + 1 };
  }
  if (next === "/") {
    const name2 = readHtmlTagName(html, index + 2);
    if (!name2) return null;
    const end2 = findHtmlTagEnd(html, index);
    if (end2 === -1) return null;
    return { type: "close", tag: name2.value, raw: html.slice(index, end2 + 1), end: end2 + 1 };
  }
  const name = readHtmlTagName(html, index + 1);
  if (!name) return null;
  const end = findHtmlTagEnd(html, index);
  if (end === -1) return null;
  let attrsEnd = end;
  let cursor = end - 1;
  while (cursor > name.end && isHtmlSpace(html[cursor])) cursor -= 1;
  const selfClosing = html[cursor] === "/" && isSelfClosingSlash(html, name.end, end, cursor);
  if (selfClosing) attrsEnd = cursor;
  return {
    type: "start",
    tag: name.value,
    attrs: html.slice(name.end, attrsEnd),
    selfClosing,
    raw: html.slice(index, end + 1),
    end: end + 1
  };
}
function isSelfClosingSlash(html, attrsStart, tagEnd, slashIndex) {
  const attrs = html.slice(attrsStart, tagEnd);
  const slashOffset = slashIndex - attrsStart;
  for (const attr of parseHtmlAttrs(attrs)) {
    if (attr.hasValue && !attr.quote && attr.valueRawStart <= slashOffset && slashOffset < attr.valueRawEnd) {
      return false;
    }
  }
  return true;
}
function readHtmlTagName(html, index) {
  if (!/[a-z]/i.test(html[index] || "")) return null;
  let cursor = index + 1;
  while (cursor < html.length && /[\w:-]/.test(html[cursor])) cursor += 1;
  const value = html.slice(index, cursor);
  const next = html[cursor] || "";
  if (next && !/[\t\n\f\r />]/.test(next)) return null;
  return { value, end: cursor };
}
function findHtmlTagEnd(html, index) {
  let quote = "";
  for (let cursor = index + 1; cursor < html.length; cursor += 1) {
    const char = html[cursor];
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === ">") return cursor;
  }
  return -1;
}
function findRawTextClose(html, index, tag) {
  let cursor = index;
  while (cursor < html.length) {
    const lt = html.indexOf("</", cursor);
    if (lt === -1) return null;
    const token = readHtmlToken(html, lt);
    if (token?.type === "close" && token.tag.toLowerCase() === tag) {
      return { start: lt, raw: token.raw, end: token.end };
    }
    cursor = lt + 2;
  }
  return null;
}
function findContentClose(html, index, tag) {
  if (tag === "template") return findTemplateClose(html, index);
  return findRawTextClose(html, index, tag);
}
function findTemplateClose(html, index) {
  let depth = 1;
  let cursor = index;
  while (cursor < html.length) {
    const lt = html.indexOf("<", cursor);
    if (lt === -1) return null;
    const token = readHtmlToken(html, lt);
    if (!token) {
      cursor = lt + 1;
      continue;
    }
    if (token.type === "close" && token.tag.toLowerCase() === "template") {
      depth -= 1;
      if (depth === 0) return { start: lt, raw: token.raw, end: token.end };
      cursor = token.end;
      continue;
    }
    if (token.type === "start") {
      const tagName = token.tag.toLowerCase();
      const effectiveSelfClosing = isEffectiveSelfClosingTag(tagName, token.selfClosing);
      if (tagName === "template" && !effectiveSelfClosing) {
        depth += 1;
        cursor = token.end;
        continue;
      }
      if (tagName === PLAINTEXT_TAG && !effectiveSelfClosing) return null;
      if (RAW_TEXT_TAGS.has(tagName) && !effectiveSelfClosing) {
        const close = findRawTextClose(html, token.end, tagName);
        if (!close) return null;
        cursor = close.end;
        continue;
      }
    }
    cursor = token.end;
  }
  return null;
}
function resolveDocumentRefBase(html, ctx) {
  const href = findFirstDocumentBaseHref(html);
  if (!href) return localRefBase(ctx.baseDir);
  return refBaseFromHref(href, ctx.baseDir);
}
function findFirstDocumentBaseHref(html) {
  let index = 0;
  const openStack = [];
  while (index < html.length) {
    const lt = html.indexOf("<", index);
    if (lt === -1) break;
    const token = readHtmlToken(html, lt);
    if (!token) {
      index = lt + 1;
      continue;
    }
    if (token.type === "close") {
      popHtmlParent(openStack, token.tag.toLowerCase());
      index = token.end;
      continue;
    }
    if (token.type === "start") {
      const tag = token.tag.toLowerCase();
      const elementNamespace = elementNamespaceForTag(tag, openStack);
      const effectiveSelfClosing = isEffectiveSelfClosingTag(tag, token.selfClosing, openStack, elementNamespace);
      if (elementNamespace === "html" && tag === "base") {
        const href = getAttr(token.attrs, "href");
        if (href) return href;
      }
      if (elementNamespace === "html" && tag === PLAINTEXT_TAG && !effectiveSelfClosing) break;
      if (elementNamespace === "html" && INERT_CONTENT_TAGS.has(tag) && !effectiveSelfClosing) {
        const close = findContentClose(html, token.end, tag);
        if (close) {
          index = close.end;
          continue;
        }
        break;
      }
      if (isRawTextElementForNamespace(tag, elementNamespace) && !effectiveSelfClosing) {
        const close = findContentClose(html, token.end, tag);
        if (close) {
          index = close.end;
          continue;
        }
        break;
      }
      if (!effectiveSelfClosing && !HTML_VOID_TAGS.has(tag)) pushHtmlParent(openStack, tag, elementNamespace);
    }
    index = token.end;
  }
  return null;
}
function refBaseFromHref(href, documentDir) {
  const trimmed = decodeHtmlCharacterReferences(String(href || "").trim());
  const schemeRef = normalizeRefForScheme(trimmed, HTML_REF_OPTIONS);
  if (!trimmed || isInert(schemeRef || trimmed)) return localRefBase(documentDir);
  if (schemeRef.startsWith("//") || /^https?:\/\//i.test(schemeRef)) return { kind: "remote" };
  if (isFileSchemeRef(trimmed, HTML_REF_OPTIONS)) {
    try {
      const fileHref = stripQueryAndHash(schemeRef);
      return localRefBase(directoryFromBasePath(fileURLToPath(fileHref), fileHref));
    } catch {
      return { kind: "remote" };
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(schemeRef)) return { kind: "remote" };
  const { pathPart } = splitRefSuffix(trimmed);
  if (!pathPart) return localRefBase(documentDir);
  if (trimmed.startsWith("/")) return { kind: "root", path: rootDirectoryFromBasePath(pathPart) };
  return localRefBase(directoryFromBasePath(path.resolve(documentDir, decodeLocalPath(pathPart)), pathPart));
}
function directoryFromBasePath(absPath, ref) {
  const value = String(ref || "");
  return value.endsWith("/") ? absPath : path.dirname(absPath);
}
function rootDirectoryFromBasePath(ref) {
  const decoded = decodeLocalPath(ref);
  if (!decoded || decoded === "/") return "/";
  const normalized = path.posix.normalize(decoded);
  const directory = decoded.endsWith("/") ? normalized : path.posix.dirname(normalized);
  return directory.endsWith("/") ? directory : `${directory}/`;
}
function localRefBase(dir) {
  return { kind: "local", dir: path.resolve(dir) };
}
function normalizeRefBase(base) {
  if (base && typeof base === "object" && typeof base.kind === "string") return base;
  return localRefBase(base);
}
function rootRelativeRef(basePath, ref) {
  const { pathPart, suffix } = splitRefSuffix(ref);
  const joined = path.posix.normalize(path.posix.join(basePath, decodeLocalPath(pathPart)));
  return `${joined.startsWith("/") ? joined : `/${joined}`}${suffix}`;
}
function resolveRef(ref, baseDir, ctx, options = {}) {
  const trimmed = normalizeRefForResolution(ref, options).trim();
  const schemeRef = normalizeRefForScheme(ref, options);
  const base = normalizeRefBase(baseDir);
  if (isInert(schemeRef || trimmed)) return { kind: "skip" };
  if (schemeRef.startsWith("//") || /^https?:\/\//i.test(schemeRef)) return { kind: "skip" };
  if (isFileSchemeRef(ref, options)) {
    try {
      const resolved2 = fileURLToPath(schemeRef.replace(/#.*$/, ""));
      if (ctx.confineDir && isOutside(ctx.confineDir, resolved2)) return { kind: "escape", path: resolved2 };
      return { kind: "file", path: resolved2 };
    } catch {
      return { kind: "unparseable-file-url" };
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(schemeRef)) return { kind: "skip" };
  if (base.kind === "remote") return { kind: "skip" };
  const effectiveRef = base.kind === "root" && !trimmed.startsWith("/") ? rootRelativeRef(base.path, trimmed) : trimmed;
  const localPath = decodeLocalPath(stripQueryAndHash(effectiveRef));
  if (effectiveRef.startsWith("/")) {
    const mapped = ctx.resolveAbsolute(localPath);
    return mapped ? { kind: "file", path: mapped, allowOutsideRoot: true } : { kind: "unmapped-root", ref: effectiveRef };
  }
  const resolved = resolveLocalPathPreservingTrailingSlash(base.dir, localPath);
  if (ctx.confineDir && isOutside(ctx.confineDir, resolved)) return { kind: "escape", path: resolved };
  return { kind: "file", path: resolved };
}
function resolveLocalPathPreservingTrailingSlash(baseDir, localPath) {
  const resolved = path.resolve(baseDir, localPath);
  return localPath.endsWith("/") && !resolved.endsWith(path.sep) ? `${resolved}${path.sep}` : resolved;
}
function warnUnresolvedDescriptor(descriptor, ref, ctx) {
  const warning = unresolvedDescriptorWarning(descriptor, ref);
  if (warning) ctx.warnings.push(warning);
  if (descriptor.kind === "unparseable-file-url") ctx.warnings.push({ kind: "file-url-redacted", ref });
}
function unresolvedDescriptorWarning(descriptor, ref) {
  if (descriptor.kind === "escape") return { kind: "outside-root", ref };
  if (descriptor.kind === "unparseable-file-url") {
    return {
      kind: "file-url-unresolved",
      ref,
      reason: "file URL could not be resolved to a local file and was redacted"
    };
  }
  if (descriptor.kind === "unmapped-root") {
    return {
      kind: "unmapped-root-absolute",
      ref: descriptor.ref || ref,
      reason: "root-absolute reference has no trusted local mapping and is left unchanged"
    };
  }
  return null;
}
async function loadText(ref, baseDir, ctx, options = {}) {
  const descriptor = resolveRef(ref, baseDir, ctx, options);
  return loadTextFromDescriptor(descriptor, ref, ctx);
}
async function loadTextFromDescriptor(descriptor, ref, ctx, options = {}) {
  if (descriptor.kind !== "file") {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
    return null;
  }
  const buffer = await readBudgeted(descriptor, ref, ctx, options);
  if (!buffer) return null;
  return { text: buffer.toString("utf8"), baseDir: path.dirname(descriptor.path), byteLength: buffer.length };
}
async function loadDataUri(ref, baseDir, ctx, options = {}) {
  const descriptor = resolveRef(ref, baseDir, ctx, options);
  if (descriptor.kind !== "file") {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
    return null;
  }
  const buffer = await readBudgeted(descriptor, ref, ctx);
  if (!buffer) return null;
  const mime = pickMime(descriptor.path);
  if (mime === "image/svg+xml") {
    const svg = sanitizeSvgTextForDataUri(buffer.toString("utf8"), path.dirname(descriptor.path), ctx);
    return `${toDataUri(Buffer.from(svg, "utf8"), mime)}${fragmentSuffix(normalizeRefForResolution(ref, options))}`;
  }
  return toDataUri(buffer, mime);
}
function sanitizeSvgTextForDataUri(svg, baseDir, ctx) {
  return transformInertMarkup(svg, baseDir, ctx, {
    localWarningKind: "nested-svg-resource",
    localWarningReason: "nested SVG resources are left as references inside inlined SVG assets"
  });
}
function warnUnsupportedScriptTiming(ref, baseDir, ctx, options = {}) {
  const descriptor = resolveRef(ref, baseDir, ctx, options);
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "unsupported-script-timing",
      ref,
      reason: "defer and async scripts are left as references to preserve execution timing"
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnInactiveStylesheet(ref, baseDir, ctx, options = {}) {
  const descriptor = resolveRef(ref, baseDir, ctx, options);
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "inactive-stylesheet",
      ref,
      reason: "inactive stylesheet links are left as references to preserve disabled or alternate state"
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnBehavioralStylesheet(ref, baseDir, ctx, options = {}) {
  const descriptor = resolveRef(ref, baseDir, ctx, options);
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "behavioral-stylesheet",
      ref,
      reason: "stylesheet links with event handler attributes are left as references to preserve behavior"
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnPreloadStylesheet(ref, baseDir, ctx, options = {}) {
  const descriptor = resolveRef(ref, baseDir, ctx, options);
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "preload-stylesheet",
      ref,
      reason: "preload-as-style links are left as references to preserve activation behavior"
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnFetchableLink(ref, baseDir, ctx, options = {}) {
  const descriptor = resolveRef(ref, baseDir, ctx, options);
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "fetchable-link",
      ref,
      reason: "fetchable link hints are left as references"
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnExternalModuleScript(ref, baseDir, ctx, options = {}) {
  const descriptor = resolveRef(ref, baseDir, ctx, options);
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "module-external",
      ref,
      reason: "module scripts are left as references to preserve relative imports"
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnUnterminatedScriptSrc(ref, baseDir, ctx, options = {}) {
  const descriptor = resolveRef(ref, baseDir, ctx, options);
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "unterminated-script-src",
      ref,
      reason: "unterminated script src is left as a reference to preserve raw-text parsing"
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnUnsupportedScriptType(ref, baseDir, ctx, options = {}) {
  const descriptor = resolveRef(ref, baseDir, ctx, options);
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "unsupported-script-type",
      ref,
      reason: "non-classic script types are left as references"
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnUnsupportedStylesheetType(ref, baseDir, ctx, options = {}) {
  const descriptor = resolveRef(ref, baseDir, ctx, options);
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "unsupported-stylesheet-type",
      ref,
      reason: "non-CSS stylesheet links are left as references"
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function scrubUnsupportedStyleElementBody(css, baseDir, ctx) {
  return scrubCssRefsWithoutInlining(css, baseDir, ctx, {
    localWarningKind: "unsupported-style-type",
    localWarningReason: "non-CSS style elements are left unchanged"
  });
}
function warnFrameSrc(attrs, baseDir, ctx) {
  const ref = getAttr(attrs, "src");
  if (!ref) return attrs;
  warnUnsupportedFrame(ref, baseDir, ctx, HTML_REF_OPTIONS);
  return replaceUnresolvedAttrRef(attrs, "src", ref);
}
function scrubFrameSrcdoc(attrs, baseDir, ctx, options = {}) {
  const attr = findHtmlAttr(attrs, "srcdoc");
  if (!attr || !attr.hasValue) return attrs;
  const decoded = decodeHtmlCharacterReferences(attr.value);
  const scrubbed = transformInertMarkup(decoded, baseDir, ctx, {
    localWarningKind: options.localWarningKind || "inert-resource",
    localWarningReason: options.localWarningReason || SRCDOC_RESOURCE_REASON
  });
  return scrubbed === decoded ? attrs : replaceAttrTokenValue(attrs, attr, scrubbed);
}
function warnUnsupportedFrame(ref, baseDir, ctx, options = {}) {
  const descriptor = resolveRef(ref, baseDir, ctx, options);
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "unsupported-frame",
      ref,
      reason: "iframe documents are left as references because nested HTML is not bundled"
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnInertStartTagRefs(tagName, attrs, baseDir, ctx, options = {}, namespace = "html") {
  const elementNamespace = namespace || "html";
  const inHtmlNamespace = elementNamespace === "html";
  const inSvgNamespace = elementNamespace === "svg";
  if (inHtmlNamespace && MEDIA_TAGS.has(tagName)) {
    warnInertAttrRef(attrs, "src", baseDir, ctx, HTML_REF_OPTIONS, options);
    if (tagName === "video") warnInertAttrRef(attrs, "poster", baseDir, ctx, HTML_REF_OPTIONS, options);
    if (tagName === "img" || tagName === "source") warnInertSrcsetRefs(attrs, baseDir, ctx, options);
  }
  if (SVG_REF_TAGS.has(tagName) && inSvgNamespace) {
    warnInertAttrRef(attrs, "href", baseDir, ctx, HTML_REF_OPTIONS, options);
    warnInertAttrRef(attrs, "xlink:href", baseDir, ctx, HTML_REF_OPTIONS, options);
  }
  if (inHtmlNamespace && tagName === "object") warnInertAttrRef(attrs, "data", baseDir, ctx, HTML_REF_OPTIONS, options);
  if (tagName === "script" && inSvgNamespace) {
    warnInertAttrRef(attrs, "href", baseDir, ctx, HTML_REF_OPTIONS, options);
    warnInertAttrRef(attrs, "xlink:href", baseDir, ctx, HTML_REF_OPTIONS, options);
  }
  if (inHtmlNamespace && (tagName === "embed" || tagName === "script" || tagName === "iframe")) {
    warnInertAttrRef(attrs, "src", baseDir, ctx, HTML_REF_OPTIONS, options);
  }
  if (inHtmlNamespace && tagName === "input" && getDecisionAttr(attrs, "type").trim().toLowerCase() === "image") {
    warnInertAttrRef(attrs, "src", baseDir, ctx, HTML_REF_OPTIONS, options);
  }
  if (inHtmlNamespace && tagName === "link") {
    const rel = getTokenListAttr(attrs, "rel");
    if (rel.includes("stylesheet") || rel.some((value) => ["icon", "shortcut", "apple-touch-icon", "mask-icon"].includes(value)) || isFetchableLinkRel(rel)) {
      warnInertAttrRef(attrs, "href", baseDir, ctx, HTML_REF_OPTIONS, options);
    }
  }
  warnInertStyleRefs(attrs, baseDir, ctx, options);
}
function warnInertAttrRef(attrs, name, baseDir, ctx, refOptions = {}, warningOptions = {}) {
  const ref = getAttr(attrs, name);
  if (ref) warnInertResource(ref, baseDir, ctx, refOptions, warningOptions);
}
function warnInertSrcsetRefs(attrs, baseDir, ctx, options = {}) {
  const value = getAttr(attrs, "srcset");
  if (!value) return;
  for (const candidate of parseSrcsetCandidates(value)) {
    warnInertResource(value.slice(candidate.urlStart, candidate.urlEnd), baseDir, ctx, HTML_REF_OPTIONS, options);
  }
}
function warnInertStyleRefs(attrs, baseDir, ctx, options = {}) {
  const attr = findHtmlAttr(attrs, "style");
  if (!attr || !attr.hasValue) return;
  const decoded = decodeHtmlCharacterReferences(attr.value);
  const seen = /* @__PURE__ */ new Set();
  for (const ref of findCssResourceRefs(decoded)) {
    if (seen.has(ref)) continue;
    seen.add(ref);
    warnInertResource(ref, baseDir, ctx, { cssSyntax: true }, options);
  }
}
function warnInertResource(ref, baseDir, ctx, refOptions = {}, warningOptions = {}) {
  if (shouldRedactUnresolvedRef(ref, refOptions)) {
    if (shouldWarnRedactedLocalRefAsUnresolved(warningOptions)) {
      ctx.warnings.push({
        kind: warningOptions.localWarningKind,
        ref,
        reason: warningOptions.localWarningReason || SRCDOC_RESOURCE_REASON
      });
    }
    return;
  }
  const descriptor = resolveRef(ref, baseDir, ctx, refOptions);
  if (descriptor.kind !== "file") {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
    return;
  }
  ctx.warnings.push({
    kind: warningOptions.localWarningKind || "inert-resource",
    ref,
    reason: warningOptions.localWarningReason || INERT_RESOURCE_REASON
  });
}
function warnInlineModuleImports(body, baseDir, ctx) {
  for (const ref of findInlineModuleImportRefs(body)) {
    const normalized = normalizeJsRefForScheme(ref);
    if (!isLocalModuleImport(normalized)) continue;
    warnInlineModuleImport(normalized, baseDir, ctx);
  }
}
function warnClassicScriptDynamicImports(body, baseDir, ctx) {
  for (const ref of findInlineDynamicImportRefs(body)) {
    const normalized = normalizeJsRefForScheme(ref);
    if (!isLocalModuleImport(normalized)) continue;
    warnInlineModuleImport(normalized, baseDir, ctx);
  }
}
function redactInlineModuleFileRefs(body, ctx, options = {}) {
  const refs = findInlineModuleImportRefTokens(body).filter((ref) => isFileSchemeJsRef(ref.value));
  if (refs.length === 0) return body;
  for (const ref of refs) {
    if (options.warnUnresolved) pushInlineModuleImportWarning(ctx, ref.value);
    ctx.warnings.push({ kind: "file-url-redacted", ref: ref.value });
  }
  let result = body;
  for (let index = refs.length - 1; index >= 0; index -= 1) {
    const ref = refs[index];
    result = `${result.slice(0, ref.rawStart)}${quoteJsModuleSpecifier(REDACTED_FILE_REF, ref.quote)}${result.slice(
      ref.rawEnd
    )}`;
  }
  return result;
}
function warnInlineImportMapLocalRefs(body, baseDir, ctx) {
  for (const ref of findImportMapLocalRefs(body)) {
    const descriptor = resolveRef(ref, baseDir, ctx);
    if (descriptor.kind === "file") {
      pushInlineImportMapLocalRefWarning(ctx, ref);
    } else {
      warnUnresolvedDescriptor(descriptor, ref, ctx);
    }
  }
}
function redactInlineImportMapFileRefs(body, ctx, options = {}) {
  let map;
  try {
    map = JSON.parse(body);
  } catch {
    return body;
  }
  let changed = false;
  const redactImports = (imports) => {
    if (!imports || typeof imports !== "object" || Array.isArray(imports)) return imports;
    let redacted = false;
    const nextImports = {};
    for (const [key, value] of Object.entries(imports)) {
      let nextKey = key;
      let nextValue = value;
      if (isFileSchemeRef(key)) {
        if (options.warnUnresolved) pushInlineImportMapLocalRefWarning(ctx, key);
        ctx.warnings.push({ kind: "file-url-redacted", ref: key });
        nextKey = REDACTED_FILE_REF;
        redacted = true;
      }
      if (typeof value === "string" && isFileSchemeRef(value)) {
        if (options.warnUnresolved) pushInlineImportMapLocalRefWarning(ctx, value);
        ctx.warnings.push({ kind: "file-url-redacted", ref: value });
        nextValue = REDACTED_FILE_REF;
        redacted = true;
      }
      nextImports[nextKey] = nextValue;
    }
    if (redacted) changed = true;
    return redacted ? nextImports : imports;
  };
  if (map && map.imports) map.imports = redactImports(map.imports);
  if (map && map.scopes && typeof map.scopes === "object" && !Array.isArray(map.scopes)) {
    const scopes = {};
    for (const [scopePrefix, scopedImports] of Object.entries(map.scopes)) {
      let nextPrefix = scopePrefix;
      if (isFileSchemeRef(scopePrefix)) {
        if (options.warnUnresolved) pushInlineImportMapLocalRefWarning(ctx, scopePrefix);
        ctx.warnings.push({ kind: "file-url-redacted", ref: scopePrefix });
        nextPrefix = REDACTED_FILE_REF;
        changed = true;
      }
      scopes[nextPrefix] = redactImports(scopedImports);
    }
    map.scopes = scopes;
  }
  return changed ? JSON.stringify(map) : body;
}
function pushInlineModuleImportWarning(ctx, ref) {
  ctx.warnings.push({
    kind: "inline-module-import",
    ref,
    reason: "inline module imports are left as references"
  });
}
function pushInlineImportMapLocalRefWarning(ctx, ref) {
  ctx.warnings.push({
    kind: "inline-importmap-local-ref",
    ref,
    reason: "inline import maps are left unchanged; local mapped modules are not bundled"
  });
}
function warnInlineModuleImport(ref, baseDir, ctx) {
  const descriptor = resolveRef(ref, baseDir, ctx);
  if (descriptor.kind === "file") {
    pushInlineModuleImportWarning(ctx, ref);
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnUnsupportedCssImport(ref, baseDir, ctx, tail) {
  const descriptor = resolveRef(ref, baseDir, ctx, { cssSyntax: true });
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "unsupported-css-import",
      ref,
      reason: `CSS @import tail is left unchanged: ${tail}`
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnCssImportDepth(ref, baseDir, ctx) {
  const descriptor = resolveRef(ref, baseDir, ctx, { cssSyntax: true });
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "css-import-depth",
      ref,
      reason: `CSS @import recursion reached max depth ${ctx.maxDepth}`
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnCssImportOrder(ref, descriptor, ctx) {
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "css-import-order",
      ref,
      reason: "CSS @import is left as a reference to preserve import ordering"
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnLateCssImport(ref, baseDir, ctx) {
  const descriptor = resolveRef(ref, baseDir, ctx, { cssSyntax: true });
  if (descriptor.kind === "file") {
    ctx.warnings.push({
      kind: "late-css-import",
      ref,
      reason: "CSS @import appears outside the valid top-level import prelude and is left unchanged"
    });
  } else {
    warnUnresolvedDescriptor(descriptor, ref, ctx);
  }
}
function warnUnterminatedRawText(tagName, ctx) {
  ctx.warnings.push({
    kind: "unterminated-raw-text",
    ref: tagName,
    reason: "raw-text or inert content continues to EOF and is left unbundled"
  });
}
function isModuleScript(attrs) {
  return getDecisionAttr(attrs, "type").trim().toLowerCase() === "module";
}
function isImportMapScript(attrs) {
  return getDecisionAttr(attrs, "type").trim().toLowerCase() === "importmap";
}
function isClassicScript(attrs) {
  const type = getDecisionAttr(attrs, "type").trim().toLowerCase();
  if (!type) return true;
  const mime = type.split(";")[0].trim();
  return CLASSIC_SCRIPT_MIME_TYPES.has(mime);
}
var CLASSIC_SCRIPT_MIME_TYPES = /* @__PURE__ */ new Set([
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript"
]);
function findInlineModuleImportRefs(source) {
  return findInlineModuleImportRefTokens(source).map((ref) => ref.value);
}
function findInlineDynamicImportRefs(source) {
  return findInlineModuleImportRefTokens(source).filter((ref) => ref.importKind === "dynamic").map((ref) => ref.value);
}
function findInlineModuleImportRefTokens(source) {
  const refs = [];
  let index = 0;
  while (index < source.length) {
    const skipped = skipJsIgnored(source, index);
    if (skipped !== index) {
      index = skipped;
      continue;
    }
    if (startsJsKeyword(source, index, "import") && !isJsPropertyAccessKeyword(source, index)) {
      const parsed = parseJsImport(source, index);
      refs.push(...parsed.refs);
      index = Math.max(parsed.end, index + "import".length);
      continue;
    }
    if (startsJsKeyword(source, index, "export")) {
      const parsed = parseJsExport(source, index);
      refs.push(...parsed.refs);
      index = Math.max(parsed.end, index + "export".length);
      continue;
    }
    index += 1;
  }
  return refs;
}
function findImportMapLocalRefs(body) {
  let map;
  try {
    map = JSON.parse(body);
  } catch {
    return [];
  }
  const refs = [];
  const seen = /* @__PURE__ */ new Set();
  collectImportMapAddressRefs(map && map.imports, refs, seen);
  if (map && map.scopes && typeof map.scopes === "object" && !Array.isArray(map.scopes)) {
    for (const [scopePrefix, scopedImports] of Object.entries(map.scopes)) {
      collectImportMapScopeRef(scopePrefix, refs, seen);
      collectImportMapAddressRefs(scopedImports, refs, seen);
    }
  }
  return refs;
}
function collectImportMapAddressRefs(imports, refs, seen) {
  if (!imports || typeof imports !== "object" || Array.isArray(imports)) return;
  for (const value of Object.values(imports)) {
    if (typeof value !== "string" || !isLocalImportMapAddress(value)) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    refs.push(value);
  }
}
function collectImportMapScopeRef(scopePrefix, refs, seen) {
  if (typeof scopePrefix !== "string" || !isLocalImportMapAddress(scopePrefix)) return;
  if (seen.has(scopePrefix)) return;
  seen.add(scopePrefix);
  refs.push(scopePrefix);
}
function isLocalImportMapAddress(ref) {
  const trimmed = String(ref || "").trim();
  if (!trimmed || isInert(trimmed)) return false;
  if (trimmed.startsWith("//") || /^https?:\/\//i.test(trimmed)) return false;
  if (isFileSchemeRef(trimmed)) return true;
  return !/^[a-z][a-z0-9+.-]*:/i.test(trimmed);
}
function parseJsImport(source, index) {
  let cursor = skipJsWhitespaceAndComments(source, index + "import".length);
  if (source[cursor] === ".") return { refs: [], end: cursor + 1 };
  if (source[cursor] === "(") {
    cursor = skipJsWhitespaceAndComments(source, cursor + 1);
    if (source[cursor] === "`") {
      const token2 = parseJsTemplateImportToken(source, cursor);
      token2.importKind = "dynamic";
      return { refs: token2.value ? [token2] : [], end: token2.end };
    }
    if (source[cursor] !== '"' && source[cursor] !== "'") return { refs: [], end: cursor + 1 };
    const token = parseJsStringToken(source, cursor);
    token.importKind = "dynamic";
    return { refs: [token], end: token.end };
  }
  if (source[cursor] === '"' || source[cursor] === "'") {
    const token = parseJsStringToken(source, cursor);
    token.importKind = "bare";
    return { refs: [token], end: token.end };
  }
  const found = findJsImportFromRef(source, cursor);
  return { refs: found.ref ? [found.ref] : [], end: found.end };
}
function parseJsExport(source, index) {
  const cursor = skipJsWhitespaceAndComments(source, index + "export".length);
  const found = findJsImportFromRef(source, cursor);
  return { refs: found.ref ? [found.ref] : [], end: found.end };
}
function findJsImportFromRef(source, index) {
  let cursor = index;
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  while (cursor < source.length) {
    const skipped = skipJsIgnored(source, cursor);
    if (skipped !== cursor) {
      cursor = skipped;
      continue;
    }
    if (source[cursor] === "{") braceDepth += 1;
    if (source[cursor] === "}") braceDepth = Math.max(0, braceDepth - 1);
    if (source[cursor] === "[") bracketDepth += 1;
    if (source[cursor] === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    if (source[cursor] === "(") parenDepth += 1;
    if (source[cursor] === ")") parenDepth = Math.max(0, parenDepth - 1);
    const topLevel = braceDepth === 0 && bracketDepth === 0 && parenDepth === 0;
    if (topLevel && source[cursor] === ";") return { ref: null, end: cursor + 1 };
    if (topLevel && cursor !== index && (startsJsKeyword(source, cursor, "import") || startsJsKeyword(source, cursor, "export"))) {
      return { ref: null, end: cursor };
    }
    if (topLevel && startsJsKeyword(source, cursor, "from")) {
      const refStart = skipJsWhitespaceAndComments(source, cursor + "from".length);
      if (source[refStart] === '"' || source[refStart] === "'") {
        const token = parseJsStringToken(source, refStart);
        return { ref: token, end: token.end };
      }
    }
    cursor += 1;
  }
  return { ref: null, end: cursor };
}
function isLocalModuleImport(ref) {
  const trimmed = String(ref || "").trim();
  if (!trimmed || isInert(trimmed)) return false;
  if (trimmed.startsWith("//") || /^https?:\/\//i.test(trimmed)) return false;
  return trimmed.startsWith("/") || /^\.{1,2}\//.test(trimmed);
}
function isFileSchemeJsRef(ref) {
  return /^file:/i.test(normalizeJsRefForScheme(ref));
}
function normalizeJsRefForScheme(ref) {
  return decodeJsEscapes(String(ref || "")).replace(/[\t\n\r]/g, "").trim();
}
function skipJsWhitespaceAndComments(source, index) {
  let cursor = index;
  while (cursor < source.length) {
    while (cursor < source.length && /\s/.test(source[cursor])) cursor += 1;
    if (source.startsWith("//", cursor)) {
      const next = source.indexOf("\n", cursor + 2);
      cursor = next === -1 ? source.length : next + 1;
      continue;
    }
    if (source.startsWith("/*", cursor)) {
      const next = source.indexOf("*/", cursor + 2);
      cursor = next === -1 ? source.length : next + 2;
      continue;
    }
    break;
  }
  return cursor;
}
function skipJsIgnored(source, index) {
  if (source.startsWith("//", index)) {
    const next = source.indexOf("\n", index + 2);
    return next === -1 ? source.length : next + 1;
  }
  if (source.startsWith("/*", index)) {
    const next = source.indexOf("*/", index + 2);
    return next === -1 ? source.length : next + 2;
  }
  if (source[index] === "/" && isLikelyJsRegexStart(source, index)) return skipJsRegex(source, index);
  if (source[index] === '"' || source[index] === "'") return parseJsString(source, index).end;
  if (source[index] === "`") return skipJsTemplate(source, index);
  return index;
}
function parseJsString(source, index) {
  const quote = source[index];
  let cursor = index + 1;
  let value = "";
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === "\\") {
      value += source.slice(cursor, Math.min(cursor + 2, source.length));
      cursor += 2;
      continue;
    }
    if (char === quote) return { value, end: cursor + 1 };
    value += char;
    cursor += 1;
  }
  return { value, end: source.length };
}
function parseJsStringToken(source, index) {
  const parsed = parseJsString(source, index);
  return {
    value: parsed.value,
    quote: source[index],
    rawStart: index,
    rawEnd: parsed.end,
    end: parsed.end
  };
}
function parseJsTemplateImportToken(source, index) {
  const end = skipJsTemplate(source, index);
  return {
    value: source.slice(index + 1, Math.max(index + 1, end - 1)),
    quote: "`",
    rawStart: index,
    rawEnd: end,
    end
  };
}
function skipJsTemplate(source, index) {
  let cursor = index + 1;
  while (cursor < source.length) {
    if (source[cursor] === "\\") {
      cursor += 2;
      continue;
    }
    if (source[cursor] === "`") return cursor + 1;
    cursor += 1;
  }
  return source.length;
}
function isLikelyJsRegexStart(source, index) {
  let cursor = index - 1;
  while (cursor >= 0 && /\s/.test(source[cursor])) cursor -= 1;
  if (cursor < 0) return true;
  return /[([{=:;,!?&|+\-*~^<>%]/.test(source[cursor]);
}
function skipJsRegex(source, index) {
  let cursor = index + 1;
  let inClass = false;
  while (cursor < source.length) {
    if (source[cursor] === "\\") {
      cursor += 2;
      continue;
    }
    if (source[cursor] === "[") inClass = true;
    if (source[cursor] === "]") inClass = false;
    if (source[cursor] === "/" && !inClass) {
      cursor += 1;
      while (cursor < source.length && /[a-z]/i.test(source[cursor])) cursor += 1;
      return cursor;
    }
    cursor += 1;
  }
  return source.length;
}
function startsJsKeyword(source, index, keyword) {
  if (source.slice(index, index + keyword.length) !== keyword) return false;
  const before = source[index - 1] || "";
  const after = source[index + keyword.length] || "";
  return !isJsIdentChar(before) && !isJsIdentChar(after);
}
function isJsPropertyAccessKeyword(source, index) {
  let cursor = index - 1;
  while (cursor >= 0 && /\s/.test(source[cursor])) cursor -= 1;
  return source[cursor] === ".";
}
function isJsIdentChar(char) {
  return Boolean(char) && /[a-z0-9_$]/i.test(char);
}
function decodeJsEscapes(value) {
  const input = String(value);
  let result = "";
  let index = 0;
  while (index < input.length) {
    if (input[index] !== "\\") {
      result += input[index];
      index += 1;
      continue;
    }
    if (index + 1 >= input.length) {
      result += "\\";
      break;
    }
    const next = input[index + 1];
    if (next === "\r" && input[index + 2] === "\n") {
      index += 3;
      continue;
    }
    if (/[\n\r]/.test(next)) {
      index += 2;
      continue;
    }
    if (next === "x" && /^[\da-f]{2}$/i.test(input.slice(index + 2, index + 4))) {
      result += decodeNumericCharacterReference(Number.parseInt(input.slice(index + 2, index + 4), 16), "");
      index += 4;
      continue;
    }
    if (next === "u" && input[index + 2] === "{") {
      const close = input.indexOf("}", index + 3);
      const hex = close === -1 ? "" : input.slice(index + 3, close);
      if (/^[\da-f]+$/i.test(hex)) {
        result += decodeNumericCharacterReference(Number.parseInt(hex, 16), "");
        index = close + 1;
        continue;
      }
    }
    if (next === "u" && /^[\da-f]{4}$/i.test(input.slice(index + 2, index + 6))) {
      result += decodeNumericCharacterReference(Number.parseInt(input.slice(index + 2, index + 6), 16), "");
      index += 6;
      continue;
    }
    result += next;
    index += 2;
  }
  return result;
}
async function readBudgeted(descriptor, ref, ctx, options = {}) {
  const countBytes = options.countBytes !== false;
  const remainingBundleBytes = ctx.maxBundleBytes - ctx.inlinedBytes;
  if (remainingBundleBytes <= 0) {
    ctx.warnings.push({ kind: "too-large", ref, reason: `would exceed per-bundle cap ${ctx.maxBundleBytes}` });
    return null;
  }
  let buffer;
  try {
    buffer = toBuffer(
      await ctx.readLocalFile(descriptor.path, {
        allowOutsideRoot: Boolean(descriptor.allowOutsideRoot),
        maxAssetBytes: ctx.maxAssetBytes,
        maxBundleBytes: ctx.maxBundleBytes,
        maxBundleRemaining: remainingBundleBytes
      })
    );
  } catch (error) {
    if (error && error.code === "OUTSIDE_ROOT") {
      ctx.warnings.push({ kind: "outside-root", ref });
    } else if (error && error.code === "TOO_LARGE") {
      ctx.warnings.push({ kind: "too-large", ref, reason: error instanceof Error ? error.message : String(error) });
    } else {
      ctx.warnings.push({ kind: "load-failed", ref, reason: error instanceof Error ? error.message : String(error) });
    }
    return null;
  }
  if (buffer.length > ctx.maxAssetBytes) {
    ctx.warnings.push({
      kind: "too-large",
      ref,
      reason: `${buffer.length} bytes exceeds per-asset cap ${ctx.maxAssetBytes}`
    });
    return null;
  }
  if (countBytes && ctx.inlinedBytes + buffer.length > ctx.maxBundleBytes) {
    ctx.warnings.push({ kind: "too-large", ref, reason: `would exceed per-bundle cap ${ctx.maxBundleBytes}` });
    return null;
  }
  if (countBytes) ctx.inlinedBytes += buffer.length;
  return buffer;
}
async function guardedRead(absPath, confineDir, readOptions = {}) {
  const real = await realpath(absPath);
  if (confineDir) {
    let root;
    try {
      root = await realpath(confineDir);
    } catch {
      root = path.resolve(confineDir);
    }
    if (isOutside(root, real)) {
      throw Object.assign(new Error(`refusing to read ${absPath} outside the artifact directory`), {
        code: "OUTSIDE_ROOT"
      });
    }
  }
  const stats = await stat(real);
  if (Number.isFinite(readOptions.maxAssetBytes) && stats.size > readOptions.maxAssetBytes) {
    throw Object.assign(new Error(`${stats.size} bytes exceeds per-asset cap ${readOptions.maxAssetBytes}`), {
      code: "TOO_LARGE"
    });
  }
  if (Number.isFinite(readOptions.maxBundleRemaining) && stats.size > readOptions.maxBundleRemaining) {
    throw Object.assign(new Error(`would exceed per-bundle cap ${readOptions.maxBundleBytes}`), {
      code: "TOO_LARGE"
    });
  }
  return readFile(real);
}
function isInert(ref) {
  return !ref || ref.startsWith("#") || /^%23/i.test(ref) || /^(data|blob|about|javascript|mailto|tel):/i.test(ref);
}
function isHtmlDocumentRef(ref) {
  const locator = normalizeRefForResolution(ref, HTML_REF_OPTIONS).trim();
  const { pathPart } = splitRefSuffix(locator);
  return [".html", ".htm", ".xhtml"].includes(path.extname(decodeLocalPath(pathPart)).toLowerCase());
}
function isHtmlDocumentType(attrs) {
  const type = getDecisionAttr(attrs, "type").trim().toLowerCase().split(";")[0].trim();
  return type === "text/html" || type === "application/xhtml+xml";
}
function shouldRedactUnresolvedRef(ref, options = {}) {
  return isFileSchemeRef(ref, options);
}
function containsFileUrl(ref) {
  return /(^|[^a-z0-9+.-])file:/i.test(normalizeHtmlRefForScheme(ref));
}
function isFileSchemeRef(ref, options = {}) {
  return /^file:/i.test(normalizeRefForScheme(ref, options));
}
function replaceUnresolvedAttrRef(source, name, ref) {
  return shouldRedactUnresolvedRef(ref) ? replaceAttrValue(source, name, REDACTED_FILE_REF) : source;
}
function isInjectedReviewSurfaceSdkSrc(src) {
  const value = String(src || "").trim();
  if (!value.startsWith("/sdk.js?")) return false;
  const params = new URLSearchParams(value.slice("/sdk.js?".length));
  return params.has("key");
}
function isOutside(root, target) {
  const relative = path.relative(root, target);
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
}
function stripQueryAndHash(ref) {
  return ref.replace(/[?#].*$/, "");
}
function fragmentSuffix(ref) {
  const value = String(ref).trim();
  const hashIndex = value.indexOf("#");
  return hashIndex === -1 ? "" : value.slice(hashIndex);
}
function normalizeRefForResolution(ref, options = {}) {
  let value = String(ref);
  if (options.decodeHtmlEntities) value = decodeHtmlCharacterReferences(value);
  return options.cssSyntax ? decodeCssEscapes(value) : value;
}
function normalizeRefForScheme(ref, options = {}) {
  return options.cssSyntax ? normalizeCssRefForScheme(ref, options) : normalizeHtmlRefForScheme(ref);
}
function normalizeHtmlRefForScheme(ref) {
  return decodeHtmlCharacterReferences(String(ref || "")).replace(/[\t\n\r]/g, "").trim();
}
function normalizeCssRefForScheme(ref, options = {}) {
  const value = options.decodeHtmlEntities ? decodeHtmlCharacterReferences(String(ref || "")) : String(ref || "");
  return decodeCssEscapes(value).replace(/[\t\n\f\r ]/g, "").trim();
}
function decodeHtmlCharacterReferences(value) {
  return String(value).replace(
    /&(?:#(\d+);?|#x([\da-f]+);?|([a-z][a-z0-9]+);|([a-z][a-z0-9]+)(?=[^a-z0-9=]|$))/gi,
    (match, decimal, hex, named, legacyNamed) => {
      if (decimal) return decodeNumericCharacterReference(Number.parseInt(decimal, 10), match);
      if (hex) return decodeNumericCharacterReference(Number.parseInt(hex, 16), match);
      const entity = named || legacyNamed;
      return HTML_ENTITY_MAP[entity.toLowerCase()] ?? match;
    }
  );
}
function decodeCssEscapes(value) {
  const input = String(value);
  let result = "";
  let index = 0;
  while (index < input.length) {
    if (input[index] !== "\\") {
      result += input[index];
      index += 1;
      continue;
    }
    if (index + 1 >= input.length) {
      result += "\\";
      break;
    }
    const next = input[index + 1];
    if (next === "\r" && input[index + 2] === "\n") {
      index += 3;
      continue;
    }
    if (/[\n\r\f]/.test(next)) {
      index += 2;
      continue;
    }
    if (/[\da-f]/i.test(next)) {
      const escaped = readCssEscape(input, index);
      result += escaped.value;
      index = escaped.end;
      continue;
    }
    result += next;
    index += 2;
  }
  return result;
}
function decodeNumericCharacterReference(codePoint, fallback) {
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 1114111) return fallback;
  try {
    return String.fromCodePoint(codePoint);
  } catch {
    return fallback;
  }
}
function decodeLocalPath(ref) {
  return String(ref).split("/").map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  }).join("/");
}
function pickMime(locator) {
  const ext = path.extname(stripQueryAndHash(locator)).toLowerCase();
  return EXT_MIME[ext] || "application/octet-stream";
}
function toDataUri(buffer, mime) {
  return `data:${mime};base64,${buffer.toString("base64")}`;
}
function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  return Buffer.from(value);
}
function formatStartTag(tag, attrs, selfClosing) {
  if (selfClosing) return `<${tag}${String(attrs).replace(/\s+$/, "")} />`;
  return `<${tag}${attrs}>`;
}
function escapeRawText(text, tag) {
  return String(text).replace(new RegExp(`</(${tag})`, "gi"), "<\\/$1");
}
function getAttr(attrs, name) {
  const attr = findHtmlAttr(attrs, name);
  return attr && attr.hasValue ? attr.value : "";
}
function getDecisionAttr(attrs, name) {
  const value = getAttr(attrs, name);
  return value ? decodeHtmlCharacterReferences(value) : "";
}
function getTokenListAttr(attrs, name) {
  return getDecisionAttr(attrs, name).toLowerCase().split(/\s+/).filter(Boolean);
}
function hasAttr(attrs, name) {
  return Boolean(findHtmlAttr(attrs, name));
}
function replaceAttrValue(source, name, value) {
  const attr = findHtmlAttr(source, name);
  return attr ? replaceAttrTokenValue(source, attr, value) : source;
}
function replaceAttrValuePreservingEntities(source, name, value) {
  const attr = findHtmlAttr(source, name);
  return attr ? replaceAttrTokenValue(source, attr, value, { preserveEntities: true }) : source;
}
function removeAttrs(attrs, names) {
  const remove = new Set(names.map((name) => String(name).toLowerCase()));
  const parsed = parseHtmlAttrs(attrs);
  let result = "";
  let lastIndex = 0;
  for (const attr of parsed) {
    if (!remove.has(attr.name.toLowerCase())) continue;
    result += attrs.slice(lastIndex, attr.start);
    lastIndex = attr.end;
  }
  result += attrs.slice(lastIndex);
  const trimmed = result.trim();
  return trimmed ? ` ${trimmed}` : "";
}
function findHtmlAttr(attrs, name) {
  const lower = String(name).toLowerCase();
  return parseHtmlAttrs(attrs).find((attr) => attr.name.toLowerCase() === lower) || null;
}
function parseHtmlAttrs(attrs) {
  const input = String(attrs || "");
  const parsed = [];
  let index = 0;
  while (index < input.length) {
    while (index < input.length && isHtmlSpace(input[index])) index += 1;
    if (index >= input.length) break;
    if (input[index] === "/") {
      index += 1;
      continue;
    }
    if (/[<>"'=]/.test(input[index])) {
      index += 1;
      continue;
    }
    const start = index;
    while (index < input.length && !/[\t\n\f\r />"'=]/.test(input[index])) index += 1;
    if (index === start) {
      index += 1;
      continue;
    }
    const name = input.slice(start, index);
    const nameEnd = index;
    let cursor = index;
    while (cursor < input.length && isHtmlSpace(input[cursor])) cursor += 1;
    if (input[cursor] !== "=") {
      parsed.push({
        start,
        end: nameEnd,
        name,
        nameEnd,
        hasValue: false,
        value: "",
        valueRawStart: nameEnd,
        valueRawEnd: nameEnd,
        quote: ""
      });
      index = cursor;
      continue;
    }
    cursor += 1;
    while (cursor < input.length && isHtmlSpace(input[cursor])) cursor += 1;
    const valueRawStart = cursor;
    let valueStart = cursor;
    let valueEnd;
    let valueRawEnd;
    let quote = "";
    if (input[cursor] === '"' || input[cursor] === "'") {
      quote = input[cursor];
      valueStart = cursor + 1;
      cursor += 1;
      while (cursor < input.length && input[cursor] !== quote) cursor += 1;
      valueEnd = cursor;
      valueRawEnd = cursor < input.length ? cursor + 1 : cursor;
    } else {
      while (cursor < input.length && !/[\t\n\f\r >]/.test(input[cursor])) cursor += 1;
      valueEnd = cursor;
      valueRawEnd = cursor;
    }
    parsed.push({
      start,
      end: valueRawEnd,
      name,
      nameEnd,
      hasValue: true,
      value: input.slice(valueStart, valueEnd),
      valueRawStart,
      valueRawEnd,
      quote
    });
    index = valueRawEnd;
  }
  return parsed;
}
function replaceAttrTokenValue(source, attr, value, options = {}) {
  const quote = attr.quote || '"';
  const raw = options.preserveEntities ? quoteAttrValuePreservingEntities(value, quote) : quoteAttrValue(value, quote);
  if (!attr.hasValue) {
    return `${source.slice(0, attr.nameEnd)}=${raw}${source.slice(attr.nameEnd)}`;
  }
  return `${source.slice(0, attr.valueRawStart)}${raw}${source.slice(attr.valueRawEnd)}`;
}
function escapeAttr(value) {
  return String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}
function quoteAttrValuePreservingEntities(value, preferredQuote) {
  const text = String(value);
  if (!text.includes(preferredQuote)) return `${preferredQuote}${text}${preferredQuote}`;
  const alternateQuote = preferredQuote === '"' ? "'" : '"';
  if (!text.includes(alternateQuote)) return `${alternateQuote}${text}${alternateQuote}`;
  return `"${text.replace(/"/g, "&quot;")}"`;
}
function quoteAttrValue(value, preferredQuote) {
  const quote = preferredQuote === "'" ? "'" : '"';
  return `${quote}${escapeAttrForQuote(value, quote)}${quote}`;
}
function escapeAttrForQuote(value, quote) {
  let escaped = String(value).replace(/&/g, "&amp;");
  escaped = quote === '"' ? escaped.replace(/"/g, "&quot;") : escaped.replace(/'/g, "&#39;");
  return escaped;
}
function quoteCssString(value, quote) {
  return `${quote}${String(value).replace(/\\/g, "\\\\").replace(new RegExp(escapeRegExp(quote), "g"), `\\${quote}`).replace(/\n/g, "\\a ").replace(/\r/g, "\\d ")}${quote}`;
}
function quoteJsModuleSpecifier(value, quote) {
  if (quote === "`") {
    return `\`${String(value).replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${")}\``;
  }
  const preferred = quote === "'" ? "'" : '"';
  return `${preferred}${String(value).replace(/\\/g, "\\\\").replace(new RegExp(escapeRegExp(preferred), "g"), `\\${preferred}`).replace(/\n/g, "\\n").replace(/\r/g, "\\r")}${preferred}`;
}
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function resolveBytes(optionValue, envValue, fallback) {
  if (Number.isFinite(optionValue) && optionValue > 0) return optionValue;
  const parsed = Number(envValue);
  if (Number.isInteger(parsed) && parsed > 0) return parsed;
  return fallback;
}

// src/html-app.js
var DEFAULT_API_URL = "https://api.ht-ml.app";
var PUBLISH_TIMEOUT_MS = 3e4;
function htmlAppApiUrl(env = process.env) {
  return String(env.REVIEW_SURFACE_HTML_APP_API_URL || DEFAULT_API_URL).replace(/\/+$/, "");
}
function createHtmlAppPayload(html, options = {}) {
  const body = { html_content: String(html ?? "") };
  const password = optionalString(options.password);
  if (password) body.password = password;
  return body;
}
async function publishToHtmlApp(html, options = {}) {
  throw new Error("review-surface: remote share disabled by local patch (local-only policy)");
  const env = options.env || process.env;
  const apiUrl = (options.apiUrl ? String(options.apiUrl).replace(/\/+$/, "") : "") || htmlAppApiUrl(env);
  const fetchImpl = options.fetch || fetch;
  const token = optionalString(options.token ?? env.REVIEW_SURFACE_HTML_APP_TOKEN);
  const headers = { "content-type": "application/json", "user-agent": "review-surface" };
  if (token) headers.authorization = `Bearer ${token}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || PUBLISH_TIMEOUT_MS);
  let response;
  let text;
  try {
    response = await fetchImpl(`${apiUrl}/v1/sites`, {
      method: "POST",
      headers,
      body: JSON.stringify(createHtmlAppPayload(html, options)),
      signal: controller.signal
    });
    text = await response.text();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("ht-ml.app publish timed out", { cause: error });
    }
    throw new Error(`ht-ml.app publish failed: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error
    });
  } finally {
    clearTimeout(timeout);
  }
  const data = text ? parseJson(text) : {};
  if (!response.ok) {
    throw new Error(`ht-ml.app publish failed: ${describeError(response.status, data, text)}`);
  }
  const url = optionalString(data.url);
  if (!url) {
    throw new Error("ht-ml.app publish failed: response did not include a url");
  }
  const updateKey = optionalString(data.update_key);
  if (!updateKey) {
    throw new Error("ht-ml.app publish failed: response did not include an update_key");
  }
  return {
    url,
    site_id: String(data.site_id || ""),
    update_key: updateKey,
    status: String(data.status || "")
  };
}
function describeError(status, data, text) {
  const detail = optionalString(data.detail || data.error || data.message);
  if (detail) return detail;
  if (status === 422) return "the HTML failed ht-ml.app's content safety scan";
  if (status === 401) return "unauthorized (invalid update_key, or the site is password protected)";
  if (status === 403) return "forbidden";
  return text ? text.slice(0, 200) : `HTTP ${status}`;
}
function optionalString(value) {
  return String(value ?? "").trim();
}
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { detail: text };
  }
}

// src/paths.js
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path2 from "node:path";
var LOOPBACK_HOST = "127.0.0.1";
var IPV6_LOOPBACK_HOST = "::1";
var WILDCARD_BIND_LOOPBACK = /* @__PURE__ */ new Map([
  ["0.0.0.0", LOOPBACK_HOST],
  ["::", IPV6_LOOPBACK_HOST]
]);
function bindHost(env = process.env) {
  return env.REVIEW_SURFACE_HOST?.trim() || LOOPBACK_HOST;
}
function clientHost(env = process.env) {
  const host = bindHost(env);
  return WILDCARD_BIND_LOOPBACK.get(host) ?? host;
}
function linkHost(env = process.env) {
  return env.REVIEW_SURFACE_LINK_HOST?.trim() || clientHost(env);
}
function extraAllowedHosts(env = process.env) {
  return (env.REVIEW_SURFACE_ALLOWED_HOSTS || "").split(/\s+/).filter(Boolean);
}
function frameAncestor(env = process.env) {
  return env.REVIEW_SURFACE_FRAME_ANCESTOR?.trim() || "";
}
function hostForUrl(host) {
  if (host.includes(":") && !host.startsWith("[")) return `[${host}]`;
  return host;
}
function stateDir() {
  return process.env.REVIEW_SURFACE_STATE_DIR || path2.join(os.homedir(), ".review-surface");
}
function stateFile() {
  return path2.join(stateDir(), "state.json");
}
function serverLogFile() {
  return path2.join(stateDir(), "server.log");
}
async function ensureStateDir() {
  await mkdir(stateDir(), { recursive: true });
}
function defaultPort() {
  return Number(process.env.REVIEW_SURFACE_PORT || 4387);
}

// src/plugin.js
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync as readFileSync2,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import os2 from "node:os";
import path3 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var crossSpawn = createRequire(import.meta.url)("cross-spawn");
var PLUGIN_AUTHOR = Object.freeze({ name: "Kun Chen", url: "https://github.com/kunchenguid" });
function spawnPluginClientSync(command, args) {
  return crossSpawn.sync(command, args, { encoding: "utf8" });
}
function resolvePluginRoot() {
  return path3.resolve(fileURLToPath2(new URL("../", import.meta.url)));
}
function readPluginManifest(root) {
  try {
    return JSON.parse(readFileSync2(path3.join(root, "plugin.json"), "utf8"));
  } catch {
    return null;
  }
}
function isStalePluginLocation(candidate, pluginName) {
  const manifest = readPluginManifest(candidate);
  if (manifest) return manifest.name === pluginName;
  return !existsSync(candidate) && path3.basename(candidate) === pluginName;
}
function computeVsCodePluginLocationsUpdate(settings, pluginRoot, pluginName) {
  const updated = structuredClone(settings && typeof settings === "object" ? settings : {});
  const existing = updated["chat.pluginLocations"];
  const locations = existing && typeof existing === "object" && !Array.isArray(existing) ? { ...existing } : {};
  let changed = false;
  for (const key of Object.keys(locations)) {
    if (key !== pluginRoot && isStalePluginLocation(key, pluginName)) {
      delete locations[key];
      changed = true;
    }
  }
  if (locations[pluginRoot] !== true) {
    locations[pluginRoot] = true;
    changed = true;
  }
  updated["chat.pluginLocations"] = locations;
  return [updated, changed];
}
function resolveVsCodeSettingsFile(env = process.env, homeDir = os2.homedir(), platform = process.platform) {
  const platformPath = platform === "win32" ? path3.win32 : path3.posix;
  if (platform === "win32") {
    return platformPath.join(
      env.APPDATA || platformPath.join(homeDir, "AppData", "Roaming"),
      "Code",
      "User",
      "settings.json"
    );
  }
  if (platform === "darwin") {
    return platformPath.join(homeDir, "Library", "Application Support", "Code", "User", "settings.json");
  }
  return platformPath.join(
    env.XDG_CONFIG_HOME || platformPath.join(homeDir, ".config"),
    "Code",
    "User",
    "settings.json"
  );
}
function resolveCursorLocalPluginsDir(homeDir = os2.homedir()) {
  return path3.join(homeDir, ".cursor", "plugins", "local");
}
function writeTextFileAtomically(file, content, operations = {}) {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const write = operations.writeFileSync || writeFileSync;
  const rename4 = operations.renameSync || renameSync;
  const remove = operations.rmSync || rmSync;
  const chmod2 = operations.chmodSync || chmodSync;
  const stat6 = operations.statSync || statSync;
  let mode;
  try {
    mode = stat6(file).mode & 511;
  } catch {
  }
  try {
    write(temporary, content, mode === void 0 ? "utf8" : { encoding: "utf8", mode });
    if (mode !== void 0) chmod2(temporary, mode);
    rename4(temporary, file);
  } catch (error) {
    try {
      remove(temporary, { force: true });
    } catch {
    }
    throw error;
  }
}
function createDirectoryLink(createSymlink, pluginRoot, linkPath, platform) {
  if (platform === "win32") {
    try {
      createSymlink(pluginRoot, linkPath, "junction");
      return;
    } catch {
    }
  }
  createSymlink(pluginRoot, linkPath);
}
function linkCursorLocalPlugin(localPluginsDir, pluginRoot, pluginName, operations = {}) {
  const target = path3.join(localPluginsDir, pluginName);
  const platform = operations.platform || process.platform;
  const createSymlink = (linkTarget, linkPath) => createDirectoryLink(operations.symlinkSync || symlinkSync, linkTarget, linkPath, platform);
  const rename4 = operations.renameSync || renameSync;
  const remove = operations.rmSync || rmSync;
  let existing = null;
  try {
    existing = lstatSync(target);
  } catch {
  }
  if (existing && !existing.isSymbolicLink()) {
    return { status: "occupied", target };
  }
  if (existing) {
    if (path3.resolve(readlinkSync(target)) === pluginRoot) return { status: "current", target };
    mkdirSync(localPluginsDir, { recursive: true });
    const replacement = `${target}.${process.pid}.${randomUUID()}.tmp`;
    const previous = `${target}.${process.pid}.${randomUUID()}.old`;
    let movedPrevious = false;
    try {
      createSymlink(pluginRoot, replacement);
      if (platform === "win32") {
        rename4(target, previous);
        movedPrevious = true;
      }
      rename4(replacement, target);
      if (movedPrevious) remove(previous, { force: true });
    } catch (error) {
      try {
        remove(replacement, { force: true });
        if (movedPrevious) rename4(previous, target);
      } catch {
      }
      return { status: "unsupported", target, reason: linkFailureReason(error) };
    }
    return { status: "repaired", target };
  }
  mkdirSync(localPluginsDir, { recursive: true });
  try {
    createSymlink(pluginRoot, target);
  } catch (error) {
    return { status: "unsupported", target, reason: linkFailureReason(error) };
  }
  return { status: "linked", target };
}
function linkFailureReason(error) {
  const message = String(error instanceof Error ? error.message : error).split("\n")[0];
  return message || "link creation failed";
}

// src/self-paint.js
var ROOT_TAG_RE = /<(?:html|body)\b([^>]*)>/gi;
var STYLE_BLOCK_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
var CSS_RULE_RE = /([^{}]+)\{([^{}]*)\}/g;
var ROOT_SELECTOR_TOKEN_RE = /(^|[\s,>~+])(html|body|:root|\*)(?![\w-])/i;
var SELF_PAINT_WARNING = "This artifact never paints its own page surface: no background on html/body/:root, no bg-* class or data-theme on html/body, and no stylesheet that could set one. Review Surface injects no design system, so text that assumes a dark or light host surface can render invisible. Set an explicit background and readable text.";
function analyzeSelfPaint(html) {
  const source = typeof html === "string" ? html : "";
  if (/<link\b[^>]*\brel\s*=\s*["']?[^"'>]*stylesheet/i.test(source)) {
    return { painted: true, signal: "stylesheet-link" };
  }
  if (/<script\b[^>]*\bsrc\s*=\s*["']?[^"'>]*tailwind/i.test(source)) {
    return { painted: true, signal: "tailwind-runtime" };
  }
  if (/<meta\b[^>]*\bname\s*=\s*["']?color-scheme/i.test(source)) {
    return { painted: true, signal: "color-scheme" };
  }
  for (const [, attrs] of source.matchAll(ROOT_TAG_RE)) {
    if (/\bdata-theme\s*=/i.test(attrs)) return { painted: true, signal: "data-theme" };
    const className = attrValue(attrs, "class");
    if (className && /(^|[^\w-])bg-/i.test(className)) return { painted: true, signal: "background-class" };
    const style = attrValue(attrs, "style");
    if (style && /background/i.test(style)) return { painted: true, signal: "inline-background" };
    if (style && /color-scheme\s*:/i.test(style)) return { painted: true, signal: "color-scheme" };
  }
  for (const [, css] of source.matchAll(STYLE_BLOCK_RE)) {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    if (/@import\b/i.test(stripped)) return { painted: true, signal: "css-import" };
    if (/color-scheme\s*:/i.test(stripped)) return { painted: true, signal: "color-scheme" };
    for (const [, selector, declarations] of stripped.matchAll(CSS_RULE_RE)) {
      if (!/background/i.test(declarations)) continue;
      if (ROOT_SELECTOR_TOKEN_RE.test(selector)) return { painted: true, signal: "root-background-rule" };
    }
  }
  return { painted: false, signal: null };
}
function attrValue(attrs, name) {
  const match = attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? null;
}

// src/server.js
import crypto6 from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync as existsSync2 } from "node:fs";
import { appendFile as appendFile4, mkdir as mkdir7, readFile as readFile7, realpath as realpath4, stat as stat5, writeFile as writeFile5 } from "node:fs/promises";
import { isIP } from "node:net";
import { homedir } from "node:os";
import path10 from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import chokidar from "chokidar";
import express from "express";

// src/mermaid-node.js
var mermaid_node_exports = {};
__export(mermaid_node_exports, {
  isMermaidSvg: () => isMermaidSvg,
  mermaidNodeElement: () => mermaidNodeElement,
  mermaidNodeFrom: () => mermaidNodeFrom,
  normalizeMermaidNodeTarget: () => normalizeMermaidNodeTarget,
  readNodeLabel: () => readNodeLabel
});
function isMermaidSvg(svg) {
  if (!svg) return false;
  const id = svg.id || "";
  if (id.startsWith("mermaid-") || id.startsWith("mermaid_")) return true;
  if (svg.getAttribute?.("aria-roledescription")) return true;
  return !!(svg.closest && svg.closest(".mermaid, [data-review-surface-mermaid]"));
}
function readNodeLabel(labelEl) {
  if (!labelEl) return "";
  let source = labelEl;
  if (labelEl.querySelector?.("br") && labelEl.cloneNode) {
    source = labelEl.cloneNode(true);
    for (const br of source.querySelectorAll("br")) br.replaceWith(document.createTextNode(" "));
  }
  return (source.textContent || "").trim().replace(/\s+/g, " ").slice(0, 120);
}
function mermaidNodeElement(el) {
  if (!el || !el.closest) return null;
  const node = el.closest("g.node, g.nodes > g");
  if (!node) return null;
  const svg = node.closest("svg");
  return svg && isMermaidSvg(svg) ? node : null;
}
function mermaidNodeFrom(el, selector) {
  const node = mermaidNodeElement(el);
  if (!node) return null;
  const svg = node.closest("svg");
  const labelEl = node.querySelector(".nodeLabel, .label, foreignObject span, text");
  return {
    type: "mermaid-node",
    diagramId: svg.id || "",
    nodeId: node.id || "",
    label: readNodeLabel(labelEl),
    selector: typeof selector === "function" ? selector(node) : ""
  };
}
function normalizeMermaidNodeTarget(target) {
  return {
    type: "mermaid-node",
    diagramId: String(target.diagramId || ""),
    nodeId: String(target.nodeId || ""),
    label: String(target.label || ""),
    selector: String(target.selector || "")
  };
}

// src/image-expand.js
var image_expand_exports = {};
__export(image_expand_exports, {
  expandButtonPosition: () => expandButtonPosition,
  imageLinkUrl: () => imageLinkUrl,
  isExpandableImage: () => isExpandableImage
});
function isExpandableImage(rect) {
  if (!rect) return false;
  return Math.max(Number(rect.width) || 0, Number(rect.height) || 0) >= 200;
}
function expandButtonPosition(rect, viewport) {
  const size = 32;
  const inset = 8;
  const left = Math.min(rect.right, viewport.width) - size - inset;
  const top = Math.max(rect.top, 0) + inset;
  return {
    left: Math.max(inset, Math.min(left, viewport.width - size - inset)),
    top: Math.max(inset, Math.min(top, viewport.height - size - inset))
  };
}
function imageLinkUrl(href, base) {
  if (typeof href !== "string" || !href.trim()) return "";
  let url;
  try {
    url = new URL(href, base);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  return /\.(?:png|jpe?g|gif|webp|avif|svg)$/i.test(url.pathname) ? url.href : "";
}

// src/table-cell.js
var table_cell_exports = {};
__export(table_cell_exports, {
  tableCellSpansRows: () => tableCellSpansRows,
  tableCellTarget: () => tableCellTarget,
  tableColumnLabel: () => tableColumnLabel,
  tableColumnSpan: () => tableColumnSpan,
  tableHeaderRow: () => tableHeaderRow,
  tableRowCells: () => tableRowCells,
  tableRowGroup: () => tableRowGroup,
  tableRowIsShifted: () => tableRowIsShifted,
  tableRowsIn: () => tableRowsIn,
  tableSpanValue: () => tableSpanValue,
  tableTagName: () => tableTagName,
  tableText: () => tableText
});
function tableTagName(element) {
  return String(element?.tagName || element?.nodeName || "").toLowerCase();
}
function tableText(element) {
  return String(element?.innerText || element?.textContent || "").trim().replace(/\s+/g, " ").slice(0, 240);
}
function tableRowsIn(element) {
  const rows = [];
  for (const child of Array.from(element?.children || [])) {
    const tag = tableTagName(child);
    if (tag === "td" || tag === "th" || tag === "table") continue;
    if (tag === "tr") rows.push(child);
    else rows.push(...tableRowsIn(child));
  }
  return rows;
}
function tableRowCells(row) {
  return Array.from(row?.children || []).filter((cell) => {
    const tag = tableTagName(cell);
    return tag === "td" || tag === "th";
  });
}
function tableSpanValue(cell, name, parsed) {
  if (typeof parsed === "number" && Number.isInteger(parsed) && parsed >= 0) return parsed;
  const digits = /^[\t\n\f\r ]*(\d+)/.exec(String(cell?.getAttribute?.(name) ?? ""));
  return digits ? Number(digits[1]) : null;
}
function tableColumnSpan(cell) {
  const span = tableSpanValue(cell, "colspan", cell?.colSpan);
  return span !== null && span >= 1 ? span : 1;
}
function tableCellSpansRows(cell, rowDistance = 1) {
  const span = tableSpanValue(cell, "rowspan", cell?.rowSpan);
  const renderedSpan = span === null || span < 0 ? 1 : span;
  return renderedSpan === 0 || renderedSpan > rowDistance;
}
function tableRowGroup(table, row) {
  let ancestor = row?.parentElement || null;
  while (ancestor && ancestor !== table) {
    const tag = tableTagName(ancestor);
    if (tag === "thead" || tag === "tbody" || tag === "tfoot") return ancestor;
    ancestor = ancestor.parentElement;
  }
  return table;
}
function tableRowIsShifted(table, row) {
  if (!table || !row) return true;
  const rows = tableRowsIn(tableRowGroup(table, row));
  const index = rows.indexOf(row);
  if (index < 0) return true;
  for (let i = 0; i < index; i += 1) {
    for (const cell of tableRowCells(rows[i])) {
      if (tableCellSpansRows(cell, index - i)) return true;
    }
  }
  return false;
}
function tableHeaderRow(table) {
  const head = Array.from(table?.children || []).find((child) => tableTagName(child) === "thead");
  if (head) return tableRowsIn(head).at(-1) || null;
  const first = tableRowsIn(table)[0];
  const cells = tableRowCells(first);
  return cells.length > 0 && cells.every((cell) => tableTagName(cell) === "th") ? first : null;
}
function tableColumnLabel(headerRow, cells, index) {
  if (!headerRow) return "";
  const headerCells = tableRowCells(headerRow);
  const width = (cell) => tableColumnSpan(cell);
  const headerWidth = headerCells.reduce((sum, cell) => sum + width(cell), 0);
  const rowWidth = cells.reduce((sum, cell) => sum + width(cell), 0);
  if (headerWidth === 0 || headerWidth !== rowWidth) return "";
  let start = 0;
  for (let i = 0; i < index; i += 1) start += width(cells[i]);
  const end = start + width(cells[index]);
  let cursor = 0;
  for (const header of headerCells) {
    const next = cursor + width(header);
    if (cursor === start && next === end) return tableText(header);
    if (start < next) return "";
    cursor = next;
  }
  return "";
}
function tableCellTarget(element, selectorFor = (_element) => "") {
  const cell = element?.closest?.("td,th");
  const row = cell?.closest?.("tr");
  const table = row?.closest?.("table");
  if (!cell || !row || !table) return null;
  const cells = tableRowCells(row);
  const index = cells.indexOf(cell);
  if (index < 0) return null;
  const headerRow = tableHeaderRow(table);
  const shifted = tableRowIsShifted(table, row);
  const gridShifted = shifted || (headerRow ? tableRowIsShifted(table, headerRow) : false);
  const declaredHeading = cells.find(
    (candidate) => tableTagName(candidate) === "th" && String(candidate.getAttribute?.("scope") || "").toLowerCase() === "row"
  );
  const allHeaderCells = cells.every((candidate) => tableTagName(candidate) === "th");
  const inHeaderSection = headerRow === row || Boolean(cell.closest?.("thead"));
  const rowHeading = inHeaderSection ? null : declaredHeading || (allHeaderCells || shifted ? null : cells[0]);
  return {
    type: "table-cell",
    selector: String(selectorFor(cell) || "").slice(0, 240),
    rowLabel: tableText(rowHeading),
    columnLabel: gridShifted ? "" : tableColumnLabel(headerRow, cells, index),
    text: tableText(cell)
  };
}

// src/window-geometry.js
var window_geometry_exports = {};
__export(window_geometry_exports, {
  clearOfBoxes: () => clearOfBoxes,
  freePlace: () => freePlace,
  stepOutOffset: () => stepOutOffset
});
function clearOfBoxes(at, width, height, boxes, view) {
  const gap = 12;
  const hits = (p) => boxes.some(
    (b) => p.left < b.right + gap && p.left + width > b.left - gap && p.top < b.bottom + gap && p.top + height > b.top - gap
  );
  if (!boxes.length || !hits(at)) return at;
  const inView = (p) => p.left >= view.left && p.left + width <= view.right && p.top >= view.top && p.top + height <= view.bottom;
  const keepTop = Math.max(view.top, Math.min(at.top, view.bottom - height));
  const spots = boxes.flatMap((b) => [
    { left: b.right + gap, top: at.top },
    { left: b.left - gap - width, top: at.top },
    { left: at.left, top: b.bottom + gap },
    { left: at.left, top: b.top - gap - height },
    { left: b.right + gap, top: keepTop },
    { left: b.left - gap - width, top: keepTop }
  ]);
  let best = null;
  for (const p of spots) {
    if (!inView(p) || hits(p)) continue;
    if (!best || Math.hypot(p.left - at.left, p.top - at.top) < Math.hypot(best.left - at.left, best.top - at.top))
      best = p;
  }
  return best || at;
}
function freePlace(home, others, view) {
  const step = 28;
  const gap = 12;
  const { width, height } = home;
  const onPlaceBelow = (r, top) => {
    if (r.top < top + step - 4) return false;
    const row = Math.round((home.top - r.top) / step);
    if (row < 0 || Math.abs(home.top - row * step - r.top) >= 4) return false;
    const across = r.left - (home.left + row * step);
    const col = Math.round(across / (width + gap));
    return col >= 0 && Math.abs(across - col * (width + gap)) < 4;
  };
  const taken = (left, top) => others.some(({ r, fixed }) => {
    if (Math.abs(r.left - left) < 14 && Math.abs(r.top - top) < 14) return true;
    if (!fixed && onPlaceBelow(r, top)) return false;
    const w = Math.min(r.right, left + width) - Math.max(r.left, left);
    const h = Math.min(r.bottom, top + height) - Math.max(r.top, top);
    return w > 0 && h > 0 && w * h > width * height / 3;
  });
  for (let row = 0; row < 40; row++) {
    const top = Math.round(home.top - row * step);
    if (top < view.top) break;
    for (let col = 0; ; col++) {
      const left = Math.round(home.left + row * step + col * (width + gap));
      if (left + width > view.right) break;
      if (!taken(left, top)) return { left, top };
    }
  }
  return null;
}
function stepOutOffset(box, target, view, peek = 28) {
  const hidden = box.left >= target.left && box.right <= target.right && box.top >= target.top && box.bottom <= target.bottom;
  if (!hidden) return null;
  const right = target.right + peek - box.right;
  const left = target.left - peek - box.left;
  const up = target.top - peek - box.top;
  const down = target.bottom + peek - box.bottom;
  const dx = box.right + right <= view.right ? right : box.left + left >= view.left ? left : 0;
  const dy = box.top + up >= view.top ? up : box.bottom + down <= view.bottom ? down : 0;
  return dx || dy ? { dx, dy } : null;
}

// src/artifact-sdk.js
var MODE_TOGGLE_HOTKEY_KEY = "i";
function isModeToggleHotkeyEvent(event) {
  if (event.shiftKey || event.altKey) return false;
  return Boolean(event.metaKey || event.ctrlKey) && String(event.key || "").toLowerCase() === MODE_TOGGLE_HOTKEY_KEY;
}
function deriveReviewSurfaceQueueKey(element, options = {}) {
  function stringValue(value) {
    return value === null || value === void 0 ? "" : String(value);
  }
  function attributeValue(el, name) {
    if (!el) return "";
    if (el.getAttribute) {
      const value = el.getAttribute(name);
      if (value !== null && value !== void 0) return value;
    }
    return el[name] || "";
  }
  function tagName(el) {
    return stringValue(el?.tagName || el?.nodeName).toLowerCase();
  }
  function closestElementMatching(el, selector) {
    return el && el.closest ? el.closest(selector) : null;
  }
  function elementPath(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 6) {
      let part = tagName(node) || "element";
      const id = stringValue(attributeValue(node, "id") || node.id).trim();
      if (id) {
        part += `#${id}`;
        parts.unshift(part);
        break;
      }
      const parent2 = node.parentElement;
      if (parent2 && parent2.children) {
        const siblings = [...parent2.children].filter((child) => tagName(child) === tagName(node));
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent2;
    }
    return parts.join(" > ");
  }
  function scopeKey(el) {
    const scope2 = closestElementMatching(el, "form,fieldset") || el?.parentElement || el;
    const tag2 = tagName(scope2) || "scope";
    const explicit = stringValue(
      attributeValue(scope2, "data-review-surface-question") || attributeValue(scope2, "id") || attributeValue(scope2, "name")
    ).trim();
    if (explicit) return `${tag2}:${explicit}`;
    return elementPath(scope2) || tag2;
  }
  function controlIdentity(el) {
    const identity = stringValue(attributeValue(el, "name") || attributeValue(el, "id") || el?.name).trim();
    if (identity) return identity;
    return elementPath(el);
  }
  function isKeyedInputType(type2) {
    return !(/* @__PURE__ */ new Set(["button", "submit", "reset", "file", "image", "hidden", "radio", "checkbox"])).has(type2);
  }
  if (Object.hasOwn(options, "queueKey")) {
    return stringValue(options.queueKey).trim();
  }
  const question = closestElementMatching(element, "[data-review-surface-question]");
  const questionKey = stringValue(attributeValue(question, "data-review-surface-question")).trim();
  if (questionKey) return `question:${questionKey}`;
  const tag = tagName(element);
  const type = stringValue(attributeValue(element, "type") || element?.type).toLowerCase();
  const scope = scopeKey(element);
  if (tag === "input" && type === "radio") {
    const name = stringValue(attributeValue(element, "name") || element?.name).trim();
    if (name) return `radio:${scope}:${name}`;
    return "";
  }
  if (tag === "input" && type === "checkbox") {
    const identity = controlIdentity(element);
    const explicitValue = stringValue(element?.getAttribute ? element.getAttribute("value") : "").trim();
    const option = explicitValue || stringValue(attributeValue(element, "id") || elementPath(element)).trim();
    if (identity) return `checkbox:${scope}:${identity}:${option}`;
    return "";
  }
  if (tag === "select" || tag === "textarea" || tag === "input" && isKeyedInputType(type)) {
    const identity = controlIdentity(element);
    if (identity) return `field:${scope}:${identity}`;
  }
  return "";
}
function isNativeInteractiveControl(el) {
  return !!(el && el.closest && el.closest(
    "button,input,select,textarea,option,optgroup,label,summary,[contenteditable]:not([contenteditable='false'])"
  ));
}
function classifySevereTextOverflow({
  fragments,
  box,
  overflowX,
  overflowY,
  isTruncated = false,
  isVisuallyHidden = false,
  minOutsideRatio = 0.2,
  epsilon = 1
}) {
  function overflowOf(fragment, boundary, axis) {
    const start = Number(axis === "horizontal" ? fragment.left : fragment.top);
    const end = Number(axis === "horizontal" ? fragment.right : fragment.bottom);
    const boxStart = Number(axis === "horizontal" ? boundary.left : boundary.top);
    const boxEnd = Number(axis === "horizontal" ? boundary.right : boundary.bottom);
    const explicitSize = Number(axis === "horizontal" ? fragment.width : fragment.height);
    const size = Number.isFinite(explicitSize) ? Math.max(0, explicitSize) : Math.max(0, end - start);
    if (![start, end, boxStart, boxEnd, size].every(Number.isFinite) || size <= 0) {
      return { overflowPx: 0, outsideRatio: 0, centerOutside: false };
    }
    const before = Math.max(0, boxStart - start);
    const after = Math.max(0, end - boxEnd);
    const center = start + size / 2;
    return {
      overflowPx: Math.max(before, after),
      outsideRatio: Math.min(1, (before + after) / size),
      centerOutside: center < boxStart || center > boxEnd
    };
  }
  if (isTruncated || isVisuallyHidden || !box || !Array.isArray(fragments) || fragments.length === 0) return null;
  const clipsX = overflowX === "hidden" || overflowX === "clip";
  const clipsY = overflowY === "hidden" || overflowY === "clip";
  const spillsY = overflowY === "visible";
  const scrollsX = overflowX === "auto" || overflowX === "scroll";
  const scrollsY = overflowY === "auto" || overflowY === "scroll";
  let strongest = null;
  for (const fragment of fragments) {
    const horizontal = overflowOf(fragment, box, "horizontal");
    const vertical = overflowOf(fragment, box, "vertical");
    const severeX = clipsX && !scrollsX && horizontal.overflowPx > epsilon && (horizontal.centerOutside || horizontal.outsideRatio >= minOutsideRatio);
    const severeY = (clipsY || spillsY) && !scrollsY && vertical.overflowPx > epsilon && vertical.centerOutside;
    const candidates = [
      severeX ? { axis: "horizontal", kind: "clipped-text", overflowPx: horizontal.overflowPx } : null,
      severeY ? { axis: "vertical", kind: "clipped-text", overflowPx: vertical.overflowPx } : null
    ];
    for (const candidate of candidates) {
      if (candidate && (!strongest || candidate.overflowPx > strongest.overflowPx)) strongest = candidate;
    }
  }
  return strongest;
}
function classifyMaterialRectEscape({
  rect,
  boundary,
  axes = ["horizontal", "vertical"],
  minOutsidePx = 4,
  minOutsideRatio = 0.2
}) {
  let strongest = null;
  for (const axis of axes) {
    const start = Number(axis === "horizontal" ? rect?.left : rect?.top);
    const end = Number(axis === "horizontal" ? rect?.right : rect?.bottom);
    const boundaryStart = Number(axis === "horizontal" ? boundary?.left : boundary?.top);
    const boundaryEnd = Number(axis === "horizontal" ? boundary?.right : boundary?.bottom);
    const explicitSize = Number(axis === "horizontal" ? rect?.width : rect?.height);
    const size = Number.isFinite(explicitSize) ? Math.max(0, explicitSize) : Math.max(0, end - start);
    if (![start, end, boundaryStart, boundaryEnd, size].every(Number.isFinite) || size <= 0) continue;
    const before = Math.max(0, boundaryStart - start);
    const after = Math.max(0, end - boundaryEnd);
    const outsidePx = Math.max(before, after);
    const outsideRatio = Math.min(1, (before + after) / size);
    const center = start + size / 2;
    const centerOutside = center < boundaryStart || center > boundaryEnd;
    if (outsidePx < minOutsidePx || !centerOutside && outsideRatio < minOutsideRatio) continue;
    const candidate = {
      axis,
      side: before >= after ? "start" : "end",
      overflowPx: outsidePx
    };
    if (!strongest || candidate.overflowPx > strongest.overflowPx) strongest = candidate;
  }
  return strongest;
}
function isMaterialPageOverflow({ overflowPx, viewportWidth, hasEscapedContent }) {
  const overflow = Number(overflowPx);
  const width = Number(viewportWidth);
  const materialThreshold = Math.max(24, Number.isFinite(width) ? width * 0.05 : 24);
  return Boolean(hasEscapedContent) && Number.isFinite(overflow) && overflow >= materialThreshold;
}
function findStableLayoutFindings(first, second) {
  const key = (finding) => `${finding.kind}:${finding.selector}:${finding.axis || ""}`;
  const firstKeys = new Set(
    (Array.isArray(first) ? first : []).filter((finding) => finding?.severity === "error").map(key)
  );
  return (Array.isArray(second) ? second : []).filter(
    (finding) => finding?.severity === "error" && firstKeys.has(key(finding))
  );
}
function anchorWordsStillIn(elementText, anchorText) {
  const letters = (s) => String(s || "").replace(/(\u2026|\.\.\.)\s*$/, "").replace(/\s+/g, "").toLowerCase();
  const wanted = letters(anchorText).slice(0, 60);
  return !wanted || letters(elementText).includes(wanted);
}
function isNearTotalOcclusion({ occludedSamples, totalSamples, minSamples = 5, minRatio = 0.9 }) {
  const occluded = Number(occludedSamples);
  const total = Number(totalSamples);
  return Number.isFinite(occluded) && Number.isFinite(total) && total >= minSamples && occluded / total >= minRatio;
}
function attachmentSizeError(size, maxBytes) {
  const cap = Number(maxBytes);
  if (!Number.isFinite(cap) || cap <= 0) return "";
  const n = Number(size);
  if (!Number.isFinite(n) || n <= cap) return "";
  const limit = cap >= 1024 * 1024 ? Math.round(cap / (1024 * 1024)) + " MB" : Math.round(cap / 1024) + " KB";
  return "File is larger than the " + limit + " limit";
}
function classifyAttachmentBatch(files, options = {}) {
  const { currentCount = 0, maxCount = Infinity, maxBytes = 0 } = options;
  const decisions = [];
  let count = currentCount;
  for (const file of Array.from(files || [])) {
    if (!file) {
      decisions.push({ kind: "skip" });
      continue;
    }
    const error = attachmentSizeError(file.size, maxBytes);
    if (error) {
      decisions.push({ kind: "error", error, file });
      continue;
    }
    if (count >= maxCount) {
      decisions.push({ kind: "cap" });
      continue;
    }
    count += 1;
    decisions.push({ kind: "accept", file });
  }
  return decisions;
}
function transferredFiles(dataTransfer) {
  if (!dataTransfer) return [];
  const files = Array.from(dataTransfer.files || []).filter(Boolean);
  if (files.length) return files;
  return Array.from(dataTransfer.items || []).filter((item) => item && item.kind === "file").map((item) => item.getAsFile()).filter(Boolean);
}
function acceptedImageTypes(list) {
  const named = (Array.isArray(list) ? list : []).map(String).filter(Boolean);
  const mimes = named.length ? named : ["image/png", "image/jpeg", "image/webp"];
  const accepted = {};
  for (const mime of mimes) accepted[mime] = true;
  return { mimes, accepted };
}
function planClipboardPaste(clipboardData) {
  const files = transferredFiles(clipboardData);
  const text = clipboardData && clipboardData.getData ? clipboardData.getData("text/plain") : "";
  const lines = String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const names = files.map((file) => String(file && file.name || "")).filter(Boolean);
  const keepTextPaste = lines.length > 0 && !(names.length > 0 && lines.every(
    (line) => names.some((name) => line === name || line.endsWith("/" + name) || line.endsWith("\\" + name))
  ));
  return { files, keepTextPaste };
}
function isTrustedAttachmentResult(event, context = {}) {
  if (!event || !context.parentWindow || event.source !== context.parentWindow) return false;
  const expected = context.nonce;
  if (typeof expected !== "string" || !expected) return false;
  const actual = (event.data || {}).nonce;
  return typeof actual === "string" && actual === expected;
}
function deriveAttachmentNoticeState(state = {}) {
  const itemCount = Number(state.itemCount) || 0;
  const maxCount = Number(state.maxCount) || 0;
  if (state.queueBlocked && state.hasPending) return "Waiting for a file to finish uploading\u2026";
  if (state.queueBlocked && state.hasErrors) return "A file couldn't be attached. Retry or remove it before queuing.";
  if (state.capRejected && maxCount > 0 && itemCount >= maxCount)
    return "You can attach up to " + maxCount + " file" + (maxCount === 1 ? "" : "s") + ".";
  return "";
}
var ANNOTATION_ACTION_LIMIT = 4;
function normalizeAnnotationActions(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const id = String(raw.id || "").trim();
    const label = String(raw.label || "").trim();
    if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id) || !label || label.length > 24 || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      label,
      title: String(raw.title || "").slice(0, 160),
      prefix: String(raw.prefix || "").slice(0, 60),
      deliver: (
        /** @type {"now" | "queue"} */
        raw.deliver === "now" ? "now" : "queue"
      ),
      fallback: String(raw.fallback || "").trim().slice(0, 200)
    });
    if (out.length >= ANNOTATION_ACTION_LIMIT) break;
  }
  return out;
}
function annotationActionPrompt(action, note) {
  const body = String(note || "").trim() || String(action?.fallback || "").trim();
  return body ? String(action?.prefix || "") + body : "";
}
function createArtifactSdk(deriveQueueKey, isNativeInteractive = isNativeInteractiveControl, mermaid = mermaid_node_exports, artifactRevision = 0, artifactLoadToken = "", sessionKey2 = "", options = {}) {
  const { isMermaidSvg: isMermaidSvg2, mermaidNodeFrom: mermaidNodeFrom2, mermaidNodeElement: mermaidNodeElement2 } = mermaid;
  function postArtifactMessage(type, payload = {}) {
    parent.postMessage({ type, ...payload, artifact_load_token: String(artifactLoadToken || "") }, "*");
  }
  let annotationMode = true;
  let reportConfig = null;
  let hovered = null;
  let selected = null;
  let ignoreNextClick = false;
  let shadow = null;
  let counter = 0;
  const ids = /* @__PURE__ */ new WeakMap();
  const ATTACHMENT_MAX_COUNT = Number.isFinite(options.maxAttachmentCount) && options.maxAttachmentCount > 0 ? options.maxAttachmentCount : 4;
  const ATTACHMENT_MAX_BYTES = Number.isFinite(options.maxAttachmentBytes) && options.maxAttachmentBytes > 0 ? options.maxAttachmentBytes : 0;
  const ATTACHMENT_IMAGE_TYPES = acceptedImageTypes(options.acceptedImageMime);
  const FILE_GLYPH = '<span class="review-surface-attachment-thumb review-surface-attachment-file" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg></span>';
  const ATTACHMENT_NONCE = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : "n" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  let attachmentLocalCounter = 0;
  let activeAttachments = null;
  const REMOVE_ICON = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  function attachmentChipHtml(item, index) {
    const name = escapeAnnotationText(item.name || "file");
    const thumb = item.url ? '<img class="review-surface-attachment-thumb" src="' + escapeAnnotationText(item.url) + '" alt="">' : FILE_GLYPH;
    let status = "";
    if (item.status === "uploading") status = '<span class="review-surface-attachment-status">Uploading\u2026</span>';
    else if (item.status === "error")
      status = '<span class="review-surface-attachment-status review-surface-attachment-status-error">' + escapeAnnotationText(item.error || "Upload failed") + "</span>";
    const retry = item.status === "error" && item.file ? '<button type="button" class="review-surface-attachment-retry" data-attachment-retry="' + index + '">Retry</button>' : "";
    return '<div class="review-surface-attachment-chip' + (item.status === "error" ? " is-error" : "") + '">' + thumb + '<span class="review-surface-attachment-body"><span class="review-surface-attachment-name" title="' + name + '">' + name + "</span>" + status + "</span>" + retry + '<button type="button" class="review-surface-attachment-remove" data-attachment-remove="' + index + '" aria-label="Remove ' + name + '" title="Remove ' + name + '">' + REMOVE_ICON + "</button></div>";
  }
  function makeAttachmentsController(listEl, { notify = () => {
  }, onLayout = () => {
  } } = {}) {
    const items = [];
    let capRejected = false;
    let queueBlocked = false;
    function render() {
      if (items.length < ATTACHMENT_MAX_COUNT) capRejected = false;
      if (!hasPending() && !hasErrors()) queueBlocked = false;
      notify(
        deriveAttachmentNoticeState({
          itemCount: items.length,
          maxCount: ATTACHMENT_MAX_COUNT,
          capRejected,
          queueBlocked,
          hasPending: hasPending(),
          hasErrors: hasErrors()
        })
      );
      listEl.innerHTML = items.map((item, index) => attachmentChipHtml(item, index)).join("");
      listEl.hidden = items.length === 0;
      for (const button of listEl.querySelectorAll("[data-attachment-remove]")) {
        button.addEventListener("click", () => removeAt(Number(button.getAttribute("data-attachment-remove"))));
      }
      for (const button of listEl.querySelectorAll("[data-attachment-retry]")) {
        button.addEventListener("click", () => retryAt(Number(button.getAttribute("data-attachment-retry"))));
      }
      onLayout();
    }
    function upload(item) {
      item.status = "uploading";
      item.error = "";
      render();
      item.file.arrayBuffer().then((bytes) => {
        if (!items.includes(item)) return;
        postArtifactMessage("review-surface:uploadAttachment", {
          nonce: ATTACHMENT_NONCE,
          localId: item.localId,
          name: item.name,
          mime: item.mime,
          bytes
        });
      }).catch(() => {
        if (!items.includes(item)) return;
        item.status = "error";
        item.error = "Could not read file";
        render();
      });
    }
    function addFiles(fileList) {
      const files = [...fileList || []];
      const decisions = classifyAttachmentBatch(files, {
        currentCount: items.length,
        maxCount: ATTACHMENT_MAX_COUNT,
        maxBytes: ATTACHMENT_MAX_BYTES
      });
      const toUpload = [];
      let added = false;
      for (const decision of decisions) {
        if (decision.kind === "cap") {
          capRejected = true;
        } else if (decision.kind === "error") {
          items.push({
            localId: "att-" + ++attachmentLocalCounter,
            file: null,
            name: decision.file?.name || "file",
            mime: "",
            status: "error",
            id: "",
            error: decision.error,
            url: ""
          });
        } else if (decision.kind === "accept") {
          const item = {
            localId: "att-" + ++attachmentLocalCounter,
            file: decision.file,
            name: decision.file.name || "file",
            mime: decision.file.type || "application/octet-stream",
            status: "uploading",
            id: "",
            error: "",
            // a picture only for an image; another file shows its name beside a file glyph
            url: ATTACHMENT_IMAGE_TYPES.accepted[decision.file.type] ? URL.createObjectURL(decision.file) : ""
          };
          items.push(item);
          toUpload.push(item);
          added = true;
        }
      }
      render();
      for (const item of toUpload) upload(item);
      return added;
    }
    function removeAt(index) {
      const item = items[index];
      if (!item) return;
      if (item.url) URL.revokeObjectURL(item.url);
      items.splice(index, 1);
      render();
    }
    function retryAt(index) {
      if (items[index] && items[index].file) upload(items[index]);
    }
    function rejectUnsupported(name) {
      items.push({
        localId: "att-" + ++attachmentLocalCounter,
        file: null,
        name: name || "file",
        mime: "",
        status: "error",
        id: "",
        error: "UNSUPPORTED_TYPE",
        url: ""
      });
      render();
    }
    function handleResult(localId, ok, id, error) {
      const item = items.find((entry) => entry.localId === localId);
      if (item) {
        if (ok && id) {
          item.status = "ready";
          item.id = String(id);
          item.error = "";
        } else {
          item.status = "error";
          item.error = String(error || "Upload failed");
        }
        render();
      }
    }
    function collectReady() {
      return items.filter((item) => item.status === "ready" && item.id).map((item) => ({ id: item.id, name: item.name }));
    }
    function hasReady() {
      return items.some((item) => item.status === "ready" && item.id);
    }
    function hasPending() {
      return items.some((item) => item.status === "uploading");
    }
    function hasErrors() {
      return items.some((item) => item.status === "error");
    }
    function setQueueBlocked(value) {
      queueBlocked = Boolean(value);
      render();
    }
    function destroy() {
      for (const item of items) if (item.url) URL.revokeObjectURL(item.url);
      items.length = 0;
    }
    render();
    return {
      addFiles,
      rejectUnsupported,
      handleResult,
      collectReady,
      hasReady,
      hasPending,
      hasErrors,
      setQueueBlocked,
      destroy
    };
  }
  function uid(el) {
    if (!ids.has(el)) ids.set(el, String(++counter));
    return ids.get(el);
  }
  const ELEMENT_NOUNS = {
    p: "paragraph",
    h1: "heading",
    h2: "heading",
    h3: "heading",
    h4: "heading",
    h5: "heading",
    h6: "heading",
    li: "list item",
    ul: "list",
    ol: "list",
    dl: "list",
    dt: "term",
    dd: "description",
    a: "link",
    button: "button",
    img: "image",
    picture: "image",
    svg: "drawing",
    figure: "figure",
    figcaption: "caption",
    video: "video",
    audio: "audio",
    canvas: "drawing",
    pre: "code block",
    code: "code",
    kbd: "key",
    blockquote: "quote",
    q: "quote",
    table: "table",
    thead: "table header",
    tbody: "table",
    tr: "table row",
    th: "table cell",
    td: "table cell",
    caption: "caption",
    form: "form",
    label: "label",
    input: "field",
    textarea: "field",
    select: "menu",
    option: "option",
    details: "section",
    summary: "summary",
    section: "section",
    article: "article",
    aside: "aside",
    nav: "navigation",
    header: "header",
    footer: "footer",
    main: "page",
    strong: "highlighted text",
    b: "highlighted text",
    em: "highlighted text",
    i: "highlighted text",
    mark: "highlighted text",
    small: "small print",
    time: "date",
    abbr: "abbreviation",
    hr: "divider"
  };
  function elementNoun(tag) {
    return ELEMENT_NOUNS[String(tag || "").toLowerCase()] || "element";
  }
  function escapeAnnotationText(value) {
    return String(value).replace(
      /[&<>"']/g,
      (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
    );
  }
  function selector(el) {
    if (!el || !el.tagName) return "";
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 12 && (parts.length < 5 || !selectorIsUnique(parts.join(" > ")))) {
      let part = node.tagName.toLowerCase();
      if (node.id) {
        part += "#" + CSS.escape(node.id);
        parts.unshift(part);
        break;
      }
      const parent2 = node.parentElement;
      if (parent2) {
        const same = [...parent2.children].filter((x) => x.tagName === node.tagName);
        if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(node) + 1) + ")";
      }
      parts.unshift(part);
      node = parent2;
    }
    return parts.join(" > ");
  }
  function selectorIsUnique(text) {
    try {
      return document.querySelectorAll(text).length <= 1;
    } catch {
      return true;
    }
  }
  const ELEMENT_TEXT_CUT = 240;
  function context(el, { table = false } = {}) {
    const base = {
      uid: uid(el),
      selector: selector(el),
      tag: (el.tagName || "").toLowerCase(),
      text: (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, ELEMENT_TEXT_CUT)
    };
    const tableTarget = table ? tableCellTarget(el, selector) : null;
    if (tableTarget) base.target = tableTarget;
    const mermaidNode = mermaidNodeFrom2(el, selector);
    if (mermaidNode) {
      base.tag = "mermaid-node";
      base.text = mermaidNode.label || base.text;
      base.target = mermaidNode;
    }
    return base;
  }
  function annotationTargetEl(el) {
    return mermaidNodeElement2(el) || el;
  }
  const mermaidViewports = /* @__PURE__ */ new WeakMap();
  function findMermaidSvgs() {
    const svgs = /* @__PURE__ */ new Set();
    for (const svg of document.querySelectorAll("svg")) {
      if (isMermaidSvg2(svg)) svgs.add(svg);
    }
    return [...svgs];
  }
  function createViewport(svg) {
    const bbox = svg.getBBox ? safeBBox(svg) : null;
    const initial = readViewBox(svg) || (bbox ? { x: bbox.x, y: bbox.y, w: bbox.width, h: bbox.height } : null);
    if (!initial) return null;
    svg.setAttribute("viewBox", `${initial.x} ${initial.y} ${initial.w} ${initial.h}`);
    const view = { ...initial };
    let frozen = false;
    let panning = null;
    function apply() {
      svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
    }
    function reset() {
      Object.assign(view, initial);
      apply();
    }
    function zoomAt(clientX, clientY, factor) {
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = (clientX - rect.left) / rect.width;
      const py = (clientY - rect.top) / rect.height;
      const fx = view.x + view.w * px;
      const fy = view.y + view.h * py;
      const next = Math.min(Math.max(view.w * factor, initial.w / 40), initial.w * 8);
      const scale = next / view.w;
      view.w = next;
      view.h *= scale;
      view.x = fx - (fx - view.x) * scale;
      view.y = fy - (fy - view.y) * scale;
      apply();
    }
    function onWheel(event) {
      if (frozen) return;
      event.preventDefault();
      zoomAt(event.clientX, event.clientY, event.deltaY > 0 ? 1.15 : 1 / 1.15);
    }
    function onPointerDown(event) {
      if (frozen || event.button !== 0) return;
      panning = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };
      svg.setPointerCapture?.(event.pointerId);
      svg.style.cursor = "grabbing";
    }
    function onPointerMove(event) {
      if (!panning) return;
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      view.x = panning.vx - (event.clientX - panning.x) / rect.width * view.w;
      view.y = panning.vy - (event.clientY - panning.y) / rect.height * view.h;
      apply();
    }
    function onPointerUp(event) {
      panning = null;
      svg.releasePointerCapture?.(event.pointerId);
      svg.style.cursor = frozen ? "" : "grab";
    }
    svg.addEventListener("wheel", onWheel, { passive: false });
    svg.addEventListener("pointerdown", onPointerDown);
    svg.addEventListener("pointermove", onPointerMove);
    svg.addEventListener("pointerup", onPointerUp);
    svg.addEventListener("pointercancel", onPointerUp);
    function setFrozen(next) {
      frozen = !!next;
      panning = null;
      svg.style.cursor = frozen ? "" : "grab";
      svg.style.touchAction = frozen ? "" : "none";
    }
    setFrozen(false);
    return { reset, setFrozen };
  }
  function safeBBox(svg) {
    try {
      return svg.getBBox();
    } catch {
      return null;
    }
  }
  function readViewBox(svg) {
    const raw = svg.getAttribute?.("viewBox");
    if (!raw) return null;
    const parts = raw.trim().split(/[\s,]+/).map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
    return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
  }
  const whiteboardEmbeds = /* @__PURE__ */ new Map();
  function mermaidContainerIndex(container) {
    return [...document.querySelectorAll(".mermaid")].indexOf(container);
  }
  function whiteboardEmbedHeightPx(svgRect) {
    const headerPx = 96;
    const min = 360;
    const max = Math.max(min, Math.round((window.innerHeight || 800) * 0.8));
    return Math.max(min, Math.min(Math.round(svgRect.height) + headerPx, max));
  }
  function embedWhiteboard(svg) {
    const container = svg.closest(".mermaid");
    if (!container) return;
    const existing = whiteboardEmbeds.get(container);
    if (existing && existing.iframe.isConnected) {
      existing.index = mermaidContainerIndex(container);
      return;
    }
    const index = mermaidContainerIndex(container);
    if (index < 0) return;
    const rect = svg.getBoundingClientRect();
    if (rect.height < 40) {
      window.setTimeout(scheduleMermaidEnhance, 150);
      return;
    }
    const iframe = document.createElement("iframe");
    iframe.setAttribute("data-review-surface-ui", "whiteboard-inline");
    iframe.setAttribute("title", "Excalidraw whiteboard");
    iframe.setAttribute("sandbox", "allow-scripts allow-popups");
    iframe.src = whiteboardFrameSrc({ index, diagramId: svg.id || "" });
    iframe.style.cssText = `display:block;width:100%;height:${whiteboardEmbedHeightPx(rect)}px;border:1px solid rgba(128,128,128,.35);border-radius:12px;background:transparent`;
    container.style.display = "none";
    container.insertAdjacentElement("afterend", iframe);
    whiteboardEmbeds.set(container, { iframe, index, diagramId: svg.id || "" });
  }
  function whiteboardEmbedEntries() {
    return [...whiteboardEmbeds.values()].filter((entry) => entry.iframe.isConnected);
  }
  function whiteboardEntryByIndex(index) {
    return whiteboardEmbedEntries().find((entry) => entry.index === Number(index)) || null;
  }
  function whiteboardFrameSrc(entry) {
    const params = new URLSearchParams({
      diagramIndex: String(entry.index),
      diagramId: String(entry.diagramId || ""),
      // Names this frame's placement so it can address the chrome window directly
      // (its grandparent here) instead of assuming the chrome is the top window.
      host: "artifact",
      // The frame's channel token is bound to this session, so the frame page
      // must be told which session it belongs to.
      key: String(sessionKey2 || "")
    });
    return `/whiteboard-frame?${params}`;
  }
  window.addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const msg = event.data || {};
    if (msg.type === "review-surface:suspendWhiteboard") {
      const target = whiteboardEntryByIndex(msg.diagramIndex);
      if (target) target.iframe.src = "about:blank";
    }
    if (msg.type === "review-surface:resumeWhiteboard") {
      const target = whiteboardEntryByIndex(msg.diagramIndex);
      if (target) target.iframe.src = whiteboardFrameSrc(target);
    }
  });
  function enhanceMermaid() {
    for (const svg of findMermaidSvgs()) {
      embedWhiteboard(svg);
      if (mermaidViewports.has(svg)) continue;
      const viewport = createViewport(svg);
      if (viewport) {
        viewport.setFrozen(annotationMode);
        mermaidViewports.set(svg, viewport);
      }
    }
  }
  let mermaidEnhanceScheduled = false;
  function scheduleMermaidEnhance() {
    if (mermaidEnhanceScheduled) return;
    mermaidEnhanceScheduled = true;
    const run2 = () => {
      mermaidEnhanceScheduled = false;
      enhanceMermaid();
    };
    if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(run2);
    else window.setTimeout(run2, 50);
  }
  function setMermaidFrozen(frozen) {
    for (const svg of findMermaidSvgs()) {
      mermaidViewports.get(svg)?.setFrozen(frozen);
    }
  }
  function closestElement(node) {
    if (!node) return document.body;
    if (node.nodeType === 1) return node;
    return node.parentElement || document.body;
  }
  function nodePath(node, root) {
    const path12 = [];
    let current = node;
    while (current && current !== root) {
      const parentNode = current.parentNode;
      if (!parentNode) break;
      path12.unshift([...parentNode.childNodes].indexOf(current));
      current = parentNode;
    }
    return path12;
  }
  function rangeBoundary(node, offset) {
    const el = closestElement(node);
    return {
      selector: selector(el),
      path: nodePath(node, el),
      offset: Number(offset) || 0
    };
  }
  function textSelectionContext(selection) {
    if (!selection || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    const text = selection.toString().trim().replace(/\s+/g, " ");
    if (range.collapsed || !text) return null;
    const ancestor = closestElement(range.commonAncestorContainer);
    if (isReviewSurfaceUi(ancestor) || isReviewSurfaceAction(ancestor) || isInteractiveControl(ancestor)) return null;
    const commonAncestorSelector = selector(ancestor);
    const target = {
      type: "text-range",
      text,
      selector: commonAncestorSelector,
      commonAncestorSelector,
      start: rangeBoundary(range.startContainer, range.startOffset),
      end: rangeBoundary(range.endContainer, range.endOffset)
    };
    return {
      uid: "",
      selector: commonAncestorSelector,
      tag: "text",
      text: text.slice(0, 240),
      target,
      element: ancestor,
      range: range.cloneRange()
    };
  }
  function isReviewSurfaceUi(el) {
    return !!(el && el.closest && el.closest("[data-review-surface-ui]"));
  }
  function isReviewSurfaceAction(el) {
    return !!(el && el.closest && el.closest("[data-review-surface-action]"));
  }
  function isInteractiveControl(el) {
    return isNativeInteractive(el);
  }
  function isNavigationLink(el) {
    const href = el?.closest?.("a")?.getAttribute?.("href");
    return typeof href === "string" && !/^\s*javascript:/i.test(href);
  }
  function highlightElement(el) {
    if (!el) return;
    if (reportConfig) el.style.outline = "2px solid " + reportConfig.color;
    else el.style.outline = "var(--review-surface-annotate-outline,2px solid #f4c95d)";
    el.style.outlineOffset = "var(--review-surface-annotate-offset,2px)";
  }
  function clearHighlight(el) {
    if (!el) return;
    el.style.outline = "";
    if (el === noteOutlined) highlightElement(el);
  }
  let noteOutlined = null;
  let noteRange = null;
  function outlineNoteTarget(el, textTarget = null, givenRange = null) {
    const range = givenRange || rangeFromTarget(textTarget);
    if (noteOutlined === el && !range && !noteRange) return;
    const was = noteOutlined;
    noteOutlined = el instanceof Element && !range ? el : null;
    clearHighlight(was);
    highlightElement(noteOutlined);
    noteRange = range;
    drawNoteRange();
  }
  function drawNoteRange() {
    const layer = ensureMarkerRoot();
    for (const el of [...layer.querySelectorAll(".review-surface-note-range")]) el.remove();
    if (!noteRange) return;
    const dx = window.scrollX || 0;
    const dy = window.scrollY || 0;
    for (const rect of [...noteRange.getClientRects()]) {
      if (rect.width <= 0 || rect.height <= 0) continue;
      const mark = document.createElement("div");
      mark.className = "review-surface-text-highlight review-surface-note-range";
      mark.style.position = "absolute";
      mark.style.left = rect.left + dx + "px";
      mark.style.top = rect.top + dy + "px";
      mark.style.width = rect.width + "px";
      mark.style.height = rect.height + "px";
      layer.appendChild(mark);
    }
  }
  function rangeFromTarget(target) {
    if (!target || target.type !== "text-range") return null;
    try {
      const at = (boundary) => {
        const root = boundary && boundary.selector ? safeQuerySelector(boundary.selector) : null;
        if (!(root instanceof Element)) return null;
        let node = root;
        for (const index of Array.isArray(boundary.path) ? boundary.path : []) {
          node = node && node.childNodes ? node.childNodes[index] : null;
        }
        if (!node) return null;
        const max = node.nodeType === 3 ? node.textContent.length : node.childNodes.length;
        return { node, offset: Math.min(Math.max(0, Number(boundary.offset) || 0), max) };
      };
      const start = at(target.start);
      const end = at(target.end);
      if (start && end) {
        const range = document.createRange();
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
        const said = range.toString().trim().replace(/\s+/g, " ");
        if (!range.collapsed && (!target.text || said === target.text)) return range;
      }
      return findTextRange(safeQuerySelector(target.commonAncestorSelector || target.selector), target.text);
    } catch {
      return null;
    }
  }
  function passageRange(el, text) {
    if (!(el instanceof Element) || !text) return null;
    const flat = (s) => String(s || "").trim().replace(/\s+/g, " ");
    const own = flat(
      /** @type {HTMLElement} */
      el.innerText || el.textContent || ""
    );
    const said = flat(text);
    if (own.startsWith(said) && said.length >= Math.min(own.length, ELEMENT_TEXT_CUT - 5)) return null;
    return findTextRange(el, said);
  }
  function findTextRange(root, text) {
    if (!(root instanceof Element) || !text) return null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent.indexOf(text);
      if (at === -1) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      return range;
    }
    return null;
  }
  function clearTextHighlight() {
    if (!shadow) return;
    for (const el of [...shadow.querySelectorAll(".review-surface-text-highlight")]) el.remove();
  }
  function highlightTextRange(range) {
    clearTextHighlight();
    const root = ensureShadow();
    for (const rect of [...range.getClientRects()]) {
      if (rect.width <= 0 || rect.height <= 0) continue;
      const mark = document.createElement("div");
      mark.className = "review-surface-text-highlight";
      mark.style.left = rect.left + "px";
      mark.style.top = rect.top + "px";
      mark.style.width = rect.width + "px";
      mark.style.height = rect.height + "px";
      root.appendChild(mark);
    }
  }
  function setAnnotationMode(enabled) {
    annotationMode = !!enabled;
    let style = document.getElementById("review-surface-cursor-style");
    if (annotationMode && !style) {
      style = document.createElement("style");
      style.id = "review-surface-cursor-style";
      style.textContent = ":where(:root){--review-surface-accent:#f4c95d;--review-surface-annotate-outline:2px solid var(--review-surface-accent);--review-surface-annotate-offset:2px}*{cursor:default!important}[data-review-surface-action],[data-review-surface-action] *{cursor:pointer!important}input,textarea,[contenteditable]:not([contenteditable='false']){cursor:text!important}button,select,label,option,input[type='button'],input[type='submit'],input[type='reset'],input[type='checkbox'],input[type='radio'],input[type='file'],input[type='color'],input[type='range'],input[type='image']{cursor:pointer!important}";
      document.head.appendChild(style);
    }
    if (!annotationMode && style) style.remove();
    if (!annotationMode) closeCard();
    setMermaidFrozen(annotationMode);
  }
  function queuePrompt(prompt, options2 = {}) {
    postArtifactMessage("review-surface:queuePrompt", { prompt: promptItem(prompt, options2) });
  }
  function sendPrompt(prompt, options2 = {}) {
    postArtifactMessage("review-surface:sendPrompt", { prompt: promptItem(prompt, options2) });
  }
  function promptItem(prompt, options2 = {}) {
    const originElement = options2.element || document.activeElement || document.body;
    const item = {
      ...context(originElement),
      prompt: String(prompt || "")
    };
    const queueKey = typeof deriveQueueKey === "function" ? deriveQueueKey(originElement, options2) : "";
    if (queueKey) item._reviewSurfaceQueueKey = String(queueKey);
    if (options2.uid) item.uid = String(options2.uid);
    if (options2.selector) item.selector = String(options2.selector);
    if (options2.tag) item.tag = String(options2.tag);
    if (options2.text) item.text = String(options2.text);
    if (options2.target) item.target = options2.target;
    if (options2.action) item.action = String(options2.action);
    if (options2.point) item.point = options2.point;
    if (options2.center) item.center = options2.center;
    if (options2.data) item.prompt += "\n\nContext data:\n" + JSON.stringify(options2.data, null, 2);
    if (Array.isArray(options2.attachments) && options2.attachments.length) {
      const attachments = options2.attachments.filter((attachment) => attachment && attachment.id).map(
        (attachment) => attachment.name ? { id: String(attachment.id), name: String(attachment.name) } : { id: String(attachment.id) }
      );
      if (attachments.length) item.attachments = attachments;
    }
    return item;
  }
  function sendQueuedPrompts() {
    postArtifactMessage("review-surface:sendQueuedPrompts");
  }
  const annotationActions = normalizeAnnotationActions(options.annotationActions).map((action) => ({
    id: action.id,
    label: action.label,
    title: action.title,
    run: (context2) => {
      const text = annotationActionPrompt(action, context2.note);
      if (!text) {
        context2.notify("Write a note first.");
        return false;
      }
      if (action.deliver === "now") context2.send(text);
      else context2.queue(text);
      return true;
    }
  }));
  function addAnnotationAction(action) {
    const id = String(action?.id || "").trim();
    const label = String(action?.label || "").trim();
    if (!id || !label || typeof action?.run !== "function") {
      throw new TypeError("an annotation action needs an id, a label and a run function");
    }
    const entry = { id, label, title: String(action.title || ""), run: action.run };
    const index = annotationActions.findIndex((existing) => existing.id === id);
    if (index !== -1) annotationActions[index] = entry;
    else annotationActions.push(entry);
    return () => {
      const at = annotationActions.indexOf(entry);
      if (at !== -1) annotationActions.splice(at, 1);
    };
  }
  function endSession() {
    postArtifactMessage("review-surface:endSession");
  }
  const NON_TEXT_TAGS = /* @__PURE__ */ new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"]);
  function leadingText(el, limit) {
    if (NON_TEXT_TAGS.has(el.tagName)) return "";
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => node.nodeType !== 1 ? NodeFilter.FILTER_ACCEPT : NON_TEXT_TAGS.has(
        /** @type {Element} */
        node.tagName
      ) || isReviewSurfaceUi(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP
    });
    let text = "";
    while (walker.nextNode()) {
      text += " " + walker.currentNode.nodeValue;
      if (text.length >= limit && text.replace(/\s+/g, " ").trim().length >= limit) break;
    }
    return text.replace(/\s+/g, " ").trim().slice(0, limit);
  }
  function snapshotEntry(el) {
    if (el.closest?.(".mermaid")) return context(el);
    return { uid: uid(el), tag: (el.tagName || "").toLowerCase(), text: leadingText(el, 80) };
  }
  function snapshot() {
    const lines = [];
    function walk(el, depth) {
      if (!(el instanceof Element) || depth > 6 || isReviewSurfaceUi(el)) return;
      const c = snapshotEntry(el);
      const name = c.text ? ' "' + c.text.slice(0, 80).replace(/"/g, "'") + '"' : "";
      lines.push("  ".repeat(depth) + "uid=" + c.uid + " " + c.tag + name);
      for (const child of el.children) walk(child, depth + 1);
    }
    walk(document.body, 0);
    return lines.join("\n");
  }
  const layoutAuditSettleMs = 180;
  const layoutAuditMaxWaitMs = 2e3;
  const layoutAuditAnimationMaxWaitMs = 4e3;
  const layoutAuditStableSampleMs = 120;
  let layoutAuditTimer = 0;
  let layoutAuditRun = 0;
  let lastLayoutAuditSignature = null;
  let layoutAuditPassSequence = 0;
  let auditPass = null;
  function styleOf(el) {
    if (!auditPass) return getComputedStyle(el);
    let style = auditPass.style.get(el);
    if (!style) auditPass.style.set(el, style = getComputedStyle(el));
    return style;
  }
  function rectOf(el) {
    if (!auditPass) return el.getBoundingClientRect();
    let rect = auditPass.rect.get(el);
    if (!rect) auditPass.rect.set(el, rect = el.getBoundingClientRect());
    return rect;
  }
  function memoized(name, el, compute) {
    if (!auditPass) return compute();
    const cache = auditPass[name] || (auditPass[name] = /* @__PURE__ */ new Map());
    if (cache.has(el)) return cache.get(el);
    const value = compute();
    cache.set(el, value);
    return value;
  }
  function isAuditRoot(node) {
    return !node || node === document.body || node === document.documentElement;
  }
  function toPixelNumber(value) {
    const parsed = Number.parseFloat(String(value || "0"));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  function roundedOverflowPx(value) {
    return Math.round(Math.max(0, value) * 10) / 10;
  }
  function elementText(el) {
    return String(el?.innerText || el?.textContent || "").trim().replace(/\s+/g, " ");
  }
  function directText(el) {
    return [...el?.childNodes || []].filter((node) => node.nodeType === 3).map((node) => String(node.textContent || "")).join(" ").trim().replace(/\s+/g, " ");
  }
  function isRequiredControl(el) {
    if (!el?.matches?.("button,input,select,textarea,a[href],summary,[data-review-surface-action],[role]"))
      return false;
    if (el.matches("input[type='hidden'],[disabled],[aria-disabled='true']")) return false;
    if (!el.hasAttribute("role")) return true;
    return (/* @__PURE__ */ new Set(["button", "link", "checkbox", "radio", "switch", "textbox", "combobox"])).has(
      String(el.getAttribute("role") || "").toLowerCase()
    );
  }
  function isSemanticTextBoundary(el) {
    return Boolean(
      el?.matches?.(
        "p,h1,h2,h3,h4,h5,h6,button,label,a[href],li,dt,dd,th,td,legend,figcaption,summary,[role='button'],[role='link'],[role='alert'],[role='status']"
      )
    );
  }
  function hasSemanticTextBoundaryAncestor(el) {
    return semanticTextBoundaryUpFrom(el?.parentElement);
  }
  function semanticTextBoundaryUpFrom(node) {
    if (isAuditRoot(node)) return false;
    return memoized(
      "semanticBoundary",
      node,
      () => isSemanticTextBoundary(node) || semanticTextBoundaryUpFrom(node.parentElement)
    );
  }
  function auditedText(el) {
    return isSemanticTextBoundary(el) ? elementText(el) : directText(el);
  }
  function rectArea(rect) {
    return Math.max(0, rect.width) * Math.max(0, rect.height);
  }
  function isVisibleForLayoutAudit(el, rect = rectOf(el)) {
    if (!el || isReviewSurfaceUi(el) || rect.width <= 0 || rect.height <= 0) return false;
    return chainIsShown(el);
  }
  function chainIsShown(node) {
    if (!node || node.nodeType !== 1) return true;
    return memoized("shown", node, () => {
      const style = styleOf(node);
      const opacity = Number.parseFloat(style.opacity || "1");
      if (style.display === "none" || style.visibility === "hidden" || style.contentVisibility === "hidden" || Number.isFinite(opacity) && opacity <= 0.01) {
        return false;
      }
      return chainIsShown(node.parentElement);
    });
  }
  function isIntentionalHorizontalScroller(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    const overflowX = styleOf(el).overflowX;
    return overflowX === "auto" || overflowX === "scroll";
  }
  function isIntentionalVerticalScroller(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    const overflowY = styleOf(el).overflowY;
    return overflowY === "auto" || overflowY === "scroll";
  }
  function hasIntentionalHorizontalScrollerAncestor(el) {
    if (!el || el.nodeType !== 1 || isAuditRoot(el)) return false;
    return memoized(
      "hScroller",
      el,
      () => isIntentionalHorizontalScroller(el) || hasIntentionalHorizontalScrollerAncestor(el.parentElement)
    );
  }
  function hasReachableVerticalScrollerAncestor(el) {
    return reachableVerticalScrollerUpFrom(el?.parentElement);
  }
  function reachableVerticalScrollerUpFrom(node) {
    if (isAuditRoot(node)) return false;
    return memoized("vScroller", node, () => {
      if (isIntentionalVerticalScroller(node)) {
        const rect = rectOf(node);
        if (rect.bottom > 0 && rect.top < (window.innerHeight || 0)) return true;
      }
      return reachableVerticalScrollerUpFrom(node.parentElement);
    });
  }
  function rootVerticalScrollLocked() {
    const values = [document.documentElement, document.body].filter(Boolean).map((node) => styleOf(node).overflowY);
    return values.some((value) => value === "hidden" || value === "clip");
  }
  function paddingBoxRect(el) {
    const rect = rectOf(el);
    const style = styleOf(el);
    return {
      left: rect.left + toPixelNumber(style.borderLeftWidth),
      right: rect.right - toPixelNumber(style.borderRightWidth),
      top: rect.top + toPixelNumber(style.borderTopWidth),
      bottom: rect.bottom - toPixelNumber(style.borderBottomWidth)
    };
  }
  function textNodesForAudit(el) {
    const descendants = isSemanticTextBoundary(el);
    const nodes = [];
    const pending = [...el?.childNodes || []];
    while (pending.length > 0) {
      const node = pending.shift();
      if (!node) continue;
      if (node.nodeType === 3) {
        if (String(node.textContent || "").trim()) nodes.push(node);
      } else if (descendants && node.nodeType === 1) {
        pending.unshift(...node.childNodes || []);
      }
    }
    return nodes;
  }
  function textFragmentsForAudit(el) {
    const fragments = [];
    for (const textNode of textNodesForAudit(el)) {
      const range = document.createRange();
      range.selectNodeContents(textNode);
      fragments.push(...[...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0));
      range.detach?.();
    }
    return fragments;
  }
  function isIntentionalTextTruncation(style) {
    return style.textOverflow === "ellipsis" || Number.parseInt(style.webkitLineClamp || "0", 10) > 0;
  }
  function hasVisualMask(style) {
    const maskImage = String(style.maskImage || style.webkitMaskImage || "none").toLowerCase();
    const clipPath = String(style.clipPath || "none").toLowerCase();
    return maskImage !== "none" && maskImage !== "" || clipPath !== "none" && clipPath !== "";
  }
  function isRoundedOverflowMask(style) {
    const clips = style.overflowX === "hidden" || style.overflowX === "clip" || style.overflowY === "hidden" || style.overflowY === "clip";
    if (!clips) return false;
    return [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomRightRadius,
      style.borderBottomLeftRadius
    ].some((value) => toPixelNumber(value) > 0);
  }
  function isDiagramLayoutElement(el) {
    return Boolean(el?.closest?.(".mermaid,svg,[data-review-surface-ui]"));
  }
  function hasVisualMaskAncestor(el) {
    if (!el || el.nodeType !== 1) return false;
    return memoized("mask", el, () => {
      const style = styleOf(el);
      return hasVisualMask(style) || isRoundedOverflowMask(style) || hasVisualMaskAncestor(el.parentElement);
    });
  }
  function clippingBoundariesFor(el) {
    return clippingBoundariesUpFrom(el?.parentElement);
  }
  function clippingBoundariesUpFrom(node) {
    if (isAuditRoot(node)) return [];
    return memoized("clipping", node, () => {
      const style = styleOf(node);
      const axes = [];
      if (style.overflowX === "hidden" || style.overflowX === "clip") axes.push("horizontal");
      if (style.overflowY === "hidden" || style.overflowY === "clip") axes.push("vertical");
      const above = clippingBoundariesUpFrom(node.parentElement);
      if (axes.length > 0 && !hasVisualMask(style) && !isRoundedOverflowMask(style)) {
        return [{ el: node, box: paddingBoxRect(node), axes }, ...above];
      }
      return above;
    });
  }
  function isStandardVisuallyHidden(el, style, rect) {
    const positioned = style.position === "absolute" || style.position === "fixed";
    const clipped = style.overflowX === "hidden" || style.overflowX === "clip";
    const legacyClip = String(style.clip || "").toLowerCase();
    const clipPath = String(style.clipPath || "").toLowerCase();
    const hasClip = legacyClip !== "auto" || clipPath !== "none" && clipPath !== "";
    return positioned && clipped && rect.width <= 2 && rect.height <= 2 && (style.whiteSpace === "nowrap" || hasClip);
  }
  function hasStandardVisuallyHiddenAncestor(el) {
    if (!el || el.nodeType !== 1) return false;
    return memoized(
      "visuallyHidden",
      el,
      () => isStandardVisuallyHidden(el, styleOf(el), rectOf(el)) || hasStandardVisuallyHiddenAncestor(el.parentElement)
    );
  }
  function isExcludedLayoutAuditElement(el) {
    return isDiagramLayoutElement(el) || hasVisualMaskAncestor(el) || hasStandardVisuallyHiddenAncestor(el);
  }
  const layoutAuditElementCap = 2e3;
  function collectLayoutAuditElements() {
    const elements = [...document.body?.querySelectorAll("*") || []].filter(
      (el) => el instanceof Element && !isReviewSurfaceUi(el)
    );
    if (elements.length <= layoutAuditElementCap) return elements;
    return elements.slice(0, layoutAuditElementCap).concat(elements.slice(layoutAuditElementCap).filter((el) => isRequiredControl(el)));
  }
  function pushLayoutFinding(findings, seen, finding) {
    if (finding.severity !== "error") return;
    const selectorValue = finding.selector || "";
    const axis = finding.axis === "vertical" ? "vertical" : "horizontal";
    const key = `${finding.kind}:${selectorValue}:${axis}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({
      selector: selectorValue,
      kind: String(finding.kind || "layout-failure"),
      axis,
      overflowPx: roundedOverflowPx(finding.overflowPx),
      viewportWidth: Math.round(Number(finding.viewportWidth) || window.innerWidth || 0),
      severity: "error"
    });
  }
  function auditSevereTextOverflow(el, viewportWidth, findings, seen, animationTargets, failedRoots) {
    if (el === document.body || el === document.documentElement) return;
    if (isExcludedLayoutAuditElement(el)) return;
    if (!auditedText(el)) return;
    if (!isSemanticTextBoundary(el) && hasSemanticTextBoundaryAncestor(el)) return;
    if (failedRoots.some((root) => root.contains(el))) return;
    if (isAnimationAssociatedWithElement(el, animationTargets)) return;
    const rect = rectOf(el);
    if (!isVisibleForLayoutAudit(el, rect)) return;
    const style = styleOf(el);
    const fragments = textFragmentsForAudit(el);
    let severe = classifySevereTextOverflow({
      fragments,
      box: paddingBoxRect(el),
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      isTruncated: isIntentionalTextTruncation(style),
      isVisuallyHidden: false
    });
    let failureRoot = el;
    for (const boundary of clippingBoundariesFor(el)) {
      const ancestorFailure = classifySevereTextOverflow({
        fragments,
        box: boundary.box,
        overflowX: boundary.axes.includes("horizontal") ? "hidden" : "auto",
        overflowY: boundary.axes.includes("vertical") ? "hidden" : "auto",
        isTruncated: isIntentionalTextTruncation(style),
        isVisuallyHidden: false
      });
      if (ancestorFailure && (!severe || ancestorFailure.overflowPx > severe.overflowPx)) {
        severe = ancestorFailure;
        failureRoot = boundary.el;
      }
    }
    if (!severe) return;
    failedRoots.push(failureRoot);
    pushLayoutFinding(findings, seen, {
      selector: selector(failureRoot),
      kind: severe.kind,
      axis: severe.axis,
      overflowPx: severe.overflowPx,
      viewportWidth,
      severity: "error"
    });
  }
  function materiallyEscapesViewport(rect, viewportWidth, minOutsidePx) {
    return classifyMaterialRectEscape({
      rect,
      boundary: { left: 0, right: viewportWidth, top: 0, bottom: window.innerHeight || 0 },
      axes: ["horizontal"],
      minOutsidePx
    });
  }
  function elementHasMaterialViewportEscape(el, viewportWidth, animationTargets) {
    if (hasIntentionalHorizontalScrollerAncestor(el)) return false;
    if (isAnimationAssociatedWithElement(el, animationTargets)) return false;
    if (isExcludedLayoutAuditElement(el)) return false;
    if (!isSemanticTextBoundary(el) && hasSemanticTextBoundaryAncestor(el)) return false;
    const rect = rectOf(el);
    if (!isVisibleForLayoutAudit(el, rect)) return false;
    const style = styleOf(el);
    const positioned = style.position === "absolute" || style.position === "fixed" || style.position === "sticky";
    if (positioned && !isRequiredControl(el)) return false;
    if (isRequiredControl(el)) {
      return materiallyEscapesViewport(rect, viewportWidth, 4)?.side === "end";
    }
    if (!auditedText(el)) return false;
    const materialPx = Math.max(24, viewportWidth * 0.05);
    return textFragmentsForAudit(el).some(
      (fragment) => materiallyEscapesViewport(fragment, viewportWidth, materialPx)?.side === "end"
    );
  }
  function auditUnreachableLeftText(el, viewportWidth, findings, seen, animationTargets) {
    if (hasIntentionalHorizontalScrollerAncestor(el)) return;
    if (isAnimationAssociatedWithElement(el, animationTargets)) return;
    if (isExcludedLayoutAuditElement(el)) return;
    if (!isSemanticTextBoundary(el) && hasSemanticTextBoundaryAncestor(el)) return;
    if (!auditedText(el)) return;
    const rect = rectOf(el);
    if (!isVisibleForLayoutAudit(el, rect)) return;
    const style = styleOf(el);
    if (["absolute", "fixed", "sticky"].includes(style.position) && !isRequiredControl(el)) return;
    const materialPx = Math.max(24, viewportWidth * 0.05);
    let escape = null;
    for (const fragment of textFragmentsForAudit(el)) {
      const candidate = materiallyEscapesViewport(fragment, viewportWidth, materialPx);
      if (candidate?.side === "start" && (!escape || candidate.overflowPx > escape.overflowPx)) escape = candidate;
    }
    if (!escape) return;
    pushLayoutFinding(findings, seen, {
      selector: selector(el),
      kind: "viewport-unreachable-content",
      axis: "horizontal",
      overflowPx: escape.overflowPx,
      viewportWidth,
      severity: "error"
    });
  }
  function auditRequiredControlBounds(el, viewportWidth, findings, seen, animationTargets, failedRoots) {
    if (!isRequiredControl(el) || isExcludedLayoutAuditElement(el)) return;
    if (isAnimationAssociatedWithElement(el, animationTargets)) return;
    const rect = rectOf(el);
    if (!isVisibleForLayoutAudit(el, rect)) return;
    let clipped = null;
    for (const boundary of clippingBoundariesFor(el)) {
      const escape = classifyMaterialRectEscape({ rect, boundary: boundary.box, axes: boundary.axes });
      if (escape && (!clipped || escape.overflowPx > clipped.escape.overflowPx)) clipped = { boundary, escape };
    }
    if (clipped && !failedRoots.some((root) => root === clipped.boundary.el || root.contains(clipped.boundary.el))) {
      failedRoots.push(clipped.boundary.el);
      pushLayoutFinding(findings, seen, {
        selector: selector(clipped.boundary.el),
        kind: "clipped-control",
        axis: clipped.escape.axis,
        overflowPx: clipped.escape.overflowPx,
        viewportWidth,
        severity: "error"
      });
    }
    const horizontal = hasIntentionalHorizontalScrollerAncestor(el) ? null : materiallyEscapesViewport(rect, viewportWidth, 4);
    if (horizontal?.side === "start") {
      pushLayoutFinding(findings, seen, {
        selector: selector(el),
        kind: "viewport-unreachable-control",
        axis: "horizontal",
        overflowPx: horizontal.overflowPx,
        viewportWidth,
        severity: "error"
      });
    }
    const style = styleOf(el);
    const fixedToViewport = style.position === "fixed" || style.position === "sticky";
    const lockedToViewport = rootVerticalScrollLocked() && !hasReachableVerticalScrollerAncestor(el);
    const scrollY = Number(window.scrollY || window.pageYOffset || 0);
    const verticalRect = fixedToViewport || lockedToViewport ? rect : {
      top: rect.top + scrollY,
      bottom: rect.bottom + scrollY,
      height: rect.height
    };
    const verticalBoundary = fixedToViewport || lockedToViewport ? { top: 0, bottom: window.innerHeight || 0 } : { top: 0, bottom: document.documentElement.scrollHeight };
    const vertical = classifyMaterialRectEscape({
      rect: verticalRect,
      boundary: verticalBoundary,
      axes: ["vertical"]
    });
    if (vertical) {
      pushLayoutFinding(findings, seen, {
        selector: selector(el),
        kind: "viewport-unreachable-control",
        axis: "vertical",
        overflowPx: vertical.overflowPx,
        viewportWidth,
        severity: "error"
      });
    }
  }
  function backgroundIsOpaque(el) {
    const style = styleOf(el);
    if (Number.parseFloat(style.opacity || "1") < 0.95) return false;
    const color = String(style.backgroundColor || "").trim().toLowerCase();
    if (!color || color === "transparent") return false;
    const rgba = color.match(/^rgba?\(([^)]+)\)$/);
    if (!rgba) return false;
    const parts = rgba[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 4) return true;
    const alpha = Number(parts[3]);
    return Number.isFinite(alpha) && alpha >= 0.95;
  }
  function effectiveOpacityTo(node, stopParent) {
    let opacity = 1;
    let current = node;
    while (current && current !== stopParent) {
      const value = Number.parseFloat(styleOf(current).opacity || "1");
      if (Number.isFinite(value)) opacity *= value;
      current = current.parentElement;
    }
    return opacity;
  }
  function opaqueSiblingBlocker(el, point, animationTargets) {
    const top = document.elementFromPoint(point.x, point.y);
    if (!(top instanceof Element) || top === el || el.contains(top) || top.contains(el) || isReviewSurfaceUi(top))
      return null;
    const targetAncestors = [];
    let targetNode = el;
    while (targetNode && targetNode !== document.body && targetNode !== document.documentElement) {
      targetAncestors.push(targetNode);
      targetNode = targetNode.parentElement;
    }
    let node = top;
    let foundOpaqueSurface = false;
    while (node && node !== document.body && node !== document.documentElement) {
      if (isAnimationAssociatedWithElement(node, animationTargets)) return null;
      if (backgroundIsOpaque(node)) foundOpaqueSurface = true;
      const siblingOf = targetAncestors.find((target) => target.parentElement === node.parentElement);
      if (siblingOf && foundOpaqueSurface && effectiveOpacityTo(top, node.parentElement) >= 0.95) return node;
      node = node.parentElement;
    }
    return null;
  }
  function fragmentSamplePoints(fragment) {
    const xs = [0.2, 0.5, 0.8];
    const ys = [0.2, 0.5, 0.8];
    return xs.flatMap(
      (xRatio) => ys.map((yRatio) => ({
        x: fragment.left + fragment.width * xRatio,
        y: fragment.top + fragment.height * yRatio
      }))
    );
  }
  function auditSevereTextOcclusion(elements, viewportWidth, findings, seen, animationTargets) {
    const candidates = elements.filter((el) => !isExcludedLayoutAuditElement(el)).filter((el) => {
      const text = auditedText(el);
      return text.length >= 8 || text.length > 0 && isRequiredControl(el);
    }).filter((el) => isSemanticTextBoundary(el) || !hasSemanticTextBoundaryAncestor(el)).filter((el) => isVisibleForLayoutAudit(el)).filter((el) => styleOf(el).position === "static").filter((el) => !isAnimationAssociatedWithElement(el, animationTargets)).slice(0, 200);
    const failedRoots = [];
    for (const el of candidates) {
      if (failedRoots.some((root) => root.contains(el))) continue;
      const blockers = /* @__PURE__ */ new Map();
      let totalSamples = 0;
      for (const fragment of textFragmentsForAudit(el)) {
        if (rectArea(fragment) < 16) continue;
        for (const point of fragmentSamplePoints(fragment)) {
          if (point.x < 0 || point.y < 0 || point.x > viewportWidth || point.y > window.innerHeight) continue;
          totalSamples += 1;
          const blocker = opaqueSiblingBlocker(el, point, animationTargets);
          if (blocker) blockers.set(blocker, (blockers.get(blocker) || 0) + 1);
        }
      }
      const occludedSamples = Math.max(0, ...blockers.values());
      if (!isNearTotalOcclusion({ occludedSamples, totalSamples })) continue;
      failedRoots.push(el);
      pushLayoutFinding(findings, seen, {
        selector: selector(el),
        kind: "overlapping-text",
        axis: "horizontal",
        overflowPx: 0,
        viewportWidth,
        severity: "error"
      });
    }
  }
  function auditLayout() {
    auditPass = { style: /* @__PURE__ */ new Map(), rect: /* @__PURE__ */ new Map() };
    try {
      return auditLayoutPass();
    } finally {
      auditPass = null;
    }
  }
  function auditLayoutPass() {
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const findings = [];
    const seen = /* @__PURE__ */ new Set();
    const elements = collectLayoutAuditElements();
    const animationTargets = activeAnimationTargets();
    const pageOverflowPx = document.documentElement.scrollWidth - viewportWidth;
    const escapedContent = elements.some((el) => elementHasMaterialViewportEscape(el, viewportWidth, animationTargets));
    if (isMaterialPageOverflow({ overflowPx: pageOverflowPx, viewportWidth, hasEscapedContent: escapedContent })) {
      pushLayoutFinding(findings, seen, {
        selector: "html",
        kind: "page-horizontal-overflow",
        axis: "horizontal",
        overflowPx: pageOverflowPx,
        viewportWidth,
        severity: "error"
      });
    }
    const failedClippingRoots = [];
    for (const el of elements) {
      auditRequiredControlBounds(el, viewportWidth, findings, seen, animationTargets, failedClippingRoots);
    }
    for (const el of elements) {
      auditUnreachableLeftText(el, viewportWidth, findings, seen, animationTargets);
    }
    for (const el of elements) {
      auditSevereTextOverflow(el, viewportWidth, findings, seen, animationTargets, failedClippingRoots);
    }
    auditSevereTextOcclusion(elements, viewportWidth, findings, seen, animationTargets);
    return findings;
  }
  function waitForDocumentFontsReady() {
    try {
      if (document.fonts?.ready) return document.fonts.ready.catch(() => {
      });
    } catch {
    }
    return Promise.resolve();
  }
  function waitForAnimationFrames(count) {
    return new Promise((resolve) => {
      function step(remaining) {
        if (remaining <= 0) {
          resolve();
          return;
        }
        const next = () => step(remaining - 1);
        if (window.requestAnimationFrame) {
          window.requestAnimationFrame(next);
        } else {
          window.setTimeout(next, 16);
        }
      }
      step(count);
    });
  }
  function waitForResizeObserverSettle() {
    return new Promise((resolve) => {
      let observer = null;
      let settleTimer = 0;
      let maxTimer = 0;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (settleTimer) window.clearTimeout(settleTimer);
        if (maxTimer) window.clearTimeout(maxTimer);
        if (observer) observer.disconnect();
        resolve();
      };
      const scheduleFinish = () => {
        if (settleTimer) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(finish, layoutAuditSettleMs);
      };
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(scheduleFinish);
        const observed = [document.documentElement, document.body, ...[...document.body?.querySelectorAll("*") || []]].filter(Boolean).slice(0, 800);
        for (const el of observed) observer.observe(el);
      }
      scheduleFinish();
      maxTimer = window.setTimeout(finish, layoutAuditMaxWaitMs);
    });
  }
  function waitForDomHydrationQuiescence() {
    return new Promise((resolve) => {
      if (typeof MutationObserver === "undefined" || !document.documentElement) {
        resolve(false);
        return;
      }
      let observer = null;
      let settleTimer = 0;
      let maxTimer = 0;
      let done = false;
      const finish = (quiescent) => {
        if (done) return;
        done = true;
        if (settleTimer) window.clearTimeout(settleTimer);
        if (maxTimer) window.clearTimeout(maxTimer);
        observer?.disconnect();
        resolve(quiescent);
      };
      const scheduleFinish = () => {
        if (settleTimer) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => finish(true), layoutAuditSettleMs);
      };
      observer = new MutationObserver(scheduleFinish);
      observer.observe(document.documentElement, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true
      });
      scheduleFinish();
      maxTimer = window.setTimeout(() => finish(false), layoutAuditMaxWaitMs);
    });
  }
  function animationTarget(animation) {
    const target = (
      /** @type {any} */
      animation.effect?.target
    );
    if (target instanceof Element) return target;
    return target?.element instanceof Element ? target.element : null;
  }
  function activeDocumentAnimations() {
    if (typeof document.getAnimations !== "function") return [];
    return document.getAnimations().filter((animation) => ["running", "pending"].includes(String(animation.playState))).filter((animation) => !isReviewSurfaceUi(animationTarget(animation)));
  }
  function activeAnimationTargets() {
    return activeDocumentAnimations().map(animationTarget).filter(Boolean);
  }
  function isAnimationAssociatedWithElement(el, targets) {
    return targets.some((target) => target === el || target.contains(el) || el.contains(target));
  }
  async function waitForFiniteAnimationsSettle() {
    const finite = activeDocumentAnimations().filter((animation) => {
      const endTime = Number(animation.effect?.getComputedTiming?.().endTime);
      return Number.isFinite(endTime);
    });
    if (finite.length === 0) return true;
    let settled = false;
    await Promise.race([
      Promise.all(finite.map((animation) => animation.finished.catch(() => {
      }))).then(() => {
        settled = true;
      }),
      new Promise((resolve) => window.setTimeout(resolve, layoutAuditAnimationMaxWaitMs))
    ]);
    if (!settled) {
      for (const animation of finite) animation.finished.then(scheduleLayoutAudit, scheduleLayoutAudit);
    }
    return settled;
  }
  function publishLayoutAudit(findings, complete, targetPresenceComplete = false) {
    const severe = findings.filter((finding) => finding?.severity === "error");
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const signature = JSON.stringify({ complete, targetPresenceComplete, viewportWidth, severe });
    if (signature === lastLayoutAuditSignature) return;
    lastLayoutAuditSignature = signature;
    postArtifactMessage("review-surface:layoutDiagnostics", {
      complete,
      artifact_revision: artifactRevision,
      artifact_pass_sequence: ++layoutAuditPassSequence,
      target_presence_complete: targetPresenceComplete === true,
      viewport_width: viewportWidth,
      findings: severe
    });
  }
  async function runLayoutAudit(runId) {
    await waitForDocumentFontsReady();
    await waitForResizeObserverSettle();
    const animationsSettled = await waitForFiniteAnimationsSettle();
    await waitForAnimationFrames(2);
    if (runId !== layoutAuditRun) return;
    const first = auditLayout();
    await new Promise((resolve) => window.setTimeout(resolve, layoutAuditStableSampleMs));
    await waitForAnimationFrames(2);
    if (runId !== layoutAuditRun) return;
    const second = auditLayout();
    const domHydrationQuiescent = await waitForDomHydrationQuiescence();
    if (runId !== layoutAuditRun) return;
    const final = domHydrationQuiescent && second.length > 0 ? auditLayout() : second;
    const targetPresenceComplete = document.readyState === "complete" && domHydrationQuiescent;
    publishLayoutAudit(
      findStableLayoutFindings(domHydrationQuiescent ? second : first, final),
      animationsSettled && targetPresenceComplete,
      targetPresenceComplete
    );
  }
  function scheduleLayoutAudit() {
    if (layoutAuditTimer) window.clearTimeout(layoutAuditTimer);
    const runId = ++layoutAuditRun;
    layoutAuditTimer = window.setTimeout(() => {
      runLayoutAudit(runId).catch(() => {
        if (runId === layoutAuditRun) publishLayoutAudit([], false);
      });
    }, 50);
  }
  const readyToShowMaxWaitMs = 3e3;
  function waitForDocumentLoad() {
    if (document.readyState === "complete") return Promise.resolve();
    return new Promise((resolve) => window.addEventListener("load", () => resolve(), { once: true }));
  }
  function diagramsDrawn() {
    return [...document.querySelectorAll(".mermaid")].every((el) => el.querySelector("svg"));
  }
  function waitForDiagrams(gaveUp) {
    return new Promise((resolve) => {
      const check = () => gaveUp() || diagramsDrawn() ? resolve() : window.setTimeout(check, 30);
      check();
    });
  }
  async function announceReadyToShow() {
    let timedOut = false;
    await Promise.race([
      Promise.all([waitForDocumentLoad(), waitForDocumentFontsReady()]).then(() => waitForDiagrams(() => timedOut)),
      new Promise(
        (resolve) => window.setTimeout(() => {
          timedOut = true;
          resolve();
        }, readyToShowMaxWaitMs)
      )
    ]);
    await waitForAnimationFrames(2);
    postArtifactMessage("review-surface:readyToShow", { artifact_revision: artifactRevision });
  }
  function startLayoutAudit() {
    announceReadyToShow().catch(() => {
    });
    scheduleLayoutAudit();
    window.addEventListener("load", scheduleLayoutAudit, { once: true });
    window.addEventListener("resize", scheduleLayoutAudit, { passive: true });
    window.addEventListener("animationend", scheduleLayoutAudit, { passive: true });
    window.addEventListener("transitionend", scheduleLayoutAudit, { passive: true });
  }
  function reportLocalAssetFailure(event) {
    const el = event.target;
    if (!(el instanceof Element) || isReviewSurfaceUi(el)) return;
    const tag = String(el.tagName || "").toLowerCase();
    if (!["img", "script", "link", "source", "video", "audio", "iframe"].includes(tag)) return;
    const raw = String(el.getAttribute("src") || el.getAttribute("href") || "");
    if (!raw) return;
    let resolved;
    try {
      resolved = new URL(raw, document.baseURI);
    } catch {
      return;
    }
    if (resolved.origin !== window.location.origin) return;
    postArtifactMessage("review-surface:artifactAssetFailure", {
      detail: "<" + tag + "> could not load " + resolved.pathname
    });
  }
  window.addEventListener("error", reportLocalAssetFailure, true);
  let activeCardContext = null;
  let hostVisibleTop = null;
  let hostVisibleBottom = null;
  let repositionActiveCard = null;
  let activeCardBox = null;
  let reviewStateTimer = 0;
  let draftRestoreTimer = 0;
  const REVIEW_DRAFT_ANCHOR_SETTLE_MS = 1500;
  function cancelPendingDraftRestore() {
    if (!draftRestoreTimer) return;
    window.clearTimeout(draftRestoreTimer);
    draftRestoreTimer = 0;
  }
  function safeQuerySelector(selector2) {
    try {
      return document.querySelector(String(selector2 || ""));
    } catch {
      return null;
    }
  }
  function reviewSurfaceQuestionControls() {
    const entries = [];
    for (const scope of document.querySelectorAll("[data-review-surface-question]")) {
      const question = String(scope.getAttribute("data-review-surface-question") || "");
      const controls = [...scope.querySelectorAll("input,select,textarea")];
      controls.forEach((el, index) => {
        const control = (
          /** @type {any} */
          el
        );
        const type = String(control.getAttribute("type") || control.type || "text").toLowerCase();
        if (["button", "submit", "reset", "file", "image", "password"].includes(type)) return;
        if (entries.length >= 200) return;
        entries.push({
          el: control,
          key: [
            question,
            String(control.getAttribute("name") || control.id || ""),
            type,
            String(control.getAttribute("value") || "")
          ].join("|").slice(0, 300),
          index,
          question,
          type
        });
      });
    }
    return entries;
  }
  function collectReviewState() {
    const card = shadow ? shadow.querySelector(".review-surface-annotation-card") : null;
    const textarea = card ? card.querySelector("textarea") : null;
    const text = textarea ? String(textarea.value || "") : "";
    return {
      // A text-range card is anchored to a live Range, which a reload invalidates - restoring it
      // could point the annotation at different text, so only element cards come back.
      card: activeCardContext && !activeReport && activeCardContext.tag !== "text" && text.trim() ? { selector: String(activeCardContext.selector || ""), text: text.slice(0, 4e3) } : null,
      fields: reviewSurfaceQuestionControls().map((entry) => ({
        key: entry.key,
        index: entry.index,
        question: entry.question,
        type: entry.type,
        value: String(entry.el.value === void 0 || entry.el.value === null ? "" : entry.el.value).slice(0, 2e3),
        checked: entry.type === "checkbox" || entry.type === "radio" ? Boolean(entry.el.checked) : null
      }))
    };
  }
  function scheduleReviewStateReport() {
    if (reviewStateTimer) window.clearTimeout(reviewStateTimer);
    reviewStateTimer = window.setTimeout(() => {
      reviewStateTimer = 0;
      postArtifactMessage("review-surface:reviewState", { state: collectReviewState() });
    }, 120);
  }
  function restoreReviewState(state) {
    if (!state || typeof state !== "object") return;
    const fields = Array.isArray(state.fields) ? state.fields : [];
    if (fields.length) {
      const entries = reviewSurfaceQuestionControls();
      for (const field of fields) {
        const match = entries.find((entry) => entry.key === field.key) || entries.find((entry) => entry.question === field.question && entry.index === field.index);
        if (!match) continue;
        if (field.checked === null) match.el.value = String(field.value ?? "");
        else match.el.checked = Boolean(field.checked);
      }
    }
    const card = state.card;
    if (!card || !card.selector || !String(card.text || "").trim()) return;
    const target = safeQuerySelector(card.selector);
    if (!target) {
      cancelPendingDraftRestore();
      draftRestoreTimer = window.setTimeout(() => {
        draftRestoreTimer = 0;
        if (activeCardContext) return;
        const late = safeQuerySelector(card.selector);
        if (late) {
          showAnnotationCard(late, { restoreText: String(card.text) });
          return;
        }
        postArtifactMessage("review-surface:reviewDraftUnrestorable", { selector: String(card.selector) });
      }, REVIEW_DRAFT_ANCHOR_SETTLE_MS);
      return;
    }
    showAnnotationCard(target, { restoreText: String(card.text) });
  }
  document.addEventListener("change", (event) => {
    const el = event.target;
    if (el instanceof Element && el.closest("[data-review-surface-question]")) scheduleReviewStateReport();
  });
  document.addEventListener("input", (event) => {
    const el = event.target;
    if (el instanceof Element && el.closest("[data-review-surface-question]")) scheduleReviewStateReport();
  });
  function ensureShadow() {
    if (shadow) return shadow;
    const host = document.createElement("div");
    host.className = "review-surface-annotation-root";
    host.setAttribute("data-review-surface-ui", "annotation-root");
    document.documentElement.appendChild(host);
    shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `:host{all:initial;position:fixed;z-index:2147483647;left:0;top:0;color-scheme:dark;--ink-900:#0f1115;--ink-800:#11141a;--ink-700:#171a21;--ink-600:#1c212b;--steel-700:#2a2f3a;--steel-600:#303745;--steel-500:#3c4557;--steel-400:#8c96aa;--steel-300:#aeb6c6;--steel-200:#b9c0cf;--steel-100:#d8deea;--cream-50:#fffbf3;--cream-100:#f7f3ea;--cream-200:#e8e1cf;--brass-500:#f4c95d;--brass-400:#ffd877;--brass-ink:#17130a;--bg:var(--ink-900);--bg-panel:var(--ink-800);--bg-elevated:var(--ink-600);--fg:var(--cream-100);--fg-faint:var(--steel-300);--border:var(--steel-600);--accent:#f4c95d;--accent-hover:#ffd877;--font-sans:Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--font-mono:"Geist Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--radius-md:10px;--radius-xl:14px;--shadow-floating:0 20px 70px rgba(0,0,0,.35);font-family:var(--font-sans)}*{box-sizing:border-box}:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.review-surface-text-highlight{position:fixed;pointer-events:none;background:color-mix(in srgb,var(--accent) 28%,transparent);border-radius:2px;box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 45%,transparent)}.review-surface-annotation-card{position:fixed;display:flex;flex-direction:column;width:min(320px,calc(100vw - 24px));padding:12px;border-radius:var(--radius-xl);background:var(--bg-panel);color:var(--fg);border:1px solid var(--accent);box-shadow:var(--shadow-floating);font:14px/1.4 var(--font-sans)}.review-surface-annotation-card>*,.review-surface-card-fields>*{flex:0 0 auto}.review-surface-heading{font-weight:700;margin-bottom:6px;cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none}.review-surface-annotation-card.is-dragging,.review-surface-annotation-card.is-dragging .review-surface-heading{cursor:grabbing}.review-surface-card-fields{flex:0 1 auto;min-height:0;display:flex;flex-direction:column;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;margin:-4px;padding:4px}.review-surface-report-body,.review-surface-report-done{flex:0 1 auto;min-height:0;display:flex;flex-direction:column}.review-surface-report-notice{min-height:0;overflow-y:auto}.review-surface-annotation-card textarea{width:100%;height:86px;min-height:44px;max-height:min(40vh,260px);resize:vertical;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--fg) 28%,transparent) transparent;border-radius:var(--radius-md);border:1px solid var(--border);background:var(--bg);color:var(--fg);padding:9px;font:inherit;font-family:var(--font-sans)}.review-surface-card-fields textarea{flex:0 1000 auto}.review-surface-annotation-card textarea::-webkit-scrollbar{width:6px}.review-surface-annotation-card textarea::-webkit-scrollbar-thumb{border-radius:3px;background:color-mix(in srgb,var(--fg) 28%,transparent)}.review-surface-annotation-card textarea::placeholder{color:var(--fg-faint)}.review-surface-annotation-card .review-surface-hint{margin-top:8px;font-size:11px;color:var(--fg-faint)}.review-surface-annotation-card .review-surface-hint-alert{color:var(--danger-fg,#ff9d7a);font-weight:700}.review-surface-annotation-card .review-surface-row{display:flex;gap:8px;justify-content:flex-end;margin-top:8px}.review-surface-annotation-card button{border:0;border-radius:var(--radius-md);padding:8px 10px;font-family:var(--font-sans);font-size:13px;font-weight:700;cursor:pointer}.review-surface-annotation-card button:active{opacity:.85}.review-surface-annotation-card .review-surface-send{background:var(--accent);color:var(--brass-ink)}.review-surface-annotation-card .review-surface-send:hover{background:var(--accent-hover)}.review-surface-annotation-card .review-surface-cancel{background:var(--steel-700);color:var(--fg)}.review-surface-annotation-card .review-surface-action{background:var(--steel-700);color:var(--accent)}.review-surface-annotation-card .review-surface-action:hover{background:var(--steel-600)}.review-surface-annotation-card.is-dropping{outline:2px dashed var(--accent);outline-offset:3px}.review-surface-attachments{display:flex;flex-direction:column;gap:6px;margin-top:8px;max-height:176px;overflow-y:auto}.review-surface-card-fields .review-surface-attachments{flex:0 1 auto;min-height:26px}.review-surface-attachments[hidden]{display:none}.review-surface-attachment-chip{display:flex;align-items:center;gap:8px;padding:2px 0;font-size:12px}.review-surface-attachment-thumb{width:22px;height:22px;border-radius:5px;object-fit:cover;flex:0 0 auto}.review-surface-attachment-file{width:16px;height:16px;margin-left:-2px;display:grid;place-items:center;color:var(--fg-faint)}.review-surface-attachment-body{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1 1 auto}.review-surface-attachment-name{font-size:12px;font-weight:400;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.review-surface-attachment-status{font-size:11px;color:var(--fg-faint)}.review-surface-attachment-status-error{color:var(--danger-fg,#ff9d7a)}.review-surface-attachment-retry{flex:0 0 auto;padding:4px 8px;font-size:11px;font-weight:700;border-radius:8px;background:var(--steel-700);color:var(--fg);cursor:pointer;border:0}.review-surface-attachment-remove{flex:0 0 auto;margin-left:auto;display:flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0!important;background:transparent!important;color:var(--fg-faint);cursor:pointer;border:0}.review-surface-attachment-remove:hover{color:var(--fg)}.review-surface-attach-row{margin-top:8px}.review-surface-attachments[hidden]+.review-surface-attach-row{margin-top:14px}.review-surface-attach{display:inline-flex;align-items:center;gap:6px;padding:6px 9px!important;background:var(--steel-700)!important;color:var(--fg)!important;font-size:12px!important}.review-surface-attach:hover{background:var(--steel-600)!important}.review-surface-reveal-marker{position:fixed;pointer-events:none;border:1px solid var(--accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--accent) 35%,transparent);opacity:0;animation:review-surface-reveal-light 1.5s ease-out forwards}@keyframes review-surface-reveal-light{0%{opacity:0}12%{opacity:1}38%{opacity:1}100%{opacity:0}}@media (prefers-reduced-motion:reduce){.review-surface-reveal-marker{animation:review-surface-reveal-still 1.5s steps(1,end) forwards}@keyframes review-surface-reveal-still{0%{opacity:1}100%{opacity:0}}}.review-surface-image-expand{position:fixed;width:32px;height:32px;display:flex;align-items:center;justify-content:center;padding:0;border:1px solid var(--border);border-radius:var(--radius-md);background:color-mix(in srgb,var(--bg-panel) 88%,transparent);color:var(--fg);cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.35)}.review-surface-image-expand:hover{color:var(--accent);border-color:var(--accent)}.review-surface-image-expand[hidden],.review-surface-lightbox[hidden]{display:none}.review-surface-lightbox{position:fixed;left:0;top:0;width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;padding:2vmin;background:rgba(0,0,0,.86);cursor:zoom-out;overscroll-behavior:contain;touch-action:pinch-zoom}.review-surface-lightbox img{width:100%;height:100%;object-fit:contain;border-radius:4px;box-shadow:var(--shadow-floating)}.review-surface-annotation-card.is-nudged{animation:review-surface-nudge .32s ease-out}@keyframes review-surface-nudge{0%,100%{transform:translateX(0)}25%{transform:translateX(-5px)}75%{transform:translateX(5px)}}.review-surface-note-marker{position:absolute;width:14px;height:14px;padding:0;display:flex;align-items:center;justify-content:center;border:0;background:transparent;color:var(--accent);cursor:pointer;filter:drop-shadow(0 1px 2px rgba(0,0,0,.6));opacity:.9}.review-surface-note-marker:hover,.review-surface-note-marker[aria-expanded=true],.review-surface-note-marker.is-active{opacity:1;transform:scale(1.15)}.review-surface-note-preview{position:fixed;width:min(300px,calc(100vw - 24px));max-height:min(320px,calc(100vh - 24px));overflow:auto;padding:8px;border-radius:var(--radius-md);background:var(--bg-panel);color:var(--fg);border:1px solid var(--accent);box-shadow:var(--shadow-floating);font:13px/1.4 var(--font-sans)}.review-surface-note-preview[hidden],.review-surface-note-marker[hidden]{display:none}.review-surface-note-row{display:block;padding:4px 2px}.review-surface-note-row+.review-surface-note-row{border-top:1px solid var(--border)}.review-surface-note-text{white-space:pre-wrap;overflow-wrap:anywhere}.review-surface-note-row{position:relative;padding-right:22px;cursor:pointer;border-radius:6px}.review-surface-note-row:hover{background:color-mix(in srgb,var(--fg) 6%,transparent)}.review-surface-note-row .review-surface-note-edit{position:absolute;top:3px;right:0;width:20px;height:20px;display:grid;place-items:center;border:0;border-radius:5px;padding:0;background:transparent;color:var(--fg-faint);cursor:pointer}.review-surface-note-row .review-surface-note-edit:hover,.review-surface-note-row .review-surface-note-edit:focus-visible{color:var(--accent)}.review-surface-report-card{--accent:var(--report);--accent-hover:var(--report);border-color:var(--report);overflow:hidden}.review-surface-report-card :focus-visible{outline:2px solid var(--report);outline-offset:2px}.review-surface-report-card textarea:focus{outline:none;border-color:color-mix(in srgb,var(--report) 60%,var(--border))}.review-surface-report-heading{display:flex;align-items:center;gap:7px;min-width:0}.review-surface-report-icon{display:flex;flex:0 0 auto;color:var(--report)}.review-surface-report-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.review-surface-report-question{margin-top:10px;font-size:10px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--fg-faint)}.review-surface-report-choices{display:inline-flex;align-self:flex-start;max-width:100%;margin-top:5px;border:1px solid var(--border);border-radius:8px;overflow:hidden}.review-surface-annotation-card .review-surface-report-choice{flex:0 1 auto;min-width:0;margin:0;padding:5px 12px;border:0;border-radius:0;background:transparent;color:var(--fg);font-size:12.5px;font-weight:400;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.review-surface-annotation-card .review-surface-report-choice+.review-surface-report-choice{border-left:1px solid var(--border)}.review-surface-annotation-card .review-surface-report-choice:hover{background:color-mix(in srgb,var(--fg) 6%,transparent)}.review-surface-annotation-card .review-surface-report-choice[aria-checked=true]{background:color-mix(in srgb,var(--report) 14%,transparent);color:var(--report);font-weight:600}.review-surface-annotation-card .review-surface-report-choice:focus-visible{outline:2px solid var(--report);outline-offset:-2px}.review-surface-report-says{margin-top:4px;font-size:11px;color:var(--fg-faint)}.review-surface-report-says[hidden]{display:none}.review-surface-report-picture{display:flex;align-items:center;gap:7px;margin-top:9px;font-size:12px;cursor:pointer}.review-surface-report-picture input{margin:0;accent-color:var(--report)}.review-surface-report-foot,.review-surface-report-row{display:flex;align-items:center;gap:8px;margin-top:10px}.review-surface-report-foot{flex-wrap:wrap;row-gap:6px}.review-surface-report-row{justify-content:flex-end}.review-surface-report-hint{flex:1 1 auto;min-width:0;font-size:11px;color:var(--fg-faint)}.review-surface-annotation-card .review-surface-report-foot .review-surface-report-plain{margin-left:auto}.review-surface-report-hint.is-error{color:var(--danger-fg,#ff9d7a);font-weight:700}.review-surface-annotation-card .review-surface-report-send,.review-surface-annotation-card .review-surface-report-main,.review-surface-annotation-card .review-surface-report-plain{flex:0 0 auto;display:inline-block;margin:0;border-radius:8px;padding:6px 12px;font-family:var(--font-sans);font-size:13px;line-height:1.4;text-decoration:none;cursor:pointer}.review-surface-annotation-card .review-surface-report-send,.review-surface-annotation-card .review-surface-report-main{padding:6px 14px;font-weight:600;border:1px solid var(--report);background:color-mix(in srgb,var(--report) 14%,transparent);color:var(--report)}.review-surface-annotation-card .review-surface-report-send:hover:not(:disabled),.review-surface-annotation-card .review-surface-report-main:hover{background:color-mix(in srgb,var(--report) 22%,transparent)}.review-surface-annotation-card .review-surface-report-send:disabled{opacity:.45;cursor:not-allowed}.review-surface-annotation-card .review-surface-report-plain{font-weight:400;border:1px solid var(--border);background:transparent;color:var(--fg)}.review-surface-annotation-card .review-surface-report-plain:hover{border-color:var(--fg-faint)}.review-surface-report-notice{margin-top:2px;font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}.review-surface-report-countdown{position:absolute;left:0;right:0;bottom:0;height:3px;background:var(--report);transform-origin:left center;animation:review-surface-report-countdown var(--report-countdown,8s) linear forwards;transition:translate .18s ease}.review-surface-report-countdown.is-held{animation-play-state:paused;translate:0 100%}@media (prefers-reduced-motion:reduce){.review-surface-report-countdown{transition:none}.review-surface-report-countdown.is-held{translate:none}}@keyframes review-surface-report-countdown{from{transform:scaleX(1)}to{transform:scaleX(0)}}`;
    style.textContent += String(options.hostThemeCss || "");
    shadow.appendChild(style);
    return shadow;
  }
  function visibleFrameBottom() {
    let bottom = window.innerHeight;
    const viewport = window.visualViewport;
    if (viewport && viewport.height > 0) bottom = Math.min(bottom, viewport.offsetTop + viewport.height);
    if (typeof hostVisibleBottom === "number" && hostVisibleBottom > 0) bottom = Math.min(bottom, hostVisibleBottom);
    return bottom;
  }
  function visibleFrameTop() {
    let top = window.visualViewport ? Math.max(0, window.visualViewport.offsetTop || 0) : 0;
    if (typeof hostVisibleTop === "number") top = Math.max(top, hostVisibleTop);
    return top < visibleFrameBottom() ? top : 0;
  }
  window.addEventListener("resize", () => repositionActiveCard?.());
  if (window.visualViewport && typeof window.visualViewport.addEventListener === "function") {
    window.visualViewport.addEventListener("resize", () => repositionActiveCard?.());
    window.visualViewport.addEventListener("scroll", () => repositionActiveCard?.());
  }
  let activeCardTextarea = null;
  let activeReport = null;
  function activeCardIsEmpty() {
    if (activeReport?.answered) return true;
    if (!activeCardTextarea) return false;
    return !activeCardTextarea.value.trim() && !(activeAttachments?.hasReady?.() || activeAttachments?.hasPending?.());
  }
  function activeCardHasWork() {
    return Boolean(activeCardTextarea) && !activeCardIsEmpty();
  }
  function nudgeActiveCard() {
    const card = activeCardTextarea?.closest?.(".review-surface-annotation-card");
    if (card) {
      card.classList.remove("is-nudged");
      void card.offsetWidth;
      card.classList.add("is-nudged");
    }
    activeCardTextarea?.focus?.();
  }
  let cardFieldFocused = false;
  function postComposing(open3) {
    if (!open3) cardFieldFocused = false;
    postArtifactMessage("review-surface:composing", { open: open3, typing: open3 && cardFieldFocused });
  }
  function closeCard() {
    if (activeCardTextarea || activeReport) postComposing(false);
    clearTimeout(activeReport?.timer);
    activeCardTextarea = null;
    activeReport = null;
    activeCardContext = null;
    repositionActiveCard = null;
    activeCardBox = null;
    if (activeAttachments) {
      activeAttachments.destroy();
      activeAttachments = null;
    }
    if (shadow) {
      for (const el of [...shadow.querySelectorAll(".review-surface-annotation-card")]) el.remove();
    }
    clearHighlight(hovered);
    clearHighlight(selected);
    hovered = null;
    clearTextHighlight();
    selected = null;
    scheduleReviewStateReport();
  }
  function cardPositioner(card, rect, clickPoint) {
    const point = clickPoint && Number.isFinite(clickPoint.x) ? clickPoint : null;
    let focusedHere = false;
    const isOpenBox = () => Boolean(activeCardTextarea) && (typeof card.contains !== "function" || card.contains(activeCardTextarea));
    card.addEventListener("focusin", (event) => {
      if (
        /** @type {any} */
        event.target?.tagName !== "TEXTAREA"
      ) return;
      focusedHere = true;
      if (cardFieldFocused || !isOpenBox()) return;
      cardFieldFocused = true;
      postComposing(true);
    });
    card.addEventListener("focusout", (event) => {
      if (
        /** @type {any} */
        event.target?.tagName !== "TEXTAREA" || !focusedHere
      ) return;
      focusedHere = false;
      if (!isOpenBox()) return;
      cardFieldFocused = false;
      postComposing(true);
    });
    let draggedTo = null;
    const DRAGGED_EDGE = 4;
    wireCardDrag();
    let placed = null;
    return positionCard;
    function wireCardDrag() {
      const heading = card.querySelector(".review-surface-heading");
      if (!heading) return;
      const onHeading = (el) => Boolean(el) && (el === heading || typeof heading.contains === "function" && heading.contains(el)) && !(typeof el.closest === "function" && el.closest("button,textarea,input,select,a"));
      let drag = null;
      card.addEventListener("mousedown", (event) => {
        if (onHeading(event.target)) event.preventDefault();
      });
      card.addEventListener("pointerdown", (event) => {
        if (drag || event.button !== void 0 && event.button !== 0 || !onHeading(event.target)) return;
        event.preventDefault();
        drag = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          left: parseFloat(card.style.left) || 0,
          top: parseFloat(card.style.top) || 0
        };
        if (typeof card.setPointerCapture === "function") {
          try {
            card.setPointerCapture(event.pointerId);
          } catch {
          }
        }
        card.classList.add("is-dragging");
      });
      card.addEventListener("pointermove", (event) => {
        if (!drag || event.pointerId !== drag.id) return;
        if (event.pointerType === "mouse" && event.buttons === 0) {
          endDrag(event);
          return;
        }
        event.preventDefault();
        draggedTo = { left: drag.left + event.clientX - drag.x, top: drag.top + event.clientY - drag.y, below: null };
        positionCard();
        draggedTo.below = visibleFrameBottom() - (parseFloat(card.style.top) || 0) - card.offsetHeight;
      });
      const endDrag = (event) => {
        if (!drag || event.pointerId !== drag.id) return;
        drag = null;
        card.classList.remove("is-dragging");
        if (typeof card.releasePointerCapture === "function") {
          try {
            card.releasePointerCapture(event.pointerId);
          } catch {
          }
        }
      };
      card.addEventListener("pointerup", endDrag);
      card.addEventListener("pointercancel", endDrag);
      card.addEventListener("lostpointercapture", endDrag);
    }
    function positionCard(how = {}) {
      const gap = 12;
      const viewBottom = visibleFrameBottom();
      const viewTop = visibleFrameTop();
      const viewWidth = window.innerWidth;
      const bottomMargin = viewWidth < 640 ? 30 : 12;
      card.style.maxHeight = Math.max(120, viewBottom - viewTop - 12 - bottomMargin) + "px";
      const width = card.offsetWidth;
      const height = card.offsetHeight;
      const clampLeft = (x) => Math.min(Math.max(12, x), viewWidth - width - 12);
      const clampTop = (y, below = bottomMargin) => Math.max(viewTop + 12, Math.min(y, viewBottom - height - below));
      const at = point || { x: rect.left + rect.width / 2, y: rect.top + Math.min(rect.height, 40) / 2 };
      const byClick = () => {
        const under = at.y + gap;
        return under + height <= viewBottom - bottomMargin ? clampTop(under) : clampTop(at.y - gap - height);
      };
      const tallerThanShows = rect.height >= viewBottom - viewTop;
      let left;
      let top;
      if (draggedTo) {
        left = clampLeft(draggedTo.left);
        const below = draggedTo.below === null ? DRAGGED_EDGE : Math.min(bottomMargin, draggedTo.below);
        top = clampTop(draggedTo.top, Math.max(DRAGGED_EDGE, below));
      } else if (viewWidth < 640) {
        left = clampLeft(rect.left);
        top = tallerThanShows ? byClick() : clampTop(rect.bottom + 8);
      } else {
        const fitsRight = rect.right + gap + width <= viewWidth - 12;
        const fitsLeft = rect.left - gap - width >= 12;
        const preferRight = at.x >= rect.left + rect.width / 2;
        const sideTop = clampTop(Math.max(rect.top, at.y - 24));
        const fitsBelow = rect.bottom + gap + height <= viewBottom - 12;
        const fitsAbove = rect.top - gap - height >= viewTop + 12;
        const preferBelow = at.y >= rect.top + rect.height / 2;
        const nearLeft = clampLeft(at.x - 40);
        if (preferRight ? fitsRight : fitsLeft) {
          left = preferRight ? rect.right + gap : rect.left - gap - width;
          top = sideTop;
        } else if (preferRight ? fitsLeft : fitsRight) {
          left = preferRight ? rect.left - gap - width : rect.right + gap;
          top = sideTop;
        } else if (tallerThanShows) {
          left = nearLeft;
          top = byClick();
        } else if (preferBelow ? fitsBelow : fitsAbove) {
          left = nearLeft;
          top = preferBelow ? rect.bottom + gap : rect.top - gap - height;
        } else if (preferBelow ? fitsAbove : fitsBelow) {
          left = nearLeft;
          top = preferBelow ? rect.top - gap - height : rect.bottom + gap;
        } else {
          left = nearLeft;
          top = viewBottom - rect.bottom >= rect.top - viewTop ? clampTop(rect.bottom + gap) : clampTop(rect.top - gap - height);
        }
      }
      if (how.keep && placed && !draggedTo) {
        left = placed.left;
        top = clampTop(placed.growsUp ? placed.top + placed.height - height : placed.top);
      } else if (!draggedTo && viewWidth >= 640) {
        const clear = clearOfBoxes({ left, top }, width, height, chromeBoxes, {
          left: 12,
          top: viewTop + 12,
          right: viewWidth - 12,
          bottom: viewBottom - bottomMargin
        });
        left = clear.left;
        top = clear.top;
      }
      card.style.left = left + "px";
      card.style.top = top + "px";
      placed = { left, top, height, growsUp: placed && how.keep ? placed.growsUp : top + height <= rect.top + 1 };
      replaceOpenNotePreview();
    }
  }
  function sectionRectOf(el) {
    const pageWidth = document.documentElement.clientWidth || window.innerWidth;
    for (let node = el.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      const r = node.getBoundingClientRect();
      if (r.width >= pageWidth * 0.9) break;
      const cs = window.getComputedStyle(node);
      const boxed = /^(SECTION|ARTICLE|ASIDE|FIGURE|TABLE|DETAILS)$/.test(node.tagName) || parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderLeftWidth) > 0 || cs.backgroundColor && !/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor);
      if (boxed) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    }
    return null;
  }
  let chromeBoxes = [];
  function setChromeBoxes(list) {
    chromeBoxes = (Array.isArray(list) ? list : []).map((b) => ({ left: Number(b?.left), top: Number(b?.top), right: Number(b?.right), bottom: Number(b?.bottom) })).filter((b) => [b.left, b.top, b.right, b.bottom].every(Number.isFinite) && b.right > b.left && b.bottom > b.top).slice(0, 16);
    repositionActiveCard?.();
    replaceOpenNotePreview();
    replaceOpenThreadPreview();
  }
  function annotationTargetName(c) {
    if (c.tag === "text") return "text";
    const isTableCell = c.target?.type === "table-cell";
    const isCellItself = isTableCell && (c.tag === "td" || c.tag === "th");
    const tableLabel = isTableCell ? [c.target?.rowLabel, c.target?.columnLabel].filter(Boolean).join(" \u2192 ") : "";
    if (tableLabel) return isCellItself ? "cell: " + tableLabel : "<" + c.tag + "> in " + tableLabel;
    if (c.tag === "mermaid-node") {
      const nodeLabel = c.target?.label || c.text || "";
      return "node" + (nodeLabel ? ": " + nodeLabel : "");
    }
    return "<" + c.tag + ">";
  }
  function isTouchScreen() {
    return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)")?.matches === true;
  }
  function fitCardTextarea(textarea) {
    textarea.style.height = "0px";
    textarea.style.height = Math.max(86, textarea.scrollHeight + 2) + "px";
  }
  function showAnnotationCard(target, options2 = {}) {
    cancelPendingDraftRestore();
    const root = ensureShadow();
    closeCard();
    const c = options2.context || context(target, { table: true });
    activeCardContext = c;
    let anchor = target;
    if (options2.range) {
      highlightTextRange(options2.range);
    } else {
      anchor = annotationTargetEl(target);
      selected = anchor;
      highlightElement(selected);
    }
    const rect = options2.range ? options2.range.getBoundingClientRect() : anchor.getBoundingClientRect();
    const card = document.createElement("div");
    card.className = "review-surface-annotation-card";
    const isCellItself = c.target?.type === "table-cell" && (c.tag === "td" || c.tag === "th");
    const heading = "Annotate " + escapeAnnotationText(annotationTargetName(c));
    const placeholder = c.tag === "text" ? "Tell the agent what to do about this text..." : isCellItself ? "Tell the agent what to do about this table cell..." : c.tag === "mermaid-node" ? "Tell the agent what to do about this diagram node..." : "Tell the agent what to do about this " + elementNoun(c.tag) + "...";
    const sendNowHint = /Mac|iP(hone|ad|od)/.test(navigator.platform) ? "\u2318" : "Ctrl";
    const touch = isTouchScreen();
    card.innerHTML = '<div class="review-surface-heading">' + heading + '</div><div class="review-surface-card-fields"><textarea placeholder="' + placeholder + '"></textarea><div class="review-surface-attachments" data-attachments hidden></div><div class="review-surface-attach-row"><button class="review-surface-attach" type="button"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/></svg><span>Attach files</span></button><input class="review-surface-attach-input" type="file" multiple hidden></div></div><div class="review-surface-hint"></div><div class="review-surface-row"><button class="review-surface-cancel" type="button">Cancel</button>' + annotationActions.map(
      (action, index) => '<button class="review-surface-action" type="button" data-action-index="' + index + '"' + (action.title ? ' title="' + escapeAnnotationText(action.title) + '"' : "") + ">" + escapeAnnotationText(action.label) + "</button>"
    ).join("") + '<button class="review-surface-send" type="button">Queue</button></div>';
    root.appendChild(card);
    activeCardBox = card;
    const positionCard = cardPositioner(card, rect, options2.point);
    positionCard();
    repositionActiveCard = positionCard;
    const textarea = (
      /** @type {HTMLTextAreaElement | null} */
      card.querySelector("textarea")
    );
    const cancelButton = (
      /** @type {HTMLButtonElement | null} */
      card.querySelector(".review-surface-cancel")
    );
    const sendButton = (
      /** @type {HTMLButtonElement | null} */
      card.querySelector(".review-surface-send")
    );
    const attachmentsList = (
      /** @type {HTMLDivElement | null} */
      card.querySelector("[data-attachments]")
    );
    const attachButton = (
      /** @type {HTMLButtonElement | null} */
      card.querySelector(".review-surface-attach")
    );
    const attachInput = (
      /** @type {HTMLInputElement | null} */
      card.querySelector(".review-surface-attach-input")
    );
    const attachNotice = (
      /** @type {HTMLDivElement | null} */
      card.querySelector(".review-surface-hint")
    );
    if (!textarea || !cancelButton || !sendButton || !attachmentsList || !attachButton || !attachInput) return;
    activeCardTextarea = textarea;
    const defaultHintHtml = touch ? "Queue to save &middot; send all annotations at once below" : "Enter to queue &middot; " + sendNowHint + "+Enter to send";
    if (attachNotice) attachNotice.innerHTML = defaultHintHtml;
    const notify = (message) => {
      if (!attachNotice) return;
      if (message) {
        attachNotice.textContent = message;
        attachNotice.classList.add("review-surface-hint-alert");
      } else {
        attachNotice.innerHTML = defaultHintHtml;
        attachNotice.classList.remove("review-surface-hint-alert");
      }
      positionCard();
    };
    const attachments = makeAttachmentsController(attachmentsList, { notify, onLayout: positionCard });
    activeAttachments = attachments;
    attachButton.onclick = () => attachInput.click();
    attachInput.addEventListener("change", () => {
      attachments.addFiles(attachInput.files);
      attachInput.value = "";
    });
    textarea.addEventListener("paste", (event) => {
      const { files, keepTextPaste } = planClipboardPaste(event.clipboardData);
      if (files.length && attachments.addFiles(files) && !keepTextPaste) event.preventDefault();
    });
    card.addEventListener("dragover", (event) => {
      if (dataTransferHasFiles(event.dataTransfer)) {
        event.preventDefault();
        card.classList.add("is-dropping");
      }
    });
    card.addEventListener("dragleave", (event) => {
      if (event.target === card) card.classList.remove("is-dropping");
    });
    card.addEventListener("drop", (event) => {
      event.preventDefault();
      card.classList.remove("is-dropping");
      const files = transferredFiles(event.dataTransfer);
      if (files.length) attachments.addFiles(files);
      else if (dataTransferHasFiles(event.dataTransfer)) attachments.rejectUnsupported("file");
    });
    function tryQueue() {
      if (attachments.hasPending()) {
        attachments.setQueueBlocked(true);
        return false;
      }
      if (attachments.hasErrors()) {
        attachments.setQueueBlocked(true);
        return false;
      }
      attachments.setQueueBlocked(false);
      const prompt = textarea.value.trim();
      const readyAttachments = attachments.collectReady();
      if (prompt || readyAttachments.length) {
        queuePrompt(prompt, { ...c, queueKey: "", attachments: readyAttachments });
      }
      closeCard();
      return true;
    }
    cancelButton.onclick = closeCard;
    sendButton.onclick = () => {
      tryQueue();
    };
    const cardActions = annotationActions.slice();
    cardActions.forEach((action, index) => {
      const button = (
        /** @type {HTMLButtonElement | null} */
        card.querySelector('.review-surface-action[data-action-index="' + index + '"]')
      );
      if (button) button.onclick = () => runAnnotationAction(action);
    });
    function runAnnotationAction(action) {
      if (attachments.hasPending() || attachments.hasErrors()) {
        attachments.setQueueBlocked(true);
        return;
      }
      attachments.setQueueBlocked(false);
      const ready = attachments.collectReady();
      const clicked = options2.point && Number.isFinite(options2.point.x) ? {
        x: Math.round(options2.point.x + (window.scrollX || 0)),
        y: Math.round(options2.point.y + (window.scrollY || 0))
      } : null;
      const own = card.getBoundingClientRect();
      const center = {
        x: Math.round(own.left + own.width / 2 + (window.scrollX || 0)),
        y: Math.round(own.top + own.height / 2 + (window.scrollY || 0))
      };
      const targetOptions = {
        ...c,
        queueKey: "",
        attachments: ready,
        action: action.id || "",
        point: clicked,
        center
      };
      let result;
      try {
        result = action.run({
          note: textarea.value.trim(),
          target: { uid: c.uid || "", selector: c.selector || "", tag: c.tag || "", text: c.text || "" },
          queue: (text) => queuePrompt(text, targetOptions),
          send: (text) => sendPrompt(text, targetOptions),
          sendQueued: sendQueuedPrompts,
          notify
        });
      } catch (error) {
        notify(String(error?.message || error || "That action failed."));
        return;
      }
      if (result !== false) closeCard();
    }
    textarea.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        closeCard();
        return;
      }
      const sendKey = event.ctrlKey || event.metaKey;
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing && (!touch || sendKey)) {
        event.preventDefault();
        const sendNow = (event.ctrlKey || event.metaKey) && (!!textarea.value.trim() || attachments.hasReady());
        const queued = tryQueue();
        if (queued && sendNow) sendQueuedPrompts();
      }
    });
    textarea.addEventListener("input", scheduleReviewStateReport);
    const fitTextarea = () => {
      fitCardTextarea(textarea);
      repositionActiveCard?.({ keep: true });
    };
    textarea.addEventListener("input", fitTextarea);
    if (typeof options2.restoreText === "string") {
      textarea.value = options2.restoreText;
      fitTextarea();
      scheduleReviewStateReport();
    }
    postComposing(true);
    textarea.focus({ preventScroll: true });
    if (shadow && shadow.activeElement !== textarea) setTimeout(() => textarea.focus({ preventScroll: true }), 0);
  }
  const REPORT_CLOSE_MS = 8e3;
  const REPORT_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="15" rx="5.5"/><path d="M12 11v10.5M9 6.8l-1.5-3M15 6.8l1.5-3M6.5 12H3M6.5 16.5H3.5M17.5 12H21M17.5 16.5h3"/></svg>';
  function reportNode(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }
  function squashedText(value, max) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
  }
  function nearestHeadingText(el) {
    const headings = "h1,h2,h3,h4,h5,h6";
    let heading = el?.closest?.(headings) || null;
    if (!heading && el && typeof el.compareDocumentPosition === "function") {
      for (const candidate of document.querySelectorAll(headings)) {
        if (el.contains?.(candidate)) {
          heading = candidate;
          break;
        }
        const position = el.compareDocumentPosition(candidate);
        if (position & 2) heading = candidate;
        else if (position & 4) break;
      }
    }
    return heading ? squashedText(heading.textContent, 120) : "";
  }
  function showReportCard(target, options2 = {}) {
    const config = reportConfig;
    if (!config) return;
    cancelPendingDraftRestore();
    const root = ensureShadow();
    closeCard();
    const c = options2.context || context(target, { table: true });
    activeCardContext = c;
    let anchor = target;
    if (options2.range) {
      highlightTextRange(options2.range);
    } else {
      anchor = annotationTargetEl(target);
      selected = anchor;
      highlightElement(selected);
    }
    const rect = options2.range ? options2.range.getBoundingClientRect() : anchor.getBoundingClientRect();
    const dom = buildReportBox(config, config.label + " \xB7 " + annotationTargetName(c));
    root.appendChild(dom.card);
    const state = {
      config,
      dom,
      element: {
        selector: String(c.selector || ""),
        tag: String(c.tag || ""),
        text: squashedText(c.text, 200),
        heading: nearestHeadingText(options2.range ? c.element : anchor)
      },
      report: { sending: false, answered: false, answer: (msg) => answerReportBox(state, msg), timer: 0 },
      chosen: "",
      // whether the box was sent from the keyboard, so the answer keeps the keyboard in the box
      focusAfterSend: false,
      // Whether the pointer is over the box and whether focus is in it, kept from the start: the
      // pointer that clicked Send is usually still over the box when the answer comes.
      held: { pointer: false, focus: false },
      onHold: null,
      positionCard: () => {
      }
    };
    activeReport = state.report;
    activeCardTextarea = dom.textarea;
    wireReportBox(state);
    activeCardBox = dom.card;
    state.positionCard = cardPositioner(dom.card, rect, options2.point);
    renderReportBox(state);
    repositionActiveCard = state.positionCard;
    postComposing(true);
    dom.textarea.focus({ preventScroll: true });
    if (shadow && shadow.activeElement !== dom.textarea) {
      setTimeout(() => dom.textarea.focus({ preventScroll: true }), 0);
    }
  }
  function buildReportBox(config, title) {
    const card = reportNode("div", "review-surface-annotation-card review-surface-report-card");
    card.setAttribute("style", "--report:" + config.color);
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", config.label);
    const heading = reportNode("div", "review-surface-heading review-surface-report-heading");
    const icon = reportNode("span", "review-surface-report-icon");
    icon.innerHTML = REPORT_ICON;
    heading.appendChild(icon);
    heading.appendChild(reportNode("span", "review-surface-report-title", title));
    card.appendChild(heading);
    const body = reportNode("div", "review-surface-report-body");
    const fields = reportNode("div", "review-surface-card-fields");
    body.appendChild(fields);
    const textarea = (
      /** @type {HTMLTextAreaElement} */
      reportNode("textarea", "review-surface-report-text")
    );
    textarea.setAttribute("placeholder", "What's wrong here?");
    textarea.setAttribute("aria-label", config.label);
    fields.appendChild(textarea);
    if (config.question) fields.appendChild(reportNode("div", "review-surface-report-question", config.question));
    const group = reportNode("div", "review-surface-report-choices");
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", config.question || config.label);
    fields.appendChild(group);
    const pills = config.choices.map((choice) => {
      const pill = (
        /** @type {HTMLButtonElement} */
        reportNode("button", "review-surface-report-choice", choice.label)
      );
      pill.setAttribute("type", "button");
      pill.setAttribute("role", "radio");
      group.appendChild(pill);
      return pill;
    });
    const says = reportNode("div", "review-surface-report-says");
    says.hidden = true;
    fields.appendChild(says);
    let pictureInput = null;
    if (config.picture) {
      const pictureRow = reportNode("label", "review-surface-report-picture");
      pictureInput = /** @type {HTMLInputElement} */
      reportNode("input", "");
      pictureInput.setAttribute("type", "checkbox");
      pictureInput.type = "checkbox";
      pictureInput.checked = true;
      pictureRow.appendChild(pictureInput);
      pictureRow.appendChild(reportNode("span", "", "Include a picture of the page"));
      fields.appendChild(pictureRow);
    }
    const foot = reportNode("div", "review-surface-report-foot");
    const hint = reportNode("div", "review-surface-report-hint");
    hint.setAttribute("aria-live", "polite");
    const send = (
      /** @type {HTMLButtonElement} */
      reportNode("button", "review-surface-report-send", config.send)
    );
    send.setAttribute("type", "button");
    const cancel = (
      /** @type {HTMLButtonElement} */
      reportNode("button", "review-surface-report-plain", "Cancel")
    );
    cancel.setAttribute("type", "button");
    foot.appendChild(hint);
    foot.appendChild(cancel);
    foot.appendChild(send);
    body.appendChild(foot);
    card.appendChild(body);
    return { card, body, textarea, group, pills, says, pictureInput, hint, send, cancel };
  }
  function wireReportBox(state) {
    const { config, dom } = state;
    const { card, group, pills, textarea, send, cancel } = dom;
    config.choices.forEach((choice, index) => {
      pills[index].onclick = () => chooseReportChoice(state, choice.id, false);
    });
    cancel.onclick = closeCard;
    const hold = (kind, on) => {
      const was = state.held.pointer || state.held.focus;
      state.held[kind] = on;
      if ((state.held.pointer || state.held.focus) !== was) state.onHold?.();
    };
    card.addEventListener("pointerenter", () => hold("pointer", true));
    card.addEventListener("pointerleave", () => hold("pointer", false));
    card.addEventListener("focusin", () => hold("focus", true));
    card.addEventListener("focusout", (event) => {
      if (!card.contains?.(event.relatedTarget)) hold("focus", false);
    });
    group.addEventListener("keydown", (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const count = config.choices.length;
      const at = config.choices.findIndex((choice) => choice.id === state.chosen);
      const next = at < 0 ? step > 0 ? 0 : count - 1 : (at + step + count) % count;
      chooseReportChoice(state, config.choices[next].id, true);
    });
    card.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeCard();
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        sendReportBox(state, true);
      }
    });
    send.onclick = (event) => sendReportBox(state, event?.detail === 0);
    textarea.addEventListener("input", () => {
      fitCardTextarea(textarea);
      renderReportBox(state);
    });
  }
  function renderReportBox(state, problem = "") {
    const { config, dom, report, chosen } = state;
    const text = dom.textarea.value.trim();
    config.choices.forEach((choice, index) => {
      const on = choice.id === chosen;
      dom.pills[index].setAttribute("aria-checked", String(on));
      dom.pills[index].setAttribute("tabindex", on || !chosen && index === 0 ? "0" : "-1");
    });
    const picked = config.choices.find((choice) => choice.id === chosen);
    dom.says.textContent = picked ? picked.says : "";
    dom.says.hidden = !picked || !picked.says;
    dom.hint.className = "review-surface-report-hint" + (problem ? " is-error" : "");
    dom.hint.textContent = problem || (report.sending ? "Sending\u2026" : !text ? "Say what is wrong" : !chosen ? "Choose what should happen" : "");
    dom.send.disabled = report.sending || !text || !chosen;
    state.positionCard();
  }
  function chooseReportChoice(state, id, focus) {
    if (state.report.sending) return;
    state.chosen = id;
    renderReportBox(state);
    if (focus) state.dom.pills[state.config.choices.findIndex((choice) => choice.id === id)]?.focus();
  }
  function sendReportBox(state, byKeyboard = false) {
    const { dom, report } = state;
    if (report.sending || !dom.textarea.value.trim() || !state.chosen) return;
    report.sending = true;
    state.focusAfterSend = byKeyboard;
    renderReportBox(state);
    postArtifactMessage("review-surface:report", {
      choice: state.chosen,
      text: dom.textarea.value.trim(),
      picture: dom.pictureInput ? dom.pictureInput.checked === true : false,
      element: state.element
    });
  }
  function answerReportBox(state, msg) {
    const { dom, report } = state;
    if (!report.sending) return;
    report.sending = false;
    const notice = squashedText(msg.notice, 300);
    if (msg.ok !== true) {
      renderReportBox(state, notice || "That did not send.");
      return;
    }
    report.answered = true;
    activeCardTextarea = null;
    dom.body.remove();
    const done = reportNode("div", "review-surface-report-done");
    const noticeEl = reportNode("div", "review-surface-report-notice", notice);
    noticeEl.setAttribute("role", "status");
    done.appendChild(noticeEl);
    const row = reportNode("div", "review-surface-report-row");
    const close = (
      /** @type {HTMLButtonElement} */
      reportNode("button", "review-surface-report-plain", "Close")
    );
    close.setAttribute("type", "button");
    close.onclick = closeCard;
    row.appendChild(close);
    const href = typeof msg.href === "string" ? msg.href : "";
    if (/^https?:\/\//i.test(href)) {
      const link = (
        /** @type {HTMLAnchorElement} */
        reportNode("a", "review-surface-report-main", squashedText(msg.linkLabel, 60) || "Open")
      );
      link.setAttribute("href", href);
      link.setAttribute("target", "_top");
      link.setAttribute("rel", "noopener");
      link.onclick = (event) => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        postArtifactMessage("review-surface:reportOpenLink");
      };
      row.appendChild(link);
    }
    done.appendChild(row);
    dom.card.appendChild(done);
    state.positionCard();
    state.held.focus = false;
    if (state.focusAfterSend) {
      close.focus?.({ preventScroll: true });
      state.held.focus = true;
    }
    startReportCountdown(state);
  }
  function startReportCountdown(state) {
    const { dom, report, held } = state;
    const countdown = reportNode("div", "review-surface-report-countdown");
    countdown.setAttribute("aria-hidden", "true");
    countdown.setAttribute("style", "--report-countdown:" + REPORT_CLOSE_MS + "ms");
    dom.card.appendChild(countdown);
    let left = REPORT_CLOSE_MS;
    let since = Date.now();
    const run2 = () => {
      since = Date.now();
      countdown.className = "review-surface-report-countdown";
      report.timer = setTimeout(() => {
        if (activeReport === report) closeCard();
      }, left);
    };
    const pause = () => {
      clearTimeout(report.timer);
      left = Math.max(0, left - (Date.now() - since));
      countdown.className = "review-surface-report-countdown is-held";
    };
    state.onHold = () => {
      if (activeReport !== report) return;
      if (held.pointer || held.focus) pause();
      else run2();
    };
    run2();
    if (held.pointer || held.focus) pause();
  }
  function setReportMode(msg) {
    const color = typeof msg.color === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(msg.color) ? msg.color : "";
    const choices = Array.isArray(msg.choices) ? msg.choices.filter((choice) => choice && typeof choice.id === "string" && choice.id).map((choice) => ({ id: choice.id, label: String(choice.label || ""), says: String(choice.says || "") })) : [];
    const next = msg.enabled === true && color && choices.length ? {
      label: String(msg.label || ""),
      color,
      question: String(msg.question || ""),
      choices,
      send: String(msg.send || ""),
      picture: msg.picture === true
    } : null;
    if (activeReport || activeCardIsEmpty()) closeCard();
    clearHighlight(hovered);
    hovered = null;
    reportConfig = next;
  }
  function dataTransferHasFiles(dataTransfer) {
    if (!dataTransfer) return false;
    if ((dataTransfer.files || []).length) return true;
    for (const item of dataTransfer.items || []) {
      if (item.kind === "file") return true;
    }
    return (dataTransfer.types || []).includes?.("Files");
  }
  window.reviewSurface = {
    queuePrompt,
    sendPrompt,
    addAnnotationAction,
    sendQueuedPrompts,
    endSession,
    getQueuedPrompts: () => [],
    setStatus: (message) => postArtifactMessage("review-surface:status", { message: String(message) }),
    snapshot
  };
  let footerPanelOpen = false;
  let pinnedWindowsOpen = false;
  window.addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const msg = event.data || {};
    if (msg.type === "review-surface:setAnnotationMode") {
      setAnnotationMode(msg.enabled);
      if (activeCardTextarea) postComposing(true);
    }
    if (msg.type === "review-surface:setReportMode") setReportMode(msg);
    if (msg.type === "review-surface:reportDone") activeReport?.answer(msg);
    if (msg.type === "review-surface:attachmentResult") {
      if (!isTrustedAttachmentResult(event, { parentWindow: parent, nonce: ATTACHMENT_NONCE })) return;
      activeAttachments?.handleResult(msg.localId, msg.ok, msg.id, msg.error);
    }
    if (msg.type === "review-surface:requestSnapshot") {
      postArtifactMessage("review-surface:snapshot", { snapshot: snapshot() });
    }
    if (msg.type === "review-surface:restoreScroll") {
      window.scrollTo(Number(msg.x) || 0, Number(msg.y) || 0);
    }
    if (msg.type === "review-surface:restoreReviewState") restoreReviewState(msg.state);
    if (msg.type === "review-surface:revealElement") revealElement(msg.selector, { text: String(msg.text || "") });
    if (msg.type === "review-surface:outlineElement") {
      const el = msg.selector ? safeQuerySelector(msg.selector) : null;
      if (typeof msg.passage === "string") outlineNoteTarget(el, null, passageRange(el, msg.passage));
      else outlineNoteTarget(el, msg.target || null);
    }
    if (msg.type === "review-surface:annotationMarkers") setNoteMarkers(msg.markers);
    if (msg.type === "review-surface:threadMarkers") setThreadMarkers(msg.markers);
    if (msg.type === "review-surface:activeThread") setActiveThread(String(msg.key || ""));
    if (msg.type === "review-surface:activeNote") setActiveNote(String(msg.selector || ""));
    if (msg.type === "review-surface:chromeBoxes") setChromeBoxes(msg.boxes);
    if (msg.type === "review-surface:locateAnchor") {
      const el = msg.selector ? safeQuerySelector(String(msg.selector)) : null;
      const clicked = msg.point && Number.isFinite(Number(msg.point.x)) && Number.isFinite(Number(msg.point.y)) ? { x: Number(msg.point.x), y: Number(msg.point.y) } : null;
      let rect = null;
      let section = null;
      let element = null;
      let point = null;
      let center = null;
      if (el instanceof Element) {
        const range = msg.text ? findTextRange(el, String(msg.text)) : null;
        const target = range || el;
        if (clicked) {
          const y = clicked.y - (window.scrollY || 0);
          if (y < 0 || y > window.innerHeight)
            window.scrollTo({ top: Math.max(0, clicked.y - window.innerHeight * 0.4) });
        } else {
          const box = target.getBoundingClientRect();
          if (box.top < 0 || box.bottom > window.innerHeight) el.scrollIntoView({ block: "center" });
        }
        const at = target.getBoundingClientRect();
        rect = { left: at.left, top: at.top, right: at.right, bottom: at.bottom };
        section = sectionRectOf(el);
        const own = el.getBoundingClientRect();
        element = { left: own.left, top: own.top, right: own.right, bottom: own.bottom };
        if (clicked) point = { x: clicked.x - (window.scrollX || 0), y: clicked.y - (window.scrollY || 0) };
        if (Number.isFinite(Number(msg.center?.x)) && Number.isFinite(Number(msg.center?.y))) {
          center = { x: Number(msg.center.x) - (window.scrollX || 0), y: Number(msg.center.y) - (window.scrollY || 0) };
        }
      }
      const view = { top: visibleFrameTop(), bottom: visibleFrameBottom() };
      postArtifactMessage("review-surface:anchorLocated", {
        id: msg.id,
        rect,
        section,
        element,
        point,
        center,
        view,
        scroll: { x: window.scrollX || 0, y: window.scrollY || 0 }
      });
    }
    if (msg.type === "review-surface:footerPanel") footerPanelOpen = msg.open === true;
    if (msg.type === "review-surface:pinnedWindows") pinnedWindowsOpen = msg.open === true;
    if (msg.type === "review-surface:visibleArea") {
      const bottom = Number(msg.bottom);
      hostVisibleBottom = Number.isFinite(bottom) && bottom > 0 ? bottom : null;
      const top = msg.top === void 0 || msg.top === null ? Number.NaN : Number(msg.top);
      hostVisibleTop = hostVisibleBottom !== null && Number.isFinite(top) && top >= 0 ? top : null;
      repositionActiveCard?.();
    }
  });
  let noteMarkers = [];
  let markerEls = [];
  const markerInfo = /* @__PURE__ */ new WeakMap();
  let notePreview = null;
  let previewFor = null;
  let previewPinned = false;
  let markerFrame = 0;
  let threadMarkers = [];
  let threadMarkerEls = [];
  let threadPreview = null;
  const THREAD_MARKER_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/></svg>';
  function threadStillOn(selector2, text) {
    if (!String(text || "").trim()) return true;
    let el;
    try {
      el = document.querySelector(selector2);
    } catch {
      return false;
    }
    return Boolean(el) && anchorWordsStillIn(el.textContent, text);
  }
  function setThreadMarkers(list) {
    threadMarkers = (Array.isArray(list) ? list : []).filter((m) => m && typeof m.key === "string" && /^[0-9a-f]{16}$/.test(m.key) && typeof m.selector === "string").map((m) => ({
      key: m.key,
      selector: m.selector,
      text: typeof m.text === "string" ? m.text : "",
      preview: String(m.preview || m.title || "Thread").slice(0, 200)
    })).filter((m) => threadStillOn(m.selector, m.text));
    for (const item of threadMarkerEls) item.el.remove();
    threadMarkerEls = [];
    hideThreadPreview();
    if (!threadMarkers.length) return;
    const root = ensureMarkerRoot();
    const onElements = /* @__PURE__ */ new Map();
    for (const m of threadMarkers) {
      if (!onElements.has(m.selector)) onElements.set(m.selector, []);
      onElements.get(m.selector)?.push(m);
    }
    const make = (threads, selector2) => {
      const marker = document.createElement("button");
      marker.type = "button";
      marker.className = "review-surface-note-marker review-surface-thread-marker";
      marker.innerHTML = THREAD_MARKER_ICON;
      marker.setAttribute(
        "aria-label",
        threads.length === 1 ? "Thread: " + threads[0].preview : threads.length + " threads here"
      );
      const item = { el: marker, selector: selector2, threads };
      marker.addEventListener("mouseenter", () => {
        if (activeThreadKey && item.threads.some((m) => m.key === activeThreadKey)) return;
        if (threadPreviewPinned() && threadPreviewItem === item) return;
        if (somePreviewPinned()) {
          const m = marker.getBoundingClientRect();
          return showPeek(marker, threadRows(item), { left: m.left + 20, top: m.top + 20 });
        }
        showThreadPreview(item);
      });
      marker.addEventListener("mouseleave", () => {
        hidePeekSoon();
        window.setTimeout(() => hideThreadPreviewUnlessHovered(), 150);
      });
      wireThreadMarker(item);
      root.appendChild(marker);
      threadMarkerEls.push(item);
    };
    for (const [selector2, threads] of onElements) make(threads, selector2);
    placeThreadMarkers();
    setActiveThread(activeThreadKey);
  }
  function wireThreadMarker(item) {
    const marker = item.el;
    marker.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (item.threads.length === 1) {
        hideThreadPreview();
        postArtifactMessage("review-surface:openThread", { key: item.threads[0].key });
      } else showThreadPreview(item, true);
    });
  }
  function showThreadPreview(item, pinned = false) {
    if (activeThreadKey && item.threads.some((m) => m.key === activeThreadKey)) return;
    if (!pinned && previewPinned) return;
    if (pinned) {
      closeNotePreview();
      hidePeek();
    } else hideNotePreviewNow();
    const root = ensureMarkerRoot();
    if (!threadPreview) {
      threadPreview = document.createElement("div");
      threadPreview.className = "review-surface-note-preview review-surface-thread-preview";
      threadPreview.addEventListener(
        "mouseleave",
        () => window.setTimeout(() => hideThreadPreviewUnlessHovered(), 150)
      );
      root.appendChild(threadPreview);
    }
    threadPreview.replaceChildren(...threadRows(item));
    threadPreview.dataset.pinned = pinned ? "1" : "";
    threadPreview.hidden = false;
    const left = parseFloat(item.el.style.left) || 0;
    const top = parseFloat(item.el.style.top) || 0;
    const width = Math.min(300, document.documentElement.clientWidth - 24);
    const maxLeft = window.scrollX + document.documentElement.clientWidth - width - 12;
    threadPreview.style.position = "absolute";
    let spot = {
      left: Math.max(window.scrollX + 12, Math.min(left + 20, maxLeft)) - window.scrollX,
      top: top + 20 - window.scrollY
    };
    const card = openCardRect();
    const boxes = [...card ? [card] : [], ...chromeBoxes];
    if (window.innerWidth >= 640 && boxes.length) {
      const height = threadPreview.offsetHeight || 120;
      spot = clearOfBoxes(spot, width, height, boxes, {
        left: 12,
        top: visibleFrameTop() + 12,
        right: document.documentElement.clientWidth - 12,
        bottom: visibleFrameBottom() - 12
      });
    }
    threadPreview.style.left = spot.left + window.scrollX + "px";
    threadPreview.style.top = spot.top + window.scrollY + "px";
    threadPreviewItem = item;
  }
  let threadPreviewItem = null;
  function threadRows(item) {
    return item.threads.map((m) => {
      const row = document.createElement("div");
      row.className = "review-surface-note-row";
      const text = document.createElement("span");
      text.className = "review-surface-note-text";
      text.textContent = m.preview;
      row.appendChild(text);
      row.addEventListener("click", (event) => {
        event.stopPropagation();
        hideThreadPreview();
        hidePeek();
        postArtifactMessage("review-surface:openThread", { key: m.key });
      });
      return row;
    });
  }
  let peekPreview = null;
  let peekFor = null;
  function pinnedPreviewRect() {
    if (previewPinned && notePreview && !notePreview.hidden) return notePreview.getBoundingClientRect();
    if (threadPreviewPinned()) return threadPreview.getBoundingClientRect();
    return null;
  }
  function somePreviewPinned() {
    return Boolean(pinnedPreviewRect());
  }
  function showPeek(markerEl, rows, normalAt = null) {
    const root = ensureMarkerRoot();
    if (!peekPreview) {
      peekPreview = document.createElement("div");
      peekPreview.className = "review-surface-note-preview review-surface-peek-preview";
      peekPreview.addEventListener("mouseleave", () => hidePeekSoon());
      root.appendChild(peekPreview);
    }
    peekPreview.replaceChildren(...rows);
    peekPreview.hidden = false;
    peekFor = markerEl;
    const viewW = document.documentElement.clientWidth || window.innerWidth;
    const width = Math.min(300, viewW - 24);
    const height = peekPreview.offsetHeight || 120;
    const m = markerEl.getBoundingClientRect();
    const view = { left: 12, top: visibleFrameTop() + 12, right: viewW - 12, bottom: visibleFrameBottom() - 12 };
    const pinned = pinnedPreviewRect();
    const card = openCardRect();
    const boxes = [...pinned ? [pinned] : [], ...card ? [card] : [], ...chromeBoxes];
    const gap = 8;
    const clampX = (x) => Math.max(view.left, Math.min(x, view.right - width));
    const clampY = (y) => Math.max(view.top, Math.min(y, view.bottom - height));
    const spots = [
      { left: clampX(m.right + gap), top: clampY(m.top) },
      { left: clampX(m.right - width), top: clampY(m.bottom + gap) },
      { left: clampX(m.left - gap - width), top: clampY(m.top) },
      { left: clampX(m.right - width), top: clampY(m.top - gap - height) },
      ...boxes.flatMap((b) => [
        { left: clampX(m.right - width), top: clampY(b.top - 12 - height) },
        { left: clampX(m.right - width), top: clampY(b.bottom + 12) },
        { left: clampX(b.right + 12), top: clampY(m.top) },
        { left: clampX(b.left - 12 - width), top: clampY(m.top) }
      ])
    ];
    const cx = (m.left + m.right) / 2;
    const cy = (m.top + m.bottom) / 2;
    const away = (p) => {
      const dx = Math.max(p.left - cx, 0, cx - (p.left + width));
      const dy = Math.max(p.top - cy, 0, cy - (p.top + height));
      return Math.hypot(dx, dy);
    };
    const covers = (p) => boxes.some(
      (b) => p.left < b.right + 12 && p.left + width > b.left - 12 && p.top < b.bottom + 12 && p.top + height > b.top - 12
    ) || p.left < m.right && p.left + width > m.left && p.top < m.bottom && p.top + height > m.top;
    let spot = spots[0];
    let best = Infinity;
    const usual = normalAt && { left: clampX(normalAt.left), top: clampY(normalAt.top) };
    const vertical = usual ? [
      usual,
      ...boxes.flatMap((b) => [
        { left: usual.left, top: clampY(b.top - 12 - height) },
        { left: usual.left, top: clampY(b.bottom + 12) }
      ])
    ] : [];
    for (const p of vertical) {
      if (covers(p)) continue;
      const d = Math.abs(p.top + height / 2 - cy);
      if (d < best) {
        best = d;
        spot = p;
      }
    }
    if (best === Infinity) {
      for (const p of spots) {
        if (covers(p)) continue;
        const d = away(p);
        if (d < best) {
          best = d;
          spot = p;
        }
      }
    }
    peekPreview.style.position = "absolute";
    peekPreview.style.left = spot.left + window.scrollX + "px";
    peekPreview.style.top = spot.top + window.scrollY + "px";
  }
  function hidePeek() {
    if (peekPreview) peekPreview.hidden = true;
    peekFor = null;
  }
  function hidePeekSoon() {
    window.setTimeout(() => {
      if (!peekPreview || peekPreview.hidden) return;
      if (peekPreview.matches(":hover") || peekFor && peekFor.matches(":hover")) return;
      hidePeek();
    }, 150);
  }
  function replaceOpenThreadPreview() {
    if (threadPreview && !threadPreview.hidden && threadPreviewItem)
      showThreadPreview(threadPreviewItem, threadPreview.dataset.pinned === "1");
  }
  function hideThreadPreview() {
    if (threadPreview) threadPreview.hidden = true;
  }
  function hideThreadPreviewUnlessHovered() {
    if (!threadPreview || threadPreview.hidden || threadPreview.dataset.pinned === "1") return;
    if (threadPreview.matches(":hover") || threadMarkerEls.some((item) => item.el.matches(":hover"))) return;
    hideThreadPreview();
  }
  function placeThreadMarkers() {
    for (const item of threadMarkerEls) {
      const marker = item.el;
      const target = safeQuerySelector(item.selector);
      const rect = target instanceof Element ? target.getBoundingClientRect() : null;
      marker.hidden = !rect || rect.width === 0 && rect.height === 0;
      if (!rect) continue;
      const besideNote = noteMarkers.some((note) => note.selector === item.selector) ? 18 : 0;
      const right = Math.min(rect.right - 8 - besideNote, document.documentElement.clientWidth - 24 - besideNote);
      marker.style.left = Math.max(2, right) + window.scrollX + "px";
      marker.style.top = Math.max(2, rect.top + window.scrollY - 8) + "px";
    }
  }
  let activeThreadKey = "";
  function setActiveThread(key) {
    activeThreadKey = key;
    if (key) {
      hideThreadPreview();
      closeNotePreview();
      hidePeek();
    }
    for (const item of threadMarkerEls) {
      const active = Boolean(key) && item.threads.some((m) => m.key === key);
      item.el.classList.toggle("is-active", active);
      if (active) hideThreadPreview();
    }
  }
  function setNoteMarkers(list) {
    noteMarkers = (Array.isArray(list) ? list : []).filter((m) => m && typeof m.selector === "string" && m.selector && Number.isInteger(m.index)).map((m) => ({
      index: m.index,
      selector: m.selector,
      text: String(m.text || ""),
      ...m.target && m.target.type === "text-range" ? { target: m.target } : {}
    }));
    drawNoteMarkers();
  }
  let markerRoot = null;
  function ensureMarkerRoot() {
    if (markerRoot) return markerRoot;
    const host = document.createElement("div");
    host.className = "review-surface-marker-root";
    host.setAttribute("data-review-surface-ui", "marker-root");
    host.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;z-index:2147483646";
    document.documentElement.appendChild(host);
    markerRoot = host.attachShadow({ mode: "open" });
    const style = ensureShadow().querySelector("style");
    if (style) markerRoot.appendChild(style.cloneNode(true));
    return markerRoot;
  }
  let markerResizeWatch = null;
  function drawNoteMarkers() {
    const root = ensureMarkerRoot();
    if (!markerResizeWatch && typeof ResizeObserver === "function") {
      markerResizeWatch = new ResizeObserver(() => scheduleMarkerPlacement());
      markerResizeWatch.observe(document.documentElement);
    }
    for (const el of markerEls) el.remove();
    markerEls = [];
    const groups = /* @__PURE__ */ new Map();
    for (const note of noteMarkers) {
      if (!groups.has(note.selector)) groups.set(note.selector, []);
      groups.get(note.selector).push(note);
    }
    for (const [selectorText, notes] of groups) {
      const target = safeQuerySelector(selectorText);
      if (!(target instanceof Element)) continue;
      const marker = document.createElement("button");
      marker.type = "button";
      marker.className = "review-surface-note-marker";
      marker.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>';
      marker.setAttribute(
        "aria-label",
        notes.length === 1 ? "1 queued note here" : notes.length + " queued notes here"
      );
      marker.setAttribute("aria-expanded", String(previewPinned && previewFor === selectorText));
      markerInfo.set(marker, { target, selector: selectorText });
      marker.addEventListener("mouseenter", () => {
        if (selectorText === activeNoteSelector) return;
        if (previewPinned && previewFor === selectorText) return;
        if (somePreviewPinned()) {
          const el = target.getBoundingClientRect();
          return showPeek(
            marker,
            notes.map((note) => noteRow(note)),
            { left: el.right + 8, top: el.top }
          );
        }
        showNotePreview(marker, notes);
      });
      marker.addEventListener("mouseleave", () => {
        hidePeekSoon();
        if (!previewPinned) window.setTimeout(() => hideNotePreviewUnlessHovered(), 120);
      });
      marker.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (previewPinned && previewFor === selectorText) return closeNotePreview();
        if (selectorText === activeNoteSelector) return;
        hidePeek();
        previewPinned = true;
        showNotePreview(marker, notes);
        outlineNoteTarget(target, notes.find((note) => note.target)?.target || null);
        marker.setAttribute("aria-expanded", "true");
      });
      root.appendChild(marker);
      markerEls.push(marker);
    }
    placeNoteMarkers();
    markActiveNote();
    if (!previewFor) return;
    const open3 = markerEls.find((m) => markerInfo.get(m)?.selector === previewFor);
    if (!open3) closeNotePreview();
    else if (notePreview && !notePreview.hidden) showNotePreview(open3, groups.get(previewFor));
  }
  function placeNoteMarkers() {
    placeThreadMarkers();
    for (const marker of markerEls) {
      const info = markerInfo.get(marker);
      if (!info) continue;
      const rect = info.target.getBoundingClientRect();
      const hidden = rect.width === 0 && rect.height === 0;
      marker.hidden = hidden;
      const right = Math.min(rect.right - 8, document.documentElement.clientWidth - 24);
      marker.style.left = Math.max(2, right) + window.scrollX + "px";
      marker.style.top = Math.max(2, rect.top + window.scrollY - 8) + "px";
    }
    if (notePreview && !notePreview.hidden && previewFor) {
      const marker = markerEls.find((m) => markerInfo.get(m)?.selector === previewFor);
      if (marker) placeNotePreview(marker);
    }
  }
  function scheduleMarkerPlacement() {
    if (markerFrame || !markerEls.length && !threadMarkerEls.length) return;
    markerFrame = window.requestAnimationFrame(() => {
      markerFrame = 0;
      placeNoteMarkers();
    });
  }
  function placeNotePreview(marker) {
    const width = notePreview.offsetWidth || 300;
    const height = notePreview.offsetHeight || 120;
    const viewW = document.documentElement.clientWidth || window.innerWidth;
    const viewT = visibleFrameTop();
    const viewB = visibleFrameBottom();
    const gap = 8;
    const el = markerInfo.get(marker)?.target.getBoundingClientRect() || marker.getBoundingClientRect();
    const m = marker.getBoundingClientRect();
    const box = window.innerWidth >= 640 ? openCardRect() : null;
    const minTop = box ? viewT + 12 : 12;
    const clampTop = (top) => Math.max(minTop, Math.min(top, viewB - height - 12));
    const clampLeft = (left) => Math.max(12, Math.min(left, viewW - width - 12));
    const fits = (left, top) => left >= 12 && left + width <= viewW - 12 && top >= minTop && top + height <= viewB - 12;
    const sideSpots = [
      { side: "right", left: el.right + gap, top: clampTop(el.top) },
      { side: "left", left: el.left - gap - width, top: clampTop(el.top) },
      { side: "below", left: clampLeft(m.right - width), top: el.bottom + gap },
      { side: "above", left: clampLeft(m.right - width), top: el.top - gap - height }
    ];
    const opens = [
      el.right + gap + width <= viewW - 12,
      el.left - gap - width >= 12,
      el.bottom + gap + height <= viewB - 12,
      el.top - gap - height >= minTop
    ];
    const normal = sideSpots[opens.indexOf(true)] || {
      side: "marker",
      left: clampLeft(m.right - width),
      top: clampTop(m.bottom + 6)
    };
    const overlap = (at) => box ? Math.max(0, Math.min(at.left + width, box.right) - Math.max(at.left, box.left)) * Math.max(0, Math.min(at.top + height, box.bottom) - Math.max(at.top, box.top)) : 0;
    let spot = (
      /** @type {{ left: number, top: number }} */
      normal
    );
    if (box && overlap(normal) > 0) {
      const slides = (s) => s.side === "right" || s.side === "left" ? [
        s,
        { left: s.left, top: box.top - gap - height },
        { left: s.left, top: box.bottom + gap },
        {
          left: s.side === "right" ? Math.max(s.left, box.right + gap) : Math.min(s.left, box.left - gap - width),
          top: s.top
        }
      ] : [
        s,
        { left: box.left - gap - width, top: s.top },
        { left: box.right + gap, top: s.top },
        {
          left: s.left,
          top: s.side === "above" ? Math.min(s.top, box.top - gap - height) : Math.max(s.top, box.bottom + gap)
        }
      ];
      const moved = (at) => Math.hypot(at.left - normal.left, at.top - normal.top);
      const nearest = (spots) => {
        let best;
        for (const at of spots) if (!best || moved(at) < moved(best)) best = at;
        return best;
      };
      const clear = (spots) => nearest(spots.filter((at) => fits(at.left, at.top) && overlap(at) === 0));
      const sameSide = slides(normal);
      const otherSides = sideSpots.filter((s) => s.side !== normal.side).flatMap(slides);
      spot = clear(sameSide) || clear(otherSides) || spot;
      if (spot === normal) {
        const kept = [...sameSide, ...otherSides].map((at) => ({ left: clampLeft(at.left), top: clampTop(at.top) }));
        const least = Math.min(...kept.map(overlap));
        spot = nearest(kept.filter((at) => overlap(at) === least)) || spot;
      }
    }
    if (window.innerWidth >= 640)
      spot = clearOfBoxes(spot, width, height, chromeBoxes, {
        left: 12,
        top: minTop,
        right: viewW - 12,
        bottom: viewB - 12
      });
    notePreview.style.left = spot.left + "px";
    notePreview.style.top = spot.top + "px";
  }
  function openCardRect() {
    const card = activeCardBox;
    if (!card || typeof card.getBoundingClientRect !== "function") return null;
    const r = card.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  }
  function replaceOpenNotePreview() {
    if (!notePreview || notePreview.hidden || !previewFor) return;
    const marker = markerEls.find((m) => markerInfo.get(m)?.selector === previewFor);
    if (marker) placeNotePreview(marker);
  }
  function showNotePreview(marker, notes) {
    const root = ensureShadow();
    if (!notePreview) {
      notePreview = document.createElement("div");
      notePreview.className = "review-surface-note-preview";
      notePreview.setAttribute("role", "dialog");
      notePreview.setAttribute("aria-label", "Queued notes on this element");
      notePreview.addEventListener("mouseleave", () => {
        if (!previewPinned) hideNotePreviewUnlessHovered();
      });
      root.appendChild(notePreview);
    }
    previewFor = markerInfo.get(marker)?.selector || null;
    hideThreadPreview();
    notePreview.replaceChildren(...notes.map((note) => noteRow(note)));
    notePreview.hidden = false;
    placeNotePreview(marker);
  }
  function noteRow(note) {
    const row = document.createElement("div");
    row.className = "review-surface-note-row";
    const text = document.createElement("span");
    text.className = "review-surface-note-text";
    text.textContent = note.text.slice(0, 2e3) || "(an image)";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "review-surface-note-edit";
    edit.setAttribute("aria-label", "Edit this note");
    edit.title = "Edit";
    edit.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L7 19.5 3 21z"/><path d="M13.5 7l3 3"/></svg>';
    const openEditor = (event) => {
      event.stopPropagation();
      const panel = row.closest?.(".review-surface-note-preview") || notePreview;
      const box = panel?.getBoundingClientRect?.();
      hidePeek();
      const rect = box ? { left: box.left, top: box.top } : null;
      closeNotePreview();
      postArtifactMessage("review-surface:editQueued", { index: note.index, was: note.text, rect });
    };
    edit.addEventListener("click", openEditor);
    row.addEventListener("click", (event) => {
      const inPreview = String(
        /** @type {any} */
        shadow?.getSelection?.() || ""
      ).trim();
      if (inPreview || String(window.getSelection?.() || "").trim()) return;
      openEditor(event);
    });
    row.append(text, edit);
    return row;
  }
  let activeNoteSelector = "";
  function setActiveNote(selector2) {
    activeNoteSelector = selector2;
    if (selector2) {
      hideThreadPreview();
      if (previewFor === selector2) closeNotePreview();
    }
    markActiveNote();
  }
  function markActiveNote() {
    for (const marker of markerEls)
      marker.classList?.toggle?.(
        "is-active",
        Boolean(activeNoteSelector) && markerInfo.get(marker)?.selector === activeNoteSelector
      );
  }
  function threadPreviewPinned() {
    return Boolean(threadPreview && !threadPreview.hidden && threadPreview.dataset.pinned === "1");
  }
  function hideNotePreviewNow() {
    if (previewPinned || !notePreview) return;
    notePreview.hidden = true;
    previewFor = null;
  }
  function hideNotePreviewUnlessHovered() {
    if (previewPinned || !notePreview) return;
    const hovered2 = notePreview.matches?.(":hover") || markerEls.some((m) => m.matches?.(":hover"));
    if (!hovered2) {
      notePreview.hidden = true;
      previewFor = null;
    }
  }
  function closeNotePreview() {
    previewPinned = false;
    previewFor = null;
    outlineNoteTarget(null);
    if (notePreview) notePreview.hidden = true;
    for (const marker of markerEls) marker.setAttribute("aria-expanded", "false");
  }
  window.addEventListener(
    "scroll",
    (event) => {
      if (noteRange && event.target !== document && event.target !== document.documentElement) drawNoteRange();
      if (!notePreview || notePreview.hidden || !previewFor) return;
      if (!previewPinned) {
        notePreview.hidden = true;
        previewFor = null;
        return;
      }
      const marker = markerEls.find((m) => markerInfo.get(m)?.selector === previewFor);
      if (marker) placeNotePreview(marker);
    },
    { passive: true, capture: true }
  );
  window.addEventListener("resize", scheduleMarkerPlacement);
  window.addEventListener("resize", () => {
    if (noteRange) drawNoteRange();
  });
  window.addEventListener("load", () => {
    if (noteMarkers.length) drawNoteMarkers();
  });
  function revealElement(selector2, how = {}) {
    const element = selector2 === "html" ? document.documentElement : safeQuerySelector(selector2);
    if (!(element instanceof Element)) return;
    const target = passageRange(element, how.text || "") || element;
    element.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
    const root = ensureShadow();
    for (const el of [...root.querySelectorAll(".review-surface-reveal-marker")]) el.remove();
    const isWords = !(target instanceof Element);
    const radius = isWords ? "3px" : window.getComputedStyle(element).borderRadius || "0px";
    const markers = [];
    const place = () => {
      const rects = isWords ? [...target.getClientRects()].filter((r) => r.width > 0 && r.height > 0) : [target.getBoundingClientRect()];
      while (markers.length < rects.length) {
        const marker = document.createElement("div");
        marker.className = "review-surface-reveal-marker";
        marker.style.borderRadius = radius;
        root.appendChild(marker);
        markers.push(marker);
      }
      rects.forEach((rect, i) => {
        const marker = markers[i];
        marker.style.display = "";
        marker.style.left = rect.left + "px";
        marker.style.top = rect.top + "px";
        marker.style.width = Math.max(rect.width, 4) + "px";
        marker.style.height = Math.max(rect.height, 4) + "px";
      });
      for (const extra of markers.slice(rects.length)) extra.style.display = "none";
    };
    let done = false;
    place();
    const follow = () => {
      if (done || markers.length && !markers[0].isConnected) return;
      place();
      window.requestAnimationFrame(follow);
    };
    if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(follow);
    window.setTimeout(() => {
      done = true;
      for (const marker of markers) marker.remove();
    }, 1600);
  }
  let expandButton = null;
  let expandImage = null;
  let lightbox = null;
  let lightboxReturnFocus = null;
  function hideExpandButton() {
    expandImage = null;
    if (expandButton && !expandButton.hidden) expandButton.hidden = true;
  }
  function showExpandButton(img) {
    if (expandImage === img && expandButton && !expandButton.hidden) return;
    placeExpandButton(img);
  }
  function placeExpandButton(img) {
    const rect = img.getBoundingClientRect();
    if (!isExpandableImage(rect)) return hideExpandButton();
    if (!expandButton) {
      expandButton = document.createElement("button");
      expandButton.className = "review-surface-image-expand";
      expandButton.setAttribute("type", "button");
      expandButton.setAttribute("aria-label", "Expand image");
      expandButton.setAttribute("title", "Expand image");
      expandButton.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9"/></svg>';
      expandButton.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (expandImage && expandImage.isConnected !== false) {
          openLightbox(expandImage.currentSrc || expandImage.src, expandImage.alt || "");
        } else hideExpandButton();
      };
      expandButton.addEventListener("mousedown", (event) => event.preventDefault());
    }
    ensureShadow().appendChild(expandButton);
    expandImage = img;
    const position = expandButtonPosition(rect, { width: window.innerWidth, height: visibleFrameBottom() });
    expandButton.style.left = position.left + "px";
    expandButton.style.top = position.top + "px";
    expandButton.hidden = false;
  }
  function openLightbox(src, alt) {
    if (!lightbox) {
      lightbox = document.createElement("div");
      lightbox.className = "review-surface-lightbox";
      lightbox.setAttribute("role", "dialog");
      lightbox.setAttribute("aria-modal", "true");
      lightbox.setAttribute("aria-label", "Image, full size. Press Escape or click to close");
      lightbox.setAttribute("tabindex", "-1");
      lightbox.appendChild(document.createElement("img"));
      lightbox.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeLightbox();
      };
      lightbox.addEventListener("wheel", (event) => event.preventDefault(), { passive: false });
      lightbox.addEventListener(
        "touchmove",
        (event) => {
          if (event.touches.length === 1) event.preventDefault();
        },
        { passive: false }
      );
    }
    ensureShadow().appendChild(lightbox);
    const full = lightbox.querySelector("img");
    full.src = src;
    full.alt = alt;
    const active = document.activeElement;
    lightboxReturnFocus = active && active === shadow.host && shadow.activeElement ? shadow.activeElement : active;
    lightbox.hidden = false;
    hideExpandButton();
    lightbox.focus();
  }
  function closeLightbox() {
    if (!lightbox || lightbox.hidden) return;
    lightbox.hidden = true;
    lightbox.querySelector("img").removeAttribute("src");
    if (lightboxReturnFocus && typeof lightboxReturnFocus.focus === "function") lightboxReturnFocus.focus();
    lightboxReturnFocus = null;
  }
  document.addEventListener(
    "pointerover",
    (event) => {
      if (isReviewSurfaceUi(event.target)) return;
      const target = (
        /** @type {any} */
        event.target
      );
      const img = target && target.tagName === "IMG" ? target : null;
      if (img) showExpandButton(img);
      else hideExpandButton();
    },
    true
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (!lightbox || lightbox.hidden) return;
      const blocked = [
        "Tab",
        " ",
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        "PageUp",
        "PageDown",
        "Home",
        "End"
      ];
      if (blocked.includes(event.key)) event.preventDefault();
      if (event.key !== "Escape") return;
      closeLightbox();
      event.preventDefault();
      event.stopPropagation();
    },
    true
  );
  document.addEventListener(
    "pointerout",
    (event) => {
      if (!event.relatedTarget && event.pointerType === "mouse") hideExpandButton();
    },
    true
  );
  window.addEventListener("scroll", hideExpandButton, { passive: true, capture: true });
  window.addEventListener("resize", () => {
    if (!expandImage) return;
    if (expandImage.isConnected === false) hideExpandButton();
    else placeExpandButton(expandImage);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (previewPinned) {
      closeNotePreview();
      event.preventDefault();
    } else if (threadPreviewPinned()) {
      hideThreadPreview();
      event.preventDefault();
    } else if (activeCardTextarea || activeReport) {
      closeCard();
      event.preventDefault();
    } else if (reportConfig) {
      postArtifactMessage("review-surface:reportModeOff");
      event.preventDefault();
    }
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (!isModeToggleHotkeyEvent(event)) return;
      event.preventDefault();
      postArtifactMessage("review-surface:toggleAnnotationMode");
    },
    true
  );
  let scrollFrame = 0;
  window.addEventListener(
    "scroll",
    () => {
      if (scrollFrame) return;
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = 0;
        postArtifactMessage("review-surface:scroll", { x: window.scrollX, y: window.scrollY });
      });
    },
    { passive: true }
  );
  document.addEventListener(
    "mouseover",
    (event) => {
      if (!annotationMode || isReviewSurfaceUi(event.target) || isReviewSurfaceAction(event.target) || isInteractiveControl(event.target) || isNavigationLink(event.target))
        return;
      const target = annotationTargetEl(event.target);
      if (target === selected) return;
      if (hovered && hovered !== selected) clearHighlight(hovered);
      hovered = target;
      highlightElement(hovered);
    },
    true
  );
  document.addEventListener(
    "mouseout",
    () => {
      if (hovered && hovered !== selected) {
        clearHighlight(hovered);
        hovered = null;
      }
    },
    true
  );
  document.addEventListener(
    "mouseup",
    (event) => {
      if (!annotationMode || isReviewSurfaceUi(event.target) || isReviewSurfaceAction(event.target) || isInteractiveControl(event.target))
        return;
      if (footerPanelOpen) return;
      const c = textSelectionContext(document.getSelection());
      if (!c) return;
      if (activeCardHasWork()) {
        ignoreNextClick = true;
        nudgeActiveCard();
        return;
      }
      ignoreNextClick = true;
      (reportConfig ? showReportCard : showAnnotationCard)(c.element, { context: c, range: c.range });
    },
    true
  );
  function reviewPagePath(href) {
    let url;
    try {
      url = new URL(String(href || ""), window.location.origin);
    } catch {
      return "";
    }
    if (url.origin !== window.location.origin) return "";
    if (/^\/session\/[0-9a-f]{16}$/.test(url.pathname)) return url.pathname;
    const file = url.pathname === "/open" ? url.searchParams.get("file") : "";
    return file ? `/open?file=${encodeURIComponent(file)}` : "";
  }
  function openImageLink(event) {
    if (event.defaultPrevented) return false;
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
    const link = event.target?.closest?.("a");
    if (!link || isReviewSurfaceUi(link)) return false;
    if (link.hasAttribute?.("download") || (link.getAttribute("target") || "_self") !== "_self") return false;
    const src = imageLinkUrl(typeof link.href === "string" ? link.href : link.getAttribute("href"), document.baseURI);
    if (!src) return false;
    event.preventDefault();
    event.stopPropagation();
    openLightbox(src, squashedText(link.textContent, 200));
    return true;
  }
  function followReviewPageLink(event) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
    const link = event.target?.closest?.("a");
    if (!link || isReviewSurfaceUi(link)) return false;
    const target = link.getAttribute("target");
    if (target && target !== "_self") return false;
    const path12 = reviewPagePath(typeof link.href === "string" ? link.href : link.getAttribute("href"));
    if (!path12) return false;
    event.preventDefault();
    event.stopPropagation();
    postArtifactMessage("review-surface:openPage", { href: path12 });
    return true;
  }
  let cancelPendingScroll = null;
  function followInPageLink(event) {
    if (event.defaultPrevented) return;
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target?.closest?.("a");
    if (!link || isReviewSurfaceUi(link)) return;
    if (link.hasAttribute?.("download") || (link.getAttribute("target") || "_self") !== "_self") return;
    const href = link.getAttribute("href") || "";
    if (!href.startsWith("#")) return;
    event.preventDefault();
    cancelPendingScroll?.();
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const name = href.slice(1);
    const toTop = (name === "" || name.toLowerCase() === "top") && !document.getElementById(name) && !document.getElementsByName?.(name)?.length;
    if (toTop) {
      window.scrollTo({ left: 0, top: 0, behavior: reduced ? "instant" : "smooth" });
      try {
        window.history.replaceState(window.history.state, "", href);
      } catch {
      }
      return;
    }
    let target = document.getElementById(name);
    try {
      target = target || document.getElementById(decodeURIComponent(name));
    } catch {
    }
    target = target || document.getElementsByName?.(name)?.[0] || null;
    if (!target || target.getClientRects().length === 0) {
      window.location.replace(href);
      return;
    }
    const root = document.documentElement;
    const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
    const top = target.getBoundingClientRect().top + window.scrollY - margin;
    window.scrollTo({ left: window.scrollX, top, behavior: reduced ? "instant" : "smooth" });
    const room = root.scrollHeight - window.innerHeight;
    const destination = Number.isFinite(room) ? Math.max(0, Math.min(top, room)) : top;
    const startY = window.scrollY;
    const startedAt = Date.now();
    let last = NaN;
    let still = 0;
    let frame = 0;
    const cancel = () => {
      window.cancelAnimationFrame(frame);
      if (cancelPendingScroll === cancel) cancelPendingScroll = null;
    };
    const settle = () => {
      if (cancelPendingScroll !== cancel) return;
      const y = window.scrollY;
      const begun = Math.abs(y - startY) >= 0.5 || Math.abs(y - destination) < 1;
      still = begun && Math.abs(y - last) < 0.5 ? still + 1 : 0;
      last = y;
      if (still < 4 && Date.now() - startedAt < 2e3) {
        frame = window.requestAnimationFrame(settle);
        return;
      }
      cancelPendingScroll = null;
      const previous = root.style.scrollBehavior;
      root.style.scrollBehavior = "auto";
      window.location.replace(href);
      root.style.scrollBehavior = previous;
    };
    cancelPendingScroll = cancel;
    frame = window.requestAnimationFrame(settle);
  }
  window.addEventListener("click", followInPageLink);
  if (document.head && !document.getElementById("review-surface-anchor-style")) {
    const anchorStyle = document.createElement("style");
    anchorStyle.id = "review-surface-anchor-style";
    anchorStyle.textContent = ":where([id]){scroll-margin-top:max(24px,14vh);scroll-margin-top:max(24px,14svh)}:where(html){-webkit-text-size-adjust:100%;text-size-adjust:100%}@media (max-width:639px){:where([id]){scroll-margin-top:max(12px,4vh);scroll-margin-top:max(12px,4svh)}}";
    document.head.appendChild(anchorStyle);
  }
  document.addEventListener(
    "click",
    (event) => {
      if (footerPanelOpen && !isReviewSurfaceUi(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        footerPanelOpen = false;
        ignoreNextClick = false;
        postArtifactMessage("review-surface:closeFooterPanels");
        return;
      }
      if (pinnedWindowsOpen && !isReviewSurfaceUi(event.target)) postArtifactMessage("review-surface:clickedOutside");
      if (previewPinned && !isReviewSurfaceUi(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        closeNotePreview();
        return;
      }
      if (threadPreviewPinned() && !isReviewSurfaceUi(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        hideThreadPreview();
        return;
      }
      const annotating = annotationMode && !isReviewSurfaceUi(event.target) && !isReviewSurfaceAction(event.target) && !isInteractiveControl(event.target);
      if (annotating && (ignoreNextClick || activeCardHasWork())) {
        event.preventDefault();
        event.stopPropagation();
        if (ignoreNextClick) ignoreNextClick = false;
        else nudgeActiveCard();
        return;
      }
      if (annotating && isNavigationLink(event.target) && activeCardIsEmpty()) closeCard();
      if (followReviewPageLink(event) || openImageLink(event)) return;
      if (!annotating || isNavigationLink(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (activeCardIsEmpty()) {
        closeCard();
        return;
      }
      (reportConfig ? showReportCard : showAnnotationCard)(event.target, {
        point: { x: event.clientX, y: event.clientY }
      });
    },
    true
  );
  setAnnotationMode(annotationMode);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startLayoutAudit, { once: true });
  } else {
    startLayoutAudit();
  }
  enhanceMermaid();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", enhanceMermaid, { once: true });
  }
  const mermaidObserver = new MutationObserver(() => scheduleMermaidEnhance());
  mermaidObserver.observe(document.documentElement, { childList: true, subtree: true });
}

// src/layout-warnings.js
import crypto2 from "node:crypto";
var ACTIVE_LAYOUT_WARNING_STATUSES = ["open", "queued", "recurring", "unverified", "reopened"];
var DEFAULT_DIAGNOSTIC_VIEWPORT_CLASSES = ["mobile", "compact", "desktop"];
var MAX_HISTORY_ENTRIES = 20;
var MAX_SERIALIZED_HISTORY_ENTRIES = 10;
var MAX_STORED_WARNINGS = 200;
var MAX_QUEUED_WARNINGS_PER_PROMPT = 50;
function viewportClassFor(viewportWidth) {
  const width = finiteNumber(viewportWidth);
  if (width <= 640) return "mobile";
  if (width <= 1024) return "compact";
  return "desktop";
}
function viewportClassLabel(viewportClass) {
  if (viewportClass === "mobile") return "Mobile";
  if (viewportClass === "compact") return "Tablet / compact";
  return "Desktop";
}
function layoutWarningFingerprint({ rule, target, viewportClass }) {
  const payload = `${normalizeText(rule)}|${normalizeText(target)}|${normalizeText(viewportClass)}`;
  return crypto2.createHash("sha256").update(payload).digest("hex").slice(0, 16);
}
function componentIdentity(selector) {
  const last = normalizeText(selector).split(">").pop()?.trim() || "";
  if (!last) return "";
  const id = last.match(/#([A-Za-z0-9_-]+)/);
  if (id) return `#${id[1]}`;
  const className = last.match(/\.([A-Za-z0-9_-]+)/);
  if (className) return `.${className[1]}`;
  const tag = last.match(/^([A-Za-z][A-Za-z0-9-]*)/);
  return tag ? tag[1] : "";
}
var RULE_DESCRIPTIONS = {
  "page-horizontal-overflow": {
    title: "Page scrolls sideways",
    explain: (warning) => `The page is ${pxText(warning.overflowPx)} wider than the ${pxText(warning.viewportWidth)} viewport, so content sits off-screen.`
  },
  "clipped-text": {
    title: "Text cut off by its container",
    explain: (warning) => `Rendered text crosses its container's ${axisEdge(warning.axis)} edge by ${pxText(warning.overflowPx)} and is hidden.`
  },
  "clipped-control": {
    title: "Control cut off by its container",
    explain: (warning) => `A required control crosses its container's ${axisEdge(warning.axis)} edge by ${pxText(warning.overflowPx)}, so part of it cannot be used.`
  },
  "viewport-unreachable-control": {
    title: "Control outside the viewport",
    explain: (warning) => `A required control sits ${pxText(warning.overflowPx)} outside the ${axisEdge(warning.axis)} edge of the viewport and cannot be reached.`
  },
  "viewport-unreachable-content": {
    title: "Text outside the viewport",
    explain: (warning) => `Rendered text sits ${pxText(warning.overflowPx)} outside the ${axisEdge(warning.axis)} edge of the viewport and cannot be read.`
  },
  "overlapping-text": {
    title: "Text covered by another element",
    explain: () => "An opaque sibling covers nearly all of this text, so it cannot be read."
  }
};
function describeLayoutWarning(warning) {
  const normalized = {
    axis: warning?.axis,
    overflowPx: warning?.overflow_px ?? warning?.overflowPx,
    viewportWidth: warning?.viewport_width ?? warning?.viewportWidth
  };
  const description = RULE_DESCRIPTIONS[warning?.rule ?? warning?.kind];
  if (!description) {
    return {
      title: "Layout failure",
      explanation: `The browser proved a severe layout failure on this element${normalized.overflowPx ? ` (${pxText(normalized.overflowPx)})` : ""}.`
    };
  }
  return { title: description.title, explanation: description.explain(normalized) };
}
var STATUS_LABELS = {
  open: "Open",
  queued: "Queued for fix",
  recurring: "Still present",
  unverified: "Unverified",
  reopened: "Returned",
  resolved: "Resolved",
  dismissed: "Dismissed",
  obsolete: "Obsolete"
};
function layoutWarningStatusLabel(status) {
  return STATUS_LABELS[status] || "Open";
}
function isActiveLayoutWarning(warning) {
  return ACTIVE_LAYOUT_WARNING_STATUSES.includes(String(warning?.status || ""));
}
function activeLayoutWarnings(warnings) {
  return (Array.isArray(warnings) ? warnings : []).filter(isActiveLayoutWarning);
}
function activeLayoutWarningCount(warnings) {
  return activeLayoutWarnings(warnings).length;
}
function hasOutstandingRepairRequest(warning) {
  if (!warning) return false;
  if (warning.status === "queued") return true;
  return warning.status === "unverified" && Boolean(warning.queued_at);
}
function isSelectableLayoutWarning(warning) {
  return isActiveLayoutWarning(warning) && !hasOutstandingRepairRequest(warning);
}
function applyDiagnosticPass(warnings, pass) {
  const previous = normalizeStoredWarnings(warnings);
  const at = String(pass?.at || (/* @__PURE__ */ new Date()).toISOString());
  const revision = Math.max(0, Math.trunc(finiteNumber(pass?.revision)));
  const viewportWidth = finiteNumber(pass?.viewportWidth);
  const viewportClass = viewportClassFor(viewportWidth);
  const complete = pass?.complete !== false;
  const targetPresenceComplete = pass?.targetPresenceComplete === true;
  const observations = /* @__PURE__ */ new Map();
  for (const finding of normalizeFindings(pass?.findings, viewportWidth)) {
    const fingerprint = layoutWarningFingerprint({
      rule: finding.rule,
      target: finding.selector,
      viewportClass
    });
    if (!observations.has(fingerprint)) observations.set(fingerprint, finding);
  }
  const next = previous.map((warning) => {
    if (warning.viewport_class !== viewportClass) return warning;
    const observation = observations.get(warning.fingerprint);
    if (observation) {
      observations.delete(warning.fingerprint);
      return recordDetection(warning, observation, { at, revision, viewportWidth });
    }
    if (!complete || !targetPresenceComplete) return recordUnverified(warning, { at, revision });
    if (revision <= finiteNumber(warning.last_seen_revision)) return warning;
    if (!isActiveLayoutWarning(warning) && warning.status !== "dismissed") return warning;
    return recordResolved(warning, { at, revision });
  });
  for (const [fingerprint, observation] of observations) {
    next.push(createWarning(fingerprint, observation, { at, revision, viewportClass, viewportWidth }));
  }
  const pruned = pruneWarnings(next);
  return { warnings: pruned, changed: !sameWarnings(previous, pruned) };
}
function queueLayoutWarnings(warnings, ids, { revision = 0, at = (/* @__PURE__ */ new Date()).toISOString() } = {}) {
  const wanted = new Set(
    (Array.isArray(ids) ? ids : []).slice(0, MAX_QUEUED_WARNINGS_PER_PROMPT).map((id) => String(id))
  );
  const previous = normalizeStoredWarnings(warnings);
  const queued = [];
  const next = previous.map((warning) => {
    if (!wanted.has(warning.id) || !isSelectableLayoutWarning(warning)) return warning;
    const updated = withHistory(
      {
        ...warning,
        status: "queued",
        queued_revision: Math.max(0, Math.trunc(finiteNumber(revision))),
        queued_at: at,
        queue_attempts: finiteNumber(warning.queue_attempts) + 1
      },
      { at, revision, event: "queued" }
    );
    queued.push(updated);
    return updated;
  });
  return { warnings: next, queued, changed: queued.length > 0 };
}
function dismissLayoutWarning(warnings, id, { revision = 0, at = (/* @__PURE__ */ new Date()).toISOString() } = {}) {
  const target = String(id || "");
  let changed = false;
  const next = normalizeStoredWarnings(warnings).map((warning) => {
    if (warning.id !== target || !isSelectableLayoutWarning(warning)) return warning;
    changed = true;
    return withHistory(
      {
        ...warning,
        status: "dismissed",
        dismissed_revision: Math.max(0, Math.trunc(finiteNumber(revision))),
        dismissed_at: at
      },
      { at, revision, event: "dismissed", note: "dismissed for this artifact revision" }
    );
  });
  return { warnings: next, changed };
}
function markObsoleteViewportWarnings(warnings, viewportClasses = DEFAULT_DIAGNOSTIC_VIEWPORT_CLASSES, { at = (/* @__PURE__ */ new Date()).toISOString(), revision = 0 } = {}) {
  const configured = new Set(
    (Array.isArray(viewportClasses) ? viewportClasses : DEFAULT_DIAGNOSTIC_VIEWPORT_CLASSES).map(
      (value) => String(value)
    )
  );
  let changed = false;
  const next = normalizeStoredWarnings(warnings).map((warning) => {
    if (configured.has(warning.viewport_class) || !isActiveLayoutWarning(warning)) return warning;
    changed = true;
    const reason = `the ${warning.viewport_class} viewport is no longer in the configured diagnostic set, so this warning can no longer be re-checked`;
    return withHistory(
      { ...warning, status: "obsolete", obsolete_reason: reason, obsolete_at: at },
      { at, revision, event: "obsolete", note: reason }
    );
  });
  return { warnings: next, changed };
}
function serializeLayoutWarning(warning) {
  const { title, explanation } = describeLayoutWarning(warning);
  return {
    id: warning.id,
    fingerprint: warning.fingerprint,
    rule: warning.rule,
    severity: warning.severity,
    status: warning.status,
    status_label: layoutWarningStatusLabel(warning.status),
    title,
    explanation,
    selector: warning.selector,
    component: warning.component,
    axis: warning.axis,
    overflow_px: warning.overflow_px,
    viewport_class: warning.viewport_class,
    viewport_label: viewportClassLabel(warning.viewport_class),
    viewport_width: warning.viewport_width,
    first_seen_at: warning.first_seen_at,
    last_seen_at: warning.last_seen_at,
    last_seen_revision: warning.last_seen_revision,
    queued_at: warning.queued_at || "",
    queue_attempts: warning.queue_attempts || 0,
    active: isActiveLayoutWarning(warning),
    selectable: isSelectableLayoutWarning(warning),
    outstanding: hasOutstandingRepairRequest(warning),
    ...warning.obsolete_reason ? { obsolete_reason: warning.obsolete_reason } : {},
    history: (warning.history || []).slice(-MAX_SERIALIZED_HISTORY_ENTRIES)
  };
}
function serializeLayoutWarnings(warnings) {
  return normalizeStoredWarnings(warnings).map(serializeLayoutWarning);
}
function layoutWarningPromptPayload(warnings) {
  const selected = normalizeStoredWarnings(warnings).slice(0, MAX_QUEUED_WARNINGS_PER_PROMPT);
  const lines = selected.map((warning, index) => {
    const { title, explanation } = describeLayoutWarning(warning);
    return `${index + 1}. [${warning.id}] ${title} - ${explanation} Target: ${warning.selector || "(page)"}. Viewport: ${viewportClassLabel(warning.viewport_class)} (${pxText(warning.viewport_width)}). Status: ${layoutWarningStatusLabel(warning.status)}.`;
  });
  const count = selected.length;
  const prompt = `Fix ${count === 1 ? "this layout issue" : `these ${count} layout issues`} the browser detected in this artifact:
${lines.join("\n")}

Apply every listed fix in one pass before saving so the review refreshes once. A queued layout issue is a repair request, not a resolved issue: Review Surface only marks it resolved after a newer artifact load and a complete diagnostic pass for the same viewport no longer detects it.`;
  const target = {
    type: "layout-warnings",
    artifact_revision: Math.max(0, Math.trunc(finiteNumber(selected[0]?.queued_revision))),
    warnings: selected.map((warning) => ({
      id: warning.id,
      rule: warning.rule,
      selector: warning.selector,
      component: warning.component,
      axis: warning.axis,
      overflow_px: warning.overflow_px,
      viewport_class: warning.viewport_class,
      viewport_width: warning.viewport_width,
      status: warning.status,
      last_seen_at: warning.last_seen_at
    }))
  };
  return {
    prompt,
    text: count === 1 ? "Layout issue: 1 selected" : `Layout issues: ${count} selected`,
    target
  };
}
function normalizeLayoutWarningsTarget(target) {
  const warnings = Array.isArray(target?.warnings) ? target.warnings : [];
  const normalized = {
    type: "layout-warnings",
    warnings: warnings.slice(0, MAX_QUEUED_WARNINGS_PER_PROMPT).map((warning) => ({
      id: normalizeText(warning?.id).slice(0, 64),
      rule: normalizeText(warning?.rule).slice(0, 64),
      selector: normalizeText(warning?.selector).slice(0, 300),
      component: normalizeText(warning?.component).slice(0, 120),
      axis: warning?.axis === "vertical" ? "vertical" : "horizontal",
      overflow_px: finiteNumber(warning?.overflow_px),
      viewport_class: normalizeText(warning?.viewport_class).slice(0, 16),
      viewport_width: finiteNumber(warning?.viewport_width),
      status: normalizeText(warning?.status).slice(0, 16),
      last_seen_at: normalizeText(warning?.last_seen_at).slice(0, 40)
    }))
  };
  if (Object.hasOwn(target || {}, "artifact_revision")) {
    normalized.artifact_revision = Math.max(0, Math.trunc(finiteNumber(target.artifact_revision)));
  }
  return normalized;
}
function resolveDiagnosticViewportClasses(env = process.env) {
  const raw = String(env.REVIEW_SURFACE_DIAGNOSTIC_VIEWPORTS || "").trim();
  if (!raw) return [...DEFAULT_DIAGNOSTIC_VIEWPORT_CLASSES];
  const configured = raw.split(",").map((value) => value.trim().toLowerCase()).filter((value) => DEFAULT_DIAGNOSTIC_VIEWPORT_CLASSES.includes(value));
  return configured.length ? [...new Set(configured)] : [...DEFAULT_DIAGNOSTIC_VIEWPORT_CLASSES];
}
function createWarning(fingerprint, observation, { at, revision, viewportClass, viewportWidth }) {
  return withHistory(
    {
      id: fingerprint,
      fingerprint,
      rule: observation.rule,
      severity: "error",
      status: "open",
      selector: observation.selector,
      component: componentIdentity(observation.selector),
      axis: observation.axis,
      overflow_px: observation.overflowPx,
      viewport_class: viewportClass,
      viewport_width: viewportWidth,
      first_seen_at: at,
      first_seen_revision: revision,
      last_seen_at: at,
      last_seen_revision: revision,
      observation_count: 1,
      queued_revision: 0,
      queued_at: "",
      queue_attempts: 0,
      dismissed_revision: 0,
      history: []
    },
    { at, revision, event: "detected" }
  );
}
function recordDetection(warning, observation, { at, revision, viewportWidth }) {
  const status = detectedStatus(warning, revision);
  const unchanged = status === warning.status && revision <= finiteNumber(warning.last_seen_revision) && warning.selector === observation.selector && warning.axis === observation.axis && finiteNumber(warning.overflow_px) === observation.overflowPx && finiteNumber(warning.viewport_width) === viewportWidth;
  if (unchanged) return warning;
  const updated = {
    ...warning,
    rule: observation.rule,
    selector: observation.selector,
    component: componentIdentity(observation.selector),
    axis: observation.axis,
    overflow_px: observation.overflowPx,
    viewport_width: viewportWidth,
    last_seen_at: at,
    last_seen_revision: Math.max(finiteNumber(warning.last_seen_revision), revision),
    observation_count: finiteNumber(warning.observation_count) + 1,
    status
  };
  if (status === warning.status) return updated;
  const note = status === "recurring" ? "still present after a newer artifact revision" : status === "reopened" ? "detected again after being resolved" : "";
  return withHistory(updated, { at, revision, event: status, note });
}
function detectedStatus(warning, revision) {
  if (warning.status === "dismissed" && revision <= finiteNumber(warning.dismissed_revision)) return "dismissed";
  if (warning.queued_at) {
    return revision > finiteNumber(warning.queued_revision) ? "recurring" : "queued";
  }
  if (warning.status === "resolved") return "reopened";
  if (warning.status === "reopened") return "reopened";
  return "open";
}
function recordUnverified(warning, { at, revision }) {
  if (!isActiveLayoutWarning(warning) || warning.status === "unverified") return warning;
  return withHistory(
    { ...warning, status: "unverified" },
    {
      at,
      revision,
      event: "unverified",
      note: "a diagnostic pass failed or was incomplete, so this warning was preserved rather than cleared"
    }
  );
}
function recordResolved(warning, { at, revision }) {
  return withHistory(
    {
      ...warning,
      status: "resolved",
      resolved_at: at,
      resolved_revision: revision,
      queued_revision: 0,
      queued_at: ""
    },
    { at, revision, event: "resolved", note: "absent from a complete pass on a newer artifact revision" }
  );
}
function withHistory(warning, entry) {
  const history = [
    ...Array.isArray(warning.history) ? warning.history : [],
    {
      at: String(entry.at),
      revision: Math.max(0, Math.trunc(finiteNumber(entry.revision))),
      event: String(entry.event),
      ...entry.note ? { note: String(entry.note).slice(0, 200) } : {}
    }
  ];
  return { ...warning, history: history.slice(-MAX_HISTORY_ENTRIES) };
}
function pruneWarnings(warnings) {
  if (warnings.length <= MAX_STORED_WARNINGS) return warnings;
  const active = warnings.filter(isActiveLayoutWarning);
  const closed = warnings.filter((warning) => !isActiveLayoutWarning(warning));
  const room = Math.max(0, MAX_STORED_WARNINGS - active.length);
  const keptClosed = new Set(closed.slice(-room));
  return warnings.filter((warning) => isActiveLayoutWarning(warning) || keptClosed.has(warning));
}
function normalizeFindings(findings, viewportWidth) {
  if (!Array.isArray(findings)) return [];
  return findings.filter(
    (finding) => finding && typeof finding === "object" && !Array.isArray(finding) && String(finding.severity || "").toLowerCase() === "error"
  ).slice(0, MAX_STORED_WARNINGS).map((finding) => ({
    rule: normalizeText(finding.kind || finding.rule || "layout-failure").slice(0, 64),
    selector: normalizeText(finding.selector).slice(0, 300),
    axis: finding.axis === "vertical" ? "vertical" : "horizontal",
    overflowPx: Math.round(finiteNumber(finding.overflowPx ?? finding.overflow_px)),
    viewportWidth: Math.round(finiteNumber(finding.viewportWidth ?? finding.viewport_width) || viewportWidth)
  }));
}
function normalizeStoredWarnings(warnings) {
  if (!Array.isArray(warnings)) return [];
  return warnings.filter((warning) => warning && typeof warning === "object" && !Array.isArray(warning) && warning.id);
}
function sameWarnings(previous, next) {
  return JSON.stringify(previous) === JSON.stringify(next);
}
function normalizeText(value) {
  return value === null || value === void 0 ? "" : String(value).replace(/\s+/g, " ").trim();
}
function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}
function pxText(value) {
  return `${Math.round(finiteNumber(value))}px`;
}
function axisEdge(axis) {
  return axis === "vertical" ? "bottom" : "right";
}

// src/queued-notes.js
var queued_notes_exports = {};
__export(queued_notes_exports, {
  cleanQueuedNote: () => cleanQueuedNote,
  mergeQueuedNotes: () => mergeQueuedNotes,
  queuedNoteId: () => queuedNoteId,
  sameQueuedNote: () => sameQueuedNote
});
function queuedNoteId(note) {
  return note && typeof note._reviewSurfaceNoteId === "string" ? note._reviewSurfaceNoteId : "";
}
function cleanQueuedNote(note) {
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
function sameQueuedNote(a, b) {
  const sorted = (value) => Array.isArray(value) ? value.map(sorted) : value && typeof value === "object" ? Object.fromEntries(
    Object.keys(value).sort().map((field) => [field, sorted(value[field])])
  ) : value;
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}
function mergeQueuedNotes(base, local, remote) {
  const idOf = queuedNoteId;
  const same = sameQueuedNote;
  const baseById = new Map(base.filter(idOf).map((note) => [idOf(note), note]));
  const localById = new Map(local.filter(idOf).map((note) => [idOf(note), note]));
  const remoteIds = new Set(remote.map(idOf).filter(Boolean));
  const editedHere = (note) => {
    const was = baseById.get(idOf(note));
    return !was || !same(was, note);
  };
  const merged = [];
  for (const theirs of remote) {
    const id = idOf(theirs);
    const ours = id ? localById.get(id) : void 0;
    if (id && !ours && baseById.has(id) && same(baseById.get(id), theirs)) continue;
    merged.push(ours && editedHere(ours) ? ours : theirs);
  }
  local.forEach((ours, index) => {
    const id = idOf(ours);
    if (id && remoteIds.has(id)) return;
    if (id && !editedHere(ours)) return;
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

// src/mermaid-source.js
import crypto3 from "node:crypto";
import { parse } from "parse5";
function hasMermaidClass(value) {
  return value.split(/[\t\n\f\r ]+/).includes("mermaid");
}
function elementHasMermaidClass(node) {
  const classAttribute = Array.isArray(node.attrs) ? node.attrs.find((attribute) => attribute.name.toLowerCase() === "class") : null;
  return Boolean(classAttribute && hasMermaidClass(classAttribute.value));
}
function textContent(node) {
  if (node.nodeName === "#text") return String(node.value || "");
  if (node.tagName === "br") return "<br/>";
  return Array.isArray(node.childNodes) ? node.childNodes.map(textContent).join("") : "";
}
function extractMermaidSources(html) {
  const sources = [];
  function visit(node) {
    if (!Array.isArray(node.childNodes)) return;
    for (const child of node.childNodes) {
      if (child.tagName && elementHasMermaidClass(child)) {
        sources.push({
          index: sources.length,
          source: normalizeMermaidSource(textContent(child))
        });
      }
      visit(child);
    }
  }
  visit(parse(String(html || "")));
  return sources;
}
function normalizeMermaidSource(source) {
  return String(source || "").replace(/^[ \t]*\r?\n/, "").trimEnd();
}
function mermaidSourceHash(source) {
  return crypto3.createHash("sha256").update(normalizeMermaidSource(source)).digest("hex").slice(0, 16);
}

// src/whiteboard-store.js
import { mkdir as mkdir2, readFile as readFile2, rename, rm, writeFile } from "node:fs/promises";
import path4 from "node:path";

// src/whiteboard-core.js
var EXCALIDRAW_SCENE_TARGET_TYPE = "excalidraw-scene";
var STAT_KEYS = ["added", "removed", "moved", "relabeled", "drawn"];
function sanitizeWhiteboardAppState(appState) {
  if (!appState || typeof appState !== "object" || Array.isArray(appState)) return {};
  const safeAppState = { ...appState };
  delete safeAppState.theme;
  delete safeAppState.viewBackgroundColor;
  return safeAppState;
}
function sanitizeWhiteboardScene(scene) {
  if (!scene || typeof scene !== "object" || Array.isArray(scene)) return scene ?? null;
  if (!Object.hasOwn(scene, "appState")) return { ...scene };
  return { ...scene, appState: sanitizeWhiteboardAppState(scene.appState) };
}
function boundedInt(value, max = 1e4) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.min(Math.round(number), max);
}
function normalizeExcalidrawSceneTarget(target) {
  const stats = target.stats && typeof target.stats === "object" && !Array.isArray(target.stats) ? target.stats : {};
  return {
    type: EXCALIDRAW_SCENE_TARGET_TYPE,
    diagramIndex: boundedInt(target.diagramIndex, 999),
    diagramId: String(target.diagramId || ""),
    sourceHash: String(target.sourceHash || ""),
    scenePath: String(target.scenePath || ""),
    previewPath: String(target.previewPath || ""),
    imageFallback: Boolean(target.imageFallback),
    stats: Object.fromEntries(STAT_KEYS.map((key) => [key, boundedInt(stats[key])]))
  };
}

// src/whiteboard-store.js
var KEY_RE = /^[0-9a-f]{16}$/;
var writeTails = /* @__PURE__ */ new Map();
var temporaryFileId = 0;
function isValidWhiteboardKey(key) {
  return KEY_RE.test(String(key || ""));
}
function isValidDiagramIndex(index) {
  const number = Number(index);
  return Number.isInteger(number) && number >= 0 && number <= 999;
}
function assertValidRef(key, index) {
  if (!isValidWhiteboardKey(key)) throw new Error(`invalid whiteboard session key: ${key}`);
  if (!isValidDiagramIndex(index)) throw new Error(`invalid whiteboard diagram index: ${index}`);
}
function whiteboardDir(stateDir2, key) {
  return path4.join(stateDir2, "whiteboards", String(key));
}
function workingFile(stateDir2, key, index) {
  return path4.join(whiteboardDir(stateDir2, key), `${Number(index)}.json`);
}
function writeQueueKey(stateDir2, key, index) {
  return `${path4.resolve(stateDir2)}\0${key}\0${Number(index)}`;
}
function queueWhiteboardWrite(stateDir2, key, index, operation) {
  const queueKey = writeQueueKey(stateDir2, key, index);
  const prior = writeTails.get(queueKey) || Promise.resolve();
  const result = prior.catch(() => {
  }).then(operation);
  const tail = result.catch(() => {
  });
  writeTails.set(queueKey, tail);
  tail.finally(() => {
    if (writeTails.get(queueKey) === tail) writeTails.delete(queueKey);
  });
  return result;
}
async function writeFileAtomically(file, content) {
  const temporary = `${file}.${process.pid}.${++temporaryFileId}.tmp`;
  try {
    await writeFile(temporary, content);
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {
    });
    throw error;
  }
}
function whiteboardFeedbackPaths(stateDir2, key, index) {
  assertValidRef(key, index);
  const dir = whiteboardDir(stateDir2, key);
  return {
    scenePath: path4.join(dir, `${Number(index)}.excalidraw`),
    previewPath: path4.join(dir, `${Number(index)}.png`)
  };
}
async function saveWhiteboard(stateDir2, key, index, { sourceHash, textMetricsVersion = 0, scene, baseline = null }) {
  assertValidRef(key, index);
  const record = {
    source_hash: String(sourceHash || ""),
    text_metrics_version: Math.max(0, Math.floor(Number(textMetricsVersion) || 0)),
    updated_at: (/* @__PURE__ */ new Date()).toISOString(),
    scene: sanitizeWhiteboardScene(scene),
    baseline: baseline ?? null
  };
  return queueWhiteboardWrite(stateDir2, key, index, async () => {
    await mkdir2(whiteboardDir(stateDir2, key), { recursive: true });
    await writeFileAtomically(workingFile(stateDir2, key, index), `${JSON.stringify(record)}
`);
    return record;
  });
}
async function loadWhiteboard(stateDir2, key, index) {
  assertValidRef(key, index);
  try {
    const raw = await readFile2(workingFile(stateDir2, key, index), "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      source_hash: String(parsed.source_hash || ""),
      text_metrics_version: Math.max(0, Math.floor(Number(parsed.text_metrics_version) || 0)),
      updated_at: String(parsed.updated_at || ""),
      scene: parsed.scene ?? null,
      baseline: parsed.baseline ?? null
    };
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
}
async function writeWhiteboardFeedbackFiles(stateDir2, key, index, { scene, pngDataUrl = "" }) {
  assertValidRef(key, index);
  const { scenePath, previewPath } = whiteboardFeedbackPaths(stateDir2, key, index);
  const sanitizedScene = sanitizeWhiteboardScene(scene);
  const sceneJson = {
    type: "excalidraw",
    version: 2,
    source: "review-surface",
    elements: Array.isArray(sanitizedScene?.elements) ? sanitizedScene.elements : [],
    appState: sanitizedScene?.appState || {},
    files: sanitizedScene?.files && typeof sanitizedScene.files === "object" ? sanitizedScene.files : {}
  };
  const png = decodePngDataUrl(pngDataUrl);
  return queueWhiteboardWrite(stateDir2, key, index, async () => {
    await mkdir2(whiteboardDir(stateDir2, key), { recursive: true });
    await writeFileAtomically(scenePath, `${JSON.stringify(sceneJson, null, 2)}
`);
    if (png) {
      await writeFileAtomically(previewPath, png);
      return { scenePath, previewPath };
    }
    return { scenePath, previewPath: "" };
  });
}
function decodePngDataUrl(dataUrl) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!match) return null;
  try {
    return Buffer.from(match[1], "base64");
  } catch {
    return null;
  }
}

// src/event-log.js
import { appendFile, mkdir as mkdir3, open, stat as stat2 } from "node:fs/promises";
import path5 from "node:path";
var EVENT_SOURCE = "review-surface";
function eventLogFile(stateFile2, env = process.env) {
  return env.REVIEW_SURFACE_EVENTS || path5.join(path5.dirname(stateFile2), "events.jsonl");
}
var EventLog = class {
  constructor(file) {
    this.file = file;
    this.chain = Promise.resolve();
    this.size = null;
    this.listeners = /* @__PURE__ */ new Set();
  }
  /**
   * @template T
   * @param {() => Promise<T>} task
   * @returns {Promise<T>}
   */
  #enqueue(task) {
    const run2 = this.chain.then(task);
    this.chain = run2.catch(() => {
    });
    return run2;
  }
  async #ensureSize() {
    if (this.size !== null) return;
    try {
      this.size = (await stat2(this.file)).size;
    } catch {
      this.size = 0;
    }
  }
  /**
   * Append one event and push it to live subscribers. Best-effort by design, like the feedback
   * outbox: the log must never fail the request that produced the event, so a write failure
   * returns null and the next append re-reads the file size.
   * @param {string} type
   * @param {string} subject
   * @param {Record<string, unknown>} [data]
   */
  append(type, subject, data = {}) {
    return this.#enqueue(async () => {
      const event = { ts: (/* @__PURE__ */ new Date()).toISOString(), source: EVENT_SOURCE, type, subject, data };
      const line = `${JSON.stringify(event)}
`;
      try {
        await this.#ensureSize();
        await mkdir3(path5.dirname(this.file), { recursive: true });
        await appendFile(this.file, line);
      } catch {
        this.size = null;
        return null;
      }
      this.size += Buffer.byteLength(line);
      const cursor = this.size;
      for (const listener of this.listeners) {
        try {
          listener(event, cursor);
        } catch {
        }
      }
      return { event, cursor };
    });
  }
  /**
   * Attach a subscriber. With `after` (a cursor from an earlier event), every event past it is
   * replayed from disk first; without it, delivery is live only. A cursor past the end of the
   * file means the log was replaced, so the whole file replays.
   * @param {(event: object, cursor: number) => void} listener
   * @param {{ after?: number | null }} [options]
   * @returns {Promise<() => void>} unsubscribe
   */
  subscribe(listener, { after = null } = {}) {
    return this.#enqueue(async () => {
      await this.#ensureSize();
      if (after !== null && Number.isFinite(after) && after >= 0) {
        const start = after > this.size ? 0 : after;
        for (const { event, cursor } of await this.#readRange(start, this.size)) listener(event, cursor);
      }
      this.listeners.add(listener);
      return () => {
        this.listeners.delete(listener);
      };
    });
  }
  async #readRange(start, end) {
    if (end <= start) return [];
    let handle;
    try {
      handle = await open(this.file, "r");
      const buffer = Buffer.alloc(end - start);
      await handle.read(buffer, 0, buffer.length, start);
      const out = [];
      let offset = start;
      for (const line of buffer.toString("utf8").split("\n")) {
        offset += Buffer.byteLength(line) + 1;
        if (!line.trim()) continue;
        try {
          out.push({ event: JSON.parse(line), cursor: Math.min(offset, end) });
        } catch {
        }
      }
      return out;
    } catch {
      return [];
    } finally {
      await handle?.close();
    }
  }
};

// src/page-graph.js
import { appendFile as appendFile2, mkdir as mkdir4, open as open2, readFile as readFile3, realpath as realpath2 } from "node:fs/promises";
import path6 from "node:path";

// src/async-mutex.js
var AsyncMutex = class {
  constructor() {
    this._tail = Promise.resolve();
  }
  runExclusive(fn) {
    const run2 = this._tail.then(() => fn());
    this._tail = run2.then(
      () => {
      },
      () => {
      }
    );
    return run2;
  }
};

// src/page-graph.js
var LINK_TYPES = Object.freeze(["child-of", "supersedes", "derived-from", "thread-of"]);
var PAGE_STATES = Object.freeze(["needs-you", "agent-working", "new", "quiet", "ended"]);
var SEARCH_KINDS = Object.freeze(["page", "feedback", "reply", "event"]);
var REPLACED_FILTERS = Object.freeze(["no", "yes", "any"]);
var QUIET_AFTER_MS = 7 * 24 * 60 * 60 * 1e3;
var TITLE_READ_BYTES = 16 * 1024;
function linksFile(stateFile2, env = process.env) {
  return env.REVIEW_SURFACE_LINKS || path6.join(path6.dirname(stateFile2), "links.jsonl");
}
var LinkError = class extends Error {
  /** @param {string} message @param {"VALIDATION_ERROR" | "NOT_FOUND" | "REFUSED"} code */
  constructor(message, code) {
    super(message);
    this.code = code;
  }
};
async function readLinkRecords(file) {
  let raw;
  try {
    raw = await readFile3(file, "utf8");
  } catch (error) {
    if (
      /** @type {NodeJS.ErrnoException} */
      error.code === "ENOENT"
    ) return [];
    throw error;
  }
  const records = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      if (LINK_TYPES.includes(record?.type) && record.from && record.to) records.push(record);
    } catch {
    }
  }
  return records;
}
function buildGraph(records) {
  const parent2 = /* @__PURE__ */ new Map();
  const replacedBy = /* @__PURE__ */ new Map();
  const derived = [];
  const threadOf = /* @__PURE__ */ new Map();
  for (const record of records) {
    if (record.type === "child-of") parent2.set(record.from, record.to);
    else if (record.type === "supersedes") replacedBy.set(record.to, record.from);
    else if (record.type === "thread-of") {
      const pages = threadOf.get(record.from) || [];
      if (!pages.includes(record.to)) threadOf.set(record.from, [...pages, record.to]);
    } else derived.push([record.from, record.to]);
  }
  return { parent: parent2, replacedBy, derived, threadOf };
}
function allThreads(records) {
  return [...buildGraph(records).threadOf];
}
var REPLACEMENT_DEPTH_LIMIT = 64;
function newestReplacement(replacedBy, key, depthLimit = REPLACEMENT_DEPTH_LIMIT) {
  if (!replacedBy.has(key)) return null;
  const seen = /* @__PURE__ */ new Set([key]);
  let node = key;
  for (let depth = 0; depth < depthLimit && replacedBy.has(node); depth++) {
    const next = replacedBy.get(node);
    if (seen.has(next)) break;
    seen.add(next);
    node = next;
  }
  return node === key ? null : node;
}
function ancestors(parent2, key) {
  const seen = [];
  let node = key;
  while (parent2.has(node)) {
    node = parent2.get(node);
    if (node === key || seen.includes(node)) break;
    seen.push(node);
  }
  return seen;
}
function resolvePageRef(sessions, ref) {
  const wanted = String(ref || "").trim();
  if (!wanted) throw new LinkError("A page reference is required", "VALIDATION_ERROR");
  const byKey = sessions.find((session) => session.key === wanted);
  if (byKey) return byKey.key;
  const suffix = wanted.replace(/^[/\\]+/, "");
  const hits = sessions.filter(
    (session) => session.file === wanted || session.file.endsWith(`/${suffix}`) || session.file.endsWith(`\\${suffix}`)
  );
  if (hits.length === 1) return hits[0].key;
  if (hits.length === 0) {
    throw new LinkError(`No page matches '${wanted}'; open it with review-surface first`, "NOT_FOUND");
  }
  throw new LinkError(
    `'${wanted}' matches ${hits.length} pages; use a session key or a longer path`,
    "VALIDATION_ERROR"
  );
}
function checkLink(graph, type, from, to) {
  if (!LINK_TYPES.includes(type)) {
    throw new LinkError(`Link type must be one of ${LINK_TYPES.join(", ")}`, "VALIDATION_ERROR");
  }
  if (from === to) throw new LinkError("A page cannot link to itself", "REFUSED");
  if (type === "child-of") {
    if (graph.parent.get(from) === to) return "unchanged";
    if (ancestors(graph.parent, to).includes(from)) {
      throw new LinkError("Nesting cycle: the parent page is already inside this page", "REFUSED");
    }
    return "new";
  }
  if (type === "supersedes") {
    if (graph.replacedBy.get(to) === from) return "unchanged";
    const seen = /* @__PURE__ */ new Set();
    for (let node = from; graph.replacedBy.has(node) && !seen.has(node); ) {
      seen.add(node);
      node = graph.replacedBy.get(node);
      if (node === to) throw new LinkError("Supersede cycle: the older page already replaces this one", "REFUSED");
    }
    if (graph.replacedBy.has(to)) {
      throw new LinkError("That page is already replaced by another page", "REFUSED");
    }
    return "new";
  }
  if (type === "thread-of") {
    if ((graph.threadOf.get(from) || []).includes(to)) return "unchanged";
    if (graph.threadOf.has(to) || [...graph.threadOf.values()].some((pages) => pages.includes(from))) {
      throw new LinkError("A thread cannot have threads of its own", "REFUSED");
    }
    return "new";
  }
  return graph.derived.some(([a, b]) => a === from && b === to) ? "unchanged" : "new";
}
var LinkStore = class {
  constructor(file) {
    this.file = file;
    this.lock = new AsyncMutex();
  }
  read() {
    return readLinkRecords(this.file);
  }
  /**
   * Record one link between two known pages. A page that supersedes another and has no parent of
   * its own takes the older page's place in the tree (a `child-of` to the same parent is recorded
   * with it), so a replaced page never drops its successor out of the project that held it.
   * @param {any[]} sessions
   * @param {{ type: string, from: string, to: string }} link
   */
  record(sessions, { type, from, to }) {
    return this.lock.runExclusive(async () => {
      if (!LINK_TYPES.includes(type)) {
        throw new LinkError(`Link type must be one of ${LINK_TYPES.join(", ")}`, "VALIDATION_ERROR");
      }
      const fromKey = resolvePageRef(sessions, from);
      const toKey = resolvePageRef(sessions, to);
      const graph = buildGraph(await this.read());
      const outcome = checkLink(graph, type, fromKey, toKey);
      const written = [];
      if (outcome === "new") written.push({ type, from: fromKey, to: toKey });
      if (type === "supersedes" && !graph.parent.has(fromKey) && graph.parent.has(toKey)) {
        const inherited = graph.parent.get(toKey);
        try {
          if (checkLink(graph, "child-of", fromKey, inherited) === "new") {
            written.push({ type: "child-of", from: fromKey, to: inherited });
          }
        } catch {
        }
      }
      const at = (/* @__PURE__ */ new Date()).toISOString();
      const records = written.map((link) => ({ ...link, at }));
      if (records.length > 0) {
        await mkdir4(path6.dirname(this.file), { recursive: true });
        await appendFile2(this.file, records.map((record) => `${JSON.stringify(record)}
`).join(""));
      }
      return {
        status: outcome === "new" ? "recorded" : "unchanged",
        link: { type, from: fromKey, to: toKey },
        records
      };
    });
  }
};
function derivePageState(session, now) {
  if (session.status === "ended") return "ended";
  if ((session.prompts || []).length > 0) return "agent-working";
  const chat = (session.chat || []).filter((entry) => entry.role !== "thinking");
  const last = chat.length > 0 ? chat[chat.length - 1].role : null;
  if (last === "user") return "agent-working";
  const updated = Date.parse(session.updated_at || "");
  if (Number.isFinite(updated) && now - updated >= QUIET_AFTER_MS) return "quiet";
  return last === "agent" ? "needs-you" : "new";
}
function isUnseen(session, modifiedMs) {
  const viewed = Date.parse(session.viewed_at || "");
  if (Number.isFinite(viewed)) return Number.isFinite(modifiedMs) && Number(modifiedMs) > viewed;
  if (Number(session.artifact_revision) > 0) return null;
  return true;
}
async function readPageTitle(file) {
  let handle;
  try {
    handle = await open2(file, "r");
    const buffer = Buffer.alloc(TITLE_READ_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const { mtimeMs } = await handle.stat();
    const head = buffer.toString("utf8", 0, bytesRead);
    const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head);
    const title = match ? decodeEntities(match[1]).replace(/\s+/g, " ").trim() : "";
    const about = /<meta\s+name=["']review-surface:about["']\s+content=["']([^"']*)["']/i.exec(head);
    const anchor = /<meta\s+name=["']review-surface:anchor["']\s+content=["']([^"']*)["']/i.exec(head);
    const anchorText = /<meta\s+name=["']review-surface:anchor-text["']\s+content=["']([^"']*)["']/i.exec(head);
    const anchorPoint = /<meta\s+name=["']review-surface:anchor-point["']\s+content=["'](\d+),(\d+)["']/i.exec(head);
    const anchorCenter = /<meta\s+name=["']review-surface:anchor-center["']\s+content=["'](\d+),(\d+)["']/i.exec(head);
    return {
      title: title || path6.basename(file, path6.extname(file)),
      exists: true,
      modifiedMs: mtimeMs,
      about: about ? decodeEntities(about[1]).replace(/\s+/g, " ").trim().slice(0, 300) : "",
      anchor: anchor ? decodeEntities(anchor[1]).trim().slice(0, 500) : "",
      anchorText: anchorText ? decodeEntities(anchorText[1]).replace(/\s+/g, " ").trim().slice(0, 300) : "",
      anchorPoint: anchorPoint ? { x: Number(anchorPoint[1]), y: Number(anchorPoint[2]) } : null,
      anchorCenter: anchorCenter ? { x: Number(anchorCenter[1]), y: Number(anchorCenter[2]) } : null
    };
  } catch {
    return { title: path6.basename(file, path6.extname(file)), exists: false, modifiedMs: null };
  } finally {
    await handle?.close();
  }
}
function decodeEntities(text) {
  return text.replace(/&(amp|lt|gt|quot|#39|apos|#x27|#x22);/gi, (entity) => ENTITIES[entity.toLowerCase()]);
}
var ENTITIES = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&#x27;": "'",
  "&#x22;": '"'
};
function parsePageQuery(raw) {
  const options = {};
  if (raw.under) options.under = raw.under;
  if (raw.depth !== void 0 && raw.depth !== null && raw.depth !== "") {
    if (!/^\d+$/.test(String(raw.depth))) throw new LinkError("depth must be a whole number", "VALIDATION_ERROR");
    options.depth = Number(raw.depth);
  }
  if (raw.state) {
    const states = String(raw.state).split(",").map((state) => state.trim()).filter(Boolean);
    const unknown = states.filter((state) => !PAGE_STATES.includes(state));
    if (unknown.length > 0) {
      throw new LinkError(`Unknown state ${unknown.join(", ")}; use ${PAGE_STATES.join(", ")}`, "VALIDATION_ERROR");
    }
    options.states = states;
  }
  if (raw.text) options.text = String(raw.text);
  if (raw.replaced) {
    if (!REPLACED_FILTERS.includes(raw.replaced)) {
      throw new LinkError(`replaced must be one of ${REPLACED_FILTERS.join(", ")}`, "VALIDATION_ERROR");
    }
    options.replaced = raw.replaced;
  }
  return options;
}
function queryPages({ sessions, records, titles, now }, options = {}) {
  const graph = buildGraph(records);
  const root = options.under ? resolvePageRef(sessions, options.under) : null;
  const replaced = options.replaced || "no";
  const text = options.text?.toLowerCase();
  const children = /* @__PURE__ */ new Map();
  for (const [child, parent2] of graph.parent) children.set(parent2, [...children.get(parent2) || [], child]);
  const out = [];
  for (const session of sessions) {
    if (session.key === root) continue;
    const chain = ancestors(graph.parent, session.key);
    if (root && !chain.includes(root)) continue;
    const depth = root ? chain.indexOf(root) + 1 : chain.length;
    if (options.depth !== void 0 && depth > options.depth) continue;
    const isReplaced = graph.replacedBy.has(session.key);
    if (replaced === "no" && isReplaced || replaced === "yes" && !isReplaced) continue;
    const state = derivePageState(session, now);
    if (options.states && !options.states.includes(state)) continue;
    const { title, exists, modifiedMs } = titles.get(session.key) || {
      title: path6.basename(session.file),
      exists: false,
      modifiedMs: null
    };
    if (text && !`${title} ${session.file}`.toLowerCase().includes(text)) continue;
    out.push({
      key: session.key,
      file: session.file,
      title,
      state,
      updated_at: session.updated_at || null,
      viewed_at: session.viewed_at || null,
      unseen: isUnseen(session, modifiedMs),
      exists,
      depth,
      links: {
        parent: graph.parent.get(session.key) || null,
        children: children.get(session.key) || [],
        replaced_by: graph.replacedBy.get(session.key) || null,
        replaces: [...graph.replacedBy].filter(([, next]) => next === session.key).map(([old]) => old),
        derived_from: graph.derived.filter(([from]) => from === session.key).map(([, to]) => to),
        thread_of: graph.threadOf.get(session.key)?.[0] || null,
        thread_pages: graph.threadOf.get(session.key) || [],
        threads: [...graph.threadOf].filter(([, pages]) => pages.includes(session.key)).map(([thread]) => thread)
      }
    });
  }
  return out.sort((a, b) => a.depth - b.depth || String(b.updated_at).localeCompare(String(a.updated_at)));
}
function searchEverything({ pages, sessions, journal, events }, query, { kinds } = {}) {
  const needle = String(query || "").toLowerCase();
  const want = (kind) => !kinds || kinds.includes(kind);
  const rows = [];
  if (want("page")) {
    for (const page of pages) {
      rows.push({
        kind: "page",
        key: page.key,
        file: page.file,
        title: page.title,
        state: page.state,
        at: page.updated_at,
        text: page.links.replaced_by ? "replaced" : ""
      });
    }
  }
  if (want("feedback")) {
    for (const batch of journal) {
      rows.push({
        kind: "feedback",
        key: batch.key || "",
        file: batch.file || "",
        title: path6.basename(batch.file || ""),
        state: "sent",
        at: batch.at || null,
        text: (batch.prompts || []).map((prompt) => prompt.prompt || "").join(" | ")
      });
    }
  }
  if (want("reply")) {
    for (const session of sessions) {
      for (const message of session.chat || []) {
        if (message.role !== "agent") continue;
        rows.push({
          kind: "reply",
          key: session.key,
          file: session.file,
          title: path6.basename(session.file),
          state: "",
          at: message.at || null,
          text: message.text || ""
        });
      }
    }
  }
  if (want("event")) {
    for (const event of events) {
      rows.push({
        kind: "event",
        key: event.subject || "",
        file: event.data?.file || "",
        title: event.type || "",
        state: "",
        at: event.ts || null,
        text: JSON.stringify(event.data || {})
      });
    }
  }
  const hits = needle ? rows.filter(
    (row) => Object.values(row).some(
      (value) => String(value ?? "").toLowerCase().includes(needle)
    )
  ) : rows;
  return hits.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
async function loadPageGraphInputs({ store, linksPath, eventsPath, now = Date.now() }) {
  const sessions = await store.listSessions();
  const titles = new Map(await Promise.all(sessions.map(async (s) => [s.key, await readPageTitle(s.file)])));
  return { sessions, records: await readLinkRecords(linksPath), titles, now, eventsPath, store };
}
async function loadSearchSources(inputs) {
  const pages = queryPages(inputs, { replaced: "any" });
  const [journal, events] = await Promise.all([readJsonl(inputs.store.journalFile), readJsonl(inputs.eventsPath)]);
  return { pages, sessions: inputs.sessions, journal, events };
}
async function readJsonl(file) {
  let raw;
  try {
    raw = await readFile3(file, "utf8");
  } catch {
    return [];
  }
  const out = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
    }
  }
  return out;
}
async function canonicalPageRef(ref) {
  try {
    return await realpath2(path6.resolve(ref));
  } catch {
    return ref;
  }
}

// src/hololoop-ring.js
var HOLOLOOP_RING_SVG = `<svg class="hololoop-ring" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" role="img" aria-label="Loading">
<style>
.hololoop-ring circle{fill:none;stroke:var(--hololoop-ring-color,#f0a02a);stroke-width:2.6;transform-origin:18px 18px;animation:hololoop-ring-breathe 2.4s ease-in-out infinite}
.hololoop-ring .hololoop-ring-mid{stroke-opacity:.6;animation-delay:.2s}
.hololoop-ring .hololoop-ring-inner{stroke-opacity:.35;animation-delay:.4s}
@keyframes hololoop-ring-breathe{50%{transform:scale(1.12)}}
@media (prefers-reduced-motion:reduce){.hololoop-ring circle{animation:none}}
</style>
<circle class="hololoop-ring-outer" cx="18" cy="18" r="12.6"/>
<circle class="hololoop-ring-mid" cx="18" cy="18" r="7.8"/>
<circle class="hololoop-ring-inner" cx="18" cy="18" r="3.4"/>
</svg>`;

// src/html-transform.js
function injectReviewSurfaceSdk(html, key, artifactRevision, artifactLoadToken = "") {
  const revisionNumber = Number(artifactRevision);
  const revision = Number.isFinite(revisionNumber) && revisionNumber >= 0 ? Math.trunc(revisionNumber) : null;
  const revisionQuery = revision === null ? "" : `&artifact_revision=${revision}`;
  const token = String(artifactLoadToken || "").slice(0, 200);
  const tokenQuery = token ? `&artifact_load_token=${encodeURIComponent(token)}` : "";
  const script = `<script src="/sdk.js?key=${encodeURIComponent(key)}${revisionQuery}${tokenQuery}"></script>`;
  if (/<\/body\s*>/i.test(html)) {
    return html.replace(/<\/body\s*>/i, `${script}</body>`);
  }
  return `${html}
${script}`;
}

// src/session-store.js
import crypto5 from "node:crypto";
import { appendFile as appendFile3, readFile as readFile6, realpath as realpath3, stat as stat4, writeFile as writeFile4 } from "node:fs/promises";
import path9 from "node:path";

// src/attachment-store.js
import crypto4 from "node:crypto";
import { chmod, mkdir as mkdir5, readdir, readFile as readFile4, rename as rename2, rm as rm2, stat as stat3, utimes, writeFile as writeFile2 } from "node:fs/promises";
import path7 from "node:path";
var KEY_RE2 = /^[0-9a-f]{16}$/;
var ID_RE = /^[0-9a-f]{64}\.([a-z0-9]{1,8})$/;
var MIME_BY_EXT = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
var FILE_MIME_BY_EXT = {
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  xml: "application/xml",
  zip: "application/zip",
  gif: "image/gif",
  svg: "image/svg+xml"
};
function isImageAttachmentId(id) {
  const ext = String(id || "").slice(String(id || "").lastIndexOf(".") + 1);
  return Object.hasOwn(MIME_BY_EXT, ext);
}
function mimeOfId(id) {
  const ext = String(id).slice(String(id).lastIndexOf(".") + 1);
  return MIME_BY_EXT[ext] || FILE_MIME_BY_EXT[ext] || "application/octet-stream";
}
function fileExtension(name) {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ""));
  const ext = match ? match[1].toLowerCase() : "bin";
  if (Object.hasOwn(MIME_BY_EXT, ext) || ext === "jpeg" || ext === "meta" || ext === "tmp") return "bin";
  return ext;
}
function printableBaseName(name) {
  const base = String(name || "").split(/[\\/]/).pop() || "";
  return [...base].filter((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127).join("").trim();
}
function cleanAttachmentName(name) {
  return [...printableBaseName(name)].slice(0, 120).join("");
}
var DEFAULT_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
var DEFAULT_MAX_ATTACHMENTS_PER_PROMPT = 4;
var DEFAULT_MAX_PROMPT_ATTACHMENT_BYTES = 25 * 1024 * 1024;
var DEFAULT_ATTACHMENT_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
var DEFAULT_MAX_ATTACHMENT_DISK_BYTES = 512 * 1024 * 1024;
var ATTACHMENT_EVICTION_GRACE_MS = 60 * 60 * 1e3;
var ATTACHMENT_FILE_MODE = 384;
var ATTACHMENT_DIR_MODE = 448;
var ATTACHMENT_ALLOC_BLOCK_BYTES = 4096;
function allocatedBytes(logicalBytes) {
  const n = Math.max(0, Number(logicalBytes) || 0);
  return Math.max(1, Math.ceil(n / ATTACHMENT_ALLOC_BLOCK_BYTES)) * ATTACHMENT_ALLOC_BLOCK_BYTES;
}
var TEMP_FILE_RE = /\.\d+\.\d+\.tmp$/;
var ATTACHMENT_TEMP_GRACE_MS = 5 * 60 * 1e3;
var SIDECAR_ORPHAN_RE = /^([0-9a-f]{64}\.[a-z0-9]{1,8})\.meta$/;
var temporaryFileId2 = 0;
function isValidAttachmentKey(key) {
  return KEY_RE2.test(String(key || ""));
}
function isValidAttachmentId(id) {
  return ID_RE.test(String(id || ""));
}
function attachmentsDir(stateDir2, key) {
  return path7.join(stateDir2, "attachments", String(key));
}
function attachmentFile(stateDir2, key, id) {
  return path7.join(attachmentsDir(stateDir2, key), id);
}
function resolveAttachmentConfig(env = process.env) {
  const maxDiskBytes = diskCapEnv(env.REVIEW_SURFACE_MAX_ATTACHMENT_DISK_MB);
  return {
    maxBytes: positiveIntEnv(env.REVIEW_SURFACE_MAX_ATTACHMENT_BYTES, DEFAULT_MAX_ATTACHMENT_BYTES),
    maxPerPrompt: positiveIntEnv(env.REVIEW_SURFACE_MAX_ATTACHMENTS_PER_PROMPT, DEFAULT_MAX_ATTACHMENTS_PER_PROMPT),
    maxPromptBytes: positiveIntEnv(env.REVIEW_SURFACE_MAX_PROMPT_ATTACHMENT_BYTES, DEFAULT_MAX_PROMPT_ATTACHMENT_BYTES),
    ttlMs: durationEnv(env.REVIEW_SURFACE_ATTACHMENT_TTL_MS, DEFAULT_ATTACHMENT_TTL_MS),
    maxDiskBytes,
    // DERIVED from the disk budget, never a separate knob: the most stored objects
    // the byte cap could ever admit is the budget divided by the minimum per-object
    // charge (an image block + a sidecar block). Deriving it means the object bound
    // can only agree with the byte cap, never contradict it - avoiding a second
    // hand-picked constant that could drift out of sync.
    maxObjects: maxDiskBytes == null ? null : Math.floor(maxDiskBytes / (2 * ATTACHMENT_ALLOC_BLOCK_BYTES)),
    // Fixed safety window (not env-tunable), so the server's periodic sweep and the
    // upload admission both refuse to cap-evict a just-written ready card.
    evictionGraceMs: ATTACHMENT_EVICTION_GRACE_MS
  };
}
function positiveIntEnv(raw, fallback) {
  const trimmed = String(raw ?? "").trim();
  if (trimmed === "") return fallback;
  const value = Math.floor(Number(trimmed));
  return Number.isFinite(value) && value >= 1 ? value : fallback;
}
function durationEnv(raw, fallback) {
  const trimmed = String(raw ?? "").trim();
  if (trimmed === "") return fallback;
  if (trimmed === "0" || trimmed.toLowerCase() === "off") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}
function diskCapEnv(raw, fallback = DEFAULT_MAX_ATTACHMENT_DISK_BYTES) {
  const trimmed = String(raw ?? "").trim();
  if (trimmed === "") return fallback;
  if (trimmed === "0" || trimmed.toLowerCase() === "off") return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  const bytes = Math.floor(value * 1024 * 1024);
  return bytes >= 1 ? bytes : fallback;
}
var ACCEPTED_IMAGE_MIME = ["image/png", "image/jpeg", "image/webp"];
function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 137 && buffer[1] === 80 && buffer[2] === 78 && buffer[3] === 71 && buffer[4] === 13 && buffer[5] === 10 && buffer[6] === 26 && buffer[7] === 10) {
    return { mime: "image/png", ext: "png" };
  }
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}
function imageDimensions(buffer, mime) {
  if (!Buffer.isBuffer(buffer)) return null;
  try {
    if (mime === "image/png") return pngDimensions(buffer);
    if (mime === "image/jpeg") return jpegDimensions(buffer);
    if (mime === "image/webp") return webpDimensions(buffer);
  } catch {
    return null;
  }
  return null;
}
function pngDimensions(b) {
  if (b.length < 24 || b.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}
function jpegDimensions(b) {
  const len = b.length;
  let offset = 2;
  while (offset + 1 < len) {
    if (b[offset] !== 255) {
      offset += 1;
      continue;
    }
    let marker = b[offset + 1];
    while (marker === 255 && offset + 2 < len) {
      offset += 1;
      marker = b[offset + 1];
    }
    offset += 2;
    if (marker === 1 || marker === 216 || marker === 217 || marker >= 208 && marker <= 215) continue;
    if (offset + 1 >= len) break;
    const segmentLength = b.readUInt16BE(offset);
    const isFrameHeader = marker >= 192 && marker <= 207 && marker !== 196 && marker !== 200 && marker !== 204;
    if (isFrameHeader) {
      if (offset + 7 >= len) break;
      return { height: b.readUInt16BE(offset + 3), width: b.readUInt16BE(offset + 5) };
    }
    offset += segmentLength;
  }
  return null;
}
function webpDimensions(b) {
  if (b.length < 25) return null;
  const fourcc = b.toString("ascii", 12, 16);
  if (fourcc === "VP8 " && b.length >= 30) {
    return { width: b.readUInt16LE(26) & 16383, height: b.readUInt16LE(28) & 16383 };
  }
  if (fourcc === "VP8L") {
    const b0 = b[21];
    const b1 = b[22];
    const b2 = b[23];
    const b3 = b[24];
    return {
      width: 1 + ((b1 & 63) << 8 | b0),
      height: 1 + ((b3 & 15) << 10 | b2 << 2 | (b1 & 192) >> 6)
    };
  }
  if (fourcc === "VP8X" && b.length >= 30) {
    return {
      width: 1 + (b[24] | b[25] << 8 | b[26] << 16),
      height: 1 + (b[27] | b[28] << 8 | b[29] << 16)
    };
  }
  return null;
}
function buildMetadata(id, file, mime, bytes, dims, name = "") {
  const image = isImageAttachmentId(id);
  return {
    id,
    type: image ? "image" : "file",
    path: file,
    mime,
    bytes,
    width: dims?.width || 0,
    height: dims?.height || 0,
    ...name ? { name } : {}
  };
}
async function readSidecarName(file) {
  try {
    const parsed = JSON.parse(await readFile4(sidecarPath(file), "utf8"));
    return typeof parsed?.name === "string" ? cleanAttachmentName(parsed.name) : "";
  } catch {
    return "";
  }
}
async function pathExists(file) {
  try {
    await stat3(file);
    return true;
  } catch (error) {
    if (error && error.code === "ENOENT") return false;
    throw error;
  }
}
function sidecarPath(file) {
  return `${file}.meta`;
}
async function writeSidecar(file, serializedMeta) {
  try {
    await writeFileAtomically2(sidecarPath(file), serializedMeta);
  } catch {
  }
}
async function readSidecarDims(file) {
  try {
    const parsed = JSON.parse(await readFile4(sidecarPath(file), "utf8"));
    const width = Number(parsed?.width);
    const height = Number(parsed?.height);
    if (Number.isFinite(width) && Number.isFinite(height) && (width > 0 || height > 0)) {
      return { width, height };
    }
  } catch {
  }
  return null;
}
async function writeFileAtomically2(file, content) {
  const temporary = `${file}.${process.pid}.${++temporaryFileId2}.tmp`;
  try {
    await writeFile2(temporary, content, { mode: ATTACHMENT_FILE_MODE });
    await rename2(temporary, file);
  } catch (error) {
    await rm2(temporary, { force: true }).catch(() => {
    });
    throw error;
  }
}
async function ensureAttachmentDir(stateDir2, key) {
  const root = path7.join(stateDir2, "attachments");
  const dir = attachmentsDir(stateDir2, key);
  await mkdir5(dir, { recursive: true, mode: ATTACHMENT_DIR_MODE });
  for (const target of [root, dir]) {
    await chmod(target, ATTACHMENT_DIR_MODE).catch(() => {
    });
  }
  return dir;
}
function statusError(message, statusCode) {
  const error = Object.assign(new Error(message), { statusCode });
  return error;
}
async function admitAttachmentCharge(stateDir2, newCharge, { ttlMs, maxDiskBytes, maxObjects, referenced, evictionGraceMs }) {
  if (maxDiskBytes == null || newCharge <= 0) return true;
  await sweepAttachments(stateDir2, {
    ttlMs,
    maxDiskBytes: Math.max(0, maxDiskBytes - newCharge),
    maxObjects,
    referenced,
    evictionGraceMs
  });
  const committed = await committedChargedBytes(stateDir2);
  return committed + newCharge <= maxDiskBytes;
}
async function writeAttachment(stateDir2, key, buffer, {
  maxBytes = DEFAULT_MAX_ATTACHMENT_BYTES,
  touchFile = utimes,
  maxDiskBytes = null,
  maxObjects = null,
  ttlMs = null,
  referenced = /* @__PURE__ */ new Set(),
  evictionGraceMs = 0,
  name = ""
} = {}) {
  if (!isValidAttachmentKey(key)) throw statusError(`invalid attachment session key: ${key}`, 400);
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw statusError("empty attachment upload", 400);
  if (buffer.length > maxBytes) throw statusError(`attachment exceeds the ${maxBytes} byte limit`, 413);
  const detected = detectImageType(buffer);
  const displayName = cleanAttachmentName(name);
  const ext = detected ? detected.ext : fileExtension(printableBaseName(name));
  const type = detected || { mime: FILE_MIME_BY_EXT[ext] || "application/octet-stream", ext };
  const id = `${crypto4.createHash("sha256").update(buffer).digest("hex")}.${type.ext}`;
  const file = attachmentFile(stateDir2, key, id);
  const dims = detected ? imageDimensions(buffer, type.mime) : null;
  const sidecarContent = JSON.stringify({
    v: 1,
    mime: type.mime,
    bytes: buffer.length,
    width: dims?.width || 0,
    height: dims?.height || 0,
    ...displayName ? { name: displayName } : {}
  });
  const protectedRefs = new Set(referenced);
  protectedRefs.add(`${key}/${id}`);
  const admission = { ttlMs, maxDiskBytes, maxObjects, referenced: protectedRefs, evictionGraceMs };
  const isNew = !await pathExists(file);
  if (isNew) {
    const newCharge = allocatedBytes(buffer.length) + allocatedBytes(sidecarContent.length);
    if (!await admitAttachmentCharge(stateDir2, newCharge, admission)) {
      throw statusError("attachment storage is full", 507);
    }
    await ensureAttachmentDir(stateDir2, key);
    await writeFileAtomically2(file, buffer);
    await writeSidecar(file, sidecarContent);
  } else {
    const now = /* @__PURE__ */ new Date();
    try {
      await touchFile(file, now, now);
    } catch {
      await writeFileAtomically2(file, buffer);
    }
    if (!await pathExists(sidecarPath(file))) {
      if (await admitAttachmentCharge(stateDir2, allocatedBytes(sidecarContent.length), admission)) {
        await writeSidecar(file, sidecarContent);
      }
    }
  }
  return buildMetadata(id, file, type.mime, buffer.length, dims, displayName);
}
async function resolveAttachment(stateDir2, key, id) {
  if (!isValidAttachmentKey(key) || !isValidAttachmentId(id)) return null;
  const file = attachmentFile(stateDir2, key, id);
  let info;
  try {
    info = await stat3(file);
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
  if (!info.isFile()) return null;
  const mime = mimeOfId(id);
  const image = isImageAttachmentId(id);
  const dims = image ? await readSidecarDims(file) ?? await readDimensions(file, mime) : null;
  return buildMetadata(id, file, mime, info.size, dims, await readSidecarName(file));
}
async function statAttachmentForServe(stateDir2, key, id) {
  if (!isValidAttachmentKey(key) || !isValidAttachmentId(id)) return null;
  const file = attachmentFile(stateDir2, key, id);
  try {
    const info = await stat3(file);
    if (!info.isFile()) return null;
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
  return {
    file,
    mime: mimeOfId(id),
    image: isImageAttachmentId(id),
    name: isImageAttachmentId(id) ? "" : await readSidecarName(file)
  };
}
async function readDimensions(file, mime) {
  try {
    return imageDimensions(await readFile4(file), mime);
  } catch {
    return null;
  }
}
async function removeAttachment(stateDir2, key, id) {
  if (!isValidAttachmentKey(key) || !isValidAttachmentId(id)) return false;
  const file = attachmentFile(stateDir2, key, id);
  await rm2(sidecarPath(file), { force: true }).catch(() => {
  });
  try {
    await rm2(file);
    return true;
  } catch (error) {
    if (error && error.code === "ENOENT") return false;
    throw error;
  }
}
async function listAttachments(stateDir2) {
  const root = path7.join(stateDir2, "attachments");
  const sessionDirs = await readdirSafe(root);
  const files = [];
  for (const dirent of sessionDirs) {
    if (!dirent.isDirectory() || !isValidAttachmentKey(dirent.name)) continue;
    const dir = path7.join(root, dirent.name);
    for (const entry of await readdirSafe(dir)) {
      if (!entry.isFile() || !isValidAttachmentId(entry.name)) continue;
      const filePath = path7.join(dir, entry.name);
      try {
        const info = await stat3(filePath);
        let sidecarBytes = 0;
        try {
          sidecarBytes = (await stat3(sidecarPath(filePath))).size;
        } catch {
        }
        files.push({
          key: dirent.name,
          id: entry.name,
          path: filePath,
          bytes: info.size,
          chargedBytes: allocatedBytes(info.size) + (sidecarBytes > 0 ? allocatedBytes(sidecarBytes) : 0),
          mtimeMs: info.mtimeMs
        });
      } catch {
      }
    }
  }
  return files;
}
async function sweepAttachments(stateDir2, options = {}) {
  const {
    ttlMs = DEFAULT_ATTACHMENT_TTL_MS,
    maxDiskBytes = null,
    maxObjects = null,
    referenced = /* @__PURE__ */ new Set(),
    now = Date.now(),
    // A freshly written attachment may be a "ready card" the user dropped into the
    // composer but has not queued on a prompt yet, so it is unreferenced. Cap eviction
    // otherwise deletes it out from under the imminent Send (unrecoverable not-found).
    // Files younger than this grace are never cap-evicted; 0 disables the grace so the
    // pure mechanism (and its tests) evict oldest-unreferenced regardless of age.
    evictionGraceMs = 0
  } = options;
  const files = await listAttachments(stateDir2);
  let deleted = 0;
  let freedBytes = 0;
  const survivors = [];
  for (const file of files) {
    const isReferenced = referenced.has(`${file.key}/${file.id}`);
    const expired = ttlMs != null && now - file.mtimeMs > ttlMs;
    if (!isReferenced && expired) {
      if (await removeFile(file.path)) {
        deleted += 1;
        freedBytes += file.bytes;
      } else {
        survivors.push({ ...file, referenced: false });
      }
    } else {
      survivors.push({ ...file, referenced: isReferenced });
    }
  }
  let chargedTotal = survivors.reduce((sum, file) => sum + file.chargedBytes, 0);
  let objectCount = survivors.length;
  const evictOldestUnreferenced = async (overBudget) => {
    const evictable = survivors.filter((file) => {
      if (file.evicted || file.referenced) return false;
      if (evictionGraceMs > 0 && now - file.mtimeMs < evictionGraceMs) return false;
      return true;
    }).sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const file of evictable) {
      if (!overBudget()) break;
      if (await removeFile(file.path)) {
        file.evicted = true;
        deleted += 1;
        freedBytes += file.bytes;
        chargedTotal -= file.chargedBytes;
        objectCount -= 1;
      }
    }
  };
  if (maxDiskBytes != null) {
    await evictOldestUnreferenced(() => chargedTotal > maxDiskBytes);
  }
  if (maxObjects != null) {
    await evictOldestUnreferenced(() => objectCount > maxObjects);
  }
  const orphans = await reapOrphanFiles(stateDir2, now);
  deleted += orphans.deleted;
  freedBytes += orphans.freedBytes;
  await pruneEmptyDirs(path7.join(stateDir2, "attachments"));
  return { deleted, freedBytes };
}
async function committedChargedBytes(stateDir2) {
  const root = path7.join(stateDir2, "attachments");
  let total = 0;
  for (const dirent of await readdirSafe(root)) {
    if (!dirent.isDirectory() || !isValidAttachmentKey(dirent.name)) continue;
    const dir = path7.join(root, dirent.name);
    for (const entry of await readdirSafe(dir)) {
      if (!entry.isFile()) continue;
      try {
        total += allocatedBytes((await stat3(path7.join(dir, entry.name))).size);
      } catch {
      }
    }
  }
  return total;
}
async function reapOrphanFiles(stateDir2, now) {
  const root = path7.join(stateDir2, "attachments");
  let deleted = 0;
  let freedBytes = 0;
  for (const dirent of await readdirSafe(root)) {
    if (!dirent.isDirectory() || !isValidAttachmentKey(dirent.name)) continue;
    const dir = path7.join(root, dirent.name);
    const entries = await readdirSafe(dir);
    const present = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = path7.join(dir, entry.name);
      const sidecarMatch = SIDECAR_ORPHAN_RE.exec(entry.name);
      try {
        if (TEMP_FILE_RE.test(entry.name)) {
          const info = await stat3(filePath);
          if (now - info.mtimeMs <= ATTACHMENT_TEMP_GRACE_MS) continue;
          if (await removeFile(filePath)) {
            deleted += 1;
            freedBytes += info.size;
          }
        } else if (sidecarMatch && !present.has(sidecarMatch[1])) {
          const info = await stat3(filePath);
          if (await removeFile(filePath)) {
            deleted += 1;
            freedBytes += info.size;
          }
        }
      } catch {
      }
    }
  }
  return { deleted, freedBytes };
}
async function readdirSafe(dir) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    throw error;
  }
}
async function removeFile(file) {
  await rm2(sidecarPath(file), { force: true }).catch(() => {
  });
  try {
    await rm2(file, { force: true });
    return true;
  } catch {
    return false;
  }
}
async function pruneEmptyDirs(root) {
  for (const dirent of await readdirSafe(root)) {
    if (!dirent.isDirectory()) continue;
    const dir = path7.join(root, dirent.name);
    try {
      if ((await readdir(dir)).length === 0) await rm2(dir, { recursive: true, force: true });
    } catch {
    }
  }
}

// src/queue-store.js
import { mkdir as mkdir6, readdir as readdir2, readFile as readFile5, rename as rename3, rm as rm3, writeFile as writeFile3 } from "node:fs/promises";
import path8 from "node:path";
var KEY_RE3 = /^[0-9a-f]{16}$/;
var temporaryFileId3 = 0;
var QueueStore = class {
  /**
   * @param {string} stateDir
   * @param {<T>(fn: () => Promise<T>) => Promise<T>} runExclusive the session store's lock
   */
  constructor(stateDir2, runExclusive) {
    this.dir = path8.join(stateDir2, "queues");
    this.runExclusive = runExclusive;
  }
  /** @param {string} key */
  #file(key) {
    if (!KEY_RE3.test(String(key))) throw new Error(`invalid session key: ${key}`);
    return path8.join(this.dir, `${key}.json`);
  }
  /**
   * The page's queued notes and the revision that counts accepted writes; an empty list at
   * revision 0 when nothing was ever stored.
   * @param {string} key
   * @returns {Promise<{ items: any[], revision: number }>}
   */
  async read(key) {
    try {
      const stored = JSON.parse(await readFile5(this.#file(key), "utf8"));
      return {
        items: Array.isArray(stored.items) ? stored.items : [],
        revision: Number.isInteger(stored.revision) ? stored.revision : 0
      };
    } catch (error) {
      if (
        /** @type {any} */
        error?.code === "ENOENT"
      ) return { items: [], revision: 0 };
      throw error;
    }
  }
  /** @param {string} key @param {any[]} items @param {number} revision */
  async #write(key, items, revision) {
    await mkdir6(this.dir, { recursive: true, mode: 448 });
    const file = this.#file(key);
    const temporary = `${file}.${process.pid}.${++temporaryFileId3}.tmp`;
    try {
      await writeFile3(temporary, JSON.stringify({ items, revision, updated_at: (/* @__PURE__ */ new Date()).toISOString() }), {
        mode: 384
      });
      await rename3(temporary, file);
    } catch (error) {
      await rm3(temporary, { force: true }).catch(() => {
      });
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
    const refs = /* @__PURE__ */ new Set();
    let names;
    try {
      names = await readdir2(this.dir);
    } catch (error) {
      if (
        /** @type {any} */
        error?.code === "ENOENT"
      ) return refs;
      throw error;
    }
    for (const name of names) {
      const key = name.endsWith(".json") ? name.slice(0, -5) : "";
      if (!KEY_RE3.test(key)) continue;
      const { items } = await this.read(key).catch(() => ({ items: [] }));
      for (const note of items) {
        for (const ref of note?.attachments || []) if (ref?.id) refs.add(`${key}/${ref.id}`);
      }
    }
    return refs;
  }
};

// src/session-store.js
var MAX_PUSHED_NOTES = 50;
var LAYOUT_WARNINGS_TARGET_TYPE = "layout-warnings";
var MAX_ARTIFACT_FAILURES = 20;
var ATTACHMENT_DELIVERY_GRACE_MS = 60 * 60 * 1e3;
var MAX_REQUEST_ATTACHMENT_REFS = 256;
var MAX_DELIVERED_ATTACHMENTS = 256;
var SessionStore = class {
  constructor(file) {
    this.file = file;
    this.journalFile = path9.join(path9.dirname(file), "feedback-journal.jsonl");
    this.lock = new AsyncMutex();
    this.artifactLoads = /* @__PURE__ */ new Map();
    this.chromeLoadContexts = /* @__PURE__ */ new Map();
    this.queueStore = new QueueStore(path9.dirname(file), (fn) => this.runExclusive(fn));
  }
  // The parsed state.json the read-only accessors share, kept until the file changes. Parsing it
  // is what every read cost - about 4 ms at 700 KB, under the lock, so a fleet asking a hundred
  // pages' agent status waited 0.4 s. Keyed by inode, size and mtime rather than by this store's
  // own writes, because the CLI writes the same file from another process. Frozen, because it is
  // shared: anything that changes a session does a read-modify-write, which reads afresh.
  #snapshot = null;
  async listSessions() {
    return this.runExclusive(async () => {
      const state = await this.readSnapshot();
      return Object.values(state.sessions).sort((a, b) => a.file.localeCompare(b.file));
    });
  }
  async findByFile(file) {
    const absolute = await canonicalFile(file);
    return this.runExclusive(async () => {
      const state = await this.readSnapshot();
      return state.sessions[sessionKey(absolute)] || null;
    });
  }
  async findByKey(key) {
    return this.runExclusive(async () => {
      const state = await this.readSnapshot();
      return state.sessions[key] || null;
    });
  }
  // `options.delivery` is how this session's feedback leaves: "poll" (an agent holds a long poll,
  // the default) or "push" (the host collects sends from the outbox on its own clock, so nobody
  // ever holds a poll and "not listening" would be false). Omitted keeps whatever was stored.
  async upsertSession(file, url, options = {}) {
    const absolute = await canonicalFile(file);
    return this.lock.runExclusive(() => this.#upsertSessionLocked(absolute, url, options));
  }
  async #upsertSessionLocked(absolute, url, options = {}) {
    const key = sessionKey(absolute);
    const state = await this.readState();
    const existing = state.sessions[key] || {};
    const existingPrompts = existing.prompts || [];
    const existingStatus = existing.status === "ended" ? "open" : existing.status || "open";
    const session = {
      key,
      file: absolute,
      url,
      status: existingStatus === "feedback" && existingPrompts.length === 0 ? "open" : existingStatus,
      pending_prompts: existing.pending_prompts || 0,
      prompts: existingPrompts,
      // The warning inbox is durable review state, not deliverable feedback: reopening a session
      // must never silently drop unresolved warnings the user has not triaged yet.
      layout_warnings: normalizeStoredWarnings(existing.layout_warnings),
      artifact_revision: normalizeRevision(existing.artifact_revision),
      artifact_failures: Array.isArray(existing.artifact_failures) ? existing.artifact_failures : [],
      // Carried across a reopen on purpose: this list is what keeps a just-delivered
      // attachment out of the sweeper's reach, and re-opening the artifact during the
      // grace window would otherwise erase that protection while the agent is still
      // reading the path. Every field this constructor omits is silently dropped, so
      // any new session field must be added here too.
      delivered_attachments: Array.isArray(existing.delivered_attachments) ? existing.delivered_attachments : [],
      dom_snapshot: existing.dom_snapshot || "",
      chat: existing.chat || [],
      // When a browser last loaded this page: the home page's "unopened" filter compares it
      // with the file's last write, so a reopen by the agent must not reset it.
      ...existing.viewed_at ? { viewed_at: existing.viewed_at } : {},
      // A thread put away by the reader: kept across a reopen, cleared by a new message
      ...existing.archived ? { archived: true } : {},
      ...Array.isArray(existing.pushed_notes) && existing.pushed_notes.length > 0 ? { pushed_notes: existing.pushed_notes } : {},
      delivery: normalizeDelivery(options.delivery) || normalizeDelivery(existing.delivery) || "poll",
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    state.sessions[key] = session;
    await this.writeState(state);
    return session;
  }
  // `options.resolveAttachment(key, id) => Promise<metadata|null>` is the trust
  // boundary for image attachments: a prompt only ever carries the client's
  // claimed `id` (and display `name`); every authoritative field (absolute path,
  // mime, byte size, dimensions) is re-derived from disk here, so a crafted
  // `/prompts` POST cannot point an attachment at an arbitrary file. Without a
  // resolver, unresolved attachments are dropped rather than trusted.
  async queuePrompts(key, payload, options = {}) {
    return this.lock.runExclusive(() => this.#queuePromptsLocked(key, payload, options));
  }
  async #queuePromptsLocked(key, payload, options) {
    const state = await this.readState();
    const session = state.sessions[key];
    if (!session) {
      return null;
    }
    const prompts = Array.isArray(payload.prompts) ? payload.prompts : [];
    const shouldEndSession = Boolean(payload.endSession || payload.end_session);
    const restoring = options.restore === true;
    const alreadyEnded = session.status === "ended";
    if (alreadyEnded && !restoring) {
      return { ended: true, ended_by: session.ended_by };
    }
    const normalized = prompts.map(normalizePrompt);
    const normalizedPrompts = normalized.map((entry) => entry.prompt);
    const rejected = boundAttachmentRefs(normalized, options);
    if (!rejected.length) {
      for (const prompt of normalizedPrompts) {
        const { resolved, rejected: promptRejected } = await resolvePromptAttachments(prompt.attachments, key, options);
        if (promptRejected.length) rejected.push(...promptRejected);
        if (resolved.length > 0) prompt.attachments = resolved;
        else delete prompt.attachments;
      }
    }
    if (rejected.length) {
      return {
        rejected: rejected.slice(0, MAX_REPORTED_ATTACHMENT_REJECTIONS),
        caps: {
          maxPerPrompt: Number.isFinite(options.maxPerPrompt) ? options.maxPerPrompt : null,
          maxPromptBytes: Number.isFinite(options.maxPromptBytes) ? options.maxPromptBytes : null
        }
      };
    }
    if (!restoring && normalizedPrompts.length > 0) delete session.archived;
    const revision = normalizeRevision(session.artifact_revision);
    const at = (/* @__PURE__ */ new Date()).toISOString();
    let warnings = normalizeStoredWarnings(session.layout_warnings);
    let acceptedPrompts;
    if (restoring) {
      acceptedPrompts = normalizedPrompts;
    } else {
      const layoutPlans = [];
      const conflicts = /* @__PURE__ */ new Set();
      for (const prompt of normalizedPrompts) {
        const warningIds = layoutWarningPromptIds(prompt);
        if (warningIds === null) {
          layoutPlans.push({
            prompt,
            warningIds: null,
            expectedRevision: null,
            conflicts: [],
            queueIds: [],
            hadKnownWarning: false
          });
          continue;
        }
        const plan = planLayoutWarningPrompt(warnings, prompt, revision);
        for (const id of plan.conflicts) conflicts.add(id);
        layoutPlans.push({ prompt, ...plan });
      }
      if (conflicts.size > 0) {
        return {
          conflict: true,
          session,
          warning_ids: [...conflicts],
          warnings: serializeLayoutWarnings(warnings)
        };
      }
      acceptedPrompts = [];
      for (const plan of layoutPlans) {
        if (plan.warningIds === null) {
          acceptedPrompts.push(plan.prompt);
          continue;
        }
        const result = queueLayoutWarnings(warnings, plan.queueIds, { revision, at });
        warnings = result.warnings;
        if (result.queued.length > 0 || !plan.hadKnownWarning) acceptedPrompts.push(plan.prompt);
      }
    }
    session.layout_warnings = warnings;
    const userMessages = restoring ? [] : acceptedPrompts.filter((prompt) => prompt.tag === "message" && (prompt.prompt || prompt.attachments?.length)).map((prompt) => ({
      role: "user",
      text: prompt.prompt || attachmentOnlyLabel(prompt.attachments),
      at: (/* @__PURE__ */ new Date()).toISOString(),
      // the files sent with it show under the message in the chat (driver, round 45)
      ...Array.isArray(prompt.attachments) && prompt.attachments.length ? { attachments: prompt.attachments.map((a) => ({ id: a.id, name: a.name || "" })) } : {}
    }));
    const existingPrompts = Array.isArray(session.prompts) ? session.prompts : [];
    session.prompts = restoring ? [...acceptedPrompts, ...existingPrompts] : [...existingPrompts, ...acceptedPrompts];
    session.chat = [...session.chat || [], ...userMessages];
    if (restoring) {
      const restoredFailures = Array.isArray(payload.artifact_failures) ? JSON.parse(JSON.stringify(payload.artifact_failures)) : [];
      const existingFailures = Array.isArray(session.artifact_failures) ? session.artifact_failures : [];
      session.artifact_failures = mergeArtifactFailures(restoredFailures, existingFailures).failures;
    }
    session.pending_prompts = session.prompts.length;
    const restoredSnapshot = String(payload.domSnapshot || payload.dom_snapshot || "");
    if (!restoring || existingPrompts.length === 0 && !session.dom_snapshot) {
      session.dom_snapshot = restoredSnapshot;
    }
    session.status = shouldEndSession || alreadyEnded ? "ended" : session.prompts.length > 0 || restoring && Array.isArray(session.artifact_failures) && session.artifact_failures.length > 0 ? "feedback" : "open";
    if (shouldEndSession) session.ended_by = "user";
    session.updated_at = (/* @__PURE__ */ new Date()).toISOString();
    if (!restoring && acceptedPrompts.length > 0) {
      await appendFile3(
        this.journalFile,
        JSON.stringify({
          at,
          key,
          file: session.file,
          dom_snapshot: restoredSnapshot,
          prompts: acceptedPrompts,
          ...shouldEndSession ? { end_session: true } : {}
        }) + "\n"
      );
    }
    await this.writeState(state);
    return session;
  }
  /**
   * Read this session's accepted prompt batches from the append-only journal,
   * oldest first. A torn trailing line (a reader racing an append from another
   * process) is skipped rather than failing the whole read.
   * @param {string} key
   * @param {{ limit?: number }} [options]
   * @returns {Promise<any[]>}
   */
  async readFeedbackJournal(key, { limit } = {}) {
    let raw;
    try {
      raw = await readFile6(this.journalFile, "utf8");
    } catch (error) {
      if (
        /** @type {NodeJS.ErrnoException} */
        error.code === "ENOENT"
      ) return [];
      throw error;
    }
    const batches = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      if (record && record.key === key) batches.push(record);
    }
    return Number.isFinite(limit) && limit >= 0 ? batches.slice(-limit) : batches;
  }
  async issueReviewerHandoff(key) {
    return this.runExclusive(async () => {
      const state = await this.readSnapshot();
      const session = state.sessions[key];
      if (!session) {
        return null;
      }
      const chromeLoadToken = crypto5.randomBytes(24).toString("base64url");
      this.chromeLoadContexts.set(key, chromeLoadToken);
      const activeLoad = this.artifactLoads.get(key);
      return {
        session,
        chrome_load_token: chromeLoadToken,
        artifact_revision: activeLoad?.artifactRevision ?? normalizeRevision(session.artifact_revision),
        artifact_load_token: activeLoad?.artifactLoadToken || "",
        artifact_load_sequence: activeLoad?.requestSequence || 0
      };
    });
  }
  /** @returns {Promise<any>} */
  async beginArtifactLoad(key, { requestId = "", requestSequence = 0, handoffToken = "" } = {}) {
    return this.runExclusive(async () => {
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session) {
        return null;
      }
      const normalizedRequestId = String(requestId || "");
      const parsedRequestSequence = Number(requestSequence);
      const normalizedRequestSequence = Number.isSafeInteger(parsedRequestSequence) && parsedRequestSequence > 0 ? parsedRequestSequence : 0;
      const normalizedHandoffToken = String(handoffToken || "");
      const activeHandoffToken = this.chromeLoadContexts.get(key) || "";
      const activeLoad = this.artifactLoads.get(key);
      const staleResult = (status) => ({
        session,
        stale: status,
        artifact_revision: activeLoad?.artifactRevision ?? normalizeRevision(session.artifact_revision),
        artifact_load_token: activeLoad?.artifactLoadToken || ""
      });
      if (!activeHandoffToken || !normalizedHandoffToken) {
        return staleResult("no-handoff");
      }
      if (normalizedHandoffToken !== activeHandoffToken) {
        return staleResult("superseded");
      }
      if (normalizedRequestId && activeLoad?.requestId === normalizedRequestId && activeLoad.handoffToken === normalizedHandoffToken) {
        return {
          session,
          artifact_revision: activeLoad.artifactRevision,
          artifact_load_token: activeLoad.artifactLoadToken
        };
      }
      if (normalizedRequestSequence > 0 && activeLoad?.handoffToken === normalizedHandoffToken && activeLoad.requestSequence > normalizedRequestSequence) {
        return staleResult("out-of-order");
      }
      const artifactRevision = normalizeRevision(session.artifact_revision) + 1;
      const artifactLoadToken = crypto5.randomBytes(24).toString("base64url");
      this.artifactLoads.set(key, {
        artifactRevision,
        artifactLoadToken,
        lastPassSequence: 0,
        requestId: normalizedRequestId,
        requestSequence: normalizedRequestSequence,
        handoffToken: normalizedHandoffToken
      });
      session.artifact_revision = artifactRevision;
      session.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      session.viewed_at = session.updated_at;
      await this.writeState(state);
      return { session, artifact_revision: artifactRevision, artifact_load_token: artifactLoadToken };
    });
  }
  async verifyArtifactLoad(key, artifactLoadToken, artifactRevision) {
    return this.runExclusive(async () => {
      const state = await this.readSnapshot();
      const session = state.sessions[key];
      if (!session) {
        return null;
      }
      const load = this.artifactLoads.get(key);
      const revision = parseRevisionValue(artifactRevision);
      const valid = Boolean(
        load && String(artifactLoadToken || "") && String(artifactLoadToken) === load.artifactLoadToken && revision === load.artifactRevision
      );
      return {
        session,
        valid,
        artifact_revision: load?.artifactRevision ?? normalizeRevision(session.artifact_revision),
        artifact_load_token: load?.artifactLoadToken || ""
      };
    });
  }
  // Fold one browser diagnostic pass into the passive warning inbox. This deliberately does NOT
  // touch session status or queue feedback: detection alone must never wake an agent.
  /**
   * @param {{ viewportClasses?: string[] }} [options]
   */
  async recordLayoutDiagnostics(key, payload, options = {}) {
    return this.runExclusive(async () => {
      const viewportClasses = options.viewportClasses;
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session) {
        return null;
      }
      const revision = normalizeRevision(session.artifact_revision);
      const load = this.artifactLoads.get(key);
      const artifactLoadToken = String(payload?.artifact_load_token || payload?.artifactLoadToken || "");
      const reportedRevision = parseDiagnosticRevision(payload);
      const passSequence = parsePassSequence(payload);
      if (!load || artifactLoadToken !== load.artifactLoadToken || !reportedRevision.present || reportedRevision.value !== load.artifactRevision || !passSequence.present || passSequence.value <= load.lastPassSequence) {
        return {
          session,
          changed: false,
          stale: true,
          warnings: serializeLayoutWarnings(session.layout_warnings)
        };
      }
      load.lastPassSequence = passSequence.value;
      const at = (/* @__PURE__ */ new Date()).toISOString();
      const pass = applyDiagnosticPass(session.layout_warnings, {
        complete: payload.complete !== false,
        targetPresenceComplete: payload.target_presence_complete === true || payload.targetPresenceComplete === true,
        viewportWidth: payload.viewport_width ?? payload.viewportWidth,
        findings: payload.findings || payload.layout_warnings || payload.layoutWarnings || [],
        revision,
        at
      });
      let warnings = pass.warnings;
      let changed = pass.changed;
      if (viewportClasses) {
        const obsolete = markObsoleteViewportWarnings(warnings, viewportClasses, { at, revision });
        warnings = obsolete.warnings;
        changed = changed || obsolete.changed;
      }
      if (!changed) {
        return { session, changed: false, warnings: serializeLayoutWarnings(warnings) };
      }
      session.layout_warnings = warnings;
      session.updated_at = at;
      await this.writeState(state);
      return { session, changed: true, warnings: serializeLayoutWarnings(warnings) };
    });
  }
  // Prepare the user's explicit triage action. The ordinary prompt queue commits it when sent.
  async prepareLayoutWarningFixes(key, ids) {
    return this.runExclusive(async () => {
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session) {
        return null;
      }
      const revision = normalizeRevision(session.artifact_revision);
      const at = (/* @__PURE__ */ new Date()).toISOString();
      const result = queueLayoutWarnings(session.layout_warnings, ids, { revision, at });
      if (!result.queued.length) {
        return { session, queued: [], prompt: null, warnings: serializeLayoutWarnings(session.layout_warnings) };
      }
      return {
        session,
        queued: result.queued,
        prompt: layoutWarningPromptPayload(result.queued),
        warnings: serializeLayoutWarnings(session.layout_warnings)
      };
    });
  }
  async dismissLayoutWarning(key, id) {
    return this.runExclusive(async () => {
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session) {
        return null;
      }
      const revision = normalizeRevision(session.artifact_revision);
      const result = dismissLayoutWarning(session.layout_warnings, id, { revision });
      if (!result.changed) {
        return { session, changed: false, warnings: serializeLayoutWarnings(session.layout_warnings) };
      }
      session.layout_warnings = result.warnings;
      session.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      await this.writeState(state);
      return { session, changed: true, warnings: serializeLayoutWarnings(result.warnings) };
    });
  }
  // The narrow fatal path: failures that make the review itself unusable (the artifact cannot be
  // served, or one of its own local assets cannot be loaded). These are NOT layout findings and
  // do not enter the passive inbox - they still reach the agent immediately, because there is no
  // usable review for the user to triage from.
  async recordArtifactFailures(key, payload) {
    return this.runExclusive(async () => {
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session) {
        return null;
      }
      const load = this.artifactLoads.get(key);
      const artifactLoadToken = String(payload?.artifact_load_token || payload?.artifactLoadToken || "");
      const reportedRevision = parseDiagnosticRevision(payload);
      if (!load || artifactLoadToken !== load.artifactLoadToken || !reportedRevision.present || reportedRevision.value !== load.artifactRevision) {
        return { session, changed: false, stale: true };
      }
      if (session.status === "ended") return { session, changed: false };
      const normalized = normalizeArtifactFailures(payload?.failures);
      const previous = Array.isArray(session.artifact_failures) ? session.artifact_failures : [];
      const { failures, changed } = mergeArtifactFailures(previous, normalized);
      if (!changed) {
        return { session, changed: false };
      }
      session.artifact_failures = failures;
      session.status = "feedback";
      session.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      await this.writeState(state);
      return { session, changed: true };
    });
  }
  async listLayoutWarnings(key) {
    return this.runExclusive(async () => {
      const state = await this.readSnapshot();
      const session = state.sessions[key];
      if (!session) return null;
      return {
        warnings: serializeLayoutWarnings(session.layout_warnings),
        revision: normalizeRevision(session.artifact_revision)
      };
    });
  }
  async hasOutstandingLayoutRepairs(key) {
    return this.runExclusive(async () => {
      const state = await this.readSnapshot();
      const session = state.sessions[key];
      if (!session) return false;
      return normalizeStoredWarnings(session.layout_warnings).some(hasOutstandingRepairRequest);
    });
  }
  /** @returns {Promise<any>} */
  async takeFeedback(key) {
    return this.runExclusive(async () => {
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session) {
        return { status: "missing" };
      }
      const prompts = session.prompts || [];
      const artifactFailures = Array.isArray(session.artifact_failures) ? session.artifact_failures : [];
      const alreadyEnded = session.status === "ended";
      if (prompts.length === 0 && artifactFailures.length === 0) {
        if (alreadyEnded) return { status: "ended", ended_by: session.ended_by };
        return session.archived ? { status: "archived" } : { status: "waiting" };
      }
      const result = {
        status: "feedback",
        dom_snapshot: session.dom_snapshot || "",
        prompts,
        ...artifactFailures.length > 0 ? { artifact_failures: artifactFailures } : {},
        ...alreadyEnded ? { session_ended: true, ended_by: session.ended_by } : {}
      };
      const deliveredNow = Date.now();
      const deliveredIds = /* @__PURE__ */ new Set();
      for (const prompt of prompts) {
        for (const attachment of prompt.attachments || []) {
          if (attachment?.id) deliveredIds.add(attachment.id);
        }
      }
      const carried = (session.delivered_attachments || []).filter(
        (entry) => entry && entry.id && !deliveredIds.has(entry.id) && deliveredNow - Number(entry.at) <= ATTACHMENT_DELIVERY_GRACE_MS
      ).map((entry) => ({ id: entry.id, at: Number(entry.at) })).sort((a, b) => a.at - b.at);
      const current = [...deliveredIds].map((id) => ({ id, at: deliveredNow }));
      const historyRoom = Math.max(0, MAX_DELIVERED_ATTACHMENTS - current.length);
      session.delivered_attachments = [...carried.slice(-historyRoom), ...current];
      session.prompts = [];
      session.artifact_failures = [];
      session.pending_prompts = 0;
      session.dom_snapshot = "";
      if (!alreadyEnded) {
        session.status = "open";
      }
      session.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      await this.writeState(state);
      return result;
    });
  }
  // `endedBy` distinguishes a human ending review from the browser chrome ("user") from an
  // agent explicitly closing the loop via `review-surface end` ("agent"). Only a user-initiated end
  // blocks a plain reopen - see `SessionStore` callers in server.js.
  /**
   * Put a thread away, or bring it back (driver, round 24: archive rather than end for good).
   * Archived, its agent's poll returns "archived" so the agent can stop; nothing is ended, and a
   * new message clears the flag (`queuePrompts`).
   * @param {string} key
   * @param {boolean} archived
   */
  async setArchived(key, archived) {
    return this.runExclusive(async () => {
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session) return null;
      if (archived) session.archived = true;
      else delete session.archived;
      session.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      await this.writeState(state);
      return session;
    });
  }
  async endSession(key, endedBy = "agent") {
    return this.runExclusive(async () => {
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session) {
        return null;
      }
      const existingEndedBy = session.status === "ended" ? session.ended_by : void 0;
      const nextEndedBy = endedBy === "user" || existingEndedBy === "user" ? "user" : "agent";
      session.status = "ended";
      session.ended_by = nextEndedBy;
      session.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      await this.writeState(state);
      return session;
    });
  }
  /**
   * The agent's turn ended without a reply in the chat: its trailing thinking is no longer live.
   * @param {string} key
   */
  async endAgentTurn(key) {
    return this.runExclusive(async () => {
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session) return null;
      session.turn_ended_at = (/* @__PURE__ */ new Date()).toISOString();
      await this.writeState(state);
      return session;
    });
  }
  /**
   * The agent's thinking, shown in the page's chat window as it works. Stored in the chat with its
   * own role, so it is never counted as a reply and never decides whose turn it is.
   * @param {string} key
   * @param {string} text
   */
  async addAgentThinking(key, text) {
    return this.runExclusive(async () => {
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session) return null;
      session.chat = [
        ...session.chat || [],
        { role: "thinking", text: String(text || ""), at: (/* @__PURE__ */ new Date()).toISOString() }
      ];
      session.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      await this.writeState(state);
      return session;
    });
  }
  /**
   * A note an agent sent to this page's queue from a side thread. It waits here until a tab of the
   * page claims it (`claimPushedNotes`) and puts it in that tab's queue, where the reader edits,
   * removes or sends it like a note of their own. Returns the note, or null for no such session.
   * @param {string} key
   * @param {Record<string, unknown>} prompt
   */
  async pushQueuedNote(key, prompt) {
    return this.runExclusive(async () => {
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session) return null;
      const note = {
        id: "n" + crypto5.randomUUID().replaceAll("-", "").slice(0, 20),
        prompt,
        at: (/* @__PURE__ */ new Date()).toISOString()
      };
      session.pushed_notes = [...session.pushed_notes || [], note].slice(-MAX_PUSHED_NOTES);
      session.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      await this.writeState(state);
      return note;
    });
  }
  /** The notes waiting for a tab of this page to claim them. @param {string} key */
  async pendingPushedNotes(key) {
    const session = await this.findByKey(key);
    return session?.pushed_notes || [];
  }
  /**
   * Hand the waiting notes named by `ids` to one tab: each is claimed once, so two open tabs never
   * both queue it. Returns the notes this call claimed.
   * @param {string} key
   * @param {string[]} ids
   */
  async claimPushedNotes(key, ids) {
    return this.runExclusive(async () => {
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session || !Array.isArray(session.pushed_notes)) return [];
      const wanted = new Set(ids);
      const claimed = session.pushed_notes.filter((note) => wanted.has(note.id));
      if (claimed.length === 0) return [];
      session.pushed_notes = session.pushed_notes.filter((note) => !wanted.has(note.id));
      await this.writeState(state);
      return claimed;
    });
  }
  async addAgentReply(key, text) {
    return this.runExclusive(async () => {
      const state = await this.readState();
      const session = state.sessions[key];
      if (!session) {
        return null;
      }
      session.chat = [
        ...session.chat || [],
        { role: "agent", text: String(text || ""), at: (/* @__PURE__ */ new Date()).toISOString() }
      ];
      delete session.archived;
      session.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      await this.writeState(state);
      return session;
    });
  }
  /**
   * @template T
   * @param {() => Promise<T>} operation
   * @returns {Promise<T>}
   */
  runExclusive(operation) {
    return this.lock.runExclusive(operation);
  }
  // `key/id` strings for every attachment still referenced by a pending prompt,
  // across all sessions. The attachment sweeper and delete use this so they never
  // reap a file that belongs to a queued-but-undelivered prompt. Delivered prompts
  // are cleared from `prompts` by takeFeedback, so their attachments become
  // sweep-eligible. This is a pure read and must NOT take `this.lock`: the server
  // calls it from inside `runExclusive`, so self-locking would deadlock; running it
  // there keeps its snapshot atomic with the subsequent disk delete.
  // Every attachment the sweeper must not touch: those still queued on a pending
  // prompt, plus those handed to the agent within the delivery grace window.
  async referencedAttachmentIds({ now = Date.now() } = {}) {
    const state = await this.readState();
    const referenced = /* @__PURE__ */ new Set();
    for (const session of Object.values(state.sessions)) {
      for (const prompt of session.prompts || []) {
        for (const attachment of prompt.attachments || []) {
          if (attachment && attachment.id) referenced.add(`${session.key}/${attachment.id}`);
        }
      }
      for (const delivered of session.delivered_attachments || []) {
        if (!delivered || !delivered.id) continue;
        if (now - Number(delivered.at) <= ATTACHMENT_DELIVERY_GRACE_MS) {
          referenced.add(`${session.key}/${delivered.id}`);
        }
      }
    }
    if (this.queueStore) for (const ref of await this.queueStore.attachmentRefs()) referenced.add(ref);
    return referenced;
  }
  async readState() {
    try {
      const raw = await readFile6(this.file, "utf8");
      const parsed = JSON.parse(raw);
      return { sessions: parsed.sessions || {} };
    } catch (error) {
      if (error && error.code === "ENOENT") {
        return { sessions: {} };
      }
      throw error;
    }
  }
  async readSnapshot() {
    let info;
    try {
      info = await stat4(this.file);
    } catch (error) {
      if (error && error.code === "ENOENT") return deepFreeze({ sessions: {} });
      throw error;
    }
    const stamp = `${info.ino}:${info.size}:${info.mtimeMs}`;
    if (this.#snapshot?.stamp === stamp) return this.#snapshot.state;
    const state = deepFreeze(await this.readState());
    this.#snapshot = { stamp, state };
    return state;
  }
  async writeState(state) {
    this.#snapshot = null;
    await writeFile4(this.file, `${JSON.stringify(state, null, 2)}
`);
  }
};
function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
async function canonicalFile(file) {
  const absolute = path9.resolve(file);
  return realpath3(absolute);
}
function normalizeDelivery(value) {
  return value === "push" || value === "poll" ? value : "";
}
function sessionKey(file) {
  return crypto5.createHash("sha256").update(file).digest("hex").slice(0, 16);
}
function normalizePrompt(prompt) {
  const normalized = {
    uid: String(prompt.uid || ""),
    prompt: String(prompt.prompt || ""),
    selector: String(prompt.selector || ""),
    tag: String(prompt.tag || ""),
    text: String(prompt.text || "")
  };
  if (prompt.channel === "chat") normalized.channel = "chat";
  if (typeof prompt.action === "string" && /^[a-z0-9][a-z0-9-]{0,31}$/.test(prompt.action)) {
    normalized.action = prompt.action;
  }
  const px = Number(prompt.point?.x);
  const py = Number(prompt.point?.y);
  if (Number.isFinite(px) && Number.isFinite(py) && px >= 0 && py >= 0 && px < 1e6 && py < 1e7) {
    normalized.point = { x: Math.round(px), y: Math.round(py) };
  }
  const cx = Number(prompt.center?.x);
  const cy = Number(prompt.center?.y);
  if (Number.isFinite(cx) && Number.isFinite(cy) && cx >= 0 && cy >= 0 && cx < 1e6 && cy < 1e7) {
    normalized.center = { x: Math.round(cx), y: Math.round(cy) };
  }
  const target = normalizeTarget(prompt.target);
  if (target) normalized.target = target;
  const { refs, malformed } = normalizeAttachmentRefs(prompt.attachments);
  if (refs.length > 0) normalized.attachments = refs;
  return { prompt: normalized, malformed };
}
function layoutWarningPromptIds(prompt) {
  if (prompt?.tag !== "layout-warnings" || prompt.target?.type !== LAYOUT_WARNINGS_TARGET_TYPE) return null;
  return Array.isArray(prompt.target.warnings) ? prompt.target.warnings.map((warning) => String(warning?.id || "")).filter(Boolean) : [];
}
function normalizeAttachmentRefs(value) {
  if (value === void 0) return { refs: [], malformed: [] };
  if (!Array.isArray(value)) return { refs: [], malformed: [{ id: "", name: "", reason: "malformed" }] };
  const refs = [];
  const malformed = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      malformed.push({ id: "", name: "", reason: "malformed" });
      continue;
    }
    const name = item.name === void 0 || item.name === null ? "" : String(item.name).slice(0, 200);
    const id = String(item.id || "");
    if (!id) {
      malformed.push({ id: "", name, reason: "malformed" });
      continue;
    }
    refs.push(name ? { id, name } : { id });
  }
  return { refs, malformed };
}
var MAX_REPORTED_ATTACHMENT_REJECTIONS = 4;
function attachmentOnlyLabel(attachments) {
  return attachments.every((attachment) => isImageAttachmentId(attachment.id)) ? "Image message" : "File message";
}
function boundAttachmentRefs(normalized, options) {
  const maxPerPrompt = Number.isFinite(options.maxPerPrompt) ? options.maxPerPrompt : Infinity;
  const malformed = normalized.flatMap((entry) => entry.malformed);
  if (malformed.length) return malformed;
  const rejected = [];
  for (const { prompt } of normalized) {
    const refs = prompt.attachments || [];
    if (refs.length > maxPerPrompt) {
      rejected.push({ id: refs[0]?.id || "", name: refs[0]?.name || "", reason: "too-many" });
    }
  }
  if (rejected.length) return rejected;
  if (options.restore !== true) {
    let requestRefs = 0;
    for (const { prompt } of normalized) requestRefs += prompt.attachments?.length || 0;
    if (requestRefs > MAX_REQUEST_ATTACHMENT_REFS) {
      return [{ id: "", name: "", reason: "too-many-in-request" }];
    }
  }
  return rejected;
}
async function resolvePromptAttachments(refs, key, options = {}) {
  const { resolveAttachment: resolveAttachment2, maxPerPrompt = Infinity, maxPromptBytes = Infinity } = options;
  if (!Array.isArray(refs) || refs.length === 0 || typeof resolveAttachment2 !== "function") {
    return { resolved: [], rejected: [] };
  }
  const resolved = [];
  const rejected = [];
  let totalBytes = 0;
  for (const ref of refs) {
    if (resolved.length >= maxPerPrompt) {
      rejected.push({ id: ref.id, name: ref.name || "", reason: "too-many" });
      continue;
    }
    const metadata = await resolveAttachment2(key, ref.id);
    if (!metadata) {
      rejected.push({ id: ref.id, name: ref.name || "", reason: "not-found" });
      continue;
    }
    const bytes = Number(metadata.bytes) || 0;
    if (totalBytes + bytes > maxPromptBytes) {
      rejected.push({ id: ref.id, name: ref.name || "", reason: "prompt-bytes-exceeded" });
      continue;
    }
    totalBytes += bytes;
    resolved.push(ref.name ? { ...metadata, name: ref.name } : metadata);
  }
  return { resolved, rejected };
}
function planLayoutWarningPrompt(warnings, prompt, revision) {
  const warningIds = layoutWarningPromptIds(prompt);
  const hasRevision = Object.hasOwn(prompt.target || {}, "artifact_revision");
  const expectedRevision = hasRevision ? parseRevisionValue(prompt.target.artifact_revision) : null;
  const conflicts = [];
  const queueIds = [];
  let hadKnownWarning = false;
  for (const id of warningIds) {
    const warning = warnings.find((candidate) => candidate.id === id);
    if (!warning) continue;
    hadKnownWarning = true;
    const duplicate = warning.status === "queued" && Boolean(warning.queued_at) && expectedRevision !== null && warning.queued_revision === expectedRevision;
    if (duplicate) continue;
    if (hasRevision && (expectedRevision === null || expectedRevision !== revision)) {
      conflicts.push(id);
      continue;
    }
    if (isSelectableLayoutWarning(warning)) queueIds.push(id);
    else if (hasRevision) conflicts.push(id);
  }
  return { warningIds, expectedRevision, conflicts, queueIds, hadKnownWarning };
}
function normalizeRevision(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
}
function parseRevisionValue(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.trunc(number) : null;
}
function parseDiagnosticRevision(payload) {
  const source = payload && typeof payload === "object" ? payload : {};
  const present = Object.hasOwn(source, "artifact_revision") || Object.hasOwn(source, "artifactRevision");
  if (!present) return { present: false, value: null };
  return { present: true, value: parseRevisionValue(source.artifact_revision ?? source.artifactRevision) };
}
function parsePassSequence(payload) {
  const source = payload && typeof payload === "object" ? payload : {};
  const present = Object.hasOwn(source, "artifact_pass_sequence") || Object.hasOwn(source, "artifactPassSequence");
  const value = Number(source.artifact_pass_sequence ?? source.artifactPassSequence);
  return { present, value: Number.isSafeInteger(value) && value > 0 ? value : null };
}
var ARTIFACT_FAILURE_KINDS = /* @__PURE__ */ new Set(["artifact-unavailable", "artifact-asset-unavailable"]);
function mergeArtifactFailures(earlier, later) {
  const merged = Array.isArray(earlier) ? [...earlier] : [];
  let changed = false;
  for (const failure of Array.isArray(later) ? later : []) {
    if (merged.some((item) => item.kind === failure.kind && item.detail === failure.detail)) continue;
    merged.push(failure);
    changed = true;
  }
  return { failures: merged.slice(-MAX_ARTIFACT_FAILURES), changed };
}
function normalizeArtifactFailures(failures) {
  if (!Array.isArray(failures)) return [];
  return failures.filter((failure) => failure && typeof failure === "object" && !Array.isArray(failure)).map((failure) => ({
    kind: String(failure.kind || ""),
    detail: String(failure.detail || "").slice(0, 300),
    severity: "fatal"
  })).filter((failure) => ARTIFACT_FAILURE_KINDS.has(failure.kind)).slice(0, MAX_ARTIFACT_FAILURES);
}
function normalizeTarget(target) {
  if (!target || typeof target !== "object" || Array.isArray(target)) return null;
  if (target.type === "mermaid-node") return normalizeMermaidNodeTarget(target);
  if (target.type === EXCALIDRAW_SCENE_TARGET_TYPE) return normalizeExcalidrawSceneTarget(target);
  if (target.type === LAYOUT_WARNINGS_TARGET_TYPE) return normalizeLayoutWarningsTarget(target);
  return JSON.parse(JSON.stringify(target));
}

// src/server.js
var chromeClientUrl = new URL("./chrome-client.js", import.meta.url);
var chromeCssUrl = new URL("./chrome.css", import.meta.url);
var gzipAsync = promisify(gzip);
var GZIP_MIN_BYTES = 1024;
async function sendText(req, res, type, body, gz = null) {
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.type(type);
  res.vary("Accept-Encoding");
  if (buffer.length >= GZIP_MIN_BYTES && req.acceptsEncodings("gzip", "identity") === "gzip") {
    res.set("Content-Encoding", "gzip");
    res.send(gz || await gzipAsync(buffer));
    return;
  }
  res.send(buffer);
}
var chromeAssets = /* @__PURE__ */ new Map();
async function chromeAsset(url) {
  const info = await stat5(url);
  const hit = chromeAssets.get(url.href);
  if (hit && hit.mtimeMs === info.mtimeMs && hit.size === info.size) return hit;
  const file = await readFile7(url);
  const body = url.href === chromeClientUrl.href ? Buffer.concat([Buffer.from(chromeClientPrelude()), file]) : file;
  const asset = {
    mtimeMs: info.mtimeMs,
    size: info.size,
    body,
    gz: await gzipAsync(body, { level: 9 }),
    version: crypto6.createHash("sha256").update(body).digest("hex").slice(0, 12)
  };
  chromeAssets.set(url.href, asset);
  return asset;
}
async function sendChromeAsset(req, res, url, type) {
  const asset = await chromeAsset(url);
  const current = req.query?.v === asset.version;
  res.set("Cache-Control", current ? "public, max-age=31536000, immutable" : "no-cache");
  await sendText(req, res, type, asset.body, asset.gz);
}
function hostThemeFile() {
  return path10.join(stateDir(), "theme.css");
}
async function readHostTheme(file = hostThemeFile()) {
  try {
    return await readFile7(file, "utf8");
  } catch (error) {
    if (
      /** @type {NodeJS.ErrnoException} */
      error.code !== "ENOENT"
    ) {
      process.stderr.write(`review-surface: ignoring unreadable host theme ${file}: ${error}
`);
    }
    return "";
  }
}
var designAssetUrls = {
  "daisyui.css": {
    packaged: new URL("./design/daisyui.css", import.meta.url),
    source: new URL("../node_modules/daisyui/daisyui.css", import.meta.url),
    type: "text/css"
  },
  "daisyui-themes.css": {
    packaged: new URL("./design/daisyui-themes.css", import.meta.url),
    source: new URL("../node_modules/daisyui/themes.css", import.meta.url),
    type: "text/css"
  },
  "tailwindcss-browser.js": {
    packaged: new URL("./design/tailwindcss-browser.js", import.meta.url),
    source: new URL("../node_modules/@tailwindcss/browser/dist/index.global.js", import.meta.url),
    type: "application/javascript"
  }
};
var WHITEBOARD_CHANNEL_TOKEN_TTL_MS = 5 * 6e4;
var ARTIFACT_CONTENT_SECURITY_POLICY = "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads";
var ATTACHMENT_SWEEP_INTERVAL_MS = 60 * 6e4;
var SHUTDOWN_REASONS = /* @__PURE__ */ new Set(["upgrade", "local-build", "stop"]);
var RELOAD_DEBOUNCE_MS = 100;
var BATCH_RELOAD_DEBOUNCE_MS = 900;
function outboxFile() {
  return process.env.REVIEW_SURFACE_OUTBOX || path10.join(stateDir(), "outbox.jsonl");
}
async function appendOutboxSignal(key, ended) {
  try {
    const file = outboxFile();
    await mkdir7(path10.dirname(file), { recursive: true });
    await appendFile4(file, `${JSON.stringify({ ts: Date.now(), key, ended: Boolean(ended) })}
`);
  } catch {
  }
}
function defaultWhiteboardAssetsDir() {
  const packaged = fileURLToPath3(new URL("./whiteboard", import.meta.url));
  if (existsSync2(packaged)) return packaged;
  return fileURLToPath3(new URL("../dist/whiteboard", import.meta.url));
}
function isWhiteboardWriteApiPath(pathname) {
  return /^\/api\/[0-9a-f]{16}\/whiteboard\/\d{1,3}(\/feedback-files)?$/.test(String(pathname || ""));
}
function isAttachmentUploadApiPath(pathname) {
  return /^\/api\/[0-9a-f]{16}\/attachments$/.test(String(pathname || ""));
}
function decodeAttachmentName(raw) {
  if (!raw) return "";
  try {
    return [...decodeURIComponent(String(raw))].slice(0, 240).join("");
  } catch {
    return "";
  }
}
function readAttachmentUploadBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let overCap = false;
    let settled = false;
    const cleanup = () => {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      req.off("aborted", onAborted);
      req.off("close", onClose);
    };
    const onData = (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        overCap = true;
        chunks.length = 0;
      } else {
        chunks.push(chunk);
      }
    };
    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(overCap ? { tooLarge: true, buffer: null } : { tooLarge: false, buffer: Buffer.concat(chunks) });
    };
    const onError = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onAborted = () => onError(new Error("attachment upload aborted"));
    const onClose = () => {
      if (!settled) onError(new Error("attachment upload connection closed"));
    };
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("aborted", onAborted);
    req.on("close", onClose);
  });
}
function whiteboardChannelPayload(issuedAt, nonce, sessionKey2) {
  return `${issuedAt}.${nonce}.${sessionKey2}`;
}
function createWhiteboardChannelToken(secret, sessionKey2, now = Date.now()) {
  const nonce = crypto6.randomBytes(24).toString("base64url");
  const signature = crypto6.createHmac("sha256", secret).update(whiteboardChannelPayload(now, nonce, String(sessionKey2 || ""))).digest("base64url");
  return `${now}.${nonce}.${signature}`;
}
function isValidWhiteboardChannelToken(token, secret, sessionKey2, now = Date.now()) {
  if (!isValidWhiteboardKey(sessionKey2)) return false;
  const [issuedAtText, nonce, signature, extra] = String(token || "").split(".");
  if (extra !== void 0 || !/^\d{13}$/.test(issuedAtText) || !/^[A-Za-z0-9_-]{32}$/.test(nonce)) return false;
  const issuedAt = Number(issuedAtText);
  if (!Number.isSafeInteger(issuedAt) || issuedAt > now || now - issuedAt > WHITEBOARD_CHANNEL_TOKEN_TTL_MS)
    return false;
  const expected = crypto6.createHmac("sha256", secret).update(whiteboardChannelPayload(issuedAtText, nonce, String(sessionKey2))).digest("base64url");
  const actualBuffer = Buffer.from(signature || "", "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  return actualBuffer.length === expectedBuffer.length && crypto6.timingSafeEqual(actualBuffer, expectedBuffer);
}
function resolveAnnotationActions(env = process.env, log = void 0) {
  const raw = String(env.REVIEW_SURFACE_ANNOTATION_ACTIONS || "").trim();
  if (!raw) return [];
  try {
    return normalizeAnnotationActions(JSON.parse(raw));
  } catch {
    log?.("REVIEW_SURFACE_ANNOTATION_ACTIONS is not valid JSON; no annotation actions added");
    return [];
  }
}
var HIDEABLE_MENU_ITEMS = /* @__PURE__ */ new Set(["send-page-and-end", "publish-link", "end-session"]);
function resolveMenuItems(env = process.env, log = void 0, variable = "REVIEW_SURFACE_MENU_HIDE") {
  const names = String(env[variable] || "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean);
  const unknown = names.filter((name) => !HIDEABLE_MENU_ITEMS.has(name));
  if (unknown.length) log?.(`${variable}: ignored ${unknown.join(", ")}`);
  return new Set(names.filter((name) => HIDEABLE_MENU_ITEMS.has(name)));
}
var HOST_PAGE_RESERVED = [
  "/api",
  "/artifact",
  "/chrome-client.js",
  "/chrome.css",
  "/design",
  "/events",
  "/favicon.ico",
  "/health",
  "/hololoop-ring.svg",
  "/host",
  "/open",
  "/sdk.js",
  "/session",
  "/shutdown",
  "/whiteboard"
];
function resolveHostPages(env = process.env, log = void 0) {
  const raw = String(env.REVIEW_SURFACE_HOST_PAGES || "").trim();
  if (!raw) return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    log?.("REVIEW_SURFACE_HOST_PAGES is not valid JSON; no host pages added");
    return [];
  }
  const pages = [];
  for (const entry of Array.isArray(parsed) ? parsed : []) {
    const id = String(entry?.id || "");
    const url = String(entry?.url || "");
    const pathPart = url.split(/[?#]/)[0];
    const reserved = HOST_PAGE_RESERVED.some((prefix) => pathPart === prefix || pathPart.startsWith(prefix + "/"));
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id) || !/^\/(?![/\\])/.test(url) || reserved) {
      log?.(
        `REVIEW_SURFACE_HOST_PAGES: ignored ${JSON.stringify(entry)} - needs a lowercase id and a root-relative address this server does not route itself`
      );
      continue;
    }
    pages.push({ id, url, title: String(entry?.title || id).slice(0, 80) });
  }
  return pages;
}
function resolveMessageFeed(env = process.env, log = void 0) {
  const raw = String(env.REVIEW_SURFACE_MESSAGE_FEED || "").trim();
  if (!raw) return "";
  if (!/^\/(?![/\\])[A-Za-z0-9/_.-]*$/.test(raw)) {
    log?.(`REVIEW_SURFACE_MESSAGE_FEED: ignored ${JSON.stringify(raw)} - needs a root-relative address on this origin`);
    return "";
  }
  return raw.replace(/\/+$/, "");
}
function resolveIdleTimeoutMs(env = process.env) {
  const value = Number(env.REVIEW_SURFACE_IDLE_TIMEOUT_MS?.trim() || NaN);
  return Number.isFinite(value) && value > 0 ? value : null;
}
async function fileModifiedMs(file) {
  try {
    return (await stat5(file)).mtimeMs;
  } catch {
    return null;
  }
}
async function serve({
  port,
  stateFile: stateFile2,
  version = "",
  debug = false,
  log = null,
  pollHeartbeatMs = 15e3,
  idleTimeoutMs = resolveIdleTimeoutMs(),
  host = bindHost(),
  linkHost: linkHostName = linkHost(),
  allowedHosts = extraAllowedHosts(),
  whiteboardAssetsDir = defaultWhiteboardAssetsDir(),
  frameAncestor: frameAncestor2 = frameAncestor(),
  eventLogPath = eventLogFile(stateFile2),
  linksPath = linksFile(stateFile2)
}) {
  const app = express();
  const store = new SessionStore(stateFile2);
  const events = new EventEmitter();
  const reloadCounts = /* @__PURE__ */ new Map();
  events.on("reload", (key) => reloadCounts.set(key, (reloadCounts.get(key) || 0) + 1));
  const serverBoot = crypto6.randomUUID();
  const reloadState = (key) => ({ boot: serverBoot, version, count: reloadCounts.get(key) || 0 });
  const eventLog = new EventLog(eventLogPath);
  const linkStore = new LinkStore(linksPath);
  const watchers = /* @__PURE__ */ new Map();
  const activePolls = /* @__PURE__ */ new Map();
  const deliveredFeedback = /* @__PURE__ */ new Map();
  const sseClients = /* @__PURE__ */ new Map();
  const whiteboardChannelSecret = crypto6.randomBytes(32);
  const outstandingRepairBatches = /* @__PURE__ */ new Set();
  const diagnosticViewportClasses = resolveDiagnosticViewportClasses();
  const verbose = debug || process.env.REVIEW_SURFACE_DEBUG === "1";
  const writeLog = typeof log === "function" ? log : (line) => process.stderr.write(`${line}
`);
  const logEvent = verbose ? (line) => writeLog(`[review-surface] ${line}`) : null;
  let publicPort = port;
  function logPageEvent(type, session, data = {}) {
    if (session) void eventLog.append(type, session.key, { file: session.file, ...data });
  }
  async function recordLink(link) {
    const sessions = await store.listSessions();
    const result = await linkStore.record(sessions, link);
    const fileOf = (key) => sessions.find((session) => session.key === key)?.file;
    if (result.records.length > 0) events.emit("links", result.records);
    for (const record of result.records) {
      void eventLog.append("link.recorded", record.from, {
        file: fileOf(record.from),
        type: record.type,
        to: record.to,
        to_file: fileOf(record.to)
      });
    }
    return result;
  }
  function linkErrorStatus(error) {
    return error.code === "REFUSED" ? 409 : error.code === "NOT_FOUND" ? 404 : 400;
  }
  async function pageGraphInputs() {
    return loadPageGraphInputs({ store, linksPath, eventsPath: eventLogPath });
  }
  async function newerPageFor(key) {
    try {
      const head = newestReplacement(buildGraph(await readLinkRecords(linksPath)).replacedBy, key);
      const newest = head ? await store.findByKey(head) : null;
      if (!newest) return null;
      return { key: newest.key, title: (await readPageTitle(newest.file)).title };
    } catch {
      return null;
    }
  }
  function unwatchSession(key) {
    const watcher = watchers.get(key);
    if (!watcher) return;
    watchers.delete(key);
    watcher.close().catch(() => {
    });
  }
  events.on("reload", (key) => {
    clearFeedbackDelivery(key, activePolls, deliveredFeedback, events);
    store.findByKey(key).then((session) => logPageEvent("page.version", session)).catch(() => {
    });
  });
  function finishFeedbackDelivery(key, result) {
    if (result.status !== "feedback") return;
    const chat = result.chat;
    delete result.chat;
    markFeedbackDelivered(key, activePolls, deliveredFeedback, events);
    if (result.session_ended) clearFeedbackDelivery(key, activePolls, deliveredFeedback, events);
    if (Array.isArray(chat)) events.emit("chat-sync", key, chat);
  }
  async function restoreClosedFeedback(key, result) {
    if (result.status !== "feedback") return;
    const prompts = Array.isArray(result.prompts) ? result.prompts : [];
    let session = null;
    let restoreError = null;
    try {
      session = await store.queuePrompts(
        key,
        {
          dom_snapshot: result.dom_snapshot || "",
          prompts,
          ...Array.isArray(result.artifact_failures) ? { artifact_failures: result.artifact_failures } : {}
        },
        {
          restore: true,
          resolveAttachment: (sessionKeyValue, id) => resolveAttachment(attachmentStateRoot, sessionKeyValue, id),
          maxPerPrompt: attachmentConfig.maxPerPrompt,
          maxPromptBytes: attachmentConfig.maxPromptBytes
        }
      );
    } catch (error) {
      restoreError = error;
    }
    const restoredPrompts = prompts.length === 0 ? [] : session && !session.rejected && !session.conflict && Array.isArray(session.prompts) ? session.prompts.slice(0, prompts.length) : null;
    const restoredFailures = session && Array.isArray(session.artifact_failures) ? session.artifact_failures : null;
    const failuresRestored = !Array.isArray(result.artifact_failures) || Array.isArray(restoredFailures) && result.artifact_failures.every(
      (failure) => restoredFailures.some((restoredFailure) => JSON.stringify(restoredFailure) === JSON.stringify(failure))
    );
    const persistedNothing = !session || Boolean(session.rejected) || Boolean(session.conflict);
    if (restoreError) {
      writeLog(
        `[review-surface] closed poll feedback restore failed; the batch was lost: ${restoreError?.message || restoreError}`
      );
    } else if (persistedNothing) {
      writeLog(
        "[review-surface] closed poll feedback restore was refused; nothing was persisted and the batch was lost"
      );
    } else if (!restoredPrompts || JSON.stringify(restoredPrompts) !== JSON.stringify(prompts) || !failuresRestored) {
      writeLog("[review-surface] closed poll feedback restore was incomplete; delivery was not marked");
    }
    const pendingAfterRestore = Array.isArray(restoredPrompts) && restoredPrompts.length > 0 || Array.isArray(restoredFailures) && restoredFailures.length > 0;
    if (pendingAfterRestore) events.emit("feedback", key);
  }
  const whiteboardStateRoot = path10.dirname(stateFile2);
  const frameAncestorOrigin = frameAncestor2 ? parseFrameAncestorOrigin(frameAncestor2) : "";
  if (frameAncestor2 && !frameAncestorOrigin) {
    throw new Error(
      `Invalid frame ancestor origin: ${frameAncestor2}. Expected a single http/https origin with an optional port, e.g. http://127.0.0.1:7481`
    );
  }
  const allowedHostnames = buildAllowedHostnames({ host, linkHost: linkHostName, allowedHosts });
  const allowAnyHostname = allowsAllHosts(allowedHosts);
  if (!allowAnyHostname) {
    app.use((req, res, next) => {
      const requestHost = { host: req.headers.host, forwardedHost: req.headers["x-forwarded-host"] };
      if (isAllowedRequestHost(requestHost, allowedHostnames)) {
        next();
        return;
      }
      logEvent?.(
        `rejected request with disallowed host host=${req.headers.host ?? ""} x-forwarded-host=${req.headers["x-forwarded-host"] ?? ""} path=${req.path}`
      );
      res.status(403).json({ error: "forbidden host" });
    });
  }
  app.use((req, res, next) => {
    const guardedGet = req.method === "GET" && (req.path === "/api/poll" || req.path === "/api/events" || req.path === "/api/pages" || req.path === "/api/search" || /^\/api\/[^/]+\/(export|threads|conversation)$/.test(req.path) || /^\/events\/[^/]+\/threads$/.test(req.path));
    if (!guardedGet && (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS")) {
      next();
      return;
    }
    if (hasPresentOriginOrReferer(req) && !isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
      res.status(403).json({ error: "cross-origin request rejected" });
      return;
    }
    next();
  });
  const attachmentConfig = resolveAttachmentConfig();
  const annotationActions = resolveAnnotationActions(process.env, (line) => writeLog(`[review-surface] ${line}`));
  const menuHide = resolveMenuItems(process.env, (line) => writeLog(`[review-surface] ${line}`));
  const menuDisable = resolveMenuItems(
    process.env,
    (line) => writeLog(`[review-surface] ${line}`),
    "REVIEW_SURFACE_MENU_DISABLE"
  );
  const hostPages = resolveHostPages(process.env, (line) => writeLog(`[review-surface] ${line}`));
  const messageFeed = resolveMessageFeed(process.env, (line) => writeLog(`[review-surface] ${line}`));
  await mkdir7(path10.dirname(stateFile2), { recursive: true });
  const stateRoot = await realpath4(path10.dirname(stateFile2));
  const hostPagesDir = path10.join(stateRoot, "host-pages");
  const hostPageOf = (session) => path10.dirname(session?.file || "") === hostPagesDir ? hostPages.find((page) => `${page.id}.html` === path10.basename(session.file)) || null : null;
  const attachmentStateRoot = path10.dirname(stateFile2);
  const defaultJsonParser = express.json({ limit: "2mb" });
  const whiteboardJsonParser = express.json({ limit: "20mb" });
  app.use((req, res, next) => {
    if (req.method === "POST" && isAttachmentUploadApiPath(req.path)) return next();
    if (isWhiteboardWriteApiPath(req.path)) return whiteboardJsonParser(req, res, next);
    return defaultJsonParser(req, res, next);
  });
  app.get("/health", (req, res) => {
    res.json({
      ok: true,
      app: "review-surface",
      version,
      ...frameAncestorOrigin ? { frame_ancestor: frameAncestorOrigin } : {}
    });
  });
  let shutdownResolve;
  const done = new Promise((resolve) => {
    shutdownResolve = resolve;
  });
  app.post("/shutdown", (req, res) => {
    const reloadKey = String(req.body?.reload_key || "");
    const reason = SHUTDOWN_REASONS.has(String(req.body?.reason || "")) ? String(req.body.reason) : "";
    res.json({ status: "shutting-down" });
    setImmediate(() => shutdown(reloadKey, reason));
  });
  app.post("/api/sessions", async (req, res, next) => {
    try {
      const file = await canonicalFile(req.body.file);
      const key = sessionKey(file);
      const reopen = Boolean(req.body.reopen);
      const existing = await store.findByKey(key);
      if (existing?.status === "ended" && existing.ended_by === "user" && !reopen) {
        logEvent?.(`session open blocked (user-ended) key=${key} file=${file}`);
        res.json({ key, file, url: existing.url, status: "user-ended" });
        return;
      }
      const sessionUrl = `http://${hostForUrl(linkHostName)}:${publicPort}/session/${key}`;
      const url = shouldDisableLayoutGateOpen(req.body || {}) ? appendNoGateParam(sessionUrl) : sessionUrl;
      const session = await store.upsertSession(file, sessionUrl, { delivery: req.body.delivery });
      if (existing?.status === "ended") {
        clearFeedbackDelivery(key, activePolls, deliveredFeedback, events);
      }
      logEvent?.(`session opened key=${key} file=${file}`);
      logPageEvent("page.opened", session, { via: "cli", new: !existing });
      await syncOutstandingRepairs(key);
      await watchSession(session, watchers, events, logEvent, reloadDebounceMs);
      let link;
      if (typeof req.body?.supersedes === "string" && req.body.supersedes.trim()) {
        try {
          const result = await recordLink({ type: "supersedes", from: key, to: req.body.supersedes });
          link = { status: result.status, ...result.link, records: result.records };
        } catch (error) {
          if (!(error instanceof LinkError)) throw error;
          link = { status: "refused", type: "supersedes", from: key, to: req.body.supersedes, error: error.message };
        }
      }
      res.json({ key, file, url, status: "opened", ...link ? { link } : {} });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/poll", async (req, res, next) => {
    let requestClosed = Boolean(req.destroyed);
    let cleanupPoll = null;
    const onRequestClose = () => {
      requestClosed = true;
      cleanupPoll?.();
    };
    const detachRequestClose = () => req.off("close", onRequestClose);
    req.on("close", onRequestClose);
    try {
      let handleRespondError = function(error) {
        if (streamHeartbeat) {
          cleanup();
          if (!res.writableEnded) res.destroy(error);
          return;
        }
        next(error);
      };
      const file = await canonicalFile(String(req.query.file || ""));
      const key = sessionKey(file);
      const timeoutMs = req.query.timeoutMs === void 0 ? null : Math.max(0, Math.min(Number(req.query.timeoutMs || 0), 2147483647));
      const immediate = await store.takeFeedback(key);
      if (immediate.status !== "waiting") {
        if (requestClosed || req.destroyed || res.writableEnded) {
          await restoreClosedFeedback(key, immediate);
          detachRequestClose();
          return;
        }
        finishFeedbackDelivery(key, immediate);
        detachRequestClose();
        res.json(immediate);
        return;
      }
      if (requestClosed || req.destroyed || res.writableEnded) {
        detachRequestClose();
        return;
      }
      const streamHeartbeat = timeoutMs === null;
      let heartbeat = null;
      if (streamHeartbeat) {
        res.status(200).type("application/json");
        res.write(" ");
        heartbeat = setInterval(() => {
          if (!res.writableEnded) res.write(" ");
        }, pollHeartbeatMs);
        heartbeat.unref?.();
      }
      setPollActive(key, activePolls, deliveredFeedback, events, true);
      refreshIdleTimer();
      let timer = null;
      let cleaned = false;
      let responding = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (timer) clearTimeout(timer);
        if (heartbeat) clearInterval(heartbeat);
        events.off("feedback", onFeedback);
        events.off("ended", onFeedback);
        setPollActive(key, activePolls, deliveredFeedback, events, false);
        refreshIdleTimer();
        cleanupPoll = null;
        detachRequestClose();
      };
      const respond = async () => {
        if (responding || res.writableEnded) return;
        responding = true;
        try {
          const result = await store.takeFeedback(key);
          if (requestClosed || req.destroyed || res.writableEnded) {
            await restoreClosedFeedback(key, result);
            return;
          }
          finishFeedbackDelivery(key, result);
          if (streamHeartbeat) {
            res.end(JSON.stringify(result));
          } else {
            res.json(result);
          }
        } finally {
          cleanup();
        }
      };
      const onFeedback = (changedKey) => {
        if (changedKey !== key || res.writableEnded) {
          return;
        }
        respond().catch(handleRespondError);
      };
      events.on("feedback", onFeedback);
      events.on("ended", onFeedback);
      cleanupPoll = cleanup;
      if (requestClosed || req.destroyed || res.writableEnded) {
        cleanup();
        return;
      }
      timer = timeoutMs === null ? null : setTimeout(() => respond().catch(handleRespondError), timeoutMs);
    } catch (error) {
      cleanupPoll?.();
      detachRequestClose();
      next(error);
    }
  });
  app.post("/api/:key/prompts", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin prompt submission rejected" });
        return;
      }
      const shouldEndSession = Boolean(req.body?.endSession || req.body?.end_session);
      const hasLayoutWarningPrompt = Array.isArray(req.body?.prompts) ? req.body.prompts.some((prompt) => prompt?.tag === "layout-warnings") : false;
      const result = await store.queuePrompts(req.params.key, req.body || {}, {
        resolveAttachment: (sessionKeyValue, id) => resolveAttachment(attachmentStateRoot, sessionKeyValue, id),
        maxPerPrompt: attachmentConfig.maxPerPrompt,
        maxPromptBytes: attachmentConfig.maxPromptBytes
      });
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      if (result.ended) {
        res.status(409).json({ status: "ended", error: "session already ended", ended_by: result.ended_by });
        return;
      }
      if (result.rejected) {
        res.status(400).json({
          error: "some attachments could not be delivered",
          rejected: result.rejected,
          caps: result.caps
        });
        return;
      }
      const session = result;
      if (session.conflict) {
        res.status(409).json({
          status: "conflict",
          error: "a layout warning changed before it was sent; review the warning again",
          warning_ids: session.warning_ids,
          warnings: session.warnings
        });
        return;
      }
      if (shouldEndSession) clearFeedbackDelivery(req.params.key, activePolls, deliveredFeedback, events);
      if (hasLayoutWarningPrompt) {
        await syncOutstandingRepairs(req.params.key);
        events.emit("layout-warnings", req.params.key, serializeLayoutWarnings(session.layout_warnings));
      }
      let queueRevision;
      let queueDropped = false;
      const sentNotes = Array.isArray(req.body?.sent_notes) ? req.body.sent_notes.slice(0, MAX_QUEUED_NOTES).map(cleanQueuedNote).filter(Boolean) : [];
      if (sentNotes.length) {
        try {
          const dropped = await store.queueStore.dropSent(req.params.key, sentNotes);
          queueRevision = dropped.revision;
          queueDropped = dropped.changed;
          if (dropped.changed) events.emit("queue-changed", req.params.key, dropped.revision);
        } catch (error) {
          logEvent?.(`could not drop sent notes from the stored queue of ${req.params.key}: ${error}`);
        }
      }
      events.emit(shouldEndSession ? "ended" : "feedback", req.params.key, session.ended_by);
      void appendOutboxSignal(req.params.key, shouldEndSession);
      const promptCount = Array.isArray(req.body?.prompts) ? req.body.prompts.length : 0;
      if (promptCount > 0) logPageEvent("page.feedback_sent", session, { prompts: promptCount });
      if (shouldEndSession) logPageEvent("page.ended", session, { by: session.ended_by });
      res.json({
        status: "queued",
        pending_prompts: session.pending_prompts,
        queue_revision: queueRevision,
        queue_dropped: queueDropped
      });
      if (shouldEndSession) {
        unwatchSession(req.params.key);
        await shutdownIfNoLiveSessions();
      }
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/layout-diagnostics", async (req, res, next) => {
    try {
      const result = await store.recordLayoutDiagnostics(req.params.key, req.body || {}, {
        viewportClasses: diagnosticViewportClasses
      });
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const activeCount = activeLayoutWarningCount(result.session.layout_warnings);
      if (!result.stale) {
        await syncOutstandingRepairs(req.params.key);
        if (result.changed) events.emit("layout-warnings", req.params.key, result.warnings);
      }
      res.json({ status: result.stale ? "stale" : "recorded", active_count: activeCount, warnings: result.warnings });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/:key/layout-warnings", async (req, res, next) => {
    try {
      const result = await store.listLayoutWarnings(req.params.key);
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      res.json({ warnings: result.warnings, revision: result.revision });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/:key/agent-status", async (req, res, next) => {
    try {
      const session = await store.findByKey(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const lastAgentReply = [...session.chat || []].reverse().find((message) => message.role === "agent");
      res.json({
        status: session.status,
        ended_by: session.ended_by || null,
        presence: computePresence(req.params.key, activePolls, deliveredFeedback),
        delivery: session.delivery === "push" ? "push" : "poll",
        pending_prompts: (session.prompts || []).length,
        updated_at: session.updated_at || null,
        last_agent_reply_at: lastAgentReply?.at || null,
        viewed_at: session.viewed_at || null,
        unseen: isUnseen(session, await fileModifiedMs(session.file))
      });
    } catch (error) {
      next(error);
    }
  });
  async function threadSummaries(pageKey) {
    const threadPages = allThreads(await linkStore.read());
    if (threadPages.length === 0) return [];
    const sessions = await store.listSessions();
    const now = Date.now();
    const heads = /* @__PURE__ */ new Map();
    const headOf = async (key, file) => {
      if (!heads.has(key)) heads.set(key, await readPageTitle(file));
      return heads.get(key);
    };
    const out = [];
    for (const [threadKey, pageKeys] of threadPages) {
      const session = sessions.find((candidate) => candidate.key === threadKey);
      if (!session) continue;
      const here = pageKeys.includes(pageKey);
      if (!here && session.status === "ended") continue;
      const pages = [];
      for (const key of pageKeys) {
        const pageSession = sessions.find((candidate) => candidate.key === key);
        if (pageSession) pages.push({ key, title: (await headOf(key, pageSession.file)).title });
      }
      const chat = session.chat || [];
      const agentReplies = chat.filter((message) => message.role === "agent");
      const last = agentReplies[agentReplies.length - 1];
      const meta = await headOf(threadKey, session.file);
      out.push({
        key: threadKey,
        title: meta.title,
        about: meta.about || "",
        ...meta.anchor ? {
          anchor: {
            selector: meta.anchor,
            text: meta.anchorText || "",
            ...meta.anchorPoint ? { point: meta.anchorPoint } : {},
            ...meta.anchorCenter ? { center: meta.anchorCenter } : {}
          }
        } : {},
        url: `/session/${threadKey}`,
        here,
        pages,
        status: session.status,
        ...session.archived ? { archived: true } : {},
        state: derivePageState(session, now),
        presence: computePresence(threadKey, activePolls, deliveredFeedback),
        agent_replies: agentReplies.length,
        last_agent_reply: last ? { at: last.at || null, text: String(last.text || "").slice(0, 240) } : null,
        updated_at: session.updated_at || null,
        turn_ended_at: session.turn_ended_at || null
      });
    }
    return out.sort(
      (a, b) => Number(b.here) - Number(a.here) || String(b.updated_at).localeCompare(String(a.updated_at))
    );
  }
  app.get("/api/:key/threads", async (req, res, next) => {
    try {
      res.json({ threads: await threadSummaries(req.params.key) });
    } catch (error) {
      next(error);
    }
  });
  app.get("/events/:key/threads", async (req, res, next) => {
    const pageKey = String(req.params.key || "");
    let known = /* @__PURE__ */ new Set();
    let timer = null;
    let closed = false;
    const send = async () => {
      timer = null;
      if (closed) return;
      try {
        const threads = await threadSummaries(pageKey);
        known = new Set(threads.map((thread) => thread.key));
        if (!closed) res.write(`event: threads
data: ${JSON.stringify({ threads })}

`);
      } catch (error) {
        logEvent?.(`threads stream failed key=${pageKey}: ${error}`);
      }
    };
    const schedule = () => {
      if (!closed && !timer) timer = setTimeout(send, 150);
    };
    const onSession = (changed) => {
      if (known.has(changed)) schedule();
    };
    const onLinks = (records) => {
      if (records.some((record) => record.type === "thread-of")) schedule();
    };
    const sessionEvents = [
      "agent-reply",
      "agent-thinking",
      "agent-presence",
      "ended",
      "chat-sync",
      "feedback",
      "reload"
    ];
    const cleanup = () => {
      closed = true;
      if (timer) clearTimeout(timer);
      for (const name of sessionEvents) events.off(name, onSession);
      events.off("links", onLinks);
    };
    try {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive"
      });
      res.write(": review-surface threads\n\n");
      for (const name of sessionEvents) events.on(name, onSession);
      events.on("links", onLinks);
      req.once("close", cleanup);
      await send();
    } catch (error) {
      cleanup();
      next(error);
    }
  });
  app.post("/api/:key/layout-warnings/queue", async (req, res, next) => {
    try {
      const result = await store.prepareLayoutWarningFixes(req.params.key, req.body?.ids);
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      res.json({
        status: result.queued.length > 0 ? "prepared" : "unchanged",
        queued_count: result.queued.length,
        prompt: result.prompt,
        warnings: result.warnings
      });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/layout-warnings/dismiss", async (req, res, next) => {
    try {
      const result = await store.dismissLayoutWarning(req.params.key, req.body?.id);
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      if (result.changed) events.emit("layout-warnings", req.params.key, result.warnings);
      res.json({ status: result.changed ? "dismissed" : "unchanged", warnings: result.warnings });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/artifact-failures", async (req, res, next) => {
    try {
      const result = await store.recordArtifactFailures(req.params.key, req.body || {});
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      if (result.stale) {
        res.status(409).json({ status: "stale" });
        return;
      }
      if (result.changed) events.emit("feedback", req.params.key);
      res.json({ status: "recorded" });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/archive", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin archive rejected" });
        return;
      }
      const records = await readLinkRecords(linksPath);
      if (!records.some((record) => record.type === "thread-of" && record.from === req.params.key)) {
        res.status(409).json({ error: "only a thread can be archived" });
        return;
      }
      const session = await store.setArchived(req.params.key, req.body?.archived === true);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      events.emit("feedback", req.params.key);
      res.json({ status: session.archived ? "archived" : "open" });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/end", async (req, res, next) => {
    try {
      const session = await store.endSession(req.params.key, "user");
      clearFeedbackDelivery(req.params.key, activePolls, deliveredFeedback, events);
      events.emit("ended", req.params.key, session?.ended_by);
      logPageEvent("page.ended", session, { by: session?.ended_by });
      unwatchSession(session?.key);
      res.json({ status: "ended" });
      await shutdownIfNoLiveSessions();
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/agent-thinking", async (req, res, next) => {
    try {
      const text = String(req.body?.text || "").trim();
      if (!text) {
        res.status(400).json({ error: "thinking needs text" });
        return;
      }
      const session = await store.addAgentThinking(req.params.key, text.slice(0, 2e4));
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      events.emit("agent-thinking", req.params.key);
      res.json({ status: "sent" });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/agent-turn-ended", async (req, res, next) => {
    try {
      const session = await store.endAgentTurn(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      events.emit("agent-thinking", req.params.key);
      res.json({ status: "ended" });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/agent-reply", async (req, res, next) => {
    try {
      const text = String(req.body?.text || "");
      const session = await store.addAgentReply(req.params.key, text);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      events.emit("agent-reply", req.params.key, text);
      logPageEvent("page.agent_reply", session, { chars: text.length });
      clearFeedbackDelivery(req.params.key, activePolls, deliveredFeedback, events);
      res.json({ status: "sent" });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/queued-notes", async (req, res, next) => {
    try {
      const raw = req.body?.prompt;
      const text = typeof raw?.prompt === "string" ? raw.prompt.trim() : "";
      if (!raw || typeof raw !== "object" || Array.isArray(raw) || !text) {
        res.status(400).json({ error: "a queued note needs a prompt with text" });
        return;
      }
      if (Buffer.byteLength(JSON.stringify(raw)) > 64 * 1024) {
        res.status(413).json({ error: "queued note too large" });
        return;
      }
      const prompt = { uid: "", prompt: text, selector: "", tag: "thread-note", text: "" };
      for (const field of ["text", "thread", "thread_title"]) {
        if (typeof raw[field] === "string") prompt[field] = raw[field].slice(0, 4e3);
      }
      const note = await store.pushQueuedNote(req.params.key, prompt);
      if (!note) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      events.emit("queued-notes", req.params.key, await store.pendingPushedNotes(req.params.key));
      res.json({ status: "queued", id: note.id });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/queued-notes/claim", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin claim rejected" });
        return;
      }
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id) => typeof id === "string") : [];
      res.json({ notes: await store.claimPushedNotes(req.params.key, ids) });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/:key/queue", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin queue read rejected" });
        return;
      }
      if (!await store.findByKey(req.params.key)) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      res.json(await store.queueStore.read(req.params.key));
    } catch (error) {
      next(error);
    }
  });
  app.put("/api/:key/queue", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin queue write rejected" });
        return;
      }
      const raw = req.body?.items;
      const items = Array.isArray(raw) && raw.length <= MAX_QUEUED_NOTES ? raw.map(cleanQueuedNote) : null;
      const base = req.body?.base_revision;
      if (!items || items.includes(null) || !Number.isInteger(base) || base < 0) {
        res.status(400).json({
          error: `a queue write needs items (at most ${MAX_QUEUED_NOTES} notes, each an object) and an integer base_revision`
        });
        return;
      }
      if (Buffer.byteLength(JSON.stringify(items)) > MAX_QUEUED_NOTE_BYTES) {
        res.status(413).json({ error: "queued notes too large" });
        return;
      }
      if (!await store.findByKey(req.params.key)) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const result = await store.queueStore.put(req.params.key, items, base);
      if (result.ok === false) {
        res.status(409).json({ status: "stale", items: result.items, revision: result.revision });
        return;
      }
      events.emit("queue-changed", req.params.key, result.revision);
      res.json({ status: "saved", revision: result.revision });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/conversations", async (req, res, next) => {
    try {
      const text = String(req.body?.text || "").trim();
      if (!text) {
        res.status(400).json({ error: "a message needs text" });
        return;
      }
      let threadKey = typeof req.body?.thread === "string" ? req.body.thread.trim() : "";
      if (threadKey) {
        threadKey = resolvePageRef(await store.listSessions(), threadKey);
      } else {
        const pageKey = resolvePageRef(await store.listSessions(), String(req.body?.page || ""));
        const title = String(req.body?.title || "").trim().slice(0, 120) || text.slice(0, 80);
        const dir = path10.join(stateRoot, "conversations");
        const name = `${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-")}-${crypto6.randomBytes(3).toString("hex")}.html`;
        checkLink(buildGraph(await readLinkRecords(linksPath)), "thread-of", sessionKey(path10.join(dir, name)), pageKey);
        await mkdir7(dir, { recursive: true });
        await writeFile5(
          path10.join(dir, name),
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body><main><h1>${escapeHtml(title)}</h1><p>A message thread. The conversation is the thread; this page is only its placeholder.</p></main></body></html>
`
        );
        const file = await canonicalFile(path10.join(dir, name));
        threadKey = sessionKey(file);
        const sessionUrl = `http://${hostForUrl(linkHostName)}:${publicPort}/session/${threadKey}`;
        const session2 = await store.upsertSession(file, sessionUrl);
        logPageEvent("page.opened", session2, { via: "message", new: true });
        await recordLink({ type: "thread-of", from: threadKey, to: pageKey });
      }
      const session = await store.addAgentReply(threadKey, text);
      if (!session) {
        res.status(404).json({ error: "no such thread" });
        return;
      }
      events.emit("agent-reply", threadKey, text);
      logPageEvent("page.agent_reply", session, { chars: text.length });
      clearFeedbackDelivery(threadKey, activePolls, deliveredFeedback, events);
      res.json({ key: threadKey, file: session.file, url: `/session/${threadKey}` });
    } catch (error) {
      if (error instanceof LinkError) {
        res.status(linkErrorStatus(error)).json({ error: error.message });
        return;
      }
      next(error);
    }
  });
  app.get("/api/:key/conversation", async (req, res, next) => {
    try {
      const session = await store.findByKey(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      res.json({
        key: session.key,
        title: (await readPageTitle(session.file)).title,
        status: session.status,
        state: derivePageState(session, Date.now()),
        presence: computePresence(session.key, activePolls, deliveredFeedback),
        chat: (session.chat || []).map((entry) => ({
          role: entry.role,
          text: entry.text,
          at: entry.at || null,
          ...Array.isArray(entry.attachments) && entry.attachments.length ? { attachments: entry.attachments.map((a) => ({ id: String(a?.id || ""), name: String(a?.name || "") })) } : {}
        })),
        turn_ended_at: session.turn_ended_at || null
      });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/:key/export", async (req, res, next) => {
    try {
      const session = await store.findByKey(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const source = await readFile7(session.file, "utf8");
      const root = path10.dirname(session.file);
      const { html, warnings } = await buildSelfContainedHtml(source, {
        baseDir: root,
        confineDir: root,
        resolveAbsolute: resolveDesignAssetPath
      });
      const { unresolved, notices } = splitExportWarnings(warnings);
      res.setHeader("content-security-policy", ARTIFACT_CONTENT_SECURITY_POLICY);
      res.setHeader("content-disposition", exportContentDisposition(session.file));
      res.setHeader("x-review-surface-export-warning-count", String(unresolved.length));
      res.setHeader("x-review-surface-export-notice-count", String(notices.length));
      res.type("html").send(html);
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/share", async (req, res, next) => {
    res.status(410).json({ error: "remote share disabled: artifacts are served locally only" });
    return;
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin share request rejected" });
        return;
      }
      const session = await store.findByKey(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const body = req.body || {};
      const source = await readFile7(session.file, "utf8");
      const root = path10.dirname(session.file);
      const { html, warnings } = await buildSelfContainedHtml(source, {
        baseDir: root,
        confineDir: root,
        resolveAbsolute: resolveDesignAssetPath
      });
      let site;
      try {
        site = await publishToHtmlApp(html, { password: optionalBodyString(body.password) });
      } catch (error) {
        res.status(502).json({ error: error instanceof Error ? error.message : String(error) });
        return;
      }
      const { unresolved, notices } = splitExportWarnings(warnings);
      res.json({
        ...site,
        ...warnings.length ? { warnings: exportWarningSummaries(warnings) } : {},
        ...unresolved.length ? { unresolved_local_assets: exportWarningSummaries(unresolved) } : {},
        ...notices.length ? { notices: exportWarningSummaries(notices) } : {}
      });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/end", async (req, res, next) => {
    try {
      const file = await canonicalFile(req.body.file);
      const key = sessionKey(file);
      const session = await store.endSession(key, "agent");
      clearFeedbackDelivery(key, activePolls, deliveredFeedback, events);
      events.emit("ended", key, session?.ended_by);
      logPageEvent("page.ended", session, { by: session?.ended_by });
      unwatchSession(session?.key);
      res.json({ status: "ended" });
      await shutdownIfNoLiveSessions();
    } catch (error) {
      next(error);
    }
  });
  app.get("/open", async (req, res, next) => {
    try {
      const raw = typeof req.query.file === "string" ? req.query.file : "";
      const wantsJson = req.accepts(["html", "json"]) === "json";
      if (!raw) {
        if (wantsJson) res.status(400).json({ error: "the link names no file." });
        else res.status(400).send("Usage: /open?file=<absolute path to an artifact>");
        return;
      }
      let file;
      try {
        file = await canonicalFile(raw);
      } catch {
        if (wantsJson) res.status(404).json({ error: "that file does not exist." });
        else res.status(404).send(`No such artifact: ${raw}`);
        return;
      }
      const key = sessionKey(file);
      const existing = await store.findByKey(key);
      if (!existing || existing.status !== "ended") {
        const sessionUrl = `http://${hostForUrl(linkHostName)}:${publicPort}/session/${key}`;
        const session = await store.upsertSession(file, sessionUrl);
        await watchSession(session, watchers, events, logEvent, reloadDebounceMs);
        logEvent?.(`session opened via link key=${key} file=${file}`);
        logPageEvent("page.opened", session, { via: "link", new: !existing });
      }
      if (wantsJson) res.json({ key, url: `/session/${key}` });
      else res.redirect(302, `/session/${key}`);
    } catch (error) {
      next(error);
    }
  });
  app.get("/host/:id", async (req, res, next) => {
    try {
      const page = hostPages.find((candidate) => candidate.id === req.params.id);
      if (!page) {
        res.status(404).send("No such host page");
        return;
      }
      await mkdir7(hostPagesDir, { recursive: true });
      const placeholder = path10.join(hostPagesDir, `${page.id}.html`);
      await writeFile5(
        placeholder,
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(page.title)}</title></head><body><p>Host page placeholder for ${escapeHtml(page.url)}.</p></body></html>
`,
        { flag: "wx" }
      ).catch((error) => {
        if (
          /** @type {NodeJS.ErrnoException} */
          error.code !== "EEXIST"
        ) throw error;
      });
      const file = await canonicalFile(placeholder);
      const key = sessionKey(file);
      const existing = await store.findByKey(key);
      if (!existing || existing.status === "ended") {
        const sessionUrl = `http://${hostForUrl(linkHostName)}:${publicPort}/session/${key}`;
        await store.upsertSession(file, sessionUrl, { delivery: "push" });
      }
      res.redirect(302, `/session/${key}`);
    } catch (error) {
      next(error);
    }
  });
  app.get("/session/:key", async (req, res, next) => {
    try {
      const chromeLoad = await store.issueReviewerHandoff(req.params.key);
      if (!chromeLoad) {
        res.status(404).send("Session not found");
        return;
      }
      const session = chromeLoad.session;
      await watchSession(session, watchers, events, logEvent, reloadDebounceMs);
      const artifactHtml = await readFile7(session.file, "utf8").catch(() => "");
      const { faviconTag, title } = extractArtifactHead(artifactHtml);
      const newerPage = await newerPageFor(session.key);
      const embedded = req.query?.embed === "thread";
      if (frameAncestorOrigin) {
        res.setHeader("content-security-policy", `frame-ancestors 'self' ${frameAncestorOrigin}`);
      } else if (embedded) {
        res.setHeader("x-frame-options", "SAMEORIGIN");
        res.setHeader("content-security-policy", "frame-ancestors 'self'");
      } else {
        res.setHeader("x-frame-options", "DENY");
        res.setHeader("content-security-policy", "frame-ancestors 'none'");
      }
      const [client, css] = await Promise.all([chromeAsset(chromeClientUrl), chromeAsset(chromeCssUrl)]);
      await sendText(
        req,
        res,
        "html",
        createChromeHtml(session, {
          layoutGateEnabled: shouldEnableLayoutGate(req.query || {}) && !hostPageOf(session),
          faviconTag,
          title: title ? `${title} \xB7 Review Surface` : "Review Surface",
          artifactRevision: chromeLoad.artifact_revision,
          artifactLoadToken: chromeLoad.artifact_load_token,
          artifactLoadSequence: chromeLoad.artifact_load_sequence,
          chromeLoadToken: chromeLoad.chrome_load_token,
          attachmentMaxBytes: attachmentConfig.maxBytes,
          attachmentMaxCount: attachmentConfig.maxPerPrompt,
          reloadState: reloadState(session.key),
          embedded,
          newerPage,
          threadAgents: annotationActions,
          hostPage: hostPageOf(session),
          messageFeed,
          hostTheme: await readHostTheme(),
          menuHide,
          menuDisable,
          assetVersions: { client: client.version, css: css.version }
        })
      );
    } catch (error) {
      next(error);
    }
  });
  app.get("/artifact/:key", (req, res) => {
    res.redirect(`/artifact/${req.params.key}/index.html`);
  });
  app.post("/api/:key/chrome-loads/begin", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin chrome handoff rejected" });
        return;
      }
      const handoff = await store.issueReviewerHandoff(req.params.key);
      if (!handoff) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      res.json({
        chrome_load_token: handoff.chrome_load_token,
        artifact_revision: handoff.artifact_revision,
        artifact_load_token: handoff.artifact_load_token,
        artifact_load_sequence: handoff.artifact_load_sequence
      });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/artifact-loads/begin", async (req, res, next) => {
    try {
      const result = await store.beginArtifactLoad(req.params.key, {
        requestId: req.body?.request_id,
        requestSequence: req.body?.request_sequence,
        handoffToken: req.body?.chrome_load_token
      });
      if (!result) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      if (result.stale) {
        res.status(409).json({ status: result.stale });
        return;
      }
      res.json({ artifact_revision: result.artifact_revision, artifact_load_token: result.artifact_load_token });
    } catch (error) {
      next(error);
    }
  });
  app.get(/^\/artifact\/([^/]+)\/index\.html$/, async (req, res, next) => {
    try {
      res.setHeader("content-security-policy", ARTIFACT_CONTENT_SECURITY_POLICY);
      const key = req.params[0];
      const token = String(req.query.artifact_load_token || "");
      const revision = req.query.artifact_revision;
      const beforeRead = await store.verifyArtifactLoad(key, token, revision);
      if (!beforeRead) {
        res.status(404).send("Session not found");
        return;
      }
      if (!beforeRead.valid) {
        res.status(409).type("html").send(
          "<!doctype html><title>Artifact load expired</title><p>This artifact load is no longer current. Reload Review Surface to continue.</p>"
        );
        return;
      }
      const html = await readFile7(beforeRead.session.file, "utf8");
      const verified = await store.verifyArtifactLoad(key, token, revision);
      if (!verified?.valid) {
        res.status(409).type("html").send(
          "<!doctype html><title>Artifact load expired</title><p>This artifact load is no longer current. Reload Review Surface to continue.</p>"
        );
        return;
      }
      await sendText(
        req,
        res,
        "html",
        injectReviewSurfaceSdk(html, key, verified.artifact_revision, verified.artifact_load_token)
      );
    } catch (error) {
      next(error);
    }
  });
  app.get(/^\/artifact\/([^/]+)\/(.+)$/, async (req, res, next) => {
    try {
      res.setHeader("content-security-policy", ARTIFACT_CONTENT_SECURITY_POLICY);
      const key = req.params[0];
      const assetPath = req.params[1];
      const session = await store.findByKey(key);
      if (!session) {
        res.status(404).send("Session not found");
        return;
      }
      const root = path10.dirname(session.file);
      const file = await resolveArtifactAsset(root, assetPath);
      if (!file) {
        res.status(403).send("Forbidden");
        return;
      }
      res.sendFile(file, { dotfiles: "allow" });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/links", async (req, res, next) => {
    try {
      const { type, from, to } = req.body || {};
      const result = await recordLink({ type: String(type || ""), from: String(from || ""), to: String(to || "") });
      res.json(result);
    } catch (error) {
      if (error instanceof LinkError) {
        res.status(linkErrorStatus(error)).json({ status: "refused", error: error.message });
        return;
      }
      next(error);
    }
  });
  app.get("/api/pages", async (req, res, next) => {
    try {
      const query = (name) => typeof req.query[name] === "string" ? req.query[name] : void 0;
      const options = parsePageQuery({
        under: query("under"),
        depth: query("depth"),
        state: query("state"),
        text: query("text"),
        replaced: query("replaced")
      });
      res.json({ pages: queryPages(await pageGraphInputs(), options) });
    } catch (error) {
      if (error instanceof LinkError) {
        res.status(linkErrorStatus(error)).json({ error: error.message });
        return;
      }
      next(error);
    }
  });
  app.get("/api/search", async (req, res, next) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q : "";
      const kindParam = typeof req.query.kind === "string" ? req.query.kind : "";
      const kinds = kindParam ? kindParam.split(",").filter((kind) => SEARCH_KINDS.includes(kind)) : void 0;
      res.json({ hits: searchEverything(await loadSearchSources(await pageGraphInputs()), q, { kinds }) });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/events", async (req, res) => {
    const raw = req.get("last-event-id") ?? (typeof req.query.after === "string" ? req.query.after : "");
    const after = /^\d+$/.test(raw) ? Number(raw) : null;
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive"
    });
    res.write(": review-surface events\n\n");
    let closed = false;
    let unsubscribe = () => {
    };
    req.on("close", () => {
      closed = true;
      unsubscribe();
    });
    const send = (event, cursor) => {
      if (!closed) res.write(`id: ${cursor}
data: ${JSON.stringify(event)}

`);
    };
    unsubscribe = await eventLog.subscribe(send, { after });
    if (closed) unsubscribe();
  });
  app.get("/events/:key", async (req, res, next) => {
    let cleanup = () => {
    };
    try {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive"
      });
      sseClients.set(res, String(req.params.key || ""));
      refreshIdleTimer();
      const sendReload = (key) => {
        if (key === req.params.key) {
          res.write(`event: reload
data: ${JSON.stringify(reloadState(key))}

`);
        }
      };
      const sendAgentReply = (key, text) => {
        if (key === req.params.key) {
          res.write(`event: agent-reply
data: ${JSON.stringify({ text })}

`);
        }
      };
      let pushDelivery = false;
      const displayPresence = (state) => state === "waiting" && pushDelivery ? "push" : state;
      const sendPresence = (key, state) => {
        if (key === req.params.key) {
          res.write(`event: agent-presence
data: ${JSON.stringify({ state: displayPresence(state) })}

`);
        }
      };
      const sendLayoutWarnings = (key, warnings) => {
        if (key === req.params.key) {
          res.write(`event: layout-warnings
data: ${JSON.stringify({ warnings })}

`);
        }
      };
      const sendEnded = (key, endedBy) => {
        if (key === req.params.key) {
          res.write(`event: ended
data: ${JSON.stringify({ ended_by: endedBy || null })}

`);
        }
      };
      const sendThreadLinked = (records) => {
        const linked = records.filter((record) => record.type === "thread-of");
        if (linked.length > 0) {
          const here = linked.some((record) => record.to === req.params.key);
          res.write(`event: thread-linked
data: ${JSON.stringify({ here })}

`);
        }
      };
      const sendQueuedNotes = (key, notes) => {
        if (key === req.params.key) res.write(`event: queued-notes
data: ${JSON.stringify({ notes })}

`);
      };
      events.on("queued-notes", sendQueuedNotes);
      const sendQueueChanged = (key, revision) => {
        if (key === req.params.key) res.write(`event: queue-changed
data: ${JSON.stringify({ revision })}

`);
      };
      events.on("queue-changed", sendQueueChanged);
      events.on("reload", sendReload);
      const sendThinking = (key) => {
        if (key === req.params.key) res.write(`event: agent-thinking
data: {}

`);
      };
      events.on("agent-thinking", sendThinking);
      events.on("links", sendThreadLinked);
      events.on("agent-reply", sendAgentReply);
      events.on("agent-presence", sendPresence);
      events.on("layout-warnings", sendLayoutWarnings);
      events.on("ended", sendEnded);
      let cleanedUp = false;
      cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        req.off("close", cleanup);
        sseClients.delete(res);
        events.off("queued-notes", sendQueuedNotes);
        events.off("queue-changed", sendQueueChanged);
        events.off("reload", sendReload);
        events.off("agent-thinking", sendThinking);
        events.off("links", sendThreadLinked);
        events.off("agent-reply", sendAgentReply);
        events.off("agent-presence", sendPresence);
        events.off("layout-warnings", sendLayoutWarnings);
        events.off("ended", sendEnded);
        refreshIdleTimer();
      };
      req.once("close", cleanup);
      const session = await store.findByKey(req.params.key);
      if (req.destroyed || res.writableEnded) {
        cleanup();
        return;
      }
      pushDelivery = session?.delivery === "push";
      res.write(`event: reload-count
data: ${JSON.stringify(reloadState(req.params.key))}

`);
      res.write(`event: chat-sync
data: ${JSON.stringify({ chat: session?.chat || [] })}

`);
      if (session?.pushed_notes?.length) {
        res.write(`event: queued-notes
data: ${JSON.stringify({ notes: session.pushed_notes })}

`);
      }
      res.write(
        `event: agent-presence
data: ${JSON.stringify({ state: displayPresence(computePresence(req.params.key, activePolls, deliveredFeedback)) })}

`
      );
      if (session?.status === "ended") sendEnded(req.params.key, session.ended_by);
    } catch (error) {
      cleanup();
      next(error);
    }
  });
  app.get("/chrome-client.js", async (req, res, next) => {
    try {
      await sendChromeAsset(req, res, chromeClientUrl, "application/javascript");
    } catch (error) {
      next(error);
    }
  });
  app.get("/chrome.css", async (req, res, next) => {
    try {
      await sendChromeAsset(req, res, chromeCssUrl, "text/css");
    } catch (error) {
      next(error);
    }
  });
  app.get("/favicon.ico", (req, res) => {
    res.type("image/svg+xml").set("Cache-Control", "no-cache").send(HOLOLOOP_FAVICON_SVG);
  });
  app.get("/hololoop-ring.svg", (req, res) => {
    res.type("image/svg+xml").set("Cache-Control", "no-cache").send(HOLOLOOP_RING_SVG);
  });
  app.get("/design/:asset", async (req, res, next) => {
    try {
      const asset = designAssetUrls[req.params.asset];
      if (!asset) {
        res.status(404).send("Not found");
        return;
      }
      await sendText(req, res, asset.type, await readDesignAsset(asset));
    } catch (error) {
      next(error);
    }
  });
  app.get("/sdk.js", async (req, res, next) => {
    try {
      const verified = await store.verifyArtifactLoad(
        String(req.query.key || ""),
        req.query.artifact_load_token,
        req.query.artifact_revision
      );
      if (!verified) {
        res.status(404).send("Session not found");
        return;
      }
      if (!verified.valid) {
        res.status(409).json({ status: "stale" });
        return;
      }
      await sendText(
        req,
        res,
        "application/javascript",
        createSdkJs(String(req.query.key || ""), verified.artifact_revision, verified.artifact_load_token, {
          maxAttachmentCount: attachmentConfig.maxPerPrompt,
          maxAttachmentBytes: attachmentConfig.maxBytes,
          annotationActions,
          hostThemeCss: await readHostTheme()
        })
      );
    } catch (error) {
      next(error);
    }
  });
  app.get("/whiteboard-frame", (req, res) => {
    res.setHeader("cache-control", "no-store");
    const sessionKey2 = String(req.query.key || "");
    if (!isValidWhiteboardKey(sessionKey2)) {
      res.status(400).type("text/plain").send("Missing session key");
      return;
    }
    res.type("html").send(createWhiteboardFrameHtml(createWhiteboardChannelToken(whiteboardChannelSecret, sessionKey2)));
  });
  app.get(/^\/whiteboard-assets\/(.+)$/, async (req, res, next) => {
    try {
      const file = await resolveArtifactAsset(whiteboardAssetsDir, req.params[0]);
      if (!file) {
        res.status(403).send("Forbidden");
        return;
      }
      if (!existsSync2(file)) {
        res.status(404).send(existsSync2(whiteboardAssetsDir) ? "Not found" : "Whiteboard bundle missing - run `pnpm run build`");
        return;
      }
      res.setHeader("access-control-allow-origin", "*");
      res.setHeader("cache-control", "no-cache");
      res.sendFile(file, { dotfiles: "allow" });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/:key/mermaid-sources", async (req, res, next) => {
    try {
      const session = await store.findByKey(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const html = await readFile7(session.file, "utf8").catch(() => "");
      const sources = extractMermaidSources(html).map(({ index, source }) => ({
        index,
        source,
        hash: mermaidSourceHash(source)
      }));
      res.json({ sources });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/:key/whiteboard/:index", async (req, res, next) => {
    try {
      const session = await store.findByKey(req.params.key);
      if (!session || !isValidDiagramIndex(req.params.index)) {
        res.status(404).json({ error: "whiteboard not found" });
        return;
      }
      const whiteboard = await loadWhiteboard(whiteboardStateRoot, req.params.key, Number(req.params.index));
      res.json({ whiteboard });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/whiteboard-channel", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin whiteboard channel request rejected" });
        return;
      }
      const session = await store.findByKey(req.params.key);
      if (!session) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      if (!isValidWhiteboardChannelToken(req.body?.token, whiteboardChannelSecret, req.params.key)) {
        res.status(403).json({ error: "invalid whiteboard channel" });
        return;
      }
      res.json({ status: "authenticated" });
    } catch (error) {
      next(error);
    }
  });
  app.put("/api/:key/whiteboard/:index", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin whiteboard write rejected" });
        return;
      }
      const session = await store.findByKey(req.params.key);
      if (!session || !isValidWhiteboardKey(req.params.key) || !isValidDiagramIndex(req.params.index)) {
        res.status(404).json({ error: "whiteboard not found" });
        return;
      }
      const body = req.body || {};
      await saveWhiteboard(whiteboardStateRoot, req.params.key, Number(req.params.index), {
        sourceHash: String(body.source_hash || body.sourceHash || ""),
        textMetricsVersion: Number(body.text_metrics_version || body.textMetricsVersion) || 0,
        scene: body.scene ?? null,
        baseline: body.baseline ?? null
      });
      res.json({ status: "saved" });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/whiteboard/:index/feedback-files", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin whiteboard write rejected" });
        return;
      }
      const session = await store.findByKey(req.params.key);
      if (!session || !isValidWhiteboardKey(req.params.key) || !isValidDiagramIndex(req.params.index)) {
        res.status(404).json({ error: "whiteboard not found" });
        return;
      }
      const body = req.body || {};
      const { scenePath, previewPath } = await writeWhiteboardFeedbackFiles(
        whiteboardStateRoot,
        req.params.key,
        Number(req.params.index),
        { scene: body.scene ?? null, pngDataUrl: String(body.pngDataUrl || body.png_data_url || "") }
      );
      res.json({ scene_path: scenePath, preview_path: previewPath });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/:key/attachments", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin attachment upload rejected" });
        return;
      }
      if (!isValidAttachmentKey(req.params.key) || !await store.findByKey(req.params.key)) {
        res.status(404).json({ error: "session not found" });
        return;
      }
      const { tooLarge, buffer } = await readAttachmentUploadBody(req, attachmentConfig.maxBytes);
      if (tooLarge) {
        res.status(413).json({ error: `attachment exceeds the ${attachmentConfig.maxBytes} byte limit` });
        return;
      }
      const attachment = await store.runExclusive(async () => {
        const referenced = await store.referencedAttachmentIds();
        return writeAttachment(attachmentStateRoot, req.params.key, buffer, {
          // a file other than an image keeps its name (and, through it, its kind)
          name: decodeAttachmentName(req.get("x-attachment-name")),
          maxBytes: attachmentConfig.maxBytes,
          maxDiskBytes: attachmentConfig.maxDiskBytes,
          maxObjects: attachmentConfig.maxObjects,
          ttlMs: attachmentConfig.ttlMs,
          referenced,
          evictionGraceMs: attachmentConfig.evictionGraceMs
        });
      });
      res.json({ status: "stored", attachment });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/:key/attachments/:id", async (req, res, next) => {
    try {
      const serve2 = await statAttachmentForServe(attachmentStateRoot, req.params.key, req.params.id);
      if (!serve2) {
        res.status(404).json({ error: "attachment not found" });
        return;
      }
      res.setHeader("cache-control", "private, max-age=300");
      res.setHeader("x-content-type-options", "nosniff");
      if (!serve2.image) {
        res.setHeader("content-security-policy", "sandbox");
        res.attachment(serve2.name || req.params.id);
        res.type("application/octet-stream");
      } else {
        res.type(serve2.mime);
      }
      res.sendFile(serve2.file, { dotfiles: "allow" });
    } catch (error) {
      next(error);
    }
  });
  app.delete("/api/:key/attachments/:id", async (req, res, next) => {
    try {
      if (!isSameOriginRequest(req, allowedHostnames, allowAnyHostname)) {
        res.status(403).json({ error: "cross-origin attachment delete rejected" });
        return;
      }
      const status = await store.runExclusive(async () => {
        const referenced = await store.referencedAttachmentIds();
        if (referenced.has(`${req.params.key}/${req.params.id}`)) return "referenced";
        return await removeAttachment(attachmentStateRoot, req.params.key, req.params.id) ? "removed" : "absent";
      });
      res.json({ status });
    } catch (error) {
      next(error);
    }
  });
  app.use((error, req, res, _next) => {
    const status = Number(error?.statusCode || error?.status) || 500;
    res.status(status).json({ error: error instanceof Error ? error.message : String(error) });
  });
  const httpServer = await new Promise((resolve, reject) => {
    const s = app.listen(port, host, () => {
      if (s.address()) resolve(s);
    });
    s.once("error", reject);
  });
  publicPort = httpServer.address().port;
  let shuttingDown = false;
  function shutdown(reloadKey = "", reason = "") {
    if (shuttingDown) return;
    shuttingDown = true;
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (attachmentSweepTimer) {
      clearInterval(attachmentSweepTimer);
      attachmentSweepTimer = null;
    }
    const shutdownData = JSON.stringify({ reason });
    for (const [res, clientKey] of sseClients) {
      try {
        if (reloadKey && clientKey === reloadKey) {
          res.write(`event: chrome-reload
data: ${shutdownData}

`);
        } else {
          res.write(`event: chrome-outdated
data: ${shutdownData}

`);
        }
        res.end();
      } catch {
      }
    }
    sseClients.clear();
    for (const w of watchers.values()) {
      w.close().catch(() => {
      });
    }
    watchers.clear();
    httpServer.close(() => shutdownResolve());
    if (typeof httpServer.closeAllConnections === "function") {
      httpServer.closeAllConnections();
    }
  }
  let idleTimer = null;
  function refreshIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (shuttingDown || idleTimeoutMs == null) return;
    if (sseClients.size > 0 || activePolls.size > 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!shuttingDown && sseClients.size === 0 && activePolls.size === 0) {
        logEvent?.(`idle for ${idleTimeoutMs}ms with no connections, shutting down`);
        shutdown();
      }
    }, idleTimeoutMs);
    idleTimer.unref?.();
  }
  async function shutdownIfNoLiveSessions() {
    if (idleTimeoutMs == null || sseClients.size > 0 || activePolls.size > 0) return;
    try {
      const sessions = await store.listSessions();
      if (sessions.every((session) => session.status === "ended")) {
        logEvent?.("last open session ended with no live connections, shutting down");
        setImmediate(shutdown);
      }
    } catch {
    }
  }
  async function syncOutstandingRepairs(key) {
    try {
      if (await store.hasOutstandingLayoutRepairs(key)) {
        outstandingRepairBatches.add(key);
      } else {
        outstandingRepairBatches.delete(key);
      }
    } catch {
    }
  }
  function reloadDebounceMs(key) {
    return outstandingRepairBatches.has(key) ? BATCH_RELOAD_DEBOUNCE_MS : RELOAD_DEBOUNCE_MS;
  }
  const attachmentSweepEnabled = attachmentConfig.ttlMs != null || attachmentConfig.maxDiskBytes != null;
  let attachmentSweepTimer = null;
  async function sweepAttachmentsNow() {
    try {
      const result = await store.runExclusive(async () => {
        const referenced = await store.referencedAttachmentIds();
        return sweepAttachments(attachmentStateRoot, {
          ttlMs: attachmentConfig.ttlMs,
          maxDiskBytes: attachmentConfig.maxDiskBytes,
          maxObjects: attachmentConfig.maxObjects,
          referenced,
          evictionGraceMs: attachmentConfig.evictionGraceMs
        });
      });
      if (result.deleted > 0) {
        logEvent?.(`attachment sweep removed ${result.deleted} file(s), freed ${result.freedBytes} bytes`);
      }
    } catch (error) {
      logEvent?.(`attachment sweep failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (attachmentSweepEnabled) {
    sweepAttachmentsNow();
    attachmentSweepTimer = setInterval(() => {
      sweepAttachmentsNow();
    }, ATTACHMENT_SWEEP_INTERVAL_MS);
    attachmentSweepTimer.unref?.();
  }
  refreshIdleTimer();
  return {
    port: httpServer.address().port,
    close: async () => {
      shutdown();
      await done;
    },
    done
  };
}
async function readDesignAsset(asset) {
  try {
    return await readFile7(asset.packaged, "utf8");
  } catch (error) {
    if (error && error.code !== "ENOENT") throw error;
    return readFile7(asset.source, "utf8");
  }
}
function resolveDesignAssetPath(refPath) {
  const match = /^\/design\/([^/?#]+)(?:[?#].*)?$/.exec(refPath);
  if (!match) return null;
  const asset = designAssetUrls[match[1]];
  if (!asset) return null;
  const packaged = fileURLToPath3(asset.packaged);
  if (existsSync2(packaged)) return packaged;
  const source = fileURLToPath3(asset.source);
  return existsSync2(source) ? source : null;
}
function exportContentDisposition(file) {
  const filename = exportFileName(file);
  return `attachment; filename="${sanitizeDispositionFilename(filename)}"; filename*=UTF-8''${encodeRfc5987Value(filename)}`;
}
function sanitizeDispositionFilename(filename) {
  const fallback = Array.from(String(filename || ""), (char) => {
    const codePoint = char.codePointAt(0) || 0;
    if (codePoint < 32 || codePoint > 126 || char === '"' || char === "\\") return "_";
    return char;
  }).join("");
  return fallback || "artifact.export.html";
}
function encodeRfc5987Value(value) {
  return encodeURIComponent(String(value)).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
}
var WILDCARD_BIND_HOSTS = /* @__PURE__ */ new Set(["0.0.0.0", "::", "[::]"]);
function buildAllowedHostnames({ host, linkHost: linkHostName, allowedHosts = [] }) {
  return new Set(
    [LOOPBACK_HOST, IPV6_LOOPBACK_HOST, "localhost", host, linkHostName, ...allowedHosts].map(
      (value) => String(value || "").trim().toLowerCase()
    ).filter((value) => value && value !== "*" && !WILDCARD_BIND_HOSTS.has(value))
  );
}
function allowsAllHosts(allowedHosts = []) {
  return allowedHosts.some((value) => String(value).trim() === "*");
}
function parseHostAuthority(value) {
  const raw = String(value).trim();
  if (!raw || /[@/\\?#\s]/.test(raw)) return null;
  let hostname;
  let port;
  let bracketed = false;
  if (raw.startsWith("[")) {
    const match = /^\[([0-9A-Fa-f:.]+)\](?::(\d+))?$/.exec(raw);
    if (!match || isIP(match[1]) !== 6) return null;
    [, hostname, port = ""] = match;
    bracketed = true;
  } else {
    const match = /^([A-Za-z0-9._-]+)(?::(\d+))?$/.exec(raw);
    if (!match) return null;
    [, hostname, port = ""] = match;
  }
  if (port && Number(port) > 65535) return null;
  hostname = hostname.toLowerCase();
  const authority = `${bracketed ? `[${hostname}]` : hostname}${port ? `:${port}` : ""}`;
  try {
    const parsed = new URL(`http://${authority}`);
    if (!parsed.origin || parsed.origin === "null") return null;
  } catch {
    return null;
  }
  return { hostname, port, authority };
}
function parseFrameAncestorOrigin(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.search || url.hash) return null;
  if (url.pathname !== "" && url.pathname !== "/") return null;
  if (!parseHostAuthority(url.host)) return null;
  return url.origin;
}
function isAllowedHostHeader(hostHeader, allowedHostnames) {
  if (hostHeader === void 0 || hostHeader === null) return false;
  const authority = parseHostAuthority(hostHeader);
  return authority !== null && allowedHostnames.has(authority.hostname);
}
function isAllowedRequestHost({ host, forwardedHost }, allowedHostnames) {
  if (!isAllowedHostHeader(host, allowedHostnames)) return false;
  const forwarded = forwardedHost === void 0 || forwardedHost === null ? "" : String(forwardedHost).trim();
  if (forwarded === "") return true;
  return isAllowedHostHeader(forwarded.split(",").pop(), allowedHostnames);
}
function hasPresentOriginOrReferer(req) {
  return Boolean(req.get("origin") || req.get("referer"));
}
var MAX_QUEUED_NOTES = 200;
var MAX_QUEUED_NOTE_BYTES = 256 * 1024;
function isSameOriginRequest(req, allowedHostnames, allowAnyHostname = false) {
  const host = parseHostAuthority(req.headers.host);
  if (!host) return false;
  let protocol = req.protocol;
  let authority = host;
  const forwardedHost = String(req.get("x-forwarded-host") || "").split(",").pop().trim();
  if (forwardedHost) {
    const forwardedAuthority = parseHostAuthority(forwardedHost);
    if (!forwardedAuthority || !allowAnyHostname && (!allowedHostnames.has(host.hostname) || !allowedHostnames.has(forwardedAuthority.hostname)))
      return false;
    protocol = String(req.get("x-forwarded-proto") || req.protocol).split(",").pop().trim().toLowerCase();
    if (protocol !== "http" && protocol !== "https") return false;
    authority = forwardedAuthority;
  }
  const expectedOrigin = normalizeOrigin(`${protocol}://${authority.authority}`);
  if (!expectedOrigin) return false;
  const origin = req.get("origin");
  if (origin) {
    return normalizeOrigin(origin) === expectedOrigin;
  }
  const referer = req.get("referer");
  return Boolean(referer) && normalizeOrigin(referer) === expectedOrigin;
}
function normalizeOrigin(value) {
  try {
    return new URL(value).origin;
  } catch {
    return "";
  }
}
function optionalBodyString(value) {
  const trimmed = String(value ?? "").trim();
  return trimmed || void 0;
}
async function resolveArtifactAsset(root, assetPath) {
  const file = path10.resolve(root, assetPath);
  const relative = path10.relative(root, file);
  if (relative.startsWith("..") || path10.isAbsolute(relative)) {
    return null;
  }
  let real;
  try {
    real = await realpath4(file);
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      return file;
    }
    throw error;
  }
  let realRoot;
  try {
    realRoot = await realpath4(root);
  } catch {
    realRoot = path10.resolve(root);
  }
  const relativeReal = path10.relative(realRoot, real);
  if (relativeReal === ".." || relativeReal.startsWith(`..${path10.sep}`) || path10.isAbsolute(relativeReal)) {
    return null;
  }
  return real;
}
async function watchSession(session, watchers, events, logEvent, reloadDebounceMs = () => RELOAD_DEBOUNCE_MS) {
  if (watchers.has(session.key)) {
    return;
  }
  const target = await resolveWatchTarget(session);
  if (watchers.has(session.key)) {
    return;
  }
  logEvent?.(`watch session=${session.key} scope=${target.scope} path=${target.path}`);
  const watcher = chokidar.watch(target.path, target.options);
  let timer = null;
  watcher.on("all", (event, file) => {
    logEvent?.(`watch event=${event} session=${session.key} file=${file ?? ""}`);
    clearTimeout(timer);
    timer = setTimeout(() => events.emit("reload", session.key), reloadDebounceMs(session.key));
  });
  watcher.on("error", (error) => {
    const message = error instanceof Error ? error.message : String(error);
    logEvent?.(`watch error session=${session.key} message=${message}`);
  });
  watchers.set(session.key, watcher);
}
async function resolveWatchTarget(session) {
  const baseOptions = {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 50 }
  };
  try {
    const html = await readFile7(session.file, "utf8");
    if (hasLiveReloadRootOptIn(html)) {
      return {
        path: path10.dirname(session.file),
        scope: "directory",
        options: {
          ...baseOptions,
          ignored: /(^|[/\\])(\.git|node_modules|dist|build|\.review-surface)([/\\]|$)/
        }
      };
    }
  } catch {
  }
  return { path: session.file, scope: "file", options: baseOptions };
}
function hasLiveReloadRootOptIn(html) {
  if (typeof html !== "string") return false;
  const searchableHtml = html.replace(/<!--[\s\S]*?-->/g, "");
  if (/<html\b[^>]*\sdata-review-surface-live-reload-root(?:[\s=>/]|$)[^>]*>/i.test(searchableHtml)) return true;
  return /<meta\b(?=[^>]*name=["']review-surface-live-reload["'])(?=[^>]*content=["']root["'])[^>]*>/i.test(
    searchableHtml
  );
}
function setPollActive(key, activePolls, deliveredFeedback, events, active) {
  const previousPresence = computePresence(key, activePolls, deliveredFeedback);
  const count = activePolls.get(key) || 0;
  const nextCount = active ? count + 1 : Math.max(0, count - 1);
  if (nextCount === count) return;
  if (nextCount === 0) {
    activePolls.delete(key);
  } else {
    activePolls.set(key, nextCount);
    deliveredFeedback.delete(key);
  }
  const nextPresence = computePresence(key, activePolls, deliveredFeedback);
  if (nextPresence !== previousPresence) events.emit("agent-presence", key, nextPresence);
}
function markFeedbackDelivered(key, activePolls, deliveredFeedback, events) {
  const previousPresence = computePresence(key, activePolls, deliveredFeedback);
  deliveredFeedback.set(key, Date.now());
  const nextPresence = computePresence(key, activePolls, deliveredFeedback);
  if (nextPresence !== previousPresence) {
    events.emit("agent-presence", key, nextPresence);
  }
}
function clearFeedbackDelivery(key, activePolls, deliveredFeedback, events) {
  const previousPresence = computePresence(key, activePolls, deliveredFeedback);
  deliveredFeedback.delete(key);
  const nextPresence = computePresence(key, activePolls, deliveredFeedback);
  if (nextPresence !== previousPresence) {
    events.emit("agent-presence", key, nextPresence);
  }
}
var WORKING_MARKER_TTL_MS = 2 * 60 * 60 * 1e3;
function computePresence(key, activePolls, deliveredFeedback, env = process.env, now = Date.now()) {
  if (activePolls.has(key)) return "listening";
  if (deliveredFeedback.has(key)) {
    const at = typeof deliveredFeedback.get === "function" ? deliveredFeedback.get(key) : 0;
    if (!at || now - at < WORKING_MARKER_TTL_MS) return "working";
  }
  if (env.REVIEW_SURFACE_TICK_CONSUMER) return "listening";
  return "waiting";
}
function chromeIcon(paths, size = 16, strokeWidth = 1.7) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}
var BUG_ICON_PATHS = '<rect x="6.5" y="6.5" width="11" height="15" rx="5.5"/><path d="M12 11v10.5M9 6.8l-1.5-3M15 6.8l1.5-3M6.5 12H3M6.5 16.5H3.5M17.5 12H21M17.5 16.5h3"/>';
var chromeIcons = {
  bell: chromeIcon(
    '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    16
  ),
  bug: chromeIcon(BUG_ICON_PATHS, 18),
  bugSmall: chromeIcon(BUG_ICON_PATHS, 14),
  chat: chromeIcon('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>', 13),
  // the two bubbles the page's thread markers wear (artifact-sdk.js THREAD_MARKER_ICON)
  threads: chromeIcon(
    '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
    14,
    2
  ),
  annotate: chromeIcon('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>', 16),
  fullscreen: chromeIcon(
    '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
    14
  ),
  info: chromeIcon(
    '<circle cx="12" cy="12" r="10"/><line x1="12" y1="11" x2="12" y2="16"/><line x1="12" y1="7.5" x2="12" y2="7.5"/>',
    14
  ),
  minimize: chromeIcon('<line x1="5" y1="12" x2="19" y2="12"/>', 14),
  // a thread window that stays open through a click outside (round 46)
  pin: chromeIcon(
    '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
    14
  ),
  external: chromeIcon(
    '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    14
  ),
  more: chromeIcon(
    '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>'
  ),
  file: chromeIcon(
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
    13
  ),
  copy: chromeIcon(
    '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    12
  ),
  check: chromeIcon('<polyline points="20 6 9 17 4 12"/>', 12),
  refresh: chromeIcon(
    '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>',
    15
  ),
  camera: chromeIcon(
    '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>',
    15
  ),
  download: chromeIcon(
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
    15
  ),
  globe: chromeIcon(
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14.5 14.5 0 0 1 0 18a14.5 14.5 0 0 1 0-18z"/>',
    15
  ),
  exit: chromeIcon(
    '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
    15
  ),
  warning: chromeIcon(
    '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    16
  ),
  reveal: chromeIcon('<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/>', 13),
  dismiss: chromeIcon('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', 13),
  // The mobile conversation sheet's only chevron: CSS rotates it when the sheet is open.
  chevronUp: chromeIcon('<polyline points="6 15 12 9 18 15"/>', 18, 2)
};
function displayPathParts(file, home = homedir()) {
  const normalizedFile = file.replaceAll("\\", "/");
  const normalizedHome = home.replaceAll("\\", "/");
  const display = normalizedHome && normalizedFile.startsWith(`${normalizedHome}/`) ? `~/${normalizedFile.slice(normalizedHome.length + 1)}` : normalizedFile;
  const tailStart = display.lastIndexOf("/") + 1;
  return { head: display.slice(0, tailStart), tail: display.slice(tailStart) };
}
function shouldEnableLayoutGate(query = {}) {
  const noGate = query["no-gate"] ?? query.noGate ?? query.no_gate;
  if (isTruthyFlag(noGate)) return false;
  const gate = query.gate ?? query.layoutGate ?? query.layout_gate;
  if (isFalseyFlag(gate)) return false;
  return true;
}
function shouldDisableLayoutGateOpen(body = {}) {
  const noGate = body["no-gate"] ?? body.noGate ?? body.no_gate;
  if (isTruthyFlag(noGate)) return true;
  const gate = body.gate ?? body.layoutGate ?? body.layout_gate;
  return isFalseyFlag(gate);
}
function appendNoGateParam(url) {
  const parsed = new URL(url);
  parsed.searchParams.set("no-gate", "1");
  return parsed.toString();
}
function isTruthyFlag(value) {
  const normalized = normalizeFlagValue(value);
  return normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on";
}
function isFalseyFlag(value) {
  const normalized = normalizeFlagValue(value);
  return normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off";
}
function normalizeFlagValue(value) {
  if (Array.isArray(value)) return normalizeFlagValue(value[0]);
  return value === void 0 || value === null ? "" : String(value).trim().toLowerCase();
}
var HOLOLOOP_FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <style>
    circle { fill: none; stroke: #b4530f; stroke-width: 2.8; }
    @media (prefers-color-scheme: dark) {
      circle { stroke: #f0a02a; }
    }
  </style>
  <circle cx="16" cy="16" r="12.6"/>
  <circle cx="16" cy="16" r="6" stroke-opacity="0.55"/>
</svg>`;
var LAVISH_DEFAULT_FAVICON = `<link rel="icon" data-review-surface-theme-icon href="data:image/svg+xml;base64,${Buffer.from(HOLOLOOP_FAVICON_SVG).toString("base64")}">`;
var CHROME_THEME_FAVICON_JS = `(function(){
var link=document.querySelector("link[rel~=icon][data-review-surface-theme-icon]");
if(!link)return;
var last=null;
function draw(){
if(!document.getElementById("review-surface-host-theme"))return;
var accent=getComputedStyle(document.documentElement).getPropertyValue("--accent").trim().replace(/['"<>&]/g,"");
if(!accent||accent===last)return;
last=accent;
link.href="data:image/svg+xml,"+encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32' fill='none' stroke='"+accent+"' stroke-width='2.8'><circle cx='16' cy='16' r='12.6'/><circle cx='16' cy='16' r='6' stroke-opacity='0.55'/></svg>");
}
draw();
var watch=new MutationObserver(draw);
watch.observe(document.documentElement,{attributes:true,attributeFilter:["style","class","data-theme"]});
watch.observe(document.head,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:["href","media","disabled"]});
document.addEventListener("load",draw,true);
if(typeof matchMedia==="function"){var m=matchMedia("(prefers-color-scheme: dark)");if(m&&m.addEventListener)m.addEventListener("change",draw);}
})();`;
function readTagAttr(tag, name) {
  const attrRe = /([a-z][\w:-]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  const target = name.toLowerCase();
  let match;
  while ((match = attrRe.exec(tag)) !== null) {
    if (match[1].toLowerCase() === target) {
      return (match[3] ?? match[4] ?? match[5] ?? "").trim();
    }
  }
  return "";
}
function extractArtifactHead(html) {
  const head = String(html || "").slice(0, 1e4);
  let faviconTag = LAVISH_DEFAULT_FAVICON;
  const linkTags = head.match(/<link\b(?:"[^"]*"|'[^']*'|[^"'>])*>/gi) || [];
  const iconTag = linkTags.find((tag) => /(^|\s)icon(\s|$)/i.test(readTagAttr(tag, "rel")));
  const iconHref = iconTag ? readTagAttr(iconTag, "href") : "";
  if (iconHref && /^(data:|https?:|\/\/)/i.test(iconHref)) {
    const safeHref = iconHref.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    faviconTag = `<link rel="icon" href="${safeHref}">`;
  }
  let title = "";
  const titleMatch = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) title = titleMatch[1].replace(/\s+/g, " ").trim();
  return { faviconTag, title };
}
var CHROME_BOOT_FAILSAFE_MS = 15e3;
var CHROME_BOOT_FAILSAFE_PROBE_TIMEOUT_MS = 4e3;
var CHROME_BOOT_FAILSAFE_JS = `(function(){
var t=setTimeout(fail,${CHROME_BOOT_FAILSAFE_MS});
var o,h,c,a;
window.__reviewSurfaceCancelChromeBootFailsafe=function(){clearTimeout(t);};
window.__reviewSurfaceChromeBootFailed=function(){clearTimeout(t);fail();};
function fail(){
if(window.__reviewSurfaceChromeReady)return;
o=document.getElementById("layoutGateOverlay");
h=document.getElementById("layoutGateTitle");
c=document.getElementById("layoutGateCopy");
a=document.getElementById("layoutGateAction");
if(h)h.textContent="Review Surface could not finish loading.";
if(c)c.textContent="The Review Surface editor script did not load. The server usually restarted while this page was opening. Check and reload to reconnect.";
if(a){a.textContent="Check and reload";a.disabled=false;a.onclick=check;}
if(o){o.dataset.state="failure";o.hidden=false;}
if(document.body)document.body.classList.add("layout-gate-active");
}
function check(){
if(a)a.disabled=true;
var ctl=new AbortController();
var pt=setTimeout(function(){ctl.abort();},${CHROME_BOOT_FAILSAFE_PROBE_TIMEOUT_MS});
fetch("/health",{cache:"no-store",signal:ctl.signal}).then(function(r){return r&&r.ok?"running":"not-running";},function(){return ctl.signal.aborted?"no-answer":"not-running";}).then(function(outcome){
clearTimeout(pt);
if(outcome==="running"){location.reload();return;}
if(a)a.disabled=false;
if(c)c.textContent=outcome==="no-answer"?"Review Surface did not answer the check, so this page cannot tell whether it is running. Try again in a moment.":"Review Surface is still not running. Start it again with your agent, then use Check and reload.";
});
}
})();`;
function createChromeHtml(session, {
  layoutGateEnabled = true,
  faviconTag = LAVISH_DEFAULT_FAVICON,
  title = "Review Surface",
  artifactRevision = 0,
  artifactLoadToken = "",
  artifactLoadSequence = 0,
  chromeLoadToken = "",
  attachmentMaxBytes = 0,
  attachmentMaxCount = 0,
  attachmentAcceptedMime = ACCEPTED_IMAGE_MIME,
  reloadState = null,
  embedded = false,
  newerPage = null,
  threadAgents = [],
  hostPage = null,
  messageFeed = "",
  hostTheme = "",
  assetVersions = { client: "", css: "" },
  menuHide = /* @__PURE__ */ new Set(),
  menuDisable = /* @__PURE__ */ new Set()
} = {}) {
  const shown = (name, html) => menuHide.has(name) ? "" : menuDisable.has(name) ? html.replace(/^(<button\b[^>]*?)\s+title="[^"]*"/, "$1").replace(/^<button /, '<button aria-disabled="true" title="This feature is under revision" ') : html;
  const versioned = (file, version) => version ? `${file}?v=${encodeURIComponent(version)}` : file;
  const hostThemeTag = hostTheme ? `
<style id="review-surface-host-theme">${String(hostTheme).replace(/<\/style/gi, "<\\/style")}</style>` : "";
  const newerPageHref = newerPage ? `/session/${encodeURIComponent(newerPage.key)}` : "";
  const newerPageLink = newerPage ? `<a class="newer-page-link" href="${escapeHtml(newerPageHref)}">${escapeHtml(newerPage.title || newerPage.key)} <span aria-hidden="true">\u2192</span></a>` : "";
  const newerPageBar = newerPage ? `<nav class="newer-page-bar" id="newerPageBar" aria-label="Newer page"><span>This is an older page. The newest in this line of work is</span>${newerPageLink}</nav>` : "";
  const endedNewerPage = newerPage ? `<p class="ended-newer">Newest page: ${newerPageLink}</p>` : "";
  const acceptedMime = attachmentAcceptedMime.map(String);
  const sessionJson = jsonScript({
    key: session.key,
    file: session.file,
    // A page loaded (or reloaded) after the session already ended has no future SSE `ended`
    // event to wait for - it must start read-only instead of looking live until the user tries
    // to send and gets refused (#171).
    initialEnded: session.status === "ended",
    initialEndedBy: session.ended_by || null,
    // The rewrite count this page was served at, so a tab opened in the background and shown
    // later knows whether it missed a rewrite before its first live stream.
    initialReloadState: reloadState,
    delivery: session.delivery === "push" ? "push" : "poll",
    initialChat: session.chat || [],
    // Bootstrapping the inbox from the server is what makes it survive a browser refresh or a
    // reconnect: the chrome never owns warning state, it only renders it.
    initialLayoutWarnings: serializeLayoutWarnings(session.layout_warnings),
    initialArtifactRevision: artifactRevision,
    initialArtifactLoadToken: artifactLoadToken,
    initialArtifactLoadSequence: artifactLoadSequence,
    chromeLoadToken,
    layoutGateEnabled,
    modeToggleHotkeyKey: MODE_TOGGLE_HOTKEY_KEY,
    attachmentMaxBytes,
    attachmentMaxCount,
    attachmentAcceptedMime: acceptedMime,
    // Shown inside another page's thread window: that page owns the footer.
    embedded,
    // Who can answer a thread started from the footer: the host's declared annotation actions
    // that deliver now (Cadre's Study). The chrome sends `prefix + question` through the same
    // send-now path the annotation card uses; the host decides what that starts.
    // A host page: the host's own live page under this frame, not an agent's artifact.
    hostUrl: hostPage ? hostPage.url : null,
    // Where the host keeps agent messages (see resolveMessageFeed); "" when it keeps none.
    messageFeed,
    threadAgents: normalizeAnnotationActions(threadAgents).filter((action) => action.deliver === "now").map(({ id, label, title: title2, prefix }) => ({ id, label, title: title2, prefix }))
  });
  const { head: pathHead, tail: pathTail } = displayPathParts(session.file);
  const bodyClass = (layoutGateEnabled ? "review-surface layout-gate-active" : "review-surface") + (embedded ? " embedded-thread" : "") + (hostPage ? " host-page" : "");
  const artifactFrame = hostPage ? `<iframe id="artifact" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads" allow="fullscreen" src="${escapeHtml(hostPage.url)}" title="${escapeHtml(hostPage.title)}"></iframe>` : `<iframe id="artifact" sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads" allow="fullscreen" data-artifact-src="/artifact/${session.key}/index.html"></iframe>`;
  const layoutGateHidden = layoutGateEnabled ? "" : " hidden";
  const modeHotkeyUpper = MODE_TOGGLE_HOTKEY_KEY.toUpperCase();
  const modeToggleHint = `Toggle annotate/explore mode (\u2318${modeHotkeyUpper} / Ctrl+${modeHotkeyUpper})`;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="theme-color" content="#0f1115">
<title>${escapeHtml(title)}</title>
${faviconTag}
<link rel="stylesheet" href="${versioned("/chrome.css", assetVersions.css)}">${hostThemeTag}
</head>
<body class="${bodyClass}">
<div class="bar"><div class="brand"><span class="brand-mark">Cadre</span></div><div class="spacer" aria-hidden="true"></div><div class="warnings-wrap" id="warningsWrap" hidden><button class="warnings-button" id="warningsButton" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="warningsDrawer">${chromeIcons.warning}<span class="warnings-count" id="warningsCount">0</span></button><div class="menu warnings-drawer" id="warningsDrawer" role="dialog" aria-labelledby="warningsTitle" aria-describedby="warningsSummary" hidden><div class="warnings-head"><h2 class="warnings-title" id="warningsTitle">Layout issues</h2><p class="warnings-summary" id="warningsSummary"></p></div><div class="warnings-toolbar"><label class="warnings-selectall"><input type="checkbox" id="warningsSelectAll"><span>Select all</span></label><span class="warnings-selected" id="warningsSelected" role="status" aria-live="polite"></span></div><div class="warnings-list" id="warningsList"></div><div class="warnings-foot"><p class="warnings-note">Queueing sends a repair request with your next feedback. An issue is marked resolved only after a newer artifact load and a complete check at the same viewport no longer finds it.</p><button class="button" id="warningsQueueButton" type="button" disabled>Queue selected fixes</button></div></div></div><button class="annotate-toggle report-toggle" id="hostReport" type="button" hidden aria-pressed="false" aria-label="Report">${chromeIcons.bug}</button><button class="more-button host-bell" id="hostBell" type="button" hidden aria-haspopup="menu" aria-expanded="false" aria-label="Notifications" title="Notifications">${chromeIcons.bell}<span class="host-bell-count" id="hostBellCount" hidden></span></button><button class="annotate-toggle" id="annotation" type="button" aria-pressed="true" aria-label="Annotate" title="${escapeHtml(modeToggleHint)}">${chromeIcons.annotate}</button><div class="more-wrap" id="moreWrap"><button class="more-button" id="moreButton" type="button" title="More" aria-haspopup="menu" aria-expanded="false">${chromeIcons.more}</button><div class="menu more-menu" id="moreMenu" hidden><div class="menu-head"><div class="menu-label">Page file location</div><button class="menu-file" id="copyPath" type="button" title="Copy where this page is saved \xB7 ${escapeHtml(session.file)}">${chromeIcons.file}<span class="menu-file-text"><span class="path-head">${escapeHtml(pathHead)}</span><span class="path-tail">${escapeHtml(pathTail)}</span></span><span class="copy-hint" id="copyHint"><span class="icon-copy">${chromeIcons.copy}</span><span class="icon-check">${chromeIcons.check}</span><span id="copyHintText">Copy</span></span></button></div><div class="menu-rule"></div><button class="menu-item" id="reloadArtifact" type="button">${chromeIcons.refresh}<span>Reload artifact</span></button><button class="menu-item" id="exportArtifact" type="button">${chromeIcons.download}<span>Download page</span></button>${shown("publish-link", `<button class="menu-item" id="shareArtifact" type="button">${chromeIcons.globe}<span>Publish link</span></button>`)}<div class="menu-rule"></div>${shown("send-page-and-end", `<button class="menu-item danger" id="sendPageAndEnd" type="button" title="Send the page review with This session&#39;s message and files, then end the session">${chromeIcons.exit}<span>Send page and end</span></button>`)}${shown("end-session", `<button class="menu-item danger" id="end" type="button">${chromeIcons.exit}<span>End session</span></button>`)}</div></div></div>
<div class="layout"><div class="frame"><div class="report-banner" id="reportBanner" role="status" hidden>${chromeIcons.bugSmall}<span class="report-banner-text" id="reportBannerText"></span></div>${newerPageBar}${artifactFrame}<div class="chrome-notices" id="chromeNotices"><div class="presence-banner handoff-banner" id="handoffBanner" hidden><span>This review is open in another Review Surface tab.</span><button class="handoff-takeover" id="handoffTakeover" type="button">Take over here</button></div><div class="presence-banner handoff-banner" id="outdatedBanner" hidden><span id="outdatedText">The Review Surface server this page was connected to is no longer running. Reloading will work once it is running again.</span><span class="outdated-actions"><button class="handoff-takeover" id="outdatedReload" type="button">Check and reload</button><button class="handoff-takeover" id="outdatedDismiss" type="button">Dismiss</button></span></div></div></div><div class="panel-scrim" id="panelScrim"></div><aside class="panel" id="panel"><div class="panel-head" id="panelHead"><span class="panel-handle" aria-hidden="true"></span><div class="panel-head-row"><h2>Conversation</h2><span class="panel-summary" id="panelSummary" role="status" aria-live="polite"></span><button class="panel-toggle" id="panelToggle" type="button" aria-expanded="false" aria-controls="panel" aria-label="Show conversation">${chromeIcons.chevronUp}</button></div></div><div class="panel-scroll" id="panelScroll"><div class="chat" id="chatLog"></div><div class="annotation-pills" id="annotationPills"></div></div><div class="composer" id="chatComposer"><div class="presence-banner" id="presenceBanner" hidden>Your agent is not listening. If this persists, ask your agent to poll for updates from Review Surface.</div><textarea id="chatInput" placeholder="Write a message for the agent..."></textarea><div class="chat-attachments" id="chatAttachments"></div><div class="chat-attachment-toolbar"><button class="chat-attach" id="chatAttach" type="button">Attach files</button><input id="chatAttachInput" type="file" multiple hidden><span class="chat-attachment-notice" id="chatAttachmentNotice" role="status"></span></div><div class="send-hint" id="sendHint" hidden>Write a message or annotate an element first.</div><div class="actions" id="sendActions">${shown("send-page-and-end", `<button class="button button-danger" id="sendAndEnd" type="button">${chromeIcons.exit}<span>Send &amp; End</span></button>`)}<button class="button" id="send">Send to Agent</button></div></div></aside></div>
<footer class="threads-footer" id="threadsWrap" hidden><button class="threads-button" id="threadsButton" type="button" title="All threads on this page" aria-haspopup="menu" aria-expanded="false" aria-controls="threadsMenu">${chromeIcons.threads}<span>Threads</span><span class="threads-count" id="threadsCount" hidden>0</span></button><button class="threads-scroll" id="threadsPrev" type="button" aria-label="Earlier tabs" hidden>\u2039</button><div class="threads-tabs" id="threadsTabs"></div><button class="threads-scroll" id="threadsNext" type="button" aria-label="Later tabs" hidden>\u203A</button><button class="threads-more" id="threadsMore" type="button" hidden>+0</button><div class="footer-home" id="footerHome"><div class="threads-page-tab" id="threadsPageTab"></div><div class="queue-dock" id="queueDock" hidden><button class="queue-open" id="queueOpen" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="queueMenu">Queued <span class="queue-count" id="queueCount">0</span></button><button class="queue-send" id="queueSend" type="button" title="Send everything queued to this page&#39;s agent now">Send</button><div class="menu queue-menu" id="queueMenu" role="menu" aria-label="Queued for this page" hidden><div class="menu-label">Queued for this page&#39;s agent</div><div class="queue-list" id="queueList"></div><div class="queue-menu-actions"><button class="button" id="queueMenuSend" type="button" title="Send everything queued to this page&#39;s agent now">Send</button></div></div></div></div><div class="menu threads-menu" id="threadsMenu" role="menu" aria-label="Threads" hidden><div class="threads-menu-head" id="threadsMenuHead"><span class="threads-menu-title">Threads</span><button class="chat-pop-info-toggle" id="threadsInfo" type="button" aria-expanded="false" aria-controls="threadsInfoText" aria-label="About this chat" title="About this chat">${chromeIcons.info}</button></div><p class="chat-pop-info chat-pop-info-top threads-info" id="threadsInfoText" hidden></p><div class="threads-menu-body"><div class="threads-list" id="threadsList"></div><div class="menu-label" id="threadsOtherLabel" hidden>On other pages</div><div class="threads-list" id="threadsOtherList"></div><div class="menu-label threads-archived-label" id="threadsArchivedLabel" hidden>Archived</div><div class="threads-list threads-archived" id="threadsArchivedList"></div></div><form class="threads-new" id="threadsNew" hidden><div class="menu-label">Start a thread on this page</div><textarea id="threadsNewText" rows="1" placeholder="Explore a side idea or clarify something..."></textarea><div class="chat-attachments threads-new-attachments" id="threadsNewAttachments"></div><div class="threads-new-attach-row"><button class="threads-new-attach" id="threadsNewAttach" type="button"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/></svg><span>Attach files</span></button><input id="threadsNewAttachInput" type="file" multiple hidden><span class="chat-attachment-notice" id="threadsNewAttachmentNotice" role="status"></span></div><div class="chat-pop-tip"><span>Forks from this session \xB7 does not edit the page</span></div><div class="threads-new-agents" id="threadsNewAgents"></div></form><div class="menu-rule"></div><button class="menu-item" id="threadsNotify" type="button" hidden>${chromeIcons.bell}<span>Notify me of replies while I am in another tab</span></button></div></footer>
<div class="chat-pop" id="chatPop" role="dialog" aria-modal="false" aria-labelledby="chatPopTitle" hidden><div class="chat-pop-head" id="chatPopHead"><button class="chat-pop-back" id="chatPopBack" type="button" hidden>\u2039 Threads</button><span class="chat-pop-title" id="chatPopTitle"></span><span class="thread-presence" id="chatPopPresence" role="status" aria-live="polite"></span><button class="thread-action" id="chatPopFull" type="button" aria-label="Full screen" aria-pressed="false">${chromeIcons.fullscreen}</button><button class="thread-action" id="chatPopPin" type="button" aria-label="Pin: keep this window open when clicking outside it" aria-pressed="false" title="Pin: keep this window open when clicking outside it">${chromeIcons.pin}</button><button class="thread-action" id="chatPopClose" type="button" aria-label="Minimize">${chromeIcons.minimize}</button></div><button class="chat-pop-info-toggle chat-pop-info-float" id="chatPopInfo" type="button" aria-expanded="false" aria-controls="chatPopInfoText" aria-label="About this chat" title="About this chat">${chromeIcons.info}</button><p class="chat-pop-info chat-pop-info-top" id="chatPopInfoText" hidden></p><button class="chat-pop-info-link" id="chatPopExpand" type="button" hidden>Open the thread with its page</button><div class="chat-pop-log" id="chatPopLog" role="log" aria-live="polite"></div><div class="chat-pop-more-wrap"><button class="chat-pop-info-toggle chat-pop-more" id="chatPopMore" type="button" aria-label="More below: go to the end" title="More below" hidden><svg width="10" height="6" viewBox="0 0 10 6" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 1l4 4 4-4"/></svg></button></div><form class="chat-pop-compose" id="chatPopForm"><textarea id="chatPopInput" rows="1" placeholder="Message this thread..."></textarea><div class="chat-attachments chat-pop-attachments" id="chatPopAttachments"></div><div class="chat-attachment-toolbar chat-pop-attach-bar" id="chatPopAttachBar"><button class="chat-attach chat-pop-attach-text" id="chatPopAttach" type="button">Attach files</button><input id="chatPopAttachInput" type="file" multiple hidden><span class="chat-attachment-notice" id="chatPopAttachmentNotice" role="status"></span></div><div class="chat-pop-actions"><span class="chat-pop-hint" id="chatPopHint" role="status"></span><button class="button" type="submit" id="chatPopSend">Send</button></div></form></div>
<div class="thread-modal" id="threadModal" role="dialog" aria-modal="false" aria-labelledby="threadModalTitle" hidden><div class="thread-scrim" id="threadScrim"></div><div class="thread-window"><div class="thread-head"><h2 class="thread-title" id="threadModalTitle"></h2><span class="thread-presence" id="threadModalPresence" role="status" aria-live="polite"></span><a class="thread-action" id="threadOpenTab" href="#" target="_blank" rel="noopener" title="Open in its own tab">${chromeIcons.external}</a><button class="thread-action" id="threadMinimize" type="button" title="Minimize - it keeps running, and its tab in the footer tells you when it answers" aria-label="Minimize thread">${chromeIcons.minimize}</button></div><div class="thread-frames" id="threadFrames"></div></div></div>
<div class="share-overlay" id="shareDialog" role="dialog" aria-modal="true" aria-labelledby="shareTitleText" hidden><form class="share-card" id="shareForm"><div class="share-head"><div><div class="share-kicker">Publish to <a class="share-link" href="https://ht-ml.app" target="_blank" rel="noopener noreferrer">ht-ml.app</a></div><h2 id="shareTitleText">Publish artifact</h2></div><button class="share-close" id="shareClose" type="button" aria-label="Close publish dialog"><svg width="14" height="14" viewBox="0 0 10 10" fill="none" aria-hidden="true" focusable="false"><path d="M1 1L9 9M9 1L1 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div><p class="share-note">ht-ml.app is a separate, third-party hosting service, not part of Review Surface. Publishing sends this artifact to its servers.</p><p class="share-copy">This uploads this artifact to ht-ml.app with local assets inlined. Without a password, the page is PUBLIC and anyone with the link can open it. With a password, the page is PRIVATE and viewers must supply the password to view.</p><p class="share-note">Do not publish secrets. The Review Surface annotation SDK is not included.</p><div class="share-grid"><label>Password (optional)<input id="sharePassword" name="password" type="password" autocomplete="new-password" placeholder="Leave blank for a public page"></label></div><div class="share-status" id="shareStatus" role="status"></div><div class="share-result" id="shareResult" hidden><label>Share URL<div class="share-copy-row"><input id="shareUrl" readonly><button class="share-copy-btn" id="copyShareUrl" type="button">Copy URL</button></div></label><label>Update key (secret)<div class="share-copy-row"><input id="shareUpdateKey" readonly><button class="share-copy-btn" id="copyUpdateKey" type="button">Copy key</button></div></label><p class="share-note">Keep the update key private. ht-ml.app returns it once and it is the only way to update or delete this page later.</p></div><div class="share-actions"><button class="share-cancel" id="shareCancel" type="button">Cancel</button><button class="button" id="sharePublish" type="submit">Publish</button></div></form></div>
<div class="ended-overlay layout-gate-overlay" id="layoutGateOverlay"${layoutGateHidden} data-state="checking"><img class="layout-gate-ring" src="/hololoop-ring.svg" alt=""><div class="ended-card"><div class="ended-title" id="layoutGateTitle">Checking layout.<br>One moment.</div><p class="ended-copy" id="layoutGateCopy">Review Surface is waiting for fonts and final geometry before revealing this artifact.</p><button class="button ended-action" id="layoutGateAction" type="button">Show anyway</button></div></div>
<div class="ended-overlay" id="endedOverlay" hidden><div class="ended-card"><div class="ended-title">Session ended. Read-only. <br>Return to your agent to continue.</div><p class="ended-copy">${escapeHtml(session.file)}</p>${endedNewerPage}</div></div>
<div class="whiteboard-overlay" id="whiteboardOverlay" hidden><div class="whiteboard-shell"><div class="whiteboard-error" id="whiteboardError" hidden></div><button class="whiteboard-close" id="whiteboardClose" type="button" aria-label="Close whiteboard"><svg width="14" height="14" viewBox="0 0 10 10" fill="none" aria-hidden="true" focusable="false"><path d="M1 1L9 9M9 1L1 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button><iframe id="whiteboardFrame" title="Excalidraw whiteboard" sandbox="allow-scripts allow-popups"></iframe></div></div>
<script id="review-surface-session" type="application/json">${sessionJson}</script>
<script>${CHROME_THEME_FAVICON_JS}</script>
<script>${CHROME_BOOT_FAILSAFE_JS}</script>
<script src="${versioned("/chrome-client.js", assetVersions.client)}" onerror="window.__reviewSurfaceChromeBootFailed()"></script>
</body>
</html>`;
}
function createWhiteboardFrameHtml(channelToken = "") {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review Surface Whiteboard</title>
<link rel="stylesheet" href="/whiteboard-assets/whiteboard.css">
</head>
<body>
<script>window.__reviewSurfaceWhiteboardChannelToken=${JSON.stringify(channelToken)};</script>
<script src="/whiteboard-assets/whiteboard.js"></script>
</body>
</html>`;
}
var windowGeometryHelpers = serializeModuleHelpers(window_geometry_exports);
var queuedNotesHelpers = serializeModuleHelpers(queued_notes_exports);
function chromeClientPrelude() {
  return windowGeometryHelpers.declarations + "\n" + queuedNotesHelpers.declarations + "\n";
}
function serializeModuleHelpers(module) {
  const entries = Object.entries(module);
  const unsupported = entries.filter(([, value]) => typeof value !== "function").map(([name]) => name);
  if (unsupported.length > 0) {
    throw new TypeError(
      `Cannot serialize non-function SDK helper export(s) into the artifact bundle: ${unsupported.join(", ")}`
    );
  }
  return {
    declarations: entries.map(([name, fn]) => `const ${name}=${fn.toString()};`).join("\n"),
    names: entries.map(([name]) => name)
  };
}
function createSdkJs(key, artifactRevision = 0, artifactLoadToken = "", {
  maxAttachmentCount,
  maxAttachmentBytes,
  acceptedImageMime = ACCEPTED_IMAGE_MIME,
  annotationActions = [],
  hostThemeCss = ""
} = {}) {
  const mermaidHelperSource = serializeModuleHelpers(mermaid_node_exports);
  const tableHelperSource = serializeModuleHelpers(table_cell_exports);
  const imageExpandHelperSource = serializeModuleHelpers(image_expand_exports);
  const revisionNumber = Number(artifactRevision);
  const revision = Number.isFinite(revisionNumber) && revisionNumber >= 0 ? Math.trunc(revisionNumber) : 0;
  const loadToken = String(artifactLoadToken || "").slice(0, 200);
  const sdkOptions = {
    maxAttachmentCount: Number.isFinite(maxAttachmentCount) ? maxAttachmentCount : void 0,
    maxAttachmentBytes: Number.isFinite(maxAttachmentBytes) ? maxAttachmentBytes : void 0,
    acceptedImageMime: acceptedImageMime.map(String),
    annotationActions: normalizeAnnotationActions(annotationActions),
    hostThemeCss: String(hostThemeCss || "")
  };
  return `(() => {
const key=${JSON.stringify(key)};
const artifactRevision=${revision};
const artifactLoadToken=${JSON.stringify(loadToken)};
const deriveQueueKey=${deriveReviewSurfaceQueueKey.toString()};
const isNativeInteractiveControl=${isNativeInteractiveControl.toString()};
const MODE_TOGGLE_HOTKEY_KEY=${JSON.stringify(MODE_TOGGLE_HOTKEY_KEY)};
const isModeToggleHotkeyEvent=${isModeToggleHotkeyEvent.toString()};
const classifySevereTextOverflow=${classifySevereTextOverflow.toString()};
const classifyMaterialRectEscape=${classifyMaterialRectEscape.toString()};
const isMaterialPageOverflow=${isMaterialPageOverflow.toString()};
const findStableLayoutFindings=${findStableLayoutFindings.toString()};
const isNearTotalOcclusion=${isNearTotalOcclusion.toString()};
const anchorWordsStillIn=${anchorWordsStillIn.toString()};
const attachmentSizeError=${attachmentSizeError.toString()};
const classifyAttachmentBatch=${classifyAttachmentBatch.toString()};
const transferredFiles=${transferredFiles.toString()};
const planClipboardPaste=${planClipboardPaste.toString()};
const acceptedImageTypes=${acceptedImageTypes.toString()};
const isTrustedAttachmentResult=${isTrustedAttachmentResult.toString()};
const deriveAttachmentNoticeState=${deriveAttachmentNoticeState.toString()};
const ANNOTATION_ACTION_LIMIT=${ANNOTATION_ACTION_LIMIT};
const normalizeAnnotationActions=${normalizeAnnotationActions.toString()};
const annotationActionPrompt=${annotationActionPrompt.toString()};
${mermaidHelperSource.declarations}
const mermaidHelpers={ ${mermaidHelperSource.names.join(", ")} };
${tableHelperSource.declarations}
const clearOfBoxes=${clearOfBoxes.toString()};
${imageExpandHelperSource.declarations}
(${createArtifactSdk.toString()})(deriveQueueKey, isNativeInteractiveControl, mermaidHelpers, artifactRevision, artifactLoadToken, key, ${JSON.stringify(sdkOptions)});
})();`;
}
function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]
  );
}
function jsonScript(value) {
  return JSON.stringify(value).replace(/&/g, "\\u0026").replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

// src/telemetry.js
var HARDCODED_FALLBACK_HOST = "https://a.kunchenguid.com";
var UMAMI_PATH = "/api/send";
var DEFAULT_HOSTNAME = "cli";
var DEFAULT_TITLE = "Review Surface CLI";
var DEFAULT_REQUEST_TIMEOUT_MS = 1e3;
function resolveTelemetryConfig(input) {
  return { enabled: false, host: "", websiteID: "" };
  const optOut = String(input.env.REVIEW_SURFACE_TELEMETRY || "").trim().toLowerCase();
  if (optOut === "0" || optOut === "false" || optOut === "off") {
    return { enabled: false, host: "", websiteID: "" };
  }
  const websiteID = String(input.env.REVIEW_SURFACE_UMAMI_WEBSITE_ID || "").trim() || input.buildWebsiteID.trim();
  if (!websiteID) {
    return { enabled: false, host: "", websiteID: "" };
  }
  const host = String(input.env.REVIEW_SURFACE_UMAMI_HOST || "").trim() || input.buildHost.trim() || HARDCODED_FALLBACK_HOST;
  return { enabled: true, host, websiteID };
}
function getBuildTimeUmamiHost() {
  return "";
}
function getBuildTimeUmamiWebsiteID() {
  return "";
}
function createTelemetryClient(config) {
  if (!config.enabled || !config.websiteID) {
    return new NoopTelemetryClient();
  }
  const endpoint = normalizeEndpoint(config.host);
  if (!endpoint) {
    return new NoopTelemetryClient();
  }
  return new HttpTelemetryClient(endpoint, config);
}
var defaultClient = null;
function initDefaultTelemetry(init) {
  const resolved = resolveTelemetryConfig({
    env: init.env || process.env,
    buildHost: getBuildTimeUmamiHost(),
    buildWebsiteID: getBuildTimeUmamiWebsiteID()
  });
  defaultClient = createTelemetryClient({
    enabled: resolved.enabled,
    host: resolved.host,
    websiteID: resolved.websiteID,
    app: init.app,
    version: init.version,
    platform: init.platform,
    arch: init.arch
  });
  return defaultClient;
}
var NoopTelemetryClient = class {
  track() {
  }
  pageview() {
  }
  async close() {
  }
};
var HttpTelemetryClient = class {
  constructor(endpoint, config) {
    this.endpoint = endpoint;
    this.websiteID = config.websiteID;
    this.app = config.app;
    this.version = config.version;
    this.platform = config.platform || "";
    this.arch = config.arch || "";
    this.fetchImpl = config.fetch || fetch;
    this.timeoutMs = config.requestTimeoutMs || DEFAULT_REQUEST_TIMEOUT_MS;
    this.userAgent = `${config.app}/${config.version} telemetry`;
    this.inFlight = /* @__PURE__ */ new Set();
    this.closed = false;
  }
  track(name, fields = {}) {
    if (this.closed) return;
    const trimmed = String(name || "").trim();
    if (!trimmed) return;
    this.send(trimmed, eventURL(this.app, trimmed), fields);
  }
  pageview(path12, fields = {}) {
    if (this.closed) return;
    this.send("", normalizePagePath(path12), fields);
  }
  async close(timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS) {
    this.closed = true;
    if (this.inFlight.size === 0 || timeoutMs <= 0) return;
    const drained = Promise.allSettled(Array.from(this.inFlight)).then(() => void 0);
    await Promise.race([
      drained,
      new Promise((resolve) => {
        setTimeout(resolve, timeoutMs);
      })
    ]);
  }
  send(name, url, fields) {
    const data = { ...fields };
    if (this.platform && data.platform === void 0) data.platform = this.platform;
    if (this.arch && data.arch === void 0) data.arch = this.arch;
    if (data.version === void 0) data.version = this.version;
    const payload = {
      type: "event",
      payload: {
        website: this.websiteID,
        hostname: DEFAULT_HOSTNAME,
        title: DEFAULT_TITLE,
        url,
        name,
        data,
        timestamp: Math.floor(Date.now() / 1e3)
      }
    };
    let body;
    try {
      body = JSON.stringify(payload);
    } catch {
      return;
    }
    const request = this.fire(body);
    this.inFlight.add(request);
    request.finally(() => this.inFlight.delete(request));
  }
  async fire(body) {
    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": this.userAgent
        },
        body,
        signal: AbortSignal.timeout(this.timeoutMs)
      });
      try {
        await response.body?.cancel?.();
      } catch {
      }
    } catch {
    }
  }
};
function normalizeEndpoint(host) {
  let url;
  try {
    url = new URL(String(host || "").trim());
  } catch {
    return null;
  }
  if (!url.protocol || !url.host) return null;
  const pathname = url.pathname.replace(/\/+$/, "");
  url.pathname = pathname.endsWith(UMAMI_PATH) ? pathname : pathname + UMAMI_PATH;
  return url.toString();
}
function eventURL(app, name) {
  if (!name) return `app://${app}`;
  return `app://${app}/${name.replace(/\./g, "/")}`;
}
function normalizePagePath(path12) {
  const trimmed = String(path12 || "").trim();
  if (!trimmed) return "/";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

// src/cli.js
var COMMANDS = /* @__PURE__ */ new Set([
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
  "share"
]);
var RESERVED = new Set(RESERVED_COMMANDS);
var DESCRIPTION = "Review Surface helps agents turn rich HTML artifacts into collaborative human review surfaces. Whenever you are about to give user a complex response that will be easier to understand via a rich / interactive page, consider using Review Surface. First generate an interactive HTML artifact according to user request, then run `review-surface <html-file>` so the user can visually review it, annotate elements or selected text, queue prompts, and send feedback back through `review-surface poll`.";
var POLL_WAKE_PATH_RULES = Object.freeze([
  "Keep the poll in the foreground by default and let it return the feedback directly to the agent.",
  "A background poll is allowed only through a harness-native tracked background-job facility whose completion result is guaranteed to resume or notify the same agent.",
  "Never use `nohup`, shell `&`, `disown`, redirected fire-and-forget processes, or a detached terminal without an explicit verified callback merely to keep polling alive.",
  "If the harness has no completion-aware background facility, use the foreground poll or first wire a verified wake callback into the surrounding supervisor.",
  "Do not tell the user the artifact is being monitored until that wake path is live.",
  "If the poll gets killed or times out before feedback arrives, re-run it - feedback remains queued until delivery. Poll delivery consumes the response, so read it completely."
]);
var POLL_SEND_AND_END_RULE = "`Send & End` ends the session. Its final feedback is still delivered once. After that response, polling stops, and the agent must not reopen the session uninvited.";
var CODEX_POLL_WAKE_PATH_GUIDANCE = "Codex detected: completed background tasks may not resume Codex automatically, so keep the poll attached to the active turn.";
var VERSION = "0.2.0";
function detectInvokingAgent(env = process.env) {
  return ["CODEX_SANDBOX", "CODEX_THREAD_ID"].some((key) => Object.hasOwn(env, key)) ? "codex" : "generic";
}
function shouldNarratePollWaitTicks({ isTTY }) {
  return Boolean(isTTY);
}
function pollExecutionGuidance({ agent = "generic" } = {}) {
  const sharedGuidance = POLL_WAKE_PATH_RULES.join(" ");
  const agentGuidance = agent === "codex" ? ` ${CODEX_POLL_WAKE_PATH_GUIDANCE}` : "";
  return `${sharedGuidance}${agentGuidance}`;
}
function isVersionOnlyArgv(argv) {
  return argv.length === 1 && (argv[0] === "--version" || argv[0] === "-v" || argv[0] === "-V");
}
async function run(argv) {
  if (isVersionOnlyArgv(argv)) {
    process.stdout.write(`${VERSION}
`);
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
    arch: process.arch
  });
  telemetry.pageview(`/${command}`, { command });
  try {
    await runAxiCli({
      description: DESCRIPTION,
      version: VERSION,
      argv: isTopLevelHelp ? [] : normalizedArgv,
      topLevelHelp: createTopLevelHelp({ agent }),
      home: async () => createHomeOutput({
        bin: process.argv[1] || "review-surface",
        sessions: isTopLevelHelp ? [] : await visibleSessions(),
        includeSessions: !isTopLevelHelp,
        agent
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
        share: shareCommand
      },
      getCommandHelp: (command2) => getCommandHelp(command2, { agent })
    });
    telemetry.track("command", { command, status: "success" });
  } catch (error) {
    telemetry.track("command", { command, status: "error" });
    throw error;
  } finally {
    await telemetry.close(1e3);
  }
}
function collapseHomeDirectory(file, home) {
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
function normalizeArgv(argv) {
  const first = argv[0];
  if (!first || COMMANDS.has(first) || RESERVED.has(first)) {
    return argv;
  }
  if (first.startsWith("-")) {
    return argv.some((arg) => isHtmlPath(arg)) ? ["open", ...argv] : argv;
  }
  return ["open", ...argv];
}
function telemetryCommandName(argv) {
  const normalized = normalizeArgv(argv);
  return normalized[0] && !normalized[0].startsWith("-") ? normalized[0] : "home";
}
function createHomeOutput({ bin, sessions, includeSessions = true, agent = "generic" }) {
  return {
    bin: collapseHomeDirectory(bin, os3.homedir()),
    description: DESCRIPTION,
    ...includeSessions ? {
      sessions: sessions.map((session) => ({
        file: session.file,
        status: session.status,
        url: session.url,
        pending_prompts: session.pending_prompts || 0
      }))
    } : {},
    visual_guidance: [
      "Use visual hierarchy to make the most important decisions, risks, tradeoffs, and next actions obvious at a glance",
      "Use visual structure such as sections, cards, tables, diagrams, annotated snippets, and side-by-side comparisons instead of long prose",
      "Choose typography, spacing, color, and layout deliberately so the artifact has a clear point of view",
      "Prevent horizontal overflow at every nesting level: nested grid/flex children also need minmax(0, 1fr) tracks and min-width: 0, especially when badges, labels, or status text use wide pixel or monospace fonts; wrap, truncate, or contain long unbreakable text deliberately",
      "When the artifact would describe existing or current UI or state, show it instead: capture screenshots of the real pages (run the app read-only if needed) and embed them, rather than explaining the current look in prose; reserve prose for what cannot be shown such as rationale, trade-offs, and open questions"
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
      "Use review-surface when the user asks for a visual artifact, HTML explainer, interactive prototype, review surface, product or technical plan, comparison, report, or browser-based feedback loop"
    ]
  };
}
function createPlaybookOutput(args) {
  const id = args[0];
  if (!id) {
    return {
      playbooks: listPlaybooks(),
      help: ["Run `review-surface playbook <playbook_id>` for focused artifact guidance", PLAYBOOK_ROUTER_HELP]
    };
  }
  const playbook = findPlaybook(id);
  if (!playbook) {
    throw new AxiError(`Unknown playbook: ${id}`, "VALIDATION_ERROR", [
      `Run \`review-surface playbook\` to list known IDs: ${playbookIds().join(", ")}`
    ]);
  }
  return { playbook };
}
function createOpenOutput({ file, url, status, agent = "generic", selfPaintWarning = void 0 }) {
  const selfPaintPrefix = selfPaintWarning ? `First fix the unpainted page surface flagged in self_paint_warning and save - Review Surface live-reloads the artifact automatically, so you do not need to re-run \`review-surface ${file}\`. ` : "";
  return {
    session: { file, url, status },
    ...selfPaintWarning ? { self_paint_warning: selfPaintWarning } : {},
    next_step: `${selfPaintPrefix}Do not respond to the user just yet. Now you must run \`review-surface poll ${file}\`. This command long-polls until the user sends feedback or ends the session, and it stays silent the whole time - that is normal, never kill it. Layout issues the browser detects do not return this poll; they wait in the user's Layout issues inbox until the user queues them, then arrive as an ordinary tag "layout-warnings" prompt. Do not pass --timeout-ms during normal agent use. ${pollExecutionGuidance({ agent })} After applying feedback, run \`review-surface poll ${file} --agent-reply "<message for the user>"\` without --timeout-ms to show your response in Review Surface and wait for more feedback. If the user ends the session, stop polling and do not reopen it by re-running \`review-surface ${file}\` unless the user asks for further review or something genuinely important needs their visual attention - deliver routine updates directly in this conversation instead. When reopening is warranted, run \`review-surface ${file} --reopen\`.`
  };
}
function createUserEndedOpenOutput({ file, url }) {
  return {
    session: { file, url, status: "user-ended" },
    next_step: `The user explicitly ended this Review Surface session from the browser, so \`review-surface ${file}\` did not reopen it. Do not reopen unless the user asks for further review or something genuinely important needs their visual attention - deliver routine updates directly in this conversation instead. When reopening is warranted, run \`review-surface ${file} --reopen\`.`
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
  const frameAncestor2 = resolveFrameAncestorFlag(flagValue(args, "--frame-ancestor"));
  const baseUrl = await ensureServer({
    forceRestart: shouldForceRestartForLocalBuild(process.argv[1] || ""),
    reloadKey: sessionKey(absolute),
    frameAncestor: frameAncestor2
  });
  const response = await postJson(`${baseUrl}/api/sessions`, {
    file: absolute,
    noGate,
    reopen,
    ...supersedesFlag ? { supersedes: await canonicalPageRef(supersedesFlag) } : {}
  });
  if (response.status === "user-ended") {
    return createUserEndedOpenOutput({ file: absolute, url: response.url });
  }
  if (shouldOpenBrowser(args, process.env)) {
    try {
      const open3 = (await import("open")).default;
      await open3(response.url);
    } catch {
      response.status = "ready";
    }
  }
  const output = createOpenOutput({
    file: absolute,
    url: response.url,
    status: response.status || "opened",
    agent: detectInvokingAgent(process.env),
    selfPaintWarning
  });
  return response.link ? { ...output, link: response.link } : output;
}
async function selfPaintWarningForFile(absolute) {
  try {
    return analyzeSelfPaint(await readFile8(absolute, "utf8")).painted ? void 0 : SELF_PAINT_WARNING;
  } catch {
    return void 0;
  }
}
function resolveFrameAncestorFlag(value) {
  if (value === null || value === void 0) return "";
  const origin = parseFrameAncestorOrigin(value);
  if (!origin) {
    throw new AxiError(`Invalid --frame-ancestor origin: ${value}`, "VALIDATION_ERROR", [
      "Pass a single http/https origin with an optional port, e.g. `--frame-ancestor http://127.0.0.1:7481`"
    ]);
  }
  return origin;
}
function shouldOpenBrowser(args, env) {
  return !args.includes("--no-open") && env.REVIEW_SURFACE_NO_OPEN !== "1";
}
async function journalCommand(args) {
  const file = firstPositionalArg(args, ["--limit"]);
  if (!file) {
    throw new AxiError("HTML file path is required", "VALIDATION_ERROR", ["Run `review-surface journal <html-file>`"]);
  }
  const absolute = await canonicalFile(file);
  const limitFlag = flagValue(args, "--limit");
  const limit = limitFlag ? Number(limitFlag) : void 0;
  if (limitFlag && (!Number.isFinite(limit) || limit < 0)) {
    throw new AxiError("--limit must be a non-negative number", "VALIDATION_ERROR", [
      "Run `review-surface journal <html-file> --limit 5`"
    ]);
  }
  const store = new SessionStore(stateFile());
  const batches = await store.readFeedbackJournal(sessionKey(absolute), { limit });
  process.stdout.write(`${JSON.stringify({ file: absolute, batches })}
`);
  return "";
}
async function linkCommand(args) {
  const [type, from, to] = positionalArgs(args);
  if (!type || !from || !to) {
    throw new AxiError("A link type and two pages are required", "VALIDATION_ERROR", [
      `Run \`review-surface link <${LINK_TYPES.join("|")}> <page> <page>\``
    ]);
  }
  const baseUrl = await ensureServer();
  let response;
  try {
    response = await fetch(`${baseUrl}/api/links`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type, from: await canonicalPageRef(from), to: await canonicalPageRef(to) })
    });
  } catch {
    throw serverConnectionError();
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = response.status === 404 ? "NOT_FOUND" : "VALIDATION_ERROR";
    throw new AxiError(body.error || `Review Surface request failed: ${response.status}`, code, [
      "Run `review-surface pages --replaced any` to see every page and its links"
    ]);
  }
  return pageGraphOutput(args, body);
}
async function messageCommand(args) {
  const valueFlags = ["--title", "--thread"];
  const positional = positionalArgs(args, valueFlags);
  const thread = flagValue(args, "--thread");
  const [page, text] = thread ? [null, positional[0]] : positional;
  if (!text || !thread && !page) {
    throw new AxiError("A page and a message are required", "VALIDATION_ERROR", [
      'Run `review-surface message <page> "question" [--title <t>]`',
      'or `review-surface message --thread <thread> "more"`'
    ]);
  }
  const baseUrl = await ensureServer();
  let response;
  try {
    response = await fetch(`${baseUrl}/api/conversations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        thread ? { thread: await canonicalPageRef(thread), text } : { page: await canonicalPageRef(page), title: flagValue(args, "--title") || "", text }
      )
    });
  } catch {
    throw serverConnectionError();
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AxiError(body.error || `Review Surface request failed: ${response.status}`, "VALIDATION_ERROR", [
      "Run `review-surface pages` to see the pages a message can go to"
    ]);
  }
  return pageGraphOutput(args, {
    thread: body,
    next_step: `The reader sees this in the threads footer of the page. Their answer arrives through \`review-surface poll ${body.file}\`; add to the thread with \`review-surface message --thread ${body.key} "..."\`.`
  });
}
function pageGraphOutput(args, value) {
  if (!args.includes("--json")) return value;
  process.stdout.write(`${JSON.stringify(value)}
`);
  return "";
}
async function pagesCommand(args) {
  let options;
  try {
    options = parsePageQuery({
      under: flagValue(args, "--under") || void 0,
      depth: flagValue(args, "--depth") ?? void 0,
      state: flagValue(args, "--state") || void 0,
      text: flagValue(args, "--text") || void 0,
      replaced: flagValue(args, "--replaced") || void 0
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
  const kinds = kindFlag ? kindFlag.split(",").map((kind) => kind.trim()) : void 0;
  const unknown = (kinds || []).filter((kind) => !SEARCH_KINDS.includes(kind));
  if (unknown.length > 0) {
    throw new AxiError(`Unknown kind ${unknown.join(", ")}`, "VALIDATION_ERROR", [
      `Use --kind with ${SEARCH_KINDS.join(", ")}`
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
    eventsPath: eventLogFile(file)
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
  const onPollSignal = (signal) => {
    process.stderr.write(`
${pollInterruptedText(absolute)}
`);
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  if (!timeoutMs) {
    process.on("SIGINT", onPollSignal);
    process.on("SIGTERM", onPollSignal);
  }
  const waitReporter = timeoutMs ? null : startPollWaitReporter({
    file: absolute,
    narrateTicks: shouldNarratePollWaitTicks({ isTTY: process.stderr.isTTY })
  });
  try {
    const response = await fetchJson(`${baseUrl}/api/poll?file=${encodeURIComponent(absolute)}${timeoutQuery}`, {
      retries: 3,
      retryDelayMs: 500
    });
    if (jsonOutput) {
      process.stdout.write(`${JSON.stringify({ file: absolute, ...response })}
`);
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
function pollWaitBannerText(file) {
  return `[review-surface] Long-polling for user feedback on ${file}. This stays silent until the user sends feedback or ends the session - leave it running. Detected layout issues do NOT return this poll: they wait in the user's Layout issues inbox until the user queues them as ordinary feedback. If it gets killed or times out before feedback arrives, re-run \`review-surface poll ${file}\` - feedback remains queued until delivery. Poll delivery consumes the response, so read it completely.`;
}
function pollWaitTickText(elapsedMs) {
  const minutes = Math.round(elapsedMs / 6e4);
  return `[review-surface] Still waiting for user feedback (${minutes}m). Leave this running until the user sends feedback or ends the session.`;
}
function pollInterruptedText(file) {
  return `[review-surface] Poll interrupted before user feedback arrived. The user may still be reviewing - re-run \`review-surface poll ${file}\` to keep waiting; feedback remains queued until delivery. Poll delivery consumes the response, so read it completely.`;
}
function startPollWaitReporter({
  file,
  write = (line) => {
    process.stderr.write(line);
  },
  intervalMs = 6e4,
  narrateTicks = true
}) {
  write(`${pollWaitBannerText(file)}
`);
  if (!narrateTicks) return { stop: () => {
  } };
  let elapsedMs = 0;
  const timer = setInterval(() => {
    elapsedMs += intervalMs;
    write(`${pollWaitTickText(elapsedMs)}
`);
  }, intervalMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}
function createPollOutput({ file, response, agent = "generic" }) {
  if (response.status === "missing") {
    throw new AxiError("No active Review Surface session for this file", "NOT_FOUND", [
      `Run \`review-surface ${file}\` first`
    ]);
  }
  if (response.status === "feedback") {
    const artifactFailures = Array.isArray(response.artifact_failures) ? response.artifact_failures : [];
    const sessionEnded = Boolean(response.session_ended);
    const endedBy = typeof response.ended_by === "string" ? response.ended_by : void 0;
    return {
      session: {
        file,
        status: "feedback",
        ...sessionEnded ? { session_ended: true, ...endedBy ? { ended_by: endedBy } : {} } : {}
      },
      prompts: response.prompts || [],
      ...artifactFailures.length > 0 ? { artifact_failures: artifactFailures } : {},
      next_step: createFeedbackNextStep(file, artifactFailures, sessionEnded, endedBy, response.prompts || [], agent),
      dom_snapshot: response.dom_snapshot || ""
    };
  }
  if (response.status === "archived") {
    return {
      session: { file, status: "archived" },
      next_step: `The reader archived this thread: it is put away, and nothing is waiting for you in it. Stop polling ${file}. A new message from the reader reopens it; if a host runs this thread, the host resumes you then, and otherwise poll again only when you next need their answer.`
    };
  }
  if (response.status === "ended") {
    return {
      session: { file, status: "ended", ...response.ended_by ? { ended_by: response.ended_by } : {} },
      next_step: createEndedNextStep(file, response.ended_by)
    };
  }
  return {
    session: { file, status: response.status || "waiting" },
    next_step: `No user feedback arrived before the optional timeout. Run \`review-surface poll ${file}\` without --timeout-ms to wait indefinitely - feedback remains queued until delivery, so re-running the poll is safe while waiting. Poll delivery consumes the response, so read it completely.`
  };
}
function createFeedbackNextStep(file, artifactFailures, sessionEnded, endedBy, prompts = [], agent = "generic") {
  const count = artifactFailures.length;
  const whiteboardNote = prompts.some((prompt) => prompt && prompt.tag === "whiteboard") ? `This feedback includes whiteboard edits (tag "whiteboard"): read the edit summary in the prompt text first, and only when it is not enough, open the target's scenePath (.excalidraw scene JSON) or previewPath (PNG) local files for detail. The artifact's Mermaid source stays authoritative - apply the edits by updating the Mermaid text in ${file} (Review Surface live-reloads it); never try to write the .excalidraw scene back. ` : "";
  const layoutNote = prompts.some((prompt) => prompt && prompt.tag === "layout-warnings") ? `This feedback includes layout issues the user selected from the Review Surface Layout issues inbox (tag "layout-warnings"): the target lists the exact warning ids and targets. Apply every listed fix in one pass before saving so the user's review refreshes once. Queueing is a repair request, not a resolution - Review Surface only marks a warning resolved after a newer artifact load and a complete check at the same viewport no longer detects it. ` : "";
  const attachmentNote = prompts.some((prompt) => Array.isArray(prompt?.attachments) && prompt.attachments.length) ? `Some prompts carry file attachments the user added: each is an object in the prompt's \`attachments\` array with an absolute local \`path\`, a \`type\` ("image" or "file"), its \`name\` and \`mime\` (plus id, bytes, and an image's dimensions). Open each according to its type - view an image, read any other file as what its name and mime say it is - to see what the user is referring to. ` : "";
  if (sessionEnded) {
    const failureNote = count > 0 ? endedBy === "user" ? `${count} fatal artifact failure${count === 1 ? "" : "s"} arrived alongside this final feedback - the review surface itself could not be used. Repair ${file}, then open it directly and confirm it renders without reopening this ended Review Surface session. ` : `${count} fatal artifact failure${count === 1 ? "" : "s"} arrived alongside this final feedback - the review surface itself could not be used. Repair ${file}, then run \`review-surface ${file}\` to open a fresh session. ` : "";
    if (endedBy === "user") {
      const reopenNote = count > 0 ? "" : ` Only run \`review-surface ${file} --reopen\` if the user explicitly asks for further review or something genuinely important needs their visual attention.`;
      return `${failureNote}${layoutNote}${whiteboardNote}${attachmentNote}This was the last feedback before the user ended the session. Stop polling ${file} and do not reopen it - deliver any remaining updates directly in this conversation instead.${reopenNote}`;
    }
    return `${failureNote}${layoutNote}${whiteboardNote}${attachmentNote}This was the last feedback before the Review Surface session ended. Stop polling ${file}. Deliver any remaining updates directly in this conversation, or run \`review-surface ${file}\` to open a fresh session if the user needs further visual review.`;
  }
  if (count === 0 && isMessageThreadFile(file)) {
    return `The reader answered your message in thread ${file}. Use their answer in your work; there is nothing to change in that file, which is only the thread's placeholder. ${attachmentNote}To reply, run \`review-surface message --thread ${file} "<reply>"\`; poll the thread again only when you need their next answer.`;
  }
  const directChat = count === 0 && prompts.length > 0 && prompts.every((prompt) => prompt?.channel === "chat");
  const prefix = count > 0 ? artifactFailuresPrefix(file, artifactFailures) : directChat ? `The reader is chatting with you directly in the page's chat window. Answer them in the conversation and do not rewrite ${file} unless they ask you to; the full page review arrives separately, when they press Send in the footer. ` : `Apply the requested changes to ${file}. `;
  return `${prefix}${layoutNote}${whiteboardNote}${attachmentNote}Do not respond to the user just yet. Now you must run \`review-surface poll ${file} --agent-reply "<message for the user>"\` without --timeout-ms unless the user ended the session. The poll waits silently until the user sends more feedback or ends the session - never kill it. ${pollExecutionGuidance({ agent })}`;
}
function isMessageThreadFile(file) {
  return sameResolvedPath(path11.dirname(path11.resolve(file)), path11.join(stateDir(), "conversations"));
}
function artifactFailuresPrefix(file, artifactFailures) {
  const count = artifactFailures.length;
  const plural = count === 1 ? "" : "s";
  const details = artifactFailures.map((failure) => `${failure.kind}: ${failure.detail}`).slice(0, 5).join("; ");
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
async function exportCommand(args) {
  const file = firstPositionalArg(args, ["--out"]);
  if (!file) {
    throw new AxiError("HTML file path is required", "VALIDATION_ERROR", ["Run `review-surface export <html-file>`"]);
  }
  await assertHtmlFile(file);
  const absolute = await canonicalFile(file);
  const root = path11.dirname(absolute);
  const output = path11.resolve(flagValue(args, "--out") || path11.join(root, exportFileName(absolute)));
  const source = await readFile8(absolute, "utf8");
  const { html, warnings } = await buildSelfContainedHtml(source, {
    baseDir: root,
    confineDir: root,
    resolveAbsolute: resolveDesignAssetPath
  });
  await writeFile6(output, html);
  return createExportOutput({
    source: absolute,
    output,
    html,
    warnings,
    selfPaintWarning: analyzeSelfPaint(source).painted ? void 0 : SELF_PAINT_WARNING
  });
}
function createExportOutput({ source, output, html, warnings, selfPaintWarning = void 0 }) {
  const allWarnings = Array.isArray(warnings) ? warnings : [];
  const { unresolved, notices } = splitExportWarnings(allWarnings);
  const result = {
    export: {
      source,
      output,
      bytes: Buffer.byteLength(html),
      unresolved_local_assets: unresolved.length,
      notices: notices.length
    }
  };
  if (allWarnings.length) result.warnings = exportWarningSummaries(allWarnings);
  if (unresolved.length) result.unresolved_local_assets = exportWarningSummaries(unresolved);
  if (notices.length) result.notices = exportWarningSummaries(notices);
  if (unresolved.length) {
    result.next_step = "Some LOCAL assets could not be inlined and were left as references (see unresolved_local_assets); they will break once the file is moved. Remote CDN/font references are intentionally left as links and render where there is network access.";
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
async function shareCommand(args) {
  return {
    status: "disabled",
    error: "remote share disabled: artifacts are served locally only",
    next_step: "Use `review-surface export <html-file>` for a portable single-file copy instead."
  };
  const file = firstPositionalArg(args, ["--password", "--token"]);
  if (!file) {
    throw new AxiError("HTML file path is required", "VALIDATION_ERROR", ["Run `review-surface share <html-file>`"]);
  }
  await assertHtmlFile(file);
  const absolute = await canonicalFile(file);
  const password = optionalFlagString(flagValue(args, "--password"));
  const token = optionalFlagString(flagValue(args, "--token"));
  const root = path11.dirname(absolute);
  const source = await readFile8(absolute, "utf8");
  const { html, warnings } = await buildSelfContainedHtml(source, {
    baseDir: root,
    confineDir: root,
    resolveAbsolute: resolveDesignAssetPath
  });
  const site = await publishToHtmlApp(html, { password, token });
  return createShareOutput({
    source: absolute,
    site,
    warnings,
    passwordProtected: Boolean(password),
    selfPaintWarning: analyzeSelfPaint(source).painted ? void 0 : SELF_PAINT_WARNING
  });
}
function createShareOutput({ source, site, warnings, passwordProtected = false, selfPaintWarning = void 0 }) {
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
      notices: notices.length
    }
  };
  const passwordNote = isPasswordProtected ? " This page is PASSWORD-PROTECTED; viewers also need the password." : "";
  if (allWarnings.length) result.warnings = exportWarningSummaries(allWarnings);
  if (unresolved.length) result.unresolved_local_assets = assetWarningSummaries(unresolved);
  if (notices.length) result.notices = assetWarningSummaries(notices);
  const noticeNote = notices.length ? " Export notices are available in notices." : "";
  const hostNote = "ht-ml.app (https://ht-ml.app), a third-party host not part of Review Surface, hosts the page, so it needs no Review Surface server.";
  if (unresolved.length) {
    result.next_step = `Published ${isPasswordProtected ? "a PASSWORD-PROTECTED page at " : ""}${site.url}, but some LOCAL assets could not be inlined and were left as references (see unresolved_local_assets); inspect the hosted page and fix missing local assets before sharing it.${passwordNote}${noticeNote} Remote CDN/font references are intentionally left as links and render where there is network access. The update_key is a secret shown only once; keep it to update or delete the page later (there is no recovery). ` + hostNote;
  } else if (isPasswordProtected) {
    result.next_step = `Published a PASSWORD-PROTECTED page: ${site.url} - share this URL with the user and provide the password separately; viewers also need the password. ${noticeNote ? `${noticeNote} ` : ""}The update_key is a secret shown only once; keep it to update or delete the page later (there is no recovery). ` + hostNote;
  } else {
    result.next_step = `Published a PUBLIC page that anyone with the link can view: ${site.url} - share this URL with the user. ${noticeNote ? `${noticeNote} ` : ""}The update_key is a secret shown only once; keep it to update or delete the page later (there is no recovery). ` + hostNote;
  }
  if (selfPaintWarning) {
    result.self_paint_warning = selfPaintWarning;
    result.next_step = `Fix the unpainted page surface flagged in self_paint_warning, then re-run the share command and share only its replacement URL - the hosted page renders over ht-ml.app's own surface. ${result.next_step}`;
  }
  return result;
}
async function stopCommand(args) {
  const port = Number(flagValue(args, "--port") || defaultPort());
  const baseUrl = `http://${hostForUrl(clientHost())}:${port}`;
  return shutdownServerOnPort(port, { baseUrl, currentVersion: VERSION });
}
async function shutdownServerOnPort(port, {
  baseUrl = `http://${hostForUrl(clientHost())}:${port}`,
  currentVersion = VERSION,
  fetchHealth: healthFetcher = fetchHealth,
  requestShutdown: shutdownRequester = requestShutdown,
  waitForPortFree: portFreeWaiter = waitForPortFree,
  killProcessOnPort: portKiller = killProcessOnPort,
  processMatchesReviewSurface = processOnPortMatchesReviewSurface
} = {}) {
  const health = await healthFetcher(baseUrl);
  if (!health) {
    return { server: { status: "not-running", port } };
  }
  if (!await canControlServerOnPort(port, health, processMatchesReviewSurface)) {
    return { server: { status: "not-review-surface", port } };
  }
  await shutdownRequester(baseUrl, { reason: "stop" });
  let freed = await portFreeWaiter(baseUrl, 3e3);
  if (!freed && shouldKillProcessOnPort(currentVersion, health)) {
    portKiller(port);
    freed = await portFreeWaiter(baseUrl, 3e3);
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
  if (args.length !== 1 || args[0] !== "hooks" && args[0] !== "plugin") {
    throw new AxiError("Unknown setup action", "VALIDATION_ERROR", [
      "Run `review-surface setup hooks`",
      "Run `review-surface setup plugin`"
    ]);
  }
  if (args[0] === "plugin") return setupPluginCommand();
  const errors = [];
  installSessionStartHooks({
    marker: "review-surface",
    binaryNames: ["review-surface"],
    distEntrypoints: ["dist/cli.mjs", "bin/review-surface.js"],
    homeDir: resolveHookHomeDir(),
    onError: (message) => errors.push(message)
  });
  installCopilotCliSessionStartHook({
    hookDir: resolveCopilotHookDir(process.env, resolveHookHomeDir()),
    onError: (message) => errors.push(message)
  });
  if (errors.length > 0) {
    throw new AxiError("Failed to install review-surface agent hooks", "SERVER_ERROR", errors);
  }
  return {
    hooks: { status: "installed", integrations: "Claude Code, Codex, OpenCode, GitHub Copilot CLI" },
    help: [
      "Restart your agent session to receive review-surface ambient context",
      "Run `review-surface setup plugin` to also register the Agent Plugin in VS Code, Cursor, and GitHub Copilot CLI"
    ]
  };
}
async function setupPluginCommand() {
  const pluginRoot = resolvePluginRoot();
  const manifest = readPluginManifest(pluginRoot);
  if (!manifest) {
    throw new AxiError("No plugin.json found in the review-surface package", "SERVER_ERROR", [
      `Expected a manifest at ${path11.join(pluginRoot, "plugin.json")}`,
      "Reinstall review-surface, or run `npm run build:plugin` when working from a source checkout"
    ]);
  }
  const clients = [
    registerVsCodePlugin(pluginRoot, manifest.name),
    registerCursorPlugin(pluginRoot, manifest.name),
    registerCopilotPlugin(pluginRoot, manifest.name)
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
function collapseHome(target) {
  const home = resolveHookHomeDir();
  return home && target.startsWith(home) ? `~${target.slice(home.length)}` : target;
}
function registerVsCodePlugin(pluginRoot, pluginName) {
  const settingsFile = resolveVsCodeSettingsFile(process.env, resolveHookHomeDir());
  const settingsDir = path11.dirname(settingsFile);
  const hasSettingsFile = existsSync3(settingsFile);
  if (!hasSettingsFile && !existsSync3(settingsDir)) {
    return { client: "vscode", status: "absent", detail: "no VS Code user configuration found" };
  }
  let settings = {};
  if (hasSettingsFile) {
    try {
      settings = JSON.parse(readFileSync3(settingsFile, "utf8"));
    } catch {
      return {
        client: "vscode",
        status: "manual",
        detail: `add "chat.pluginLocations": {"${pluginRoot}": true} to ${collapseHome(settingsFile)}`
      };
    }
  }
  const [updated, changed] = computeVsCodePluginLocationsUpdate(settings, pluginRoot, pluginName);
  if (!changed) return { client: "vscode", status: "current", detail: collapseHome(settingsFile) };
  try {
    const writeTarget = hasSettingsFile ? realpathSync(settingsFile) : settingsFile;
    writeTextFileAtomically(writeTarget, `${JSON.stringify(updated, null, 2)}
`);
  } catch (error) {
    return { client: "vscode", status: "failed", detail: String(error instanceof Error ? error.message : error) };
  }
  return { client: "vscode", status: "registered", detail: collapseHome(settingsFile) };
}
function registerCursorPlugin(pluginRoot, pluginName) {
  const cursorDir = path11.join(resolveHookHomeDir(), ".cursor");
  if (!existsSync3(cursorDir)) {
    return { client: "cursor", status: "absent", detail: "no ~/.cursor directory found" };
  }
  try {
    const { status, target, reason } = linkCursorLocalPlugin(
      resolveCursorLocalPluginsDir(resolveHookHomeDir()),
      pluginRoot,
      pluginName
    );
    if (status === "occupied") {
      return { client: "cursor", status: "manual", detail: `${collapseHome(target)} exists and is not a symlink` };
    }
    if (status === "unsupported") {
      return {
        client: "cursor",
        status: "manual",
        detail: `cannot link ${collapseHome(target)} (${reason}); link it to ${pluginRoot} manually, or enable Developer Mode on Windows`
      };
    }
    return {
      client: "cursor",
      status: status === "current" ? "current" : "registered",
      detail: collapseHome(target)
    };
  } catch (error) {
    return { client: "cursor", status: "failed", detail: String(error instanceof Error ? error.message : error) };
  }
}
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
      detail: `could not verify installed plugins: ${detail.split("\n")[0]}`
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
function parseCopilotPluginRecords(output) {
  try {
    const parsed = JSON.parse(String(output));
    const records = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.plugins) ? parsed.plugins : parsed?.items;
    return Array.isArray(records) && records.every((record) => record && typeof record === "object") ? records : null;
  } catch {
    return null;
  }
}
function installedCopilotPluginSourcePath(pluginName) {
  const configDir = process.env.COPILOT_HOME || path11.join(resolveHookHomeDir(), ".copilot");
  try {
    const config = JSON.parse(readFileSync3(path11.join(configDir, "config.json"), "utf8"));
    const record = Array.isArray(config.installedPlugins) ? config.installedPlugins.find((candidate) => candidate?.name === pluginName) : null;
    return record ? copilotPluginSourcePath(record) : null;
  } catch {
    return null;
  }
}
function copilotPluginSourcePath(record) {
  const candidates = [
    record.sourcePath,
    record.source_path,
    record.pluginRoot,
    record.plugin_root,
    record.path,
    record.source?.path
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    if (candidate.startsWith("file:")) {
      try {
        return fileURLToPath4(candidate);
      } catch {
        continue;
      }
    }
    if (path11.isAbsolute(candidate)) return candidate;
  }
  return null;
}
function sameResolvedPath(left, right) {
  try {
    return realpathSync(left) === realpathSync(right);
  } catch {
    return path11.resolve(left) === path11.resolve(right);
  }
}
function resolveHookHomeDir(env = process.env, fallback = os3.homedir()) {
  return env.HOME || fallback;
}
function resolveCopilotHookDir(env = process.env, homeDir = resolveHookHomeDir(env)) {
  return path11.join(env.COPILOT_HOME || path11.join(homeDir, ".copilot"), "hooks");
}
function createCopilotCliAmbientContextScript(command = "review-surface") {
  return [
    'const { spawnSync } = require("node:child_process");',
    `const command = ${JSON.stringify(command)};`,
    'const result = spawnSync(command, [], { encoding: "utf8", shell: true });',
    'const detail = result.error ? result.error.message : (result.stderr || result.stdout || "exit " + (result.status ?? "unknown"));',
    "const text = String(result.status === 0 ? result.stdout : detail).trim();",
    'if (!text) { console.log("{}"); process.exit(0); }',
    'const prefix = result.status === 0 ? "## AXI ambient context: review-surface\\n" : "## AXI ambient context: review-surface\\nerror: review-surface ambient context failed: ";',
    "console.log(JSON.stringify({ additionalContext: prefix + text }));"
  ].join(" ");
}
function createCopilotCliSessionStartHook(command = "review-surface", timeoutSec = 10) {
  const script = createCopilotCliAmbientContextScript(command);
  return {
    type: "command",
    bash: `node -e ${quoteForPosixShell(script)}`,
    powershell: `node -e ${quoteForPowerShell(script)}`,
    timeoutSec
  };
}
function computeCopilotCliHookUpdate(settings, hook = createCopilotCliSessionStartHook()) {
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
function installCopilotCliSessionStartHook({
  hookDir = resolveCopilotHookDir(),
  command = "review-surface",
  timeoutSec = 10,
  onError = void 0
} = {}) {
  const target = path11.join(hookDir, "review-surface.json");
  try {
    mkdirSync2(path11.dirname(target), { recursive: true });
    const current = existsSync3(target) ? JSON.parse(readFileSync3(target, "utf8")) : {};
    const [updated, changed] = computeCopilotCliHookUpdate(
      current,
      createCopilotCliSessionStartHook(command, timeoutSec)
    );
    if (changed) {
      writeFileSync2(target, `${JSON.stringify(updated, null, 2)}
`, "utf8");
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    onError?.(`${target}: ${message}`);
  }
}
function isManagedCopilotCliHook(entry) {
  return entry && typeof entry === "object" && (typeof entry.bash === "string" || typeof entry.powershell === "string" || typeof entry.command === "string") && [entry.bash, entry.powershell, entry.command].some(
    (value) => typeof value === "string" && value.includes("review-surface")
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
      "Create the HTML artifact first, then run `review-surface <html-file>`"
    ]);
  }
}
function isHtmlPath(file) {
  return file.toLowerCase().endsWith(".html") || file.toLowerCase().endsWith(".htm");
}
async function ensureServer({ forceRestart = false, reloadKey = "", frameAncestor: frameAncestor2 = "" } = {}) {
  const port = defaultPort();
  const baseUrl = `http://${hostForUrl(clientHost())}:${port}`;
  const existing = await fetchHealth(baseUrl);
  if (existing && !shouldRestartServer(VERSION, existing, forceRestart)) {
    assertFrameAncestorMatches(frameAncestor2, existing);
    return baseUrl;
  }
  if (existing) {
    if (!await canControlServerOnPort(port, existing, processOnPortMatchesReviewSurface)) {
      throw new AxiError(`Port ${port} is occupied by a non-Review Surface server`, "SERVER_ERROR", [
        `Stop the process using port ${port}, or set REVIEW_SURFACE_PORT to another port`
      ]);
    }
    await requestShutdown(baseUrl, { reloadKey, reason: serverReplacementReason(VERSION, existing, forceRestart) });
    const freed = await waitForPortFree(baseUrl, 2e3);
    if (!freed) {
      if (shouldKillProcessOnPort(VERSION, existing)) {
        killProcessOnPort(port);
        await waitForPortFree(baseUrl, 3e3);
      }
    }
  }
  await startServer(port, frameAncestor2);
  const deadline = Date.now() + 5e3;
  while (Date.now() < deadline) {
    const health = await fetchHealth(baseUrl);
    if (health && !shouldRestartServer(VERSION, health)) {
      return baseUrl;
    }
    await delay(100);
  }
  throw new AxiError("Review Surface server did not start", "SERVER_ERROR", [
    `Run \`review-surface server --port ${port}\` to inspect server startup`
  ]);
}
function assertFrameAncestorMatches(frameAncestor2, healthBody) {
  if (!frameAncestor2) return;
  const running = String(healthBody?.frame_ancestor || "");
  if (running === frameAncestor2) return;
  throw new AxiError(
    running ? `The running Review Surface server already allows a different frame ancestor (${running})` : "The running Review Surface server was started without a frame ancestor",
    "SERVER_ERROR",
    ["Run `review-surface stop`, then re-run this command so the server starts with the requested frame ancestor"]
  );
}
function shouldRestartServer(currentVersion, healthBody, forceRestart = false) {
  if (!healthBody || typeof healthBody !== "object") return false;
  if (forceRestart && healthBody.app === "review-surface") return true;
  if (typeof healthBody.version !== "string" || healthBody.version === "") return true;
  return healthBody.version !== currentVersion;
}
function serverReplacementReason(currentVersion, healthBody, forceRestart = false) {
  if (!shouldRestartServer(currentVersion, healthBody, forceRestart)) return "";
  const runningVersion = healthBody.version;
  if (typeof runningVersion !== "string" || runningVersion === "" || runningVersion !== currentVersion) {
    return "upgrade";
  }
  return "local-build";
}
function shouldForceRestartForLocalBuild(executablePath, sourceServerExists = localSourceServerExists()) {
  const localBuildEntry = fileURLToPath4(new URL("../dist/cli.mjs", import.meta.url));
  return sourceServerExists && path11.resolve(executablePath) === path11.resolve(localBuildEntry);
}
function localSourceServerExists() {
  return existsSync3(fileURLToPath4(new URL("../src/server.js", import.meta.url)));
}
function shouldKillProcessOnPort(currentVersion, healthBody) {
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
async function requestShutdown(baseUrl, { reloadKey = "", reason = "" } = {}) {
  const body = {};
  if (reloadKey) body.reload_key = reloadKey;
  if (reason) body.reason = reason;
  try {
    await fetch(`${baseUrl}/shutdown`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
  } catch {
  }
}
async function waitForPortFree(baseUrl, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!await fetchHealth(baseUrl)) return true;
    await delay(100);
  }
  return false;
}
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
        }
      }
    }
  } catch {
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
async function startServer(port, frameAncestor2 = "") {
  await ensureStateDir();
  const entry = resolveServerEntry();
  let logFd = null;
  try {
    logFd = openSync(serverLogFile(), "a");
  } catch {
  }
  try {
    const child = spawn(
      process.execPath,
      [entry, "server", "--port", String(port)],
      createServerSpawnOptions(logFd, frameAncestor2)
    );
    child.unref();
  } finally {
    if (logFd !== null) closeSync(logFd);
  }
}
function resolveServerEntry() {
  const binEntry = fileURLToPath4(new URL("../bin/review-surface.js", import.meta.url));
  if (existsSync3(binEntry)) return binEntry;
  return fileURLToPath4(import.meta.url);
}
function createServerSpawnOptions(logFd = null, frameAncestor2 = "") {
  const stdio = (
    /** @type {import("node:child_process").StdioOptions} */
    logFd === null ? "ignore" : ["ignore", logFd, logFd]
  );
  return {
    detached: true,
    stdio,
    env: {
      ...process.env,
      REVIEW_SURFACE_NO_OPEN: "1",
      ...frameAncestor2 ? { REVIEW_SURFACE_FRAME_ANCESTOR: frameAncestor2 } : {}
    }
  };
}
async function fetchJson(url, { retries = 0, retryDelayMs = 250 } = {}) {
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
      body: JSON.stringify(body)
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
    "Re-run the last `review-surface poll <html-file>` command after the server is healthy"
  ]);
}
function pollResponseInterruptedError() {
  return new AxiError("Review Surface poll response was interrupted", "SERVER_ERROR", [
    "Run `review-surface server --verbose` or inspect `~/.review-surface/server.log` (`REVIEW_SURFACE_STATE_DIR/server.log` when set) for server startup or crash diagnostics",
    "Re-run the last `review-surface poll <html-file>` command after the server is healthy"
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
  return trimmed || void 0;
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
function getCommandHelp(command, { agent = "generic" } = {}) {
  return createCommandHelp({ agent })[command] || null;
}
function createTopLevelHelp({ agent = "generic" } = {}) {
  return `review-surface - Review Surface AXI

Usage:
  review-surface
  review-surface <html-file> [--no-open] [--no-gate] [--reopen]
  review-surface poll <html-file> [--agent-reply "..."]
  review-surface journal <html-file> [--limit <n>]
  review-surface link <child-of|supersedes|derived-from|thread-of> <page> <page> [--json]
  review-surface message <page> "text" [--title <t>] [--thread <thread>]
  review-surface pages [--under <page>] [--depth <n>] [--state <states>] [--text <t>] [--replaced no|yes|any] [--json]
  review-surface search <text> [--kind <kinds>] [--json]
  review-surface end <html-file>
  review-surface export <html-file> [--out <path>]
  review-surface share <html-file> [--password <pw>] [--token <t>]
  review-surface stop
  review-surface playbook [playbook_id]
  review-surface design
  review-surface setup hooks
  review-surface setup plugin

${DESIGN_SYSTEM_HINT}

Note: poll long-polls indefinitely by default until the user sends feedback or ends the session, staying silent while it waits - never kill it. Layout issues the browser detects are passive: they collect in the user's Layout issues inbox in the Review Surface top bar and reach the agent only when the user selects them and queues the fixes, as an ordinary tag "layout-warnings" prompt. Do not pass --timeout-ms during normal agent use; it is for tests and debugging only. ${pollExecutionGuidance({ agent })} ${POLL_SEND_AND_END_RULE}

`;
}
function createCommandHelp({ agent = "generic" } = {}) {
  return {
    open: `Usage: review-surface <html-file> [--no-open] [--no-gate] [--reopen] [--frame-ancestor <origin>] [--supersedes <page>]

Open or resume a Review Surface review session for an HTML artifact. Use --no-open when you need to ensure the server/session exists without opening another browser window. Use --no-gate to skip the open-time layout curtain for this browser open. If the user explicitly ended the session from the browser, this refuses to reopen it and returns guidance instead - pass --reopen to force it open when the user asks for further review or something important needs their visual attention. Sessions ended by the agent (\`review-surface end\`) reopen normally without the flag. Use --frame-ancestor to let one named local origin embed the review chrome in an iframe (see \`review-surface server\` help for what it changes and why it belongs to the server, not the session). Pass --supersedes <page> when this page continues a thread that already has a page (a new round of the same discussion): the open records that this page supersedes that one, so the older page drops out of \`review-surface pages\` and this page takes its place in the tree. A refused link is reported in the output's link field and never fails the open.
`,
    poll: `Usage: review-surface poll <html-file> [--agent-reply "..."]

This command long-polls indefinitely for queued user prompts. It stays silent while it waits - that is normal, never kill it. Browser-detected layout issues do NOT return this poll: they are filed passively in the user's Layout issues inbox and arrive as an ordinary tag "layout-warnings" prompt only after the user selects them and queues the fixes. Warning lifecycle: an issue stays unresolved and counted while queued, becomes recurring if a newer artifact revision still shows it, and is resolved only after a newer artifact load plus a complete diagnostic pass at the same viewport no longer detects it. A failed or incomplete pass preserves it as unverified rather than clearing it. The only response that arrives without user action is artifact_failures - a fatal failure that made the review surface itself unusable. Do not pass --timeout-ms during normal agent use; it is for tests and debugging only. ${pollExecutionGuidance({ agent })} Use --agent-reply after applying prior feedback to display your response in Review Surface before waiting again. ${POLL_SEND_AND_END_RULE}
`,
    journal: `Usage: review-surface journal <html-file> [--limit <n>]

Print the session's accepted feedback batches from the append-only journal as JSON, oldest first. Every batch the user ever sent is journaled at accept time and never removed by delivery, so this is the recovery path when a delivered poll response was lost or mangled downstream - re-read the most recent batch here instead of asking the user to resubmit. --limit keeps only the newest <n> batches.
`,
    link: `Usage: review-surface link <child-of|supersedes|derived-from|thread-of> <page> <page> [--json]

Record one typed link between two pages already opened with review-surface: \`child-of <page> <parent>\` files a page under a parent (a later child-of moves it), \`supersedes <new> <old>\` marks the old page replaced, \`derived-from <page> <source>\` records where a page came from. \`thread-of <thread> <page>\` makes a page a conversation thread on another page: the threads footer on that page lists it and opens it in a window over the page; other pages do not list it (a host page lists every thread). Linking the same thread to a further page continues it there; the first page stays the one it started on. A page is a session key, a file path, or a unique path suffix. Refused, with nothing written: an unknown type, a self-link, a nesting cycle, a supersede cycle, a page already replaced by another page, a thread of a thread (or a page with threads becoming one), and a page name that matches more than one page. Prints the result as TOON, or as raw JSON with --json.
`,
    message: `Usage: review-surface message <page> "text" [--title <t>] [--json]
       review-surface message --thread <thread> "text" [--json]

Send the reader a quick message - a question, an FYI - without writing a page. It starts a message thread on <page> (shown in that page's threads footer, unread until opened; a host page lists every thread) with your text as its first line, or adds to a thread you started with --thread. The reader answers in the thread; read the answer with \`review-surface poll <thread file>\`, the file this command prints. A page is a session key, a file path, or a unique path suffix.
`,
    pages: `Usage: review-surface pages [--under <page>] [--depth <n>] [--state <states>] [--text <t>] [--replaced no|yes|any] [--json]

Print every review page with its links (TOON, or raw JSON with --json) (parent, children, replaced_by, replaces, derived_from). --under keeps pages inside one page, --depth limits how deep (1 = direct children; without --under, 0 = top level), --state filters by comma-separated state, --text matches title or path, --replaced defaults to no, hiding replaced pages. States come from what the session recorded, never from a page's title: ended (the session ended), agent-working (feedback queued or the user spoke last), needs-you (the agent replied last), new (nothing exchanged yet), quiet (no activity for 7 days).
`,
    search: `Usage: review-surface search <text> [--kind page,feedback,reply,event] [--json]

One raw search across everything Review Surface records, ignoring the page tree: every page (replaced ones included), every feedback batch in the journal, every agent reply, and every event in the event log. Prints the hits newest first, as TOON or as raw JSON with --json.
`,
    end: `Usage: review-surface end <html-file>

End a Review Surface session as the agent. A session ended this way still reopens normally on the next \`review-surface <html-file>\`, unlike a user ending it from the browser, which requires --reopen.
`,
    export: `Usage: review-surface export <html-file> [--out <path>]

Write a portable copy of an artifact: one HTML file with its LOCAL assets inlined (relative-path stylesheets, scripts, images, and fonts become inline <style>/<script> blocks and data URIs). Remote CDN/font references (https URLs) are left as links for the browser to load, so the file needs network to render those. Review Surface makes no outbound requests - it only reads local files, confined to the artifact's directory. Defaults to writing <name>.export.html next to the source; pass --out to choose a path. The Review Surface annotation SDK is never included in an export.
`,
    share: `Usage: review-surface share <html-file>

Disabled in this build: remote sharing is retired \u2014 artifacts never leave the machine via third-party hosts (see SECURITY-NOTES.md). Use 'review-surface export <html-file>' to produce a portable single-file copy and deliver it over a channel you control.
`,
    stop: `Usage: review-surface stop [--port <port>]

Shut down the background Review Surface server. Once started it otherwise stays up, one server for every review page. Setting REVIEW_SURFACE_IDLE_TIMEOUT_MS=<ms> opts into self-shutdown after that long with no browser or poll connected, and immediately when the last session ends with nothing connected.
`,
    playbook: `Usage: review-surface playbook [playbook_id]

List focused artifact guidance playbooks, or show one playbook by ID. Known IDs: diagram, table, comparison, plan, code, input, slides.

${PLAYBOOK_ROUTER_HELP}

Examples:
  review-surface playbook
  review-surface playbook diagram
  review-surface playbook input
`,
    design: `Usage: review-surface design

Show a copy-pasteable CDN snippet for Tailwind CSS browser runtime v4 + DaisyUI v5 + themes, Mermaid diagram tooling, a content-to-playbook router, an optional layout safety CSS snippet, plus technical reference for DaisyUI components. ${PLAYBOOK_ROUTER_HELP} Review Surface artifacts stay portable HTML. This CDN snippet is the design fallback, not the default: inspect the subject project before falling back, and paste the layout safety CSS only when useful for dense nested grid/flex layouts, badges, wide fonts, or local media. ${DESIGN_PRIORITY_RULE}
`,
    setup: `Usage: review-surface setup hooks
       review-surface setup plugin

hooks: install or repair agent SessionStart hooks for review-surface ambient context in Claude Code, Codex, OpenCode, and GitHub Copilot CLI. Restart your agent session afterward to receive the context. This is the primary integration - it carries live session state.

plugin: register the installed review-surface package as an Agent Plugin (agent-plugins.org) in VS Code, Cursor, and GitHub Copilot CLI. The installed package directory is itself the plugin root, so nothing is downloaded and no marketplace is involved. Reload each client afterward. Codex users should use \`setup hooks\` instead.

Both actions are explicit opt-in, idempotent, and repair a stale path after a reinstall.
`,
    server: `Usage: review-surface server [--port 4387] [--verbose]

Run the local Review Surface server. Pass --verbose (or set REVIEW_SURFACE_DEBUG=1) to log session and watcher events to stderr. Detached server output is appended to ~/.review-surface/server.log, or REVIEW_SURFACE_STATE_DIR/server.log when set, for startup and crash diagnostics.

REVIEW_SURFACE_HOST sets the bind address (default 127.0.0.1; a wildcard 0.0.0.0 or :: binds every interface). Binding beyond loopback exposes an unauthenticated server that can read and serve arbitrary local files to anything that can reach it, so only do so on a trusted network. REVIEW_SURFACE_LINK_HOST sets the hostname written into generated session links (default: the bind address, or loopback when bound to a wildcard). See README's Allowed hosts section for Host allowlisting and REVIEW_SURFACE_ALLOWED_HOSTS. REVIEW_SURFACE_NO_OPEN=1 (or --no-open) suppresses the local browser launch.

REVIEW_SURFACE_FRAME_ANCESTOR names the single extra origin allowed to frame the review chrome, for a local host app that embeds a session (e.g. http://127.0.0.1:7481); scheme http/https, one host, optional port, nothing else, or the server refuses to start. Unset (the default) the chrome answers X-Frame-Options: DENY and frame-ancestors 'none'; set, it answers frame-ancestors 'self' <origin> and no X-Frame-Options, since XFO cannot name one origin. The server reads it once at startup and shares it across every session, so \`review-surface <html-file> --frame-ancestor <origin>\` only takes effect on a server this command starts - run \`review-surface stop\` first if one is already running with a different setting.
`
  };
}

// bin/review-surface.js
await run(process.argv.slice(2));
