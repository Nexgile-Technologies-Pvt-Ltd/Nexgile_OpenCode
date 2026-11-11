/**
 * Mode availability of skills (SKL-09), as in the Coding Agent: a skill's front matter may name
 * the modes it is offered in. No list, or an empty one, is "Any mode". A skill limited to some
 * modes is not offered in any other: not in the agent's skill list, the `/` menu or `@` mentions,
 * and the Skill tool and `/name` refuse it there.
 *
 * Front matter: `modeSlugs` (the Coding Agent's key, and what Mode availability writes), `modes`
 * (a list or one slug) and the older single `mode`, in that order. A mode's old slug (`architect`,
 * `ask`) reads as its current one.
 *
 * Pure: safe for the renderer.
 */

import { normalizeModeSlug } from '../modes/builtin.ts';

/** The front matter keys that hold a skill's modes, the one written first. */
export const SKILL_MODE_KEYS = ['modeSlugs', 'modes', 'mode'] as const;

function slugList(value: unknown): string[] | undefined {
  const list = typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : undefined;
  if (!list) return undefined;
  return [...new Set(list
    .filter((entry): entry is string => typeof entry === 'string')
    .map(entry => entry.trim())
    .filter(Boolean)
    .map(entry => normalizeModeSlug(entry)))];
}

/** The modes a SKILL.md's front matter limits the skill to, or undefined for Any mode. */
export function skillModeSlugsFromFrontMatter(data: Record<string, unknown>): string[] | undefined {
  for (const key of SKILL_MODE_KEYS) {
    if (data[key] === undefined || data[key] === null) continue;
    const slugs = slugList(data[key]);
    // An empty list is Any mode, as in the Coding Agent
    return slugs && slugs.length > 0 ? slugs : undefined;
  }
  return undefined;
}

/** Whether a skill with these modes is offered in `modeSlug` (no list: every mode). */
/** Whether front matter names the modes itself (an empty list too): it then wins over a `skills-<mode>` folder. */
export function frontMatterNamesModes(content: string): boolean {
  const block = FRONT_MATTER.exec(content)?.[1] ?? '';
  return block.split(/\r?\n/).some(line => {
    const key = TOP_LEVEL_KEY.exec(line)?.[1];
    return key !== undefined && (SKILL_MODE_KEYS as readonly string[]).includes(key);
  });
}

export function isSkillAvailableInMode(modeSlugs: readonly string[] | undefined, modeSlug: string | undefined): boolean {
  if (!modeSlugs || modeSlugs.length === 0) return true;
  if (!modeSlug) return false;
  const mode = normalizeModeSlug(modeSlug);
  return modeSlugs.some(slug => normalizeModeSlug(slug) === mode);
}

/** What the agent is told when it asks for a skill the session's mode does not have. */
export function skillNotInModeReason(slug: string, modeSlug: string, modeSlugs: readonly string[]): string {
  return `The skill "${slug}" is not available in the ${modeSlug} mode: it is limited to ${modeSlugs.join(', ')}. Its mode availability can be changed in Settings → Skills.`;
}

const FRONT_MATTER = /^---[ \t]*\r?\n([\s\S]*?\r?\n)?---[ \t]*(\r?\n|$)/;
const TOP_LEVEL_KEY = /^([A-Za-z0-9_-]+)[ \t]*:/;

/**
 * The SKILL.md text with its modes set to `modeSlugs` (none: Any mode). Only the mode keys change:
 * the rest of the front matter (comments, quoting, order) and the body stay as written. The list
 * goes in as `modeSlugs`, and `modes` / `mode` are taken out. Null when the file has no front matter.
 */
export function setSkillModesInFrontMatter(content: string, modeSlugs: readonly string[] | undefined, options: { explicitAnyMode?: boolean } = {}): string | null {
  const match = FRONT_MATTER.exec(content);
  if (!match) return null;
  const newline = content.includes('\r\n') ? '\r\n' : '\n';
  const block = match[1] ?? '';
  const lines = block.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();

  // Drop every mode key with the lines that continue it (indented items or values)
  const kept: string[] = [];
  let skipping = false;
  for (const line of lines) {
    const key = TOP_LEVEL_KEY.exec(line)?.[1];
    if (key !== undefined) skipping = (SKILL_MODE_KEYS as readonly string[]).includes(key);
    else if (skipping && line.trim() !== '' && !/^[ \t-]/.test(line)) skipping = false;
    if (!skipping) kept.push(line);
  }
  const slugs = [...new Set((modeSlugs ?? []).map(slug => normalizeModeSlug(slug.trim())).filter(Boolean))];
  if (slugs.length > 0) {
    kept.push('modeSlugs:', ...slugs.map(slug => `  - ${slug}`));
  } else if (options.explicitAnyMode) {
    // A skill in a `skills-<mode>` folder (SKL-09) is Any mode only when its front matter says so
    kept.push('modeSlugs: []');
  }
  const rest = content.slice(match[0].length);
  return `---${newline}${kept.map(line => `${line}${newline}`).join('')}---${newline}${rest}`;
}
