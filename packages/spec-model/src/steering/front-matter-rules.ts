/**
 * When front matter may be edited, and what its fields lack (SPC-08 step 3). The Front matter panel
 * (`@nexgile/spec-editor`, which re-exports these names), the checks (`runSpecChecks`, in the browser's checks
 * worker and in platform-api) and SPC-13's export all apply this one rule, so a crafted document cannot stall
 * any of them.
 *
 * Front matter is someone else's text. It is edited only when it is at most {@link FRONT_MATTER_EDIT_MAX_BYTES} and
 * `parseDocument(raw).toJS({ maxAliasCount: 100 })` succeeds (an alias chain that would expand into millions of
 * nodes stops there); otherwise it stays as it is. The fields are read with FND-06's `parseSteeringContent`, what the
 * desktop reads once the document is exported. Pure and browser-safe.
 */
import { isMap, parseDocument } from 'yaml';
import { isInclusion, isValidSteeringName, normalizeFileMatchPattern, parseSteeringContent } from './front-matter.ts';
import type { SteeringInclusion } from './types.ts';

/** The largest front matter the panel edits, in UTF-8 bytes. */
export const FRONT_MATTER_EDIT_MAX_BYTES = 16 * 1024;

/** The alias expansions `toJS` may make before the front matter counts as too complex (the `yaml` package's default). */
export const FRONT_MATTER_MAX_ALIAS_COUNT = 100;

/** The characters of an unknown `inclusion` value that {@link FrontMatterState.unknownInclusion} keeps. */
export const UNKNOWN_INCLUSION_MAX_CHARS = 100;

/** The fields of steering front matter (`./types.ts`). */
export interface FrontMatterFields {
  inclusion: SteeringInclusion;
  /** The globs of a `fileMatch` document. */
  fileMatchPattern?: string[];
  /** What an `auto` document is about (the agent reads it to decide whether to read the document). */
  description?: string;
  /** The `#name` the document answers to, when it is not its file name. */
  name?: string;
}

/**
 * Why front matter cannot be edited: `too_large` (over 16 KB), `too_complex` (an alias expansion past
 * {@link FRONT_MATTER_MAX_ALIAS_COUNT}), `invalid` (not YAML, or not a map of keys).
 */
export type FrontMatterProblem = 'too_large' | 'too_complex' | 'invalid';

export interface FrontMatterState {
  /** The text between the `---` lines, or null when the document has no front matter. */
  raw: string | null;
  /** The fields as the desktop reads them (`parseSteeringContent`; `always` when there is no front matter). */
  fields: FrontMatterFields;
  /** Null when the panel may edit the front matter. */
  problem: FrontMatterProblem | null;
  /** `parseSteeringContent`'s warning: the YAML did not parse and was read leniently. */
  warning?: string;
  /**
   * The `inclusion` written when it is none of the four modes (`Manual`, empty, or two people's values merged into
   * one, such as `manualuto`): the desktop reads such a document as `always`, which `fields` says too. At most
   * {@link UNKNOWN_INCLUSION_MAX_CHARS} characters; only for front matter the panel may edit.
   */
  unknownInclusion?: string;
}

/** Why a set of fields would not work as the person meant. */
export type FrontMatterFieldIssue = 'patterns_required' | 'description_required' | 'invalid_name';

/** UTF-8 bytes of `text`, without encoding it. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/** Why front matter may not be edited, or null when it may (no front matter at all may be). */
export function frontMatterProblem(raw: string | null): FrontMatterProblem | null {
  if (raw === null) return null;
  if (raw.length > FRONT_MATTER_EDIT_MAX_BYTES || utf8Length(raw) > FRONT_MATTER_EDIT_MAX_BYTES) return 'too_large';
  const doc = parseDocument(raw, { uniqueKeys: true });
  if (doc.errors.length > 0) return 'invalid';
  if (doc.contents !== null && !isMap(doc.contents)) return 'invalid';
  try {
    doc.toJS({ maxAliasCount: FRONT_MATTER_MAX_ALIAS_COUNT });
  } catch (error) {
    // The `yaml` package's words for an expansion past maxAliasCount; an alias with no anchor (an unquoted
    // `**/*.ts`) is text that is not YAML
    return error instanceof Error && /alias count/i.test(error.message) ? 'too_complex' : 'invalid';
  }
  return null;
}

