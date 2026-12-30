/**
 * Steering front matter: parse and write the YAML front matter of a steering file, check a
 * steering name and the size limit. Pure and browser-safe: the desktop app reads steering files
 * from disk with it (`@nexgile/shared/steering`, which re-exports these names), and the Specs
 * product parses steering text in the browser and in `platform-api` (SPC-08, SPC-13).
 * Moved from `packages/shared/src/steering/storage.ts` (FND-06); only the YAML call changed,
 * from gray-matter to the js-yaml 3 `safeLoad` call gray-matter makes, and the size cut moved in.
 */

// The default import: js-yaml 3 is CommonJS, so Node's ESM loader (Playwright, Node scripts) has no
// named `safeLoad` export; bundlers and Bun read it either way
import yaml from 'js-yaml';
import type { SteeringFileInput, SteeringInclusion } from './types.ts';
import { STEERING_INCLUSION_MODES } from './types.ts';

/** Largest steering file read (bigger texts are cut to this many characters when parsed). */
export const MAX_STEERING_FILE_BYTES = 256 * 1024;

/** Valid steering names: what `#name` can reference (letters, digits, `_`, `-`, `.`). */
const STEERING_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;

export function isValidSteeringName(name: string): boolean {
  return STEERING_NAME_RE.test(name) && !name.endsWith('.') && !name.toLowerCase().endsWith('.md');
}

/** Whether `value` is a steering inclusion mode. */
export function isInclusion(value: unknown): value is SteeringInclusion {
  return typeof value === 'string' && (STEERING_INCLUSION_MODES as readonly string[]).includes(value);
}

/** Normalize `fileMatchPattern` (string, comma list or array) to a clean array. */
export function normalizeFileMatchPattern(value: unknown): string[] | undefined {
  const raw: unknown[] = typeof value === 'string'
    ? value.split(',')
    : Array.isArray(value) ? value : [];
  const patterns = raw
    .filter((p): p is string => typeof p === 'string')
    .map(p => p.trim())
    .filter(Boolean);
  return patterns.length > 0 ? Array.from(new Set(patterns)) : undefined;
}

/** Strip matching quotes from a scalar of the lenient front matter parser. */
function unquote(value: string): string {
  const v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    if (v.startsWith('"')) {
      try { return JSON.parse(v) as string; } catch { /* fall through */ }
    }
    return v.slice(1, -1);
  }
  return v;
}

/**
 * Lenient `key: value` front matter parser, used when the YAML does not parse
 * (an unquoted `fileMatchPattern: **\/*.ts` is a YAML alias error, yet a common
 * way to write a glob). A text over several lines (`description: |-` and indented lines) is read whole: the web
 * app offers these fields for writing the front matter anew.
 */
function parseFrontMatterLines(raw: string): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  let listKey: string | null = null;
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const item = line.match(/^\s+-\s+(?!\s)(.*)$/);
    if (item && listKey) {
      (data[listKey] as string[]).push(unquote(item[1]!));
      continue;
    }
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(?!\s)(.*)$/);
    if (!kv) continue;
    const key = kv[1]!;
    const value = kv[2]!.trim();
    if (value === '') {
      data[key] = [];
      listKey = key;
      continue;
    }
    listKey = null;
    const block = /^([|>])[+-]?$/.exec(value);
    if (block) {
      const text: string[] = [];
      while (i + 1 < lines.length && /^(?:\s|$)/.test(lines[i + 1]!)) text.push(lines[++i]!);
      const indent = Math.min(...text.filter(t => t.trim()).map(t => t.length - t.trimStart().length));
      const cut = text.map(t => (t.trim() ? t.slice(indent) : ''));
      // `>` folds: one line break is a space, an empty line is a break
      data[key] = block[1] === '|' ? cut.join('\n').trim() : cut.join('\n').trim().replace(/([^\n])\n(?!\n)/g, '$1 ').replace(/\n\n/g, '\n');
      continue;
    }
    if (value.startsWith('[') && value.endsWith(']')) {
      data[key] = value.slice(1, -1).split(',').map(unquote).filter(Boolean);
    } else {
      data[key] = unquote(value);
    }
  }
  return data;
}

