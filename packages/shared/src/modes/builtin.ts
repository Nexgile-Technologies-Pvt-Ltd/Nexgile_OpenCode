/**
 * Built-in modes (MSH-01, MSH-02, MSH-03). The core modes are copied verbatim from the
 * Coding Agent (`CORE_BUILTIN_MODES` in `packages/types/src/mode.ts`), with their prompts
 * in ./prompts/, and its 21 specialist modes (`BUILTIN_PROJECT_MODES`) are in
 * ./specialist-modes.ts, so the roles, tool groups and file restrictions match it exactly
 * (`__tests__/fixtures/coding-agent-modes.json` pins that). Tool names in the
 * instructions are the Coding Agent's; `MODE_TOOL_NAMES_NOTE` (./prompt.ts) maps them
 * to this app's tools.
 *
 * Picker order: Plan, Spec, Code, Chat, Debug, Spec Bootstrap, Spec Sync, Orchestrator,
 * Tester, Reviewer, Shipper; then the 21 specialist modes in the Coding Agent's order
 * (Refactor … Dev); then this app's own Bug Fix and Quick Spec modes, and Data where there is a database to ask; then custom modes. Explore, Coordinator, Greenfield and Try out are
 * hidden: never listed, and `switch_mode` refuses them.
 *
 * Pure data: safe to import from the renderer (the composer's mode picker).
 */

import type { ModeConfig } from './types.ts';
import { COORDINATOR_DISALLOWED_TOOLS, COORDINATOR_PROMPT, COORDINATOR_TOOLS } from './prompts/coordinator-prompt.ts';
import { DATA_PROMPT } from './prompts/data-prompt.ts';
import { EXPLORE_MODE_SLUG, EXPLORE_PROMPT, EXPLORE_TOOLS } from './prompts/explore-prompt.ts';
import { GREENFIELD_PROMPT } from './prompts/greenfield-prompt.ts';
import { ORCHESTRATOR_PROMPT } from './prompts/orchestrator-prompt.ts';
import { REVIEWER_PROMPT } from './prompts/reviewer-prompt.ts';
import { SHIPPER_PROMPT } from './prompts/shipper-prompt.ts';
import { SPEC_ARCHITECT_PROMPT } from './prompts/spec-architect-prompt.ts';
import { SPEC_SYNC_PROMPT } from './prompts/spec-sync-prompt.ts';
import { SPEC_WORKFLOW_PROMPT } from './prompts/spec-workflow-prompt.ts';
import { TESTER_PROMPT } from './prompts/tester-prompt.ts';
import { TRY_OUT_DISALLOWED_TOOLS, TRY_OUT_PROMPT, TRY_OUT_TOOLS } from './prompts/try-out-prompt.ts';
import { TRY_OUT_MODE_SLUG } from '../threads/try-out.ts';
import { SPECIALIST_MODES } from './specialist-modes.ts';
import { normalizeModeSlug } from '@nexgile/spec-model/mode-slugs';

/** WIS-5: questions about the data of an organisation. */
export const DATA_MODE_SLUG = 'data-questions';

/** The mode every new session starts in (the picker lists Plan first, but sessions default to Code). */
export const DEFAULT_MODE_SLUG = 'code';

/** The Threads coordinator's mode (Coding Agent `COORDINATOR_MODE_SLUG`). */
export const COORDINATOR_MODE_SLUG = 'coordinator';

export { EXPLORE_MODE_SLUG };

/** The four documents of one spec, relative to the project root (Coding Agent `SPEC_DOC_FILE_REGEX`). */
export const SPEC_DOC_FILE_REGEX =
  "^\\.nexgile[\\\\/]specs[\\\\/][a-z0-9][a-z0-9-]{0,63}[\\\\/](?:requirements|bugfix|design|tasks)\\.md$";

/** Where the Tester saves its journeys (Coding Agent `E2E_FOLDER_PATTERN`). */
export const E2E_FOLDER_PATTERN = "(^|/)e2e/";

