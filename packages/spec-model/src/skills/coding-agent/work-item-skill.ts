/**
 * CAG-2: `nexgile-work-item`, the skill that takes a coding agent through one Specs work item (read the item and what
 * it links, claim it, plan in `.nexgile/work/<KEY>/`, build, read its own diff once and have it checked by an agent
 * that did not build it (CWK-3), verify, link the pull request, set In review). The folder `nexgile-work-item/` next to
 * this file is the source; `nexgile-work-item.generated.ts` holds its files as strings
 * (`bun packages/spec-model/scripts/work-item-skill.ts`), because this package reads no file system.
 *
 * - platform-api publishes it into each new organisation's Skills Library, approved, for everyone
 *   (`skills.seed_builtin`, apps/platform-api/src/skills-library/seed.ts);
 * - the web app's Connect a coding agent page offers it as a zip with each agent's install steps
 *   (`skillInstalls()` in `@nexgile/platform-client/connect-snippets`).
 */
import { WORK_ITEM_SKILL_FILES } from './nexgile-work-item.generated.ts'

/** The skill's name: its folder's name and SKILL.md's `name`. */
export const WORK_ITEM_SKILL_NAME = 'nexgile-work-item'
/** Where the skill keeps an item's plan, checklist, context and review log: `<dir>/<KEY>/`. */
export const WORK_ITEM_STATE_DIR = '.nexgile/work'
/** The four files of an item's state folder, in the order the skill writes them. */
export const WORK_ITEM_STATE_FILES = ['plan.md', 'checklist.md', 'context.md', 'review-log.md'] as const

export interface SkillFile {
  /** Relative to the skill folder, with `/`. */
  readonly path: string
  readonly text: string
}

/** The skill folder's files, sorted by path (SKILL.md and `references/…`). */
export function workItemSkillFiles(): readonly SkillFile[] {
  return WORK_ITEM_SKILL_FILES
}

/** SKILL.md's front matter `description` (one line). */
export function workItemSkillDescription(): string {
  const skillMd = WORK_ITEM_SKILL_FILES.find((f) => f.path === 'SKILL.md')?.text ?? ''
  const front = /^---\n([\s\S]*?)\n---\n/.exec(skillMd)?.[1] ?? ''
  return /^description:\s*(.+)$/m.exec(front)?.[1]?.trim() ?? ''
}

/** An item's state folder, relative to the top of the repository: `.nexgile/work/SPD-12`. */
export function workItemStateDir(key: string): string {
  return `${WORK_ITEM_STATE_DIR}/${key}`
}
