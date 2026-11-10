/**
 * Checks on a marketplace skill folder before anything is written (SKL-02/03). Node-only.
 *
 * Ported from the Coding Agent's `services/skills/marketplace/validate.ts` (f23a485):
 * decided from the GitHub listing and the SKILL.md text alone, so a folder that fails
 * here is never partially written, and a skill that installs is a skill that loads.
 */

import { posix, isAbsolute, resolve, relative, sep } from 'path';
import matter from 'gray-matter';
import { SKILL_DESCRIPTION_MAX, SKILL_NAME_MAX, SKILL_NAME_PATTERN } from '../settings-view.ts';
import type { GitHubFolderFile } from './github.ts';
import type { SkillsMarketplaceError } from './types.ts';

/** Most files a marketplace skill may contain */
export const MAX_FILES = 300;
/** Largest total size of a marketplace skill */
export const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
/** Largest single file inside a marketplace skill */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/**
 * Provenance marker written into every marketplace-installed skill folder (SKL-03).
 * A remote folder that ships its own is refused.
 */
export const MARKER_FILE = '.nexgile-skill.json';

/** Extensions treated as executable code for "Includes scripts" */
export const SCRIPT_EXTENSIONS: ReadonlySet<string> = new Set([
  '.sh', '.bash', '.zsh', '.ps1', '.bat', '.cmd', '.py', '.js', '.mjs', '.cjs', '.ts', '.rb', '.pl', '.exe', '.dll', '.so', '.dylib',
]);

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const INVALID_SEGMENT_CHARS = /[<>:"|?*]/;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export type ValidationFailure = { ok: false; error: SkillsMarketplaceError };

function invalid(message: string, details?: Record<string, string>): ValidationFailure {
  return { ok: false, error: details ? { code: 'validation', message, details } : { code: 'validation', message } };
}

/**
 * Why a relative path from a remote listing cannot be written, or undefined when it is safe.
 * Anything that could resolve outside the skill folder, or that Windows would rewrite into
 * another name, is refused rather than normalised.
 */
export function unsafePathReason(relPath: string): string | undefined {
  if (typeof relPath !== 'string' || relPath.length === 0) return 'empty path';
  if (relPath.includes('\0')) return 'contains a NUL character';
  if (hasControlChar(relPath)) return 'contains a control character';
  if (relPath.includes('\\')) return 'contains a backslash';
  if (relPath.startsWith('/') || isAbsolute(relPath) || posix.isAbsolute(relPath)) return 'is absolute';
  if (/^[a-zA-Z]:/.test(relPath)) return 'starts with a drive letter';
  for (const segment of relPath.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') return "contains an empty, '.' or '..' segment";
    if (INVALID_SEGMENT_CHARS.test(segment)) return 'contains characters that are not allowed in file names';
    if (/[. ]$/.test(segment)) return "has a segment ending in '.' or a space";
    if (WINDOWS_RESERVED.test(segment)) return 'uses a reserved device name';
  }
  return undefined;
}

/** True for files that are executable code rather than instructions or data */
export function isScriptPath(relPath: string): boolean {
  if (relPath === 'scripts' || relPath.startsWith('scripts/')) return true;
  return SCRIPT_EXTENSIONS.has(posix.extname(relPath).toLowerCase());
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  return `${bytes} bytes`;
}

/** Check a remote folder listing against the Agent Skills layout and the limits */
export function validateFolderListing(
  files: GitHubFolderFile[],
): { ok: true; totalBytes: number; hasScripts: boolean } | ValidationFailure {
  if (!Array.isArray(files) || files.length === 0) return invalid('The skill folder is empty.');
  if (files.length > MAX_FILES) {
    return invalid(`The skill folder has ${files.length} files; the limit is ${MAX_FILES}.`, { files: String(files.length), limit: String(MAX_FILES) });
  }
  let totalBytes = 0;
  let hasScripts = false;
  let hasSkillMd = false;
  const seen = new Set<string>();
  for (const file of files) {
    if (file.type !== 'file') return invalid(`"${file.path}" is a ${file.type}; skills may only contain regular files.`, { file: String(file.path) });
    const reason = unsafePathReason(file.path);
    if (reason) return invalid(`The skill contains an unsafe file path (${reason}).`, { file: String(file.path) });
    if (posix.basename(file.path).toLowerCase() === MARKER_FILE) {
      return invalid(`The skill contains a file named "${MARKER_FILE}", which is reserved.`, { file: file.path });
    }
    // Case-insensitive volumes would put two such entries on the same file
    const key = file.path.toLowerCase();
    if (seen.has(key)) return invalid(`The skill contains two files that differ only in letter case ("${file.path}").`, { file: file.path });
    seen.add(key);
    if (!Number.isFinite(file.size) || file.size < 0) return invalid(`"${file.path}" has an invalid size.`, { file: file.path });
    if (file.size > MAX_FILE_BYTES) return invalid(`"${file.path}" is larger than the ${formatBytes(MAX_FILE_BYTES)} per-file limit.`, { file: file.path });
    totalBytes += file.size;
    if (file.path === 'SKILL.md') hasSkillMd = true;
    if (isScriptPath(file.path)) hasScripts = true;
  }
  if (totalBytes > MAX_TOTAL_BYTES) {
    return invalid(`The skill is ${formatBytes(totalBytes)}; the limit is ${formatBytes(MAX_TOTAL_BYTES)}.`, { totalBytes: String(totalBytes) });
  }
  if (!hasSkillMd) return invalid('The folder has no SKILL.md at its root, so it is not a skill.');
  return { ok: true, totalBytes, hasScripts };
}

/** Lenient SKILL.md front matter read: never throws */
export function parseSkillMd(text: string): { valid: boolean; name?: string; description?: string; license?: string; metadata?: Record<string, string> } {
  if (typeof text !== 'string' || !/^﻿?---[ \t]*\r?\n/.test(text)) return { valid: false };
  let data: unknown;
  try {
    // With options, gray-matter skips its content-keyed cache (whose objects are shared)
    data = matter(text, {}).data;
  } catch {
    return { valid: false };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { valid: false };
  const d = data as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const metadata = d.metadata && typeof d.metadata === 'object' && !Array.isArray(d.metadata)
    ? Object.fromEntries(Object.entries(d.metadata as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
    : undefined;
  return {
    valid: true,
    ...(str(d.name) ? { name: str(d.name) } : {}),
    ...(str(d.description) ? { description: str(d.description) } : {}),
    ...(str(d.license) ? { license: str(d.license) } : {}),
    ...(metadata ? { metadata } : {}),
  };
}

/** Check SKILL.md with the rules the skill loader and Settings → Skills apply */
export function validateSkillMdContent(text: string): { ok: true; name: string; description: string; license?: string } | ValidationFailure {
  if (typeof text !== 'string' || text.trim() === '') return invalid('SKILL.md is empty.');
  const parsed = parseSkillMd(text);
  if (!parsed.valid) return invalid('SKILL.md frontmatter could not be parsed.');
  const name = parsed.name;
  if (!name) return invalid('SKILL.md does not declare a name.');
  if (name.length > SKILL_NAME_MAX || !SKILL_NAME_PATTERN.test(name)) {
    return invalid(`"${name}" is not a valid skill name (1-64 lowercase letters, numbers and single hyphens).`, { name });
  }
  const description = parsed.description ?? '';
  if (description.length < 1 || description.length > SKILL_DESCRIPTION_MAX) {
    return invalid(`SKILL.md description must be 1-${SKILL_DESCRIPTION_MAX} characters (got ${description.length}).`);
  }
  return parsed.license ? { ok: true, name, description, license: parsed.license } : { ok: true, name, description };
}

/** Join a listing path onto a root, refusing any result outside that root (last line of defence) */
export function safeJoin(root: string, rel: string): string {
  const reason = unsafePathReason(rel);
  if (reason) throw new Error(`Refusing unsafe path "${rel}": ${reason}.`);
  const resolvedRoot = resolve(root);
  const target = resolve(resolvedRoot, ...rel.split('/'));
  const rel2 = relative(resolvedRoot, target);
  if (rel2 === '' || rel2 === '..' || rel2.startsWith(`..${sep}`) || isAbsolute(rel2)) {
    throw new Error(`Refusing path "${rel}": it resolves outside the skill folder.`);
  }
  return target;
}