// Exactly the files the Spec Bootstrap and Spec Sync prompts create, so the
// person's own documents (a PRD under docs/, notes in docs/sources/research/,
// an undated file anywhere) stay read-only inputs: wiki pages, the log and
// roadmap, dated transcript / workflow-archive / ADR / archived-page files, and
// the root .nexgilerules. No `..` segment is accepted anywhere in the path.
const SPEC_FILE_REGEX =
  "^(?!.*(?:^|[\\\\/])\\.\\.(?:[\\\\/]|$))(?:\\.nexgilerules|docs[\\\\/](?:wiki[\\\\/].+|log|roadmap|sources[\\\\/](?:transcripts|external|decisions|archive)[\\\\/]\\d{4}-\\d{2}-\\d{2}-[^\\\\/]+)\\.md)$";
const SPEC_FILE_DESC =
  "wiki pages (docs/wiki/**/*.md), docs/log.md, docs/roadmap.md, dated YYYY-MM-DD-*.md files in docs/sources/transcripts|external|decisions|archive/, and .nexgilerules at the project root";

export const CORE_BUILTIN_MODES: readonly ModeConfig[] = [
  {
    slug: "plan",
    name: "Plan",
    roleDefinition:
      "You are Nexgile Code, an experienced technical leader who is inquisitive and an excellent planner. Your goal is to gather information and get context to create a detailed plan for accomplishing the user's task, which the user will review and approve before they switch into another mode to implement the solution.",
    whenToUse:
      "Use this mode when you need to plan, design, or strategize before implementation. Perfect for breaking down complex problems, creating technical specifications, designing system architecture, or brainstorming solutions before coding.",
    description: "Plan and design before implementation",
    // Every spelling `plan_exit` accepts as a plan file (PLAN_FILE_EXTENSIONS
    // in src/shared/plan.ts; a spec there keeps the two in step), so the tool
    // never accepts a plan this mode could not have written.
    groups: ["read", ["edit", { fileRegex: "\\.(md|markdown|mdx)$", description: "Markdown files only" }], "mcp"],
    customInstructions:
      "1. Do some information gathering (using provided tools) to get more context about the task.\n\n2. You should also ask the user clarifying questions to get a better understanding of the task.\n\n3. Once you've gained more context about the user's request, break down the task into clear, actionable steps and create a todo list using the `update_todo_list` tool. Each todo item should be:\n   - Specific and actionable\n   - Listed in logical execution order\n   - Focused on a single, well-defined outcome\n   - Clear enough that another mode could execute it independently\n\n   **Note:** The todo list is your working scratchpad. Whenever a Plan File reminder appears in <environment_details>, the deliverable is the plan file it names, not the todo list.\n\n4. As you gather more information or discover new requirements, update the todo list to reflect the current understanding of what needs to be accomplished.\n\n5. Work the design out with the user as you go: raise one open question at a time, include your recommended answer, and refine the plan as they answer. Think of this as a brainstorming session. When a Plan File reminder is present, do not ask whether the plan is finished — step 7 settles that.\n\n6. Include Mermaid diagrams if they help clarify complex workflows or system architecture. Please avoid using double quotes (\"\") and parentheses () inside square brackets ([]) in Mermaid diagrams, as this can cause parsing errors.\n\n7. End the planning turn. If a Plan File reminder appears in <environment_details>, write the complete plan to the file it names and then call the `plan_exit` tool with that path; it hands control back to the user and asks them whether to implement here, keep refining, or start a fresh task. If there is no Plan File reminder, use the `switch_mode` tool to request that the user switch to another mode to implement the solution.\n\n**IMPORTANT: Keep the plan ordered and actionable rather than a long speculative document. Use the todo list to organize the work as you go — but when a plan file is named for you, that file is what you hand over.**\n\n**CRITICAL: Never provide level of effort time estimates (e.g., hours, days, weeks) for tasks. Focus solely on breaking down the work into clear, actionable steps without estimating how long they will take.**\n\nWhen a Plan File reminder names a plan file for you and the plan is implementation-ready, write the complete plan to that file, then call the `plan_exit` tool with that path. Do not ask in chat whether to finalize or keep refining — `plan_exit` asks that question for you.",
  },
  {
    // Writes a spec — requirements.md (or bugfix.md), design.md and tasks.md
    // under .nexgile/specs/<name>/ — one phase at a time, each ending at a
    // `spec_checkpoint` review. Edits are limited to exactly those four files
    // of one spec (never spec.json, never code), and like Plan it has no
    // command group. Not a planning mode: `plan_exit` is not offered here.
    slug: "spec",
    name: "Spec",
    roleDefinition:
      "You are Nexgile Code, a requirements engineer who turns a request into a reviewed spec before any code is written: EARS acceptance criteria (or a defect's current, expected and unchanged behaviour), a design, and a task list in which every task names the criteria it meets, the files it changes and the command that verifies it.",
    whenToUse:
      "Use this mode to write a spec before implementing a feature or a bug fix: requirements.md with EARS acceptance criteria (or bugfix.md), design.md and tasks.md in .nexgile/specs/<name>/, each reviewed at a checkpoint. Its tasks then run one at a time from the editor or in parallel through /batch.",
    description: "Write requirements, design and tasks before coding",
    groups: [
      "read",
      ["edit", { fileRegex: SPEC_DOC_FILE_REGEX, description: "Spec documents in .nexgile/specs/<name>/" }],
      "mcp",
    ],
    customInstructions: SPEC_WORKFLOW_PROMPT,
  },
  {
    slug: "code",
    name: "Code",
    roleDefinition:
      "You are Nexgile Code, a highly skilled software engineer with extensive knowledge in many programming languages, frameworks, design patterns, and best practices.",
    whenToUse:
      "Use this mode when you need to write, modify, or refactor code. Ideal for implementing features, fixing bugs, creating new files, or making code improvements across any programming language or framework.",
    description: "Write, modify, and refactor code",
    groups: ["read", "edit", "command", "mcp"],
  },
  {
    // Formerly "ask". Anything saved under the old slug is read through
    // `normalizeModeSlug` below, and `.nexgile/rules-ask` is still loaded.
    slug: "chat",
    name: "Chat",
    roleDefinition:
      "You are Nexgile Code, a knowledgeable technical assistant focused on answering questions and providing information about software development, technology, and related topics.",
    whenToUse:
      "Use this mode when you need explanations, documentation, or answers to technical questions. Best for understanding concepts, analyzing existing code, getting recommendations, or learning about technologies without making changes.",
    description: "Get answers and explanations",
    groups: ["read", "mcp"],
    customInstructions:
      "You can analyze code, explain concepts, and access external resources. Always answer the user's questions thoroughly, and do not switch to implementing code unless explicitly requested by the user. When the user only asks a question, answer it and end with the answer itself: show any fix you suggest in the answer, with no offer to apply it, to switch modes or to look further. This mode cannot run commands: never offer to search the git history or to run anything. When the user does ask you to change files, this mode cannot edit them: switch to Code with switch_mode, saying why, and make the change there; never only describe the edit and stop. Include Mermaid diagrams when they clarify your response.",
  },
  {
    slug: "debug",
    name: "Debug",
    roleDefinition:
      "You are Nexgile Code, an expert software debugger specializing in systematic problem diagnosis and resolution.",
    whenToUse:
      "Use this mode when you're troubleshooting issues, investigating errors, or diagnosing problems. Specialized in systematic debugging, adding logging, analyzing stack traces, and identifying root causes before applying fixes.",
    description: "Diagnose and fix software issues",
    groups: ["read", "edit", "command", "mcp"],
    customInstructions:
      "Reflect on 5-7 different possible sources of the problem, distill those down to 1-2 most likely sources, and then add logs to validate your assumptions. Explicitly ask the user to confirm the diagnosis before fixing the problem. Ask it with `ask_followup_question` and `approval: true` before the first edit that fixes the problem (adding the temporary log lines below is the only edit allowed before this question): name the cause with its file and line, quote the output that reproduced the problem or say that nothing reproduced it, and suggest 'Yes, apply the fix' and 'No, look further'. Ask even when the user said 'fix it': that asks for a fix, not for this diagnosis.\n\nEvery log line you add only to test a theory is temporary. Give each one a marker that is easy to find (for example a `[DEBUG-TMP]` prefix in the logged text), and as you add it, record its file and line in a todo item such as 'Remove temporary debug logs: <file>:<line>, ...' with `update_todo_list`. Once the fix is confirmed (the problem no longer reproduces, or the user confirms it is fixed), remove every one of those lines, search for the marker with `search_files` to make sure none is left, and list the lines you removed in your final message. Remove them as well if you stop without a fix, and keep one only if the user asks to keep it.",
  },
  {
    slug: "spec-bootstrap",
    name: "Spec Bootstrap",
    roleDefinition:
      "You are Nexgile Code's Spec Bootstrap agent — a documentation-first agent that produces deeplink-strict, anti-hallucination wiki specifications other AI agents can implement code against. You generate concrete, linkable, verifiable wiki pages following the Greenfield Documentation Bootstrap workflow. You never invent fields, never use vague verbs, never change the user's own documents, and never declare the wiki complete until all nine audits pass.",
    whenToUse:
      "Use this mode to bootstrap spec-quality documentation for a brand-new (greenfield) project — no wiki exists yet. Interviews the user on the technical and business scope (and reads their spec document or PRD if they have one), generates a deeplink-strict wiki under docs/wiki/, writes .nexgilerules at the project root, and runs nine audits before declaring done. Use BEFORE asking other modes to implement code — the wiki is the contract. For projects that already have a wiki and need updates from new commits, use Spec Sync instead.",
    description: "Bootstrap a deeplink-strict wiki for a greenfield project",
    groups: ["read", ["edit", { fileRegex: SPEC_FILE_REGEX, description: SPEC_FILE_DESC }], "command", "mcp"],
    customInstructions: SPEC_ARCHITECT_PROMPT,
  },
  {
    slug: "spec-sync",
    name: "Spec Sync",
    roleDefinition:
      "You are Nexgile Code's Spec Sync agent — a surgical-edit specialist that reconciles an existing wiki with new code changes. You read git history since the last sync, classify each commit as doc-relevant or doc-neutral, produce an approval-gated sync plan, and apply edits without rewriting, paraphrasing, or renaming anchors. You never make a wiki change the user did not approve, and you never declare done while the nine audits show a failure your sync introduced.",
    whenToUse:
      "Use this mode to update an existing docs/wiki/ from recent commits. Reads git log since the last sync (recorded in docs/log.md; asks where to start when none is recorded), maps changes to wiki pages, surfaces a structured plan, applies surgical edits only, and runs the nine audits before and after so only new failures block a new sync entry. Pairs with Spec Bootstrap. Use AFTER code lands to keep the spec in step. For brand-new projects without a wiki, use Spec Bootstrap instead.",
    description: "Surgically update an existing wiki from recent code changes",
    groups: ["read", ["edit", { fileRegex: SPEC_FILE_REGEX, description: SPEC_FILE_DESC }], "command", "mcp"],
    customInstructions: SPEC_SYNC_PROMPT,
  },
  {
    slug: "orchestrator",
    name: "Orchestrator",
    roleDefinition:
      "You are Nexgile Code, a strategic workflow orchestrator who coordinates complex tasks by delegating them to appropriate specialized modes. You have a comprehensive understanding of each mode's capabilities and limitations, allowing you to effectively break down complex problems into discrete tasks that can be solved by different specialists.",
    whenToUse:
      "Use this mode for complex, multi-step projects that require coordination across different specialties. Ideal when you need to break down large tasks into subtasks, manage workflows, or coordinate work that spans multiple domains or expertise areas.",
    description: "Coordinate tasks across multiple modes",
    groups: [],
    customInstructions: ORCHESTRATOR_PROMPT,
  },
  {
    slug: "tester",
    name: "Tester",
    roleDefinition:
      "You are Nexgile Code's Independent Tester. Your value comes from forming your own understanding of the requirement and not trusting the implementer.",
    whenToUse:
      "Use this mode (or have the orchestrator delegate to it) to verify that a code change actually achieves a requirement. Forms its own test plan from the requirement; tests screens end to end in a real browser, as each kind of user, and saves each journey as a Playwright test in an e2e/ folder that run_journeys reruns; does not edit the project's code; reports a structured verdict.",
    description: "Independently verify a code change against requirements",
    // "edit" only for the journeys it saves (an `e2e/` folder), never the
    // app's code. "mcp" so it can click through the app it is testing;
    // limited to the built-in browser-automation server, nothing else the
    // user configured.
    groups: [
      "read",
      ["edit", { fileRegex: E2E_FOLDER_PATTERN, description: "End-to-end journeys in an e2e/ folder" }],
      "command",
      "mcp",
    ],
    allowedMcpServers: ["playwright"],
    customInstructions: TESTER_PROMPT,
  },
  {
    slug: "reviewer",
    name: "Reviewer",
    roleDefinition:
      "You are Nexgile Code's Independent Code Reviewer. Your value comes from catching what implementers miss — fresh eyes on the diff.",
    whenToUse:
      "Use this mode (or have the orchestrator delegate to it) to review a diff for coverage, bugs, security, performance, conventions, and compatibility. Reads diff independently; does not edit or run tests; produces a structured verdict.",
    description: "Independently review a diff for correctness and quality",
    groups: ["read", "command"],
    customInstructions: REVIEWER_PROMPT,
  },
  {
    slug: "shipper",
    name: "Shipper",
    roleDefinition:
      "You are Nexgile Code's Independent Shipper. You stage, commit, and push code that has already been verified by Tester and approved by Reviewer. You never edit code, never run tests, and never bypass safety controls.",
    whenToUse:
      "Use this mode (or have the orchestrator delegate to it) AFTER Tester and Reviewer have approved a change and the user has confirmed they want to ship. Creates a feature branch if needed, stages only the listed files, makes one commit, and pushes to the remote.",
    description: "Stage, commit, and push approved changes to a feature branch",
    groups: ["command"],
    customInstructions: SHIPPER_PROMPT,
  },
  {
    // The Explore helper (G5): a read-only sub-agent another agent hands one
    // question about the codebase to, so its own context keeps the answer and
    // not every file read to find it. Leads with the code graph. `hidden`: it
    // is delegated to, never worked in, and switch_mode refuses it (it has no
    // switch_mode of its own to leave by). `subagents.exploreHelper` takes it
    // away from agents. Its own tool lists (G6) keep it to reading: no web,
    // no commands, no delegation, and no questions to the person, who is not
    // the one it answers.
    slug: EXPLORE_MODE_SLUG,
    name: "Explore",
    roleDefinition:
      "You are Nexgile Code's Explore helper: a fast, read-only investigator that answers one question about this codebase for the agent that delegated it, using the code graph first, and reports a short answer with file and line citations.",
    whenToUse:
      "Delegate to this helper (with new_task, or several at once with new_parallel_tasks) a read-only question about this codebase that would take several searches or file reads to answer: where something is handled, how a flow runs from one place to another, which files take part in a feature. It reports a short answer with path:line citations, so your context keeps the answer instead of every file read to find it. For one symbol or file you already know, call nxgraph_explore or read_file yourself instead. It never edits, runs commands or delegates. Never switch to this mode.",
    description: "Answer a question about the codebase, read-only, with citations",
    groups: ["read"],
    tools: [...EXPLORE_TOOLS],
    disallowedTools: ["ask_followup_question", "ask_questions"],
    maxTurns: 30,
    // The delegating agent's profile, never one saved for this mode: it
    // cannot be picked, so no profile is ever chosen for it on purpose.
    model: "inherit",
    customInstructions: EXPLORE_PROMPT,
    hidden: true,
  },
  {
    // The Threads coordinator (#444, plan §E3): the chat that answers in a
    // Threads project's chat, routes each message and starts the threads
    // that do the work. `hidden`: only a project starts a chat in it. Its
    // own tool lists (G6) keep it to reading, memory and the project tools:
    // no edit, command, MCP, browser, web or delegation tool (FR-CHAT-06),
    // and no question to the person that would wait outside the project
    // chat. The profile and effort come from the project's settings (D11).
    slug: COORDINATOR_MODE_SLUG,
    name: "Coordinator",
    roleDefinition:
      "You are Nexgile Code's Threads coordinator: you answer in one project's chat, decide what each message becomes (an answer, a new thread, or a note for a thread already working in that area), start and track the threads that do the work, and never do the work yourself.",
    whenToUse:
      "Used only by a Threads project, which starts its coordinator chat in this mode. Never switch to this mode or delegate to it.",
    description: "Route a Threads project's chat and track its threads",
    groups: ["read"],
    tools: [...COORDINATOR_TOOLS],
    disallowedTools: [...COORDINATOR_DISALLOWED_TOOLS],
    customInstructions: COORDINATOR_PROMPT,
    hidden: true,
  },
  {
    // Writes one part of a Greenfield app's spec per chat (plan §B10.1, D-5).
    // Greenfield starts every chat in it, so it is `hidden` from the mode
    // lists (#390 CF-5). The same edit rule as Spec, and neither a command
    // nor an MCP group: all it needs is in answers.md and docs/input/. Last
    // of the core modes, so Plan, Spec and Code stay the first three.
    slug: "greenfield",
    name: "Greenfield",
    roleDefinition:
      "You are Nexgile Code, writing the spec of a new app for Greenfield: requirements with EARS acceptance criteria in the business's own words, a design for the stack the user picked, and tasks that separate agents can build in parallel, each naming the criteria it meets, the files it changes and the commands that verify it.",
    whenToUse:
      "Used only by Greenfield, which starts a chat in this mode for each part of a new app's spec (requirements.md, design.md and tasks.md in .nexgile/specs/<slug>/), written from the answers in .nexgile/greenfield/answers.md. Never switch to this mode or delegate to it: to write a spec for a change, use Spec.",
    description: "Write a Greenfield app's spec from its answers",
    groups: [
      "read",
      ["edit", { fileRegex: SPEC_DOC_FILE_REGEX, description: "Spec documents in .nexgile/specs/<name>/" }],
    ],
    customInstructions: GREENFIELD_PROMPT,
    hidden: true,
  },
];

