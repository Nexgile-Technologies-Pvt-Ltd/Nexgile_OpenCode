/**
 * Steering inclusion: decide which steering files (and AGENTS.md files) go
 * into a turn's context, and render them as prompt text.
 *
 * Shared by every agent backend (BaseAgent.chat() calls buildSteeringContext
 * once per user message), so edits to a steering file apply on the next message.
 *
 * - always:    every turn
 * - fileMatch: when a file involved in the turn matches `fileMatchPattern`
 *              (files mentioned with `[file:path]`, attached files, and files the
 *              agent read or edited earlier in the session), relative to the project root
 * - manual:    when the message references it as `#name` or `[steering:name]`
 * - auto:      when the message matches its description (keyword overlap, see
 *              scoreAutoMatch); otherwise listed so the model can load it
 *
 * `#steering` (or `[steering:*]`) lists every steering file with its path.
 * The global `~/.nexgile-opencode/AGENTS.md` and the project root's AGENTS.md are always
 * included; an AGENTS.md in a subfolder is included when a file below that
 * subfolder is involved. A chat of the Claude program also gets what a repository
 * wrote for that program (`claudeMd`, claude-md.ts).
 *
 * `#[[file:path]]` and `#[[folder:path]]` inside a steering file are replaced by
 * the referenced content (file-references.ts) when the file is added, so the
 * agent always gets the current text of the referenced files.
 *
 * A file whose rendered text was already sent earlier in the conversation is
 * not sent again (the caller keeps the `shown` map and clears it on compaction).
 */

import { existsSync, readdirSync, statSync } from '../utils/guarded-fs.ts';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'path';
import { matchesAnyGlob, normalizeGlobPath } from '../utils/glob-match.ts';
import { placeOutsideProject } from '../config/project-boundary.ts';
import { readInside } from '../utils/read-inside.ts';
import { findClaudeInstructions } from './claude-md.ts';
import { expandSteeringReferences, type SteeringReference } from './file-references.ts';
import { getGlobalAgentsMdPath, loadEffectiveSteeringFiles } from './storage.ts';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import type { SteeringFile, SteeringIncludeReason, SteeringScope } from './types.ts';
import { readProjectText } from '../agent/core/project-files.ts';

/** Total characters of steering text added to one turn. */
export const STEERING_TURN_MAX_CHARS = 32_000;
/** Characters of one steering file's body added to a turn (longer bodies are cut, with a pointer to the file). */
export const STEERING_FILE_MAX_CHARS = 16_000;
/** Characters of `#[[file:]]` / `#[[folder:]]` content added to one turn, on top of STEERING_TURN_MAX_CHARS. */
export const STEERING_REFERENCES_TURN_MAX_CHARS = 100_000;
/** Characters of one CLAUDE.md, rule or file it names, and of all of them in one turn, beside STEERING_TURN_MAX_CHARS: the Claude program knew no limit, and warned from here on. */
export const CLAUDE_MD_FILE_MAX_CHARS = 40_000;
export const CLAUDE_MD_TURN_MAX_CHARS = 120_000;
/** AGENTS.md files read for a turn are capped like the system prompt's context files. */
const AGENTS_MD_MAX_BYTES = 64 * 1024;
/** Nested AGENTS.md files included per turn. */
const MAX_NESTED_AGENTS_MD = 8;

/** The sentence and the signs around the files of one message. */
const AROUND_BLOCKS_CHARS = 500;
/** Key of the steering listing in the `shown` map. */
const LISTING_KEY = '\u0000steering-listing';

// ============================================================
// References: #name, [steering:name], #steering
// ============================================================

/** Mention token for a steering file (`[steering:name]`; `[steering:*]` lists all). */
export const STEERING_MENTION_RE = /\[steering:([^\]\s]+)\]/g;

export interface SteeringReferences {
  /** Referenced steering names, as written (lower-cased). */
  names: string[];
  /** `#steering` / `[steering:*]`: list all steering files. */
  listAll: boolean;
}

/**
 * Find the steering files a message references: `[steering:name]` tokens and
 * raw `#name` words (only names that exist count, so `#123` or a `#heading`
 * stays plain text). `#steering` and `[steering:*]` request the listing.
 */
