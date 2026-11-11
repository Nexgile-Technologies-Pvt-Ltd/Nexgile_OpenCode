/**
 * Skills that apply only to some files (SKL-06, the Coding Agent's SK-3 and SK-4):
 *
 *   - a skill with `paths` in its front matter (one glob or a list), relative to the folder;
 *   - a subfolder's skill (`apps/web/.nexgile/skills/…`), on any file under its subfolder, or,
 *     with `paths`, on a file they match relative to that subfolder.
 *
 * Such a skill is left out of the agent's skill list, so it costs nothing until it matters,
 * and is offered the first time the agent works on a matching file: a file mentioned or
 * attached in a message, or one a tool call reads or edits. It is never kept from running:
 * a mention or `/name` loads it whenever asked.
 *
 * Pure: safe to import from the renderer.
 */

import { matchesAnyGlob, normalizeGlobPath } from '../utils/glob-match.ts';
import type { SkillMetadata, SkillNestedOrigin } from './types.ts';

/** What a skill's `paths` holds: the globs, or why the value cannot be used (then it is ignored). */
export interface SkillPathsRead {
  paths?: string[];
  problem?: 'empty' | 'notGlobs' | 'unusable';
  /** The glob that cannot be used (`unusable`). */
  glob?: string;
}

/** A glob that can match a file of the folder: relative, never climbing out with `..`. */
function isUsableGlob(glob: string): boolean {
  const normalized = normalizeGlobPath(glob);
  if (/^[A-Za-z]:/.test(normalized) || normalized.startsWith('/') || normalized.startsWith('~')) return false;
  return !normalized.split('/').includes('..');
}

/**
 * Reads `paths` from a skill's front matter. Never throws. An empty list, a value that is
 * neither a string nor a list of strings, and a glob that can never match a file of the folder
 * make the whole value unusable: the skill then loads as if it had no `paths`.
 */
export function readSkillPaths(value: unknown): SkillPathsRead {
  if (value === undefined) return {};
  let globs: string[];
  if (typeof value === 'string') globs = [value];
  else if (Array.isArray(value) && value.every(entry => typeof entry === 'string')) globs = value as string[];
  else if (value === null) return { problem: 'empty' };
  else return { problem: 'notGlobs' };
  globs = [...new Set(globs.map(glob => glob.trim()).filter(Boolean))];
  if (globs.length === 0) return { problem: 'empty' };
  const bad = globs.find(glob => !isUsableGlob(glob));
  if (bad !== undefined) return { problem: 'unusable', glob: bad };
  return { paths: globs };
}

/** Whether a skill waits for a file to be offered: one with `paths`, or a subfolder's. */
export function offeredByFile(skill: { metadata: Pick<SkillMetadata, 'paths'>; nested?: SkillNestedOrigin }): boolean {
  return (skill.metadata.paths?.length ?? 0) > 0 || Boolean(skill.nested);
}

/** A path relative to `root` (forward slashes), or null when it is not inside it. */
export function relativeInside(root: string, file: string): string | null {
  const base = normalizeGlobPath(root).replace(/\/+$/, '');
  const path = normalizeGlobPath(file);
  const caseless = /^[A-Za-z]:/.test(base);
  const a = caseless ? base.toLowerCase() : base;
  const b = caseless ? path.toLowerCase() : path;
  if (!b.startsWith(`${a}/`)) return null;
  return path.slice(base.length + 1);
}

/**
 * The files among `files` (absolute) a file-offered skill applies to, with the folder the
 * agent works in as `folder`. Empty for a skill that is not offered by file.
 */
export function filesSkillAppliesTo(
  skill: { metadata: Pick<SkillMetadata, 'paths'>; nested?: SkillNestedOrigin },
  files: readonly string[],
  folder: string | undefined,
): string[] {
  if (!folder || !offeredByFile(skill)) return [];
  const paths = skill.metadata.paths ?? [];
  const base = skill.nested ? `${normalizeGlobPath(folder).replace(/\/+$/, '')}/${skill.nested.folder}` : folder;
  return files.filter(file => {
    const relative = relativeInside(base, file);
    if (relative === null || relative === '') return false;
    return paths.length === 0 || matchesAnyGlob(relative, paths);
  });
}