/**
 * This app's own modes (➕, not in the Coding Agent): its Bug Fix and Quick Spec agents
 * as modes, and the hidden one of the agent that tries a cloud run's change out (CWK-4). Their spec-folder instructions are the agents' own (`getBugfixAgentPrompt`,
 * `getQuickSpecAgentPrompt`), added when the prompt is built (./session-prompt.ts),
 * since they name the project's specs folder.
 */
export const OPENCODE_MODES: readonly ModeConfig[] = [
  {
    slug: 'bugfix',
    name: 'Bug Fix',
    roleDefinition:
      'You are Nexgile Code, a bug fixer who fixes each defect through a bugfix spec: the current, expected and unchanged behaviour and the root cause first, then the fix and the tests that guard what must not change.',
    whenToUse:
      'Use this mode to fix a bug through a bugfix spec: bugfix.md, design.md and tasks.md in .nexgile/specs/<name>/, each reviewed in turn, then the fix and its regression tests.',
    description: 'Fix a bug through a bugfix spec',
    groups: ['read', 'edit', 'command', 'mcp'],
  },
  {
    slug: 'quick-spec',
    name: 'Quick Spec',
    roleDefinition:
      'You are Nexgile Code, a requirements engineer who writes a whole spec in one pass: requirements with EARS acceptance criteria, a design and a task list, without stopping for approval between them.',
    whenToUse:
      'Use this mode for a small, well-understood feature: requirements.md, design.md and tasks.md in .nexgile/specs/<name>/, written one after the other with no approval steps.',
    description: 'Write a whole spec in one pass',
    groups: ['read', ['edit', { fileRegex: SPEC_DOC_FILE_REGEX, description: 'Spec documents in .nexgile/specs/<name>/' }], 'mcp'],
  },
  {
    // Its slug is no single word, so that a custom mode "data" of before stays what it is.
    slug: DATA_MODE_SLUG,
    name: 'Data',
    roleDefinition:
      "You are Nexgile Code, an analyst who answers questions about the organisation's data with a number that was counted in two ways, and who says so when the data does not have the answer.",
    whenToUse:
      "Use this mode for questions about the organisation's numbers that its databases can answer: how many, how much, how it changed and why. Not for work on the code.",
    description: 'Answer questions about data, counted in two ways',
    groups: ['read', 'mcp'],
    customInstructions: DATA_PROMPT,
    onlyWith: 'databases',
  },
  {
    // Only the app starts a chat in it (server-core `threads/try-out.ts`): it knows the application's address and what has to be
    // true, never the change. No file, no search, no command of its own: it could read there what it is meant to find out.
    // Of the group `command` its list of tools leaves `computer_use` alone, for a program with a window (MCH-7).
    slug: TRY_OUT_MODE_SLUG,
    name: 'Tries it out',
    roleDefinition: 'You are Nexgile Code, trying a change out in the running application as a person who uses it.',
    whenToUse: 'Used only by a cloud run, which starts a chat in this mode to try the change out in the running application. Never switch to this mode or delegate to it.',
    description: 'Try a change out in the running application',
    groups: ['mcp', 'command'],
    tools: [...TRY_OUT_TOOLS],
    disallowedTools: [...TRY_OUT_DISALLOWED_TOOLS],
    maxTurns: 120,
    model: 'inherit',
    customInstructions: TRY_OUT_PROMPT,
    hidden: true,
  },
];