/** The fields of a steering text's front matter, as the desktop reads them. */
function fieldsOf(raw: string | null): { fields: FrontMatterFields; warning?: string } {
  if (raw === null) return { fields: { inclusion: 'always' } };
  const parsed = parseSteeringContent(`---\n${raw}\n---\n`);
  const fields: FrontMatterFields = { inclusion: parsed.inclusion };
  if (parsed.fileMatchPattern) fields.fileMatchPattern = parsed.fileMatchPattern;
  if (parsed.description) fields.description = parsed.description;
  if (parsed.name) fields.name = parsed.name;
  return parsed.warning ? { fields, warning: parsed.warning } : { fields };
}

/** The `inclusion` value of front matter that parses, when it is written and is none of the four modes. */
function unknownInclusionOf(raw: string): string | undefined {
  const value = parseDocument(raw, { uniqueKeys: true }).toJS({ maxAliasCount: FRONT_MATTER_MAX_ALIAS_COUNT }) as unknown;
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.prototype.hasOwnProperty.call(value, 'inclusion')) return undefined;
  const inclusion = (value as Record<string, unknown>).inclusion;
  if (isInclusion(inclusion)) return undefined;
  const text = typeof inclusion === 'string' ? inclusion : inclusion === null || inclusion === undefined ? '' : (JSON.stringify(inclusion) ?? String(inclusion));
  return text.slice(0, UNKNOWN_INCLUSION_MAX_CHARS);
}

/** What the panel shows for a document whose front matter is `raw` (null: none). */
export function readFrontMatter(raw: string | null): FrontMatterState {
  const problem = frontMatterProblem(raw);
  // Text past the edit limit is still what the desktop will read; the cap keeps the read bounded.
  const { fields, warning } = fieldsOf(raw);
  const unknownInclusion = raw !== null && problem === null ? unknownInclusionOf(raw) : undefined;
  return { raw, fields, problem, ...(warning ? { warning } : {}), ...(unknownInclusion !== undefined ? { unknownInclusion } : {}) };
}

/** Front matter as `parseSteeringContent` finds it: `---` lines around the text, at the very start. */
const FRONT_MATTER_BLOCK = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** The front matter text of a whole steering or product Markdown, as `parseSteeringContent` finds it, or null. */
export function frontMatterOfMarkdown(markdown: string): string | null {
  const m = markdown.replace(/^\ufeff/, '').match(FRONT_MATTER_BLOCK);
  return m ? m[1]!.replace(/\r\n/g, '\n') : null;
}

/**
 * The text after the front matter (all of it when there is none): `parseSteeringContent`'s `body`, without reading
 * the YAML, so a crafted front matter costs nothing here.
 */
export function bodyOfMarkdown(markdown: string): string {
  const text = markdown.replace(/^\ufeff/, '');
  const m = text.match(FRONT_MATTER_BLOCK);
  return m ? text.slice(m[0].length) : text;
}

/** What would not work in these fields: patterns for `fileMatch`, a description for `auto`, a usable `#name`. */
export function frontMatterFieldIssues(fields: FrontMatterFields): FrontMatterFieldIssue[] {
  const issues: FrontMatterFieldIssue[] = [];
  if (fields.inclusion === 'fileMatch' && !normalizeFileMatchPattern(fields.fileMatchPattern)) issues.push('patterns_required');
  if (fields.inclusion === 'auto' && !fields.description?.trim()) issues.push('description_required');
  if (fields.name !== undefined && fields.name.trim() !== '' && !isValidSteeringName(fields.name.trim())) issues.push('invalid_name');
  return issues;
}
