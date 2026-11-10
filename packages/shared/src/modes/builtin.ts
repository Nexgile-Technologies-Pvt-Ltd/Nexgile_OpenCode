/**
 * Built-in modes (MSH-01). Their text is copied verbatim from the Coding Agent
 * (`CORE_BUILTIN_MODES` in `packages/types/src/mode.ts`), so the roles, tool groups
 * and file restrictions match it exactly. Tool names in the instructions are the
 * Coding Agent's; `MODE_TOOL_NAMES_NOTE` (./prompt.ts) maps them to this app's tools.
 *
 * Pure data: safe to import from the renderer (the composer's mode picker).
 */

import type { ModeConfig } from './types.ts';

/** The mode every new session starts in (the picker lists Plan first, but sessions default to Code). */
export const DEFAULT_MODE_SLUG = 'code';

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
    // in the Coding Agent's src/shared/plan.ts; a spec there keeps the two in step), so the tool
    // never accepts a plan this mode could not have written.
    groups: ["read", ["edit", { fileRegex: "\\.(md|markdown|mdx)$", description: "Markdown files only" }], "mcp"],
    customInstructions:
      "1. Do some information gathering (using provided tools) to get more context about the task.\n\n2. You should also ask the user clarifying questions to get a better understanding of the task.\n\n3. Once you've gained more context about the user's request, break down the task into clear, actionable steps and create a todo list using the `update_todo_list` tool. Each todo item should be:\n   - Specific and actionable\n   - Listed in logical execution order\n   - Focused on a single, well-defined outcome\n   - Clear enough that another mode could execute it independently\n\n   **Note:** The todo list is your working scratchpad. Whenever a Plan File reminder appears in <environment_details>, the deliverable is the plan file it names, not the todo list.\n\n4. As you gather more information or discover new requirements, update the todo list to reflect the current understanding of what needs to be accomplished.\n\n5. Work the design out with the user as you go: raise one open question at a time, include your recommended answer, and refine the plan as they answer. Think of this as a brainstorming session. When a Plan File reminder is present, do not ask whether the plan is finished — step 7 settles that.\n\n6. Include Mermaid diagrams if they help clarify complex workflows or system architecture. Please avoid using double quotes (\"\") and parentheses () inside square brackets ([]) in Mermaid diagrams, as this can cause parsing errors.\n\n7. End the planning turn. If a Plan File reminder appears in <environment_details>, write the complete plan to the file it names and then call the `plan_exit` tool with that path; it hands control back to the user and asks them whether to implement here, keep refining, or start a fresh task. If there is no Plan File reminder, use the `switch_mode` tool to request that the user switch to another mode to implement the solution.\n\n**IMPORTANT: Keep the plan ordered and actionable rather than a long speculative document. Use the todo list to organize the work as you go — but when a plan file is named for you, that file is what you hand over.**\n\n**CRITICAL: Never provide level of effort time estimates (e.g., hours, days, weeks) for tasks. Focus solely on breaking down the work into clear, actionable steps without estimating how long they will take.**\n\nWhen a Plan File reminder names a plan file for you and the plan is implementation-ready, write the complete plan to that file, then call the `plan_exit` tool with that path. Do not ask in chat whether to finalize or keep refining — `plan_exit` asks that question for you.",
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
];

/** Every built-in mode, in picker order. */
export const DEFAULT_MODES: readonly ModeConfig[] = [...CORE_BUILTIN_MODES];

/**
 * Built-in slugs that were renamed, old to new. Every place that reads a stored slug
 * goes through `normalizeModeSlug`.
 */
export const LEGACY_MODE_SLUGS: Readonly<Record<string, string>> = {
  ask: 'chat',
  architect: 'plan',
};

const hasLegacy = (slug: string) => Object.prototype.hasOwnProperty.call(LEGACY_MODE_SLUGS, slug);

/** The current slug for `slug`, mapping a renamed built-in to its new name. */
export function normalizeModeSlug(slug: string): string;
export function normalizeModeSlug(slug: string | undefined): string | undefined;
export function normalizeModeSlug(slug: string | undefined): string | undefined {
  return slug !== undefined && hasLegacy(slug) ? LEGACY_MODE_SLUGS[slug] : slug;
}

/** Old slugs that now mean `slug`, e.g. `["ask"]` for "chat". */
export function legacySlugsFor(slug: string): string[] {
  return Object.entries(LEGACY_MODE_SLUGS)
    .filter(([, current]) => current === slug)
    .map(([legacy]) => legacy);
}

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
    if (index >= 0) all[index] = mode;
    else all.push(mode);
  }
  return all;
}

/** The modes a user picks from (the picker, the `/` menu): hidden modes are left out. */
export function listedModes<T extends Pick<ModeConfig, 'hidden'>>(modes: readonly T[]): T[] {
  return modes.filter(mode => !mode.hidden);
}

/** True for a built-in mode's slug (legacy slugs included). */
export function isBuiltinModeSlug(slug: string | null | undefined): boolean {
  return !!slug && DEFAULT_MODES.some(mode => isSameModeSlug(mode.slug, slug));
}