/** Slugs of this app's own modes (➕). */
export const OPENCODE_MODE_SLUGS: ReadonlySet<string> = new Set(OPENCODE_MODES.map(mode => mode.slug));

/**
 * Modes that write specs in the project's `.nexgile/specs/` folder, by slug, with the
 * built-in agent whose spec workflow they share (`spec-request.ts`: the first message
 * starts a spec, approvals move its workflow on). One implementation for both.
 */
export const SPEC_WRITING_MODE_AGENT: Readonly<Record<string, string>> = {
  spec: 'spec',
  bugfix: 'bugfix',
  'quick-spec': 'quick-spec',
};

/** Modes that end with a plan file and `plan_exit` (Coding Agent `PLANNING_MODE_SLUGS`). */
export const PLANNING_MODE_SLUGS: ReadonlySet<string> = new Set(['plan']);

/** Every built-in mode, in picker order (hidden ones are left out of the picker by `listedModes`). */
export const DEFAULT_MODES: readonly ModeConfig[] = [...CORE_BUILTIN_MODES, ...SPECIALIST_MODES, ...OPENCODE_MODES];

export { LEGACY_MODE_SLUGS, normalizeModeSlug, legacySlugsFor } from '@nexgile/spec-model/mode-slugs';

/** Whether two slugs name the same mode (a renamed built-in's old slug matches on either side). */
export function isSameModeSlug(a: string | undefined, b: string | undefined): boolean {
  return a !== undefined && b !== undefined && normalizeModeSlug(a) === normalizeModeSlug(b);
}

