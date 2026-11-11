import { createHash } from 'crypto';
import matter from 'gray-matter';
import { redactSecretsInText } from '../../utils/redaction.ts';
import { SKILL_NAME_MAX, SKILL_NAME_PATTERN } from '../settings-view.ts';
import { SKILL_PROPOSAL_LIMITS } from './types.ts';

/**
 * The draft SKILL.md of a suggestion (SKL-08, ported from the Coding Agent's draft.ts),
 * built and checked in code: the model gives a name, a description and a body; this file
 * writes the front matter, and refuses a draft that would not load or that holds
 * something it must not (a secret, a personal path).
 */

/** The folders a path is made relative to, or written as `~` under. */
export interface PathScrub {
  /** The session's folder: a path under it is written relative to it. */
  workspace?: string;
  /** The person's home folder: a path under it is written `~/…`. */
  home?: string;
  platform?: NodeJS.Platform;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `folder` as a pattern matching it with either separator (and any case, on Windows). */
function folderPattern(folder: string, platform: NodeJS.Platform): RegExp | undefined {
  const trimmed = folder.replace(/[\\/]+$/, '');
  if (trimmed.length < 2) return undefined;
  const parts = trimmed.split(/[\\/]+/).map(escapeRegExp);
  return new RegExp(`${parts.join('[\\\\/]')}(?=[\\\\/]|$|[\\s"'\`),;:])`, platform === 'win32' ? 'gi' : 'g');
}

/**
 * Paths under the folder made relative (`/w/src/a.js` → `src/a.js`, the folder itself
 * `.`), and under the home folder written `~/…`. The draft must not carry anyone's
 * folder; the evidence is scrubbed the same way, so the model has none to copy.
 */
export function scrubPaths(text: string, scrub: PathScrub): string {
  const platform = scrub.platform ?? process.platform;
  let result = text;
  const workspace = scrub.workspace ? folderPattern(scrub.workspace, platform) : undefined;
  if (workspace) {
    result = result.replace(new RegExp(`${workspace.source}[\\\\/]`, workspace.flags), '');
    result = result.replace(workspace, '.');
  }
  const home = scrub.home ? folderPattern(scrub.home, platform) : undefined;
  if (home) result = result.replace(home, '~');
  return result;
}

/** `/home/<user>`, `/Users/<user>`, `C:\Users\<user>`, `/root`: a folder that names a person. */
const PERSONAL_PATH =
  /(?:^|[^\w.~-])(?:\/home\/[^\s/"'`]+|\/Users\/[^\s/"'`]+|\/root(?=[/\s"'`]|$)|[A-Za-z]:[\\/]Users[\\/][^\s\\/"'`]+)/m;

/** The first personal path in `text`, or undefined. */
export function findPersonalPath(text: string): string | undefined {
  return text.match(PERSONAL_PATH)?.[0]?.trim();
}

/** Something in `text` that looks like a credential, or undefined (the redaction patterns decide). */
export function detectSecret(text: string): string | undefined {
  if (redactSecretsInText(text) === text) return undefined;
  const lines = text.split(/\r?\n/);
  const line = lines.find(l => redactSecretsInText(l) !== l) ?? '';
  return redactSecretsInText(line).trim().slice(0, 80) || 'a credential';
}

/** Numbered steps in a body: `1.` / `2)` at the start of a line. */
export function countSteps(body: string): number {
  return body.split(/\r?\n/).filter(line => /^\s*\d+[.)]\s+\S/.test(line)).length;
}