export function parseSteeringReferences(message: string, availableNames: readonly string[]): SteeringReferences {
  const available = new Map(availableNames.map(n => [n.toLowerCase(), n]));
  const names: string[] = [];
  let listAll = false;
  const add = (raw: string) => {
    const key = raw.toLowerCase();
    if (available.has(key)) {
      if (!names.includes(key)) names.push(key);
    }
    if (key === 'steering' || key === '*') listAll = true;
  };
  for (const m of message.matchAll(STEERING_MENTION_RE)) add(m[1]!);
  // `#name`: at the start or after whitespace/opening punctuation, so URLs (`a.com/#x`) and `C#` are not references
  for (const m of message.matchAll(/(^|[\s([{"'`,;])#([A-Za-z0-9][A-Za-z0-9_.-]*)/g)) {
    add(m[2]!.replace(/[.]+$/, ''));
  }
  return { names, listAll };
}

/** Make `[steering:name]` tokens readable for the model: `#name` (and `[steering:*]` → `#steering`). */
export function resolveSteeringMentions(message: string): string {
  return message.replace(STEERING_MENTION_RE, (_m, name: string) => (name === '*' ? '#steering' : `#${name}`));
}

// ============================================================
// auto: description keyword matching
// ============================================================

/** Words that say nothing about a topic. */
const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'these', 'those', 'from', 'into', 'onto', 'when', 'what', 'which',
  'where', 'while', 'who', 'whom', 'why', 'how', 'are', 'was', 'were', 'been', 'being', 'have', 'has', 'had',
  'does', 'did', 'doing', 'not', 'but', 'any', 'all', 'can', 'could', 'should', 'would', 'will', 'shall', 'may',
  'might', 'must', 'our', 'ours', 'your', 'yours', 'their', 'theirs', 'its', 'his', 'her', 'she', 'him', 'they',
  'them', 'you', 'there', 'here', 'then', 'than', 'also', 'just', 'only', 'some', 'such', 'each', 'every', 'other',
  'about', 'over', 'under', 'after', 'before', 'between', 'through', 'during', 'without', 'within', 'via', 'per',
  'use', 'used', 'uses', 'using', 'make', 'made', 'need', 'needs', 'want', 'like', 'please', 'help', 'get', 'set',
  'new', 'add', 'file', 'files', 'code', 'project', 'thing', 'things', 'work', 'way', 'one', 'two', 'more', 'most',
  'very', 'much', 'many', 'guide', 'guidelines', 'rule', 'rules', 'convention', 'conventions', 'steering',
]);

/** Light, deterministic stemming so "tests", "testing" and "tested" meet "test". */
export function stemWord(word: string): string {
  let w = word.toLowerCase().replace(/'s$/, '');
  if (w.length > 5 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && /(ss|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  return w;
}

/** Topic keywords of a text: lower-cased, stemmed, without stopwords and words under 3 letters. */
export function extractKeywords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z0-9][a-z0-9+#]*/g) ?? [];
  const out = new Set<string>();
  for (const word of words) {
    if (word.length < 3 || STOPWORDS.has(word) || /^\d+$/.test(word)) continue;
    const stem = stemWord(word);
    if (stem.length < 3 || STOPWORDS.has(stem)) continue;
    out.add(stem);
  }
  return out;
}

/** Overlap needed to include an auto file: 2 keywords, or every keyword when the description has fewer. */
export const AUTO_MATCH_MIN_OVERLAP = 2;

export interface AutoMatchScore {
  /** Description (and name) keywords found in the message. */
  matched: string[];
  /** Keywords the description has. */
  total: number;
  /** True when the overlap reaches the threshold. */
  included: boolean;
}

/**
 * Score a message against an auto steering file's description (plus its name's
 * words): the number of distinct keywords they share. The file is included
 * when that reaches min(AUTO_MATCH_MIN_OVERLAP, number of description keywords).
 */
export function scoreAutoMatch(description: string, name: string, message: string): AutoMatchScore {
  const keywords = extractKeywords(`${description} ${name.replace(/[-_.]+/g, ' ')}`);
  const messageKeywords = extractKeywords(message);
  const matched = [...keywords].filter(k => messageKeywords.has(k));
  const threshold = Math.min(AUTO_MATCH_MIN_OVERLAP, keywords.size);
  return { matched, total: keywords.size, included: threshold > 0 && matched.length >= threshold };
}

// ============================================================
// fileMatch
// ============================================================

/** A path relative to the project root (forward slashes), or null when it is outside it. */
export function toProjectRelativePath(projectRoot: string, path: string): string | null {
  const abs = isAbsolute(path) ? resolve(path) : resolve(projectRoot, path);
  const rel = relative(resolve(projectRoot), abs);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  return normalizeGlobPath(rel.split(sep).join('/'));
}

/** Project-relative involved files a fileMatch steering file matches. */
export function matchFileMatchPatterns(patterns: readonly string[] | undefined, relativeFiles: readonly string[]): string[] {
  if (!patterns?.length) return [];
  return relativeFiles.filter(f => matchesAnyGlob(f, patterns));
}

/**
 * Absolute file paths a message mentions with `[file:path]` (relative paths
 * resolve against `baseDir`, `~` against the home folder).
 */
export function extractMentionedFilePaths(message: string, baseDir: string, homeDir?: string): string[] {
  const out: string[] = [];
  for (const m of message.matchAll(/\[file:([^\]]+)\]/g)) {
    const raw = m[1]!.trim();
    if (!raw) continue;
    let abs: string;
    if (raw.startsWith('~') && homeDir) abs = join(homeDir, raw.slice(1));
    else abs = isAbsolute(raw) ? raw : resolve(baseDir, raw);
    if (!out.includes(abs)) out.push(abs);
  }
  return out;
}

/** Keys of tool inputs that name a file. */
const TOOL_PATH_KEYS = ['file_path', 'filePath', 'path', 'notebook_path', 'target_file', 'filename'];

/**
 * File paths a tool call reads or edits (Read/Edit/Write and Pi's read/edit/write,
 * MultiEdit, NotebookEdit…), from its input. Relative paths resolve against `baseDir`.
 */
export function extractToolInputFilePaths(input: unknown, baseDir: string): string[] {
  if (!input || typeof input !== 'object') return [];
  const record = input as Record<string, unknown>;
  const out: string[] = [];
  const push = (value: unknown) => {
    if (typeof value !== 'string') return;
    const v = value.trim();
    if (!v || v.length > 4096 || /[\n\r\0]/.test(v) || /^[a-z]+:\/\//i.test(v)) return;
    const abs = isAbsolute(v) ? v : resolve(baseDir, v);
    if (!out.includes(abs)) out.push(abs);
  };
  for (const key of TOOL_PATH_KEYS) push(record[key]);
  if (Array.isArray(record.paths)) record.paths.forEach(push);
  if (Array.isArray(record.edits)) {
    for (const edit of record.edits) {
      if (edit && typeof edit === 'object') push((edit as Record<string, unknown>).file_path ?? (edit as Record<string, unknown>).path);
    }
  }
  return out;
}

// ============================================================
// AGENTS.md
// ============================================================

/** AGENTS.md in a folder, matched case-insensitively. */
export function findAgentsMdIn(dir: string): string | null {
  try {
    const hit = readdirSync(dir).find(n => n.toLowerCase() === 'agents.md');
    if (!hit) return null;
    const full = join(dir, hit);
    return statSync(full).isFile() ? full : null;
  } catch {
    return null;
  }
}

/**
 * AGENTS.md files in the subfolders between the project root (excluded) and
 * each involved path, nearest last (so the closest folder's rules come after
 * broader ones).
 */
export function findNestedAgentsMdFiles(projectRoot: string, involvedFiles: readonly string[]): Array<{ path: string; files: string[] }> {
  const root = resolve(projectRoot);
  const found = new Map<string, string[]>();
  for (const file of involvedFiles) {
    const abs = resolve(file);
    if (!abs.startsWith(root + sep)) continue;
    const chain: string[] = [];
    let dir = dirname(abs);
    while (dir.startsWith(root + sep)) {
      chain.unshift(dir);
      dir = dirname(dir);
    }
    for (const d of chain) {
      const agentsMd = findAgentsMdIn(d);
      if (!agentsMd) continue;
      const rel = toProjectRelativePath(root, abs);
      const list = found.get(agentsMd) ?? [];
      if (rel && !list.includes(rel)) list.push(rel);
      found.set(agentsMd, list);
    }
  }
  return [...found.entries()]
    .sort((a, b) => a[0].split(sep).length - b[0].split(sep).length || a[0].localeCompare(b[0]))
    .slice(0, MAX_NESTED_AGENTS_MD)
    .map(([path, files]) => ({ path, files }));
}

function readTextFile(path: string, maxBytes: number): string | null {
  try {
    if (!existsSync(path)) return null;
    const text = readProjectText(path);
    return text.length > maxBytes ? text.slice(0, maxBytes) : text;
  } catch {
    return null;
  }
}

// ============================================================
// Rendering
// ============================================================

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\r\n]+/g, ' ');
}

/** What a steering block shows: a steering file or an AGENTS.md treated like one. */
export interface SteeringPromptSource {
  name: string;
  scope: SteeringScope;
  inclusion: string;
  path: string;
  body: string;
  description?: string;
}

export interface SteeringReferenceOptions {
  /** Paths in `#[[file:…]]` / `#[[folder:…]]` are relative to this folder. */
  projectRoot: string;
  /** The agent ignore files: matching files and folders are not included (project-relative path). */
  isIgnored?: (relativePath: string) => boolean;
  /** Characters the referenced content may add. */
  maxChars?: number;
}

export interface RenderedSteeringFile {
  text: string;
  /** The `#[[file:]]` / `#[[folder:]]` references the body has (empty when not expanded). */
  references: SteeringReference[];
  /** Characters of referenced content in `text`. */
  referencedChars: number;
}

/**
 * Turn a steering file into prompt text: its body (raw Markdown) wrapped in a
 * `<steering>` block with name, scope, inclusion mode and path. Bodies longer
 * than `maxChars` are cut with a pointer to the file. With `references`, each
 * `#[[file:path]]` / `#[[folder:path]]` in the body is replaced by the
 * referenced content (within `references.maxChars`).
 *
 * This is the one place a steering file becomes prompt text.
 */
export function renderSteeringFileForPrompt(
  file: SteeringPromptSource,
  options: { reason?: SteeringIncludeReason; maxChars?: number; references?: SteeringReferenceOptions } = {},
): RenderedSteeringFile {
  const maxChars = options.maxChars ?? STEERING_FILE_MAX_CHARS;
  let body = file.body.replace(/^\s*\n/, '').replace(/\s+$/, '');
  if (body.length > maxChars) {
    body = `${body.slice(0, maxChars)}\n\n[… truncated: read the full file at ${file.path}]`;
  }
  let references: SteeringReference[] = [];
  let referencedChars = 0;
  if (options.references) {
    const room = options.references.maxChars ?? STEERING_REFERENCES_TURN_MAX_CHARS;
    const expanded = expandSteeringReferences(body, {
      projectRoot: options.references.projectRoot,
      ...(options.references.isIgnored ? { isIgnored: options.references.isIgnored } : {}),
      // The workspace's files come with the repository; the person's own and the team's do not
      anywhere: file.scope !== 'workspace',
      limits: { maxTotalBytes: Math.max(0, room) },
    });
    body = expanded.content;
    references = expanded.references;
    referencedChars = expanded.referencedChars;
  }
  // Keep the block well-formed even if the body (or a referenced file) quotes a closing tag
  body = body.replace(/<\/steering>/gi, '<\\/steering>');
  const attrs = [
    `name="${escapeAttr(file.name)}"`,
    `scope="${file.scope}"`,
    `inclusion="${escapeAttr(file.inclusion)}"`,
    `path="${escapeAttr(file.path)}"`,
  ];
  const reason = options.reason;
  if (reason?.kind === 'fileMatch' || (reason?.kind === 'agents-md' && reason.files?.length)) {
    attrs.push(`matched="${escapeAttr(reason.files!.slice(0, 5).join(', '))}"`);
  }
  if (reason?.kind === 'auto') attrs.push('matched="description"');
  return { text: `<steering ${attrs.join(' ')}>\n${body}\n</steering>`, references, referencedChars };
}

/** `renderSteeringFileForPrompt`, text only. */
export function formatSteeringFileForPrompt(
  file: SteeringPromptSource,
  options: { reason?: SteeringIncludeReason; maxChars?: number; references?: SteeringReferenceOptions } = {},
): string {
  return renderSteeringFileForPrompt(file, options).text;
}

/** One line of the steering listing. */
function formatListingLine(file: SteeringFile): string {
  const details: string[] = [file.inclusion, file.scope];
  if (file.inclusion === 'fileMatch' && file.fileMatchPattern?.length) details.push(`files: ${file.fileMatchPattern.join(', ')}`);
  const description = file.description ? `: ${file.description.replace(/\s+/g, ' ')}` : '';
  return `- #${file.name} (${details.join(', ')})${description} — ${file.path}`;
}

// ============================================================
// Turn context
// ============================================================

export interface SteeringTurnInput {
  /** Project root (`resolveNexgileProjectRoot`). */
  projectRoot: string;
  /** The user's message as typed (with mention tokens). */
  message: string;
  /** Absolute paths of files involved in the turn: mentioned, attached, or read/edited earlier in the session. */
  involvedFiles?: readonly string[];
  /**
   * Rendered blocks already in the conversation (key → content hash). Read to
   * skip unchanged files and updated with what this turn sends. Omit to send everything.
   */
  shown?: Map<string, string>;
  /** The agent ignore files (project-relative path): `#[[file:]]` / `#[[folder:]]` content they match is left out. */
  isIgnored?: (relativePath: string) => boolean;
  /**
   * Whether the project folder is trusted (issue #15). Default: `isFolderTrusted(projectRoot)`.
   * An untrusted folder contributes no workspace steering and no AGENTS.md.
   */
  projectTrusted?: boolean;
  /** Give what the repository wrote for the Claude program too: it does not read that itself (agent/claude-agent/own-files.ts). */
  claudeMd?: boolean;
  /** Overrides for tests. */
  globalDir?: string;
  globalAgentsMdPath?: string;
  maxChars?: number;
  /** All of it has at most this many characters: referenced files, what is for the Claude program and the lists count too. */
  atMost?: number;
}

export interface SteeringIncluded {
  name: string;
  path: string;
  scope: SteeringScope;
  inclusion: string;
  reason: SteeringIncludeReason;
  /** False when the same content was already sent earlier in the conversation. */
  sent: boolean;
  /** `#[[file:]]` / `#[[folder:]]` references expanded into the block. */
  references?: SteeringReference[];
}

export interface SteeringTurnResult {
  /** Prompt text for this turn, or null when there is nothing new to add. */
  text: string | null;
  /** Everything that applies to the turn (sent now or earlier). */
  included: SteeringIncluded[];
  /** Files left out because the turn's size budget was used up. */
  omitted: string[];
}

/** FNV-1a hash (content fingerprint for the `shown` map). */
function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16)}:${text.length}`;
}

/**
 * Build the steering context for one turn (see the module comment for the rules).
 */
export function buildSteeringContext(input: SteeringTurnInput): SteeringTurnResult {
  const projectRoot = resolve(input.projectRoot);
  const projectTrusted = input.projectTrusted ?? isFolderTrusted(projectRoot);
  const files = loadEffectiveSteeringFiles({ projectRoot, globalDir: input.globalDir, projectTrusted });
  const refs = parseSteeringReferences(input.message, files.map(f => f.name));
  const involvedRelative = Array.from(new Set(
    (input.involvedFiles ?? []).map(f => toProjectRelativePath(projectRoot, f)).filter((f): f is string => !!f),
  ));

  const candidates: Array<{ source: SteeringPromptSource; reason: SteeringIncludeReason; claudeMd?: boolean }> = [];
  const isOutside = placeOutsideProject(projectRoot);

  // AGENTS.md: global, project root, then subfolders of involved files
  const globalAgentsMd = input.globalAgentsMdPath ?? getGlobalAgentsMdPath();
  const globalAgentsText = readTextFile(globalAgentsMd, AGENTS_MD_MAX_BYTES);
  if (globalAgentsText?.trim()) {
    candidates.push({ source: { name: 'AGENTS.md', scope: 'global', inclusion: 'always', path: globalAgentsMd, body: globalAgentsText }, reason: { kind: 'agents-md' } });
  }
  // What the repository wrote for the Claude program. Often one of the two files is a link to the other, names it or says the same
  const claudeTexts = new Set<string>();
  for (const { name, path, body, reason } of input.claudeMd && projectTrusted ? findClaudeInstructions({ projectRoot, involvedFiles: input.involvedFiles, isIgnored: input.isIgnored }) : []) {
    if (claudeTexts.has(body.trim())) continue;
    claudeTexts.add(body.trim());
    candidates.push({ source: { name, scope: 'workspace', inclusion: reason.files ? 'fileMatch' : 'always', path, body }, reason, claudeMd: true });
  }
  const rootAgentsMd = projectTrusted ? findAgentsMdIn(projectRoot) : null;
  if (rootAgentsMd && resolve(rootAgentsMd) !== resolve(globalAgentsMd)) {
    const text = readInside(rootAgentsMd, isOutside, AGENTS_MD_MAX_BYTES);
    if (text?.trim() && !claudeTexts.has(text.trim())) {
      candidates.push({ source: { name: 'AGENTS.md', scope: 'workspace', inclusion: 'always', path: rootAgentsMd, body: text }, reason: { kind: 'agents-md' } });
    }
  }
  for (const nested of projectTrusted ? findNestedAgentsMdFiles(projectRoot, input.involvedFiles ?? []) : []) {
    const text = readInside(nested.path, isOutside, AGENTS_MD_MAX_BYTES);
    if (!text?.trim() || claudeTexts.has(text.trim())) continue;
    const rel = toProjectRelativePath(projectRoot, nested.path) ?? nested.path;
    candidates.push({
      source: { name: rel, scope: 'workspace', inclusion: 'fileMatch', path: nested.path, body: text },
      reason: { kind: 'agents-md', files: nested.files },
    });
  }

  // Steering files, by inclusion mode
  const order: Record<string, number> = { always: 0, fileMatch: 1, auto: 2, manual: 3 };
  const selected: Array<{ file: SteeringFile; reason: SteeringIncludeReason }> = [];
  for (const file of files) {
    const referenced = refs.names.includes(file.name.toLowerCase());
    if (file.inclusion === 'always') {
      selected.push({ file, reason: { kind: 'always' } });
    } else if (referenced) {
      selected.push({ file, reason: { kind: 'manual' } });
    } else if (file.inclusion === 'fileMatch') {
      const matched = matchFileMatchPatterns(file.fileMatchPattern, involvedRelative);
      if (matched.length > 0) selected.push({ file, reason: { kind: 'fileMatch', files: matched } });
    } else if (file.inclusion === 'auto' && file.description) {
      const score = scoreAutoMatch(file.description, file.name, input.message);
      if (score.included) selected.push({ file, reason: { kind: 'auto', score: score.matched.length } });
    }
  }
  selected.sort((a, b) => (order[a.file.inclusion] ?? 9) - (order[b.file.inclusion] ?? 9) || a.file.name.localeCompare(b.file.name));
  for (const { file, reason } of selected) {
    candidates.push({
      source: { name: file.name, scope: file.scope, inclusion: file.inclusion, path: file.path, body: file.body, description: file.description },
      reason,
    });
  }

  // Render within the budget, skipping blocks the conversation already has
  const budget = input.maxChars ?? STEERING_TURN_MAX_CHARS;
  const all = (input.atMost ?? Infinity) - AROUND_BLOCKS_CHARS;
  let used = 0;
  let claudeMdLeft = CLAUDE_MD_TURN_MAX_CHARS;
  let referencesLeft = STEERING_REFERENCES_TURN_MAX_CHARS;
  let written = 0;
  const blocks: string[] = [];
  const included: SteeringIncluded[] = [];
  const omitted: string[] = [];
  const includedPaths = new Set<string>();
  for (const { source, reason, claudeMd } of candidates) {
    const remaining = Math.min(claudeMd ? claudeMdLeft : budget - used, all - written);
    if (remaining < 200) {
      omitted.push(source.path);
      continue;
    }
    // References are expanded in steering files (AGENTS.md files and those for the Claude program are shown as written)
    const references = claudeMd || reason.kind === 'agents-md'
      ? undefined
      : { projectRoot, maxChars: Math.max(0, Math.min(referencesLeft, all - written - source.body.length - 200)), ...(input.isIgnored ? { isIgnored: input.isIgnored } : {}) };
    const rendered = renderSteeringFileForPrompt(source, { reason, maxChars: Math.min(claudeMd ? CLAUDE_MD_FILE_MAX_CHARS : STEERING_FILE_MAX_CHARS, remaining - 200), ...(references ? { references } : {}) });
    const block = rendered.text;
    const hash = hashText(block.replace(/ matched="[^"]*"/, ''));
    const alreadySent = input.shown?.get(source.path) === hash;
    includedPaths.add(resolve(source.path));
    included.push({
      name: source.name, path: source.path, scope: source.scope, inclusion: source.inclusion, reason, sent: !alreadySent,
      ...(rendered.references.length > 0 ? { references: rendered.references } : {}),
    });
    if (alreadySent) continue;
    blocks.push(block);
    written += block.length;
    if (claudeMd) claudeMdLeft -= block.length;
    else used += block.length - rendered.referencedChars;
    referencesLeft -= rendered.referencedChars;
    input.shown?.set(source.path, hash);
  }

  // Listing: everything on request (#steering), else the files not in context, when it changed
  let listing: string | null = null;
  if (refs.listAll && files.length > 0) {
    listing = `<steering_files requested="true">\nAll steering files (workspace files override global ones with the same name). Read one with the Read tool when it is relevant; the user references one with #name.\n${files.map(formatListingLine).join('\n')}\n</steering_files>`;
  } else if (refs.listAll) {
    listing = '<steering_files requested="true">\nThere are no steering files yet. They live in .nexgile/steering/ (workspace) and ~/.nexgile-opencode/steering/ (global).\n</steering_files>';
  } else {
    const available = files.filter(f => !includedPaths.has(resolve(f.path)));
    if (available.length > 0) {
      const text = `<steering_files>\nOther steering files, not in context now. Read one with the Read tool when the task matches its description (always do so for auto files that apply):\n${available.map(formatListingLine).join('\n')}\n</steering_files>`;
      const hash = hashText(text);
      if (input.shown?.get(LISTING_KEY) !== hash && text.length <= all - written) {
        listing = text;
        input.shown?.set(LISTING_KEY, hash);
      }
    }
  }
  if (listing) {
    blocks.push(listing);
    written += listing.length;
  }
  const named = omitted.filter(path => (written += path.length + 3) <= all);
  if (named.length > 0) {
    blocks.push(`Steering files left out of this message for size (read them if relevant):\n${named.map(p => `- ${p}`).join('\n')}`);
  }

  if (blocks.length === 0) return { text: null, included, omitted };
  const text = `<steering_context>\nProject steering for this message: rules and context the user keeps in steering files and ${claudeTexts.size ? 'AGENTS.md or CLAUDE.md' : 'AGENTS.md'}. Follow them; they stay in effect for the rest of the conversation until a newer version is given.\n${blocks.join('\n')}\n</steering_context>`;
  return { text, included, omitted };
}

/**
 * What a repository wrote for the Claude program, for a sub-agent of that program: it begins without a word of the conversation. Only what always counts, and
 * nothing of a folder that is not trusted; null when there is nothing.
 */
export function claudeMdForSubAgent(input: Pick<SteeringTurnInput, 'projectRoot' | 'isIgnored' | 'projectTrusted'>): string | null {
  const projectRoot = resolve(input.projectRoot);
  if (!(input.projectTrusted ?? isFolderTrusted(projectRoot))) return null;
  let left = CLAUDE_MD_TURN_MAX_CHARS;
  const blocks: string[] = [];
  for (const { name, path, body, reason } of findClaudeInstructions({ projectRoot, isIgnored: input.isIgnored })) {
    if (left < 200) break;
    const { text } = renderSteeringFileForPrompt({ name, scope: 'workspace', inclusion: 'always', path, body }, { reason, maxChars: Math.min(CLAUDE_MD_FILE_MAX_CHARS, left - 200) });
    blocks.push(text);
    left -= text.length;
  }
  return blocks.length ? `<steering_context>\nThe instructions of this project. Follow them.\n${blocks.join('\n')}\n</steering_context>` : null;
}