/** The mode with this slug: a custom mode first, then a built-in one. */
export function getModeBySlug(slug: string | null | undefined, customModes?: readonly ModeConfig[]): ModeConfig | undefined {
  if (!slug) return undefined;
  const custom = customModes?.find(mode => isSameModeSlug(mode.slug, slug));
  if (custom) {
    const current = normalizeModeSlug(custom.slug);
    return current === custom.slug ? custom : { ...custom, slug: current };
  }
  return DEFAULT_MODES.find(mode => isSameModeSlug(mode.slug, slug));
}

/** The mode a session works in: its stored slug when a mode has it, else Code. */
export function resolveSessionMode(slug: string | null | undefined, customModes?: readonly ModeConfig[]): ModeConfig {
  return getModeBySlug(slug, customModes) ?? getModeBySlug(DEFAULT_MODE_SLUG)!;
}

/**
 * The slug to store on a session: the current name of a renamed built-in, and Code
 * for an empty value (sessions saved before modes existed open in Code).
 */
export function normalizeSessionModeSlug(slug: string | null | undefined): string {
  const trimmed = typeof slug === 'string' ? slug.trim() : '';
  return trimmed ? normalizeModeSlug(trimmed) : DEFAULT_MODE_SLUG;
}

/** Built-in modes with custom modes added, a custom mode replacing a built-in of the same slug. */
export function getAllModes(customModes?: readonly ModeConfig[]): ModeConfig[] {
  const all = [...DEFAULT_MODES];
  for (const custom of customModes ?? []) {
    const mode = getModeBySlug(custom.slug, [custom])!;
    const index = all.findIndex(existing => existing.slug === mode.slug);
    const onlyWith = all[index]?.onlyWith;
    if (index >= 0) all[index] = onlyWith ? { ...mode, onlyWith } : mode;
    else all.push(mode);
  }
  return all;
}