/** Split `---` front matter from the body. */
function splitFrontMatter(content: string): { raw: string | null; body: string } {
  const text = content.replace(/^﻿/, '');
  const m = text.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!m) return { raw: null, body: text };
  return { raw: m[1]!, body: text.slice(m[0].length) };
}

export interface ParsedSteeringContent {
  name?: string;
  inclusion: SteeringInclusion;
  fileMatchPattern?: string[];
  description?: string;
  body: string;
  warning?: string;
}

/**
 * The YAML step of gray-matter 4.0.3, which this parser called as `matter(\`---\\n${raw}\\n---\\n\`, {})`
 * until FND-06: gray-matter hands js-yaml the text between the opening `---` and the first `\n---`
 * (with its leading newline, so error line numbers stay the same), skips the call when that text
 * holds only comments and blank lines, and parses with `safeLoad` (`gray-matter/lib/engines.js`).
 * `safeLoad` uses js-yaml's safe schema: no `!!js/function`, `!!js/regexp` or `!!js/undefined`.
 */
function loadFrontMatterYaml(raw: string): unknown {
  const str = `\n${raw}\n---\n`;
  const block = str.slice(0, str.indexOf('\n---'));
  if (block.replace(/^[^\S\n]*#[^\n]+/gm, '').trim() === '') return {};
  return yaml.safeLoad(block);
}

/**
 * Parse a steering file's text (front matter + raw body). Text longer than
 * `MAX_STEERING_FILE_BYTES` is cut to that length first, so a caller that reads text from
 * someone else cannot hand the parser more than a steering file may hold.
 */
export function parseSteeringContent(content: string): ParsedSteeringContent {
  const capped = content.length > MAX_STEERING_FILE_BYTES ? content.slice(0, MAX_STEERING_FILE_BYTES) : content;
  const { raw, body } = splitFrontMatter(capped);
  let data: Record<string, unknown> = {};
  let warning: string | undefined;
  if (raw !== null) {
    try {
      const parsed = loadFrontMatterYaml(raw);
      data = (parsed && typeof parsed === 'object') ? parsed as Record<string, unknown> : {};
    } catch (error) {
      data = parseFrontMatterLines(raw);
      warning = `Front matter is not valid YAML (${error instanceof Error ? error.message.split('\n')[0] : 'parse error'}); read it leniently.`;
    }
  }
  const inclusion = isInclusion(data.inclusion) ? data.inclusion : 'always';
  const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : undefined;
  const description = typeof data.description === 'string' && data.description.trim() ? data.description.trim() : undefined;
  const fileMatchPattern = normalizeFileMatchPattern(data.fileMatchPattern);
  return { name, inclusion, fileMatchPattern, description, body, warning };
}

/** YAML double-quoted scalar (JSON strings are valid YAML). */
export function yamlString(value: string): string {
  return JSON.stringify(value);
}

/**
 * Serialize a steering file: front matter (inclusion, fileMatchPattern,
 * description, and name only when it differs from the file basename) + body.
 */
export function serializeSteeringFile(input: SteeringFileInput, fileBaseName?: string): string {
  const lines: string[] = ['---', `inclusion: ${input.inclusion}`];
  const patterns = normalizeFileMatchPattern(input.fileMatchPattern);
  if (input.inclusion === 'fileMatch' && patterns) {
    lines.push(patterns.length === 1
      ? `fileMatchPattern: ${yamlString(patterns[0]!)}`
      : `fileMatchPattern: [${patterns.map(yamlString).join(', ')}]`);
  }
  if (input.name && fileBaseName && input.name !== fileBaseName) {
    lines.push(`name: ${yamlString(input.name)}`);
  }
  const description = input.description?.trim();
  if (description) lines.push(`description: ${yamlString(description)}`);
  lines.push('---');
  const body = input.body.replace(/^\r?\n/, '');
  return `${lines.join('\n')}\n${body.endsWith('\n') || body === '' ? body : `${body}\n`}`;
}
