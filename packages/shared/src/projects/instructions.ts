/**
 * A project's Instructions and Goal (PRJ-02, issue #204). Browser-safe: the project page
 * checks the same limit the storage layer enforces.
 *
 * - **Instructions** are stored as `details` (the field name predates the label) and go
 *   into every new session's system prompt. At most 16,000 characters, as in the
 *   Nexgile Coding Agent (`THREADS_INSTRUCTIONS_MAX`).
 * - **Goal** is one optional line the work in the project aims at, shown in the page's
 *   header and given to the agent.
 */

/** The longest Instructions a project can save, in characters. */
export const PROJECT_INSTRUCTIONS_MAX = 16_000

/** How many characters over the limit a text is (0 when it fits). */
export function instructionsOverBy(text: string | undefined | null): number {
  return Math.max(0, (text ?? '').length - PROJECT_INSTRUCTIONS_MAX)
}

/** Instructions over {@link PROJECT_INSTRUCTIONS_MAX}: the message says how much to remove. */
export class ProjectInstructionsTooLongError extends Error {
  readonly code = 'INSTRUCTIONS_TOO_LONG'
  constructor(readonly over: number) {
    super(
      `Instructions can be up to ${PROJECT_INSTRUCTIONS_MAX.toLocaleString('en-US')} characters. ` +
      `Remove ${over.toLocaleString('en-US')} to save them.`,
    )
    this.name = 'ProjectInstructionsTooLongError'
  }
}

/** Throws {@link ProjectInstructionsTooLongError} when the text is over the limit. */
export function assertProjectInstructionsLength(text: string | undefined | null): void {
  const over = instructionsOverBy(text)
  if (over > 0) throw new ProjectInstructionsTooLongError(over)
}

/** Longest name a project keeps, in characters: it is a heading, a row of the sidebar and a line of each prompt. */
export const PROJECT_NAME_MAX = 200

/** A name as stored: one line, spaces collapsed, cut at {@link PROJECT_NAME_MAX}; empty means none was given. */
export function normalizeProjectName(name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined
  const line = [...name.replace(/\s+/g, ' ').trim()].slice(0, PROJECT_NAME_MAX).join('').trimEnd()
  return line || undefined
}

/** A goal as stored: one line, spaces collapsed; empty means none. */
export function normalizeProjectGoal(goal: string | undefined | null): string | undefined {
  const line = (goal ?? '').replace(/\s+/g, ' ').trim()
  return line || undefined
}

/** The parts of the "Start from the template" text, in order (five headings). */
export const INSTRUCTIONS_TEMPLATE_PARTS = ['purpose', 'where', 'checks', 'missing', 'goAhead'] as const

export type InstructionsTemplatePart = (typeof INSTRUCTIONS_TEMPLATE_PARTS)[number]

/**
 * The starting template: each part as a `## ` heading with one line saying what goes
 * under it. The words come from the caller's translations (`projectInstructions.template.*`).
 */
export function buildInstructionsTemplate(
  text: (part: InstructionsTemplatePart, kind: 'heading' | 'hint') => string,
): string {
  return INSTRUCTIONS_TEMPLATE_PARTS
    .map(part => `## ${text(part, 'heading')}\n\n${text(part, 'hint')}`)
    .join('\n\n') + '\n'
}