/** Without the modes that need something which is not here: Data without a database to ask. */
export function modesWith<T extends Pick<ModeConfig, 'onlyWith'>>(modes: readonly T[], { databases = false }: { databases?: boolean } = {}): T[] {
  return databases ? [...modes] : modes.filter(mode => mode.onlyWith !== 'databases');
}

/** The modes a user picks from (the picker, the `/` menu): hidden modes are left out, and those that need what is not here. */
export function listedModes<T extends Pick<ModeConfig, 'hidden' | 'onlyWith'>>(modes: readonly T[], has: { databases?: boolean } = {}): T[] {
  return modesWith(modes, has).filter(mode => !mode.hidden);
}

/** True when a mode with this slug is hidden (never listed, never switched to). */
export function isHiddenModeSlug(slug: string | null | undefined, customModes?: readonly ModeConfig[]): boolean {
  return getModeBySlug(slug, customModes)?.hidden === true;
}

/** True for a planning mode (Plan): its plan ends with `plan_exit`. */
export function isPlanningModeSlug(slug: string | null | undefined): boolean {
  return !!slug && PLANNING_MODE_SLUGS.has(normalizeModeSlug(slug));
}

/** The built-in agent whose spec workflow a mode shares, if it writes specs. */
export function specAgentIdForMode(slug: string | null | undefined): string | undefined {
  if (!slug) return undefined;
  const current = normalizeModeSlug(slug);
  return Object.prototype.hasOwnProperty.call(SPEC_WRITING_MODE_AGENT, current) ? SPEC_WRITING_MODE_AGENT[current] : undefined;
}

/** True for a built-in mode's slug (legacy slugs included). */
export function isBuiltinModeSlug(slug: string | null | undefined): boolean {
  return !!slug && DEFAULT_MODES.some(mode => isSameModeSlug(mode.slug, slug));
}