/** A description as the loader takes it: one line, at most 1,024 characters. */
export function cleanDescription(description: string): string {
  const oneLine = description.replace(/\s+/g, ' ').trim();
  const max = SKILL_PROPOSAL_LIMITS.DESCRIPTION_MAX_CHARS;
  if (oneLine.length <= max) return oneLine;
  const cut = oneLine.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${space > max / 2 ? cut.slice(0, space) : cut}…`;
}

/** Front matter and body of a SKILL.md; throws when the front matter does not parse. */
function parseFrontMatter(text: string): { data: Record<string, unknown>; content: string } {
  // gray-matter caches by input; a copy keeps one call's parse from leaking into another's
  const parsed = matter(text, {});
  return { data: { ...(parsed.data as Record<string, unknown>) }, content: parsed.content };
}

/** The body as the model wrote it, without a front matter it added anyway, ending in one newline. */
function cleanBody(body: string): string {
  let text = body.replace(/\r\n/g, '\n').trim();
  const fence = text.match(/^```(?:markdown|md)?\n([\s\S]*)\n```$/);
  if (fence) text = fence[1]!.trim();
  if (text.startsWith('---\n')) {
    try {
      text = parseFrontMatter(`${text}\n`).content.trim();
    } catch {
      // Not front matter after all: kept as written.
    }
  }
  return `${text}\n`;
}

/** A new skill's SKILL.md: `name`, a double-quoted `description`, then the body. */
export function composeNewDraft(name: string, description: string, body: string): string {
  return `---\nname: ${name}\ndescription: ${JSON.stringify(cleanDescription(description))}\n---\n\n${cleanBody(body)}`;
}

const FRONT_MATTER_BLOCK = /^(\uFEFF?---\r?\n[\s\S]*?\r?\n---)[ \t]*(?:\r?\n|$)/;

/**
 * An update of a skill's SKILL.md: its front matter kept as it is (every key, as
 * written), the description changed only when the update changes it, and the body replaced.
 */
export function composeUpdatedDraft(current: string, description: string | undefined, body: string): string {
  const block = current.match(FRONT_MATTER_BLOCK)?.[1];
  const parsed = parseFrontMatter(current);
  const currentDescription = typeof parsed.data.description === 'string' ? parsed.data.description.trim() : '';
  const nextDescription = description ? cleanDescription(description) : currentDescription;
  const nextBody = cleanBody(body);
  if (block && nextDescription === currentDescription) return `${block}\n\n${nextBody}`;
  return matter.stringify(`\n${nextBody}`, { ...parsed.data, description: nextDescription });
}

/** Whether `name` is a skill name /create-skill accepts. */
export function isValidSkillName(name: string): boolean {
  return name.length > 0 && name.length <= SKILL_NAME_MAX && SKILL_NAME_PATTERN.test(name);
}

/** Why a draft must not be offered, or undefined when it loads and holds nothing it must not. */
export function draftProblem(draft: string, name: string, options: { minSteps?: number; checkName?: boolean } = {}): string | undefined {
  if (options.checkName !== false && !isValidSkillName(name)) return `the name '${name}' is not a valid skill name`;
  let parsed: ReturnType<typeof parseFrontMatter>;
  try {
    parsed = parseFrontMatter(draft);
  } catch (error) {
    return `its front matter does not parse (${error instanceof Error ? error.message : String(error)})`;
  }
  if (parsed.data.name !== name) return `its front matter names '${String(parsed.data.name)}', not '${name}'`;
  const description = typeof parsed.data.description === 'string' ? parsed.data.description.trim() : '';
  if (description.length < 1 || description.length > SKILL_PROPOSAL_LIMITS.DESCRIPTION_MAX_CHARS) {
    return 'its description is empty or longer than 1,024 characters';
  }
  if (!parsed.content.trim()) return 'it has no steps';
  if (options.minSteps !== undefined && countSteps(parsed.content) < options.minSteps) {
    return `it has fewer than ${options.minSteps} numbered steps`;
  }
  // Detected, never rewritten: a draft with a credential masked out of it is still a
  // draft that was built around one.
  const secret = detectSecret(draft);
  if (secret) return `it held a secret (${secret})`;
  const personal = findPersonalPath(draft);
  if (personal) return `it named a personal folder (${personal})`;
  return undefined;
}

/** The description written in a draft, for the card. */
export function draftDescription(draft: string): string {
  try {
    const description = parseFrontMatter(draft).data.description;
    return typeof description === 'string' ? description.trim() : '';
  } catch {
    return '';
  }
}

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
