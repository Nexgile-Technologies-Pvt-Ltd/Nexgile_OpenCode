/**
 * By what a finding is known again (SCN-1), when its lines moved, its file has another name, or somebody formatted the
 * code. Line numbers and paths say where it is now, not which one it is, so a finding keeps a print of its code:
 *
 * - `anchor`: the flagged lines themselves, and `context`: about 60 pieces of code on both sides of them. Both are the
 *   hashes of every three pieces in a row ("shingles"), so two prints can be alike without being the same, and no code
 *   can be read out of them.
 * - `exact`: one hash of the anchor, to find the same code at once.
 *
 * What a formatter changes counts for nothing: spaces, line breaks, quotes, semicolons, commas at the end and
 * brackets around a single thing. Secrets are masked before the print is made (`maskSecrets`), so a print says nothing
 * about a key either.
 *
 * Pure apart from the hash. `apps/platform-api/src/security/findings/match.ts` decides with it which finding is which.
 */
import { createHash } from 'node:crypto';
import { redactSecretsInText } from '@nexgile/redaction';
import { CREDENTIAL_CODE_RULES } from './credential-rules.ts';

/** The flagged lines with what stands around them, as a source sends them. */
export interface CodeWindow {
  /** 1-based number of `lines[0]` in the file. */
  startLine: number;
  lines: readonly string[];
}

export interface CodePrint {
  exact: string;
  anchor: number[];
  context: number[];
}

/** Lines around the flagged ones that a source should send, so that there is enough to know the place again. */
export const CONTEXT_LINES = 15;
/** Pieces of code on each side of the flagged lines that belong to the print. */
const CONTEXT_TOKENS = 60;
/** The flagged lines of a finding can be a whole function; more pieces than this say nothing new. */
const ANCHOR_TOKENS = 200;
const SHINGLE = 3;
/** A line of a minified file: only its beginning is read. */
const LINE_CHARS = 2_000;

/** Signs that a formatter adds or takes away. */
const IGNORED = new Set([';', ',', '"', "'", '`', '(', ')', '{', '}']);
const TOKEN = /[\p{L}_$][\p{L}\p{N}_$]*|\p{N}[\p{L}\p{N}_.]*|[^\s\p{L}\p{N}_$]/gu;

/** The pieces of code in a text, without those that a formatter changes. */
export function codeTokens(text: string): string[] {
  return (text.match(TOKEN) ?? []).filter(token => !IGNORED.has(token));
}

function shingles(tokens: readonly string[]): number[] {
  if (tokens.length === 0) return [];
  const found = new Set<number>();
  const last = Math.max(0, tokens.length - SHINGLE);
  for (let i = 0; i <= last; i++) {
    const digest = createHash('sha256').update(tokens.slice(i, i + SHINGLE).join('\u0000')).digest();
    found.add(digest.readInt32BE(0));
  }
  return [...found].sort((a, b) => a - b);
}

/** The print of a finding at `startLine` to `endLine`, or null when the window does not hold these lines or they are empty. */
export function codePrint(code: CodeWindow, startLine: number, endLine: number = startLine): CodePrint | null {
  const from = startLine - code.startLine;
  const to = Math.max(from, endLine - code.startLine);
  if (from < 0 || from >= code.lines.length) return null;
  const lines = maskSecretLines(code.lines.map(line => line.slice(0, LINE_CHARS)));
  const text = (some: readonly string[]) => codeTokens(some.join('\n'));
  const flagged = text(lines.slice(from, to + 1));
  if (flagged.length === 0) return null;
  const anchorTokens = flagged.slice(0, ANCHOR_TOKENS);
  const before = text(lines.slice(0, from)).slice(-CONTEXT_TOKENS);
  const after = text(lines.slice(to + 1)).slice(0, CONTEXT_TOKENS);
  return {
    exact: createHash('sha256').update(anchorTokens.join('\u0000')).digest('hex').slice(0, 32),
    anchor: shingles(anchorTokens),
    context: shingles([...before, ...anchorTokens, ...after]),
  };
}

/** How alike two prints of code are, from 0 to 1: twice what both have, by what each one has. Both are sorted, as `codePrint` makes them. */
export function likeness(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  let both = 0;
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    const [left, right] = [a[i]!, b[j]!];
    if (left === right) both++;
    if (left <= right) i++;
    if (right <= left) j++;
  }
  return (2 * both) / (a.length + b.length);
}

/** Signs of a secret that stay readable, so that its owner knows which one it is: at most four, and at most a quarter of it. */
const KEPT_SIGNS = 4;
const SECRET_RULES = CREDENTIAL_CODE_RULES.map(rule => new RegExp(rule.pattern.source, `${rule.pattern.flags.replace('g', '')}g`));
const QUOTED_VALUE = /(["'`])([^"'`\n]{6,})\1/g;
const ASSIGNED_VALUE = /^([^:=]*[:=]\s*["']?)(\S+)$/;

/**
 * The text with every secret cut down to its first signs (`AKIA…`): what the code scan calls a secret, then what the
 * redaction of logs knows. A text that is masked already stays as it is.
 */
export function maskSecrets(text: string): string {
  let masked = text;
  for (const rule of SECRET_RULES) masked = masked.replace(rule, maskedHit);
  return redactSecretsInText(masked);
}

/** What a rule found, with its name and without its value (`password = "hu…"`). */
function maskedHit(hit: string): string {
  if (hit.startsWith('-----BEGIN')) return '-----BEGIN … KEY-----';
  const quoted = hit.replace(QUOTED_VALUE, (_, quote: string, value: string) => `${quote}${shortened(value)}${quote}`);
  if (quoted !== hit) return quoted;
  const assigned = ASSIGNED_VALUE.exec(hit);
  return assigned ? `${assigned[1]}${shortened(assigned[2]!)}` : shortened(hit);
}

function shortened(value: string): string {
  if (value.endsWith('…')) return value;
  return `${value.slice(0, Math.min(KEPT_SIGNS, Math.floor(value.length / 4)))}…`;
}

const KEY_BEGINS = /-----BEGIN [A-Z ]*PRIVATE KEY/;
const KEY_ENDS = /-----END [A-Z ]*PRIVATE KEY/;
/** A line that is nothing but a long piece of base64: the middle of a key whose first line stands outside of the window. */
const ONLY_BASE64 = /^[\s"'`+]*(?![\s"'`+])[A-Za-z0-9+/]{40,}(?:(?:={1,2}(?:\\n)?|\\n|["'`,;\s])["'`+,;\s]*)?$/;

/** `maskSecrets` for the lines of a file, as many as before. The lines of a private key, which show nothing alone, go too. */
export function maskSecretLines(lines: readonly string[]): string[] {
  let inKey = false;
  return lines.map(line => {
    const begins = KEY_BEGINS.test(line);
    const ends = KEY_ENDS.test(line);
    if (inKey && !ends) return '…';
    if (inKey) {
      inKey = false;
      return '-----END … KEY-----';
    }
    if (begins && !ends) inKey = true;
    return ONLY_BASE64.test(line) ? '…' : maskSecrets(line);
  });
}
