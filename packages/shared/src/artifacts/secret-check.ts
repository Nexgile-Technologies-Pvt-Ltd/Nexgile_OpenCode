/**
 * The secret check on artifacts (ART-23, #256).
 *
 * An agent that read a project's `.env` can paste a key into a report page, and artifacts are
 * shared, exported and published. So nothing is stored in an artifact, or leaves the app from
 * one, while it holds what looks like a credential:
 *
 * - every create and update (the content, or each edit pair's `new` text and the version the
 *   edits make), from any surface, is checked in `ArtifactService` before the store is touched,
 *   and so are the name and description (create, rename);
 * - `write_artifact_data` payloads are checked before the data store is written;
 * - an export or copy (ART-36, ART-41) calls `checkArtifactVersionSecrets` first.
 *
 * WHAT IS LOOKED FOR. The credential rules of the project code scan (`security-scan`
 * `code-scan.ts`: AWS keys, private key blocks, OpenAI / Anthropic / Stripe / GitHub / Slack /
 * Google tokens), plus shapes the CodingAgent branch added for artifacts: JSON Web Tokens,
 * bearer tokens, credentials in a connection string or URL, `sk-<word>-…` keys, Stripe test
 * keys, GitHub fine-grained tokens and Slack webhooks. The scan's loose `password = "…"` rule is
 * left out: a page explaining code holds such lines without a secret. What `data:` URIs hold is
 * decoded and checked too (a key in an image's text metadata).
 *
 * NEVER THE VALUE. A finding names its rule and where it is (line, edit, data key path), never
 * the matched text: in the refusal, in the logs and in the result the agent reads.
 *
 * The shapes themselves are in `secret-patterns.ts`, which a browser can run. Node-only (it reads the artifact store and
 * decodes embedded data). Model-facing messages: English.
 */

import { createLogger } from '../utils/debug.ts';
import { ARTIFACT_SECRET_RULES, credentialLines, credentialsInText, HIDDEN_SECRET_LINE, NAMED_PASSWORD, namedPasswordLines, PLACEHOLDER_PASSWORD, URL_CREDENTIAL, URL_USERINFO, type CredentialLines } from './secret-patterns.ts';
import { ArtifactStoreError, readArtifactVersion } from './store.ts';

export { ARTIFACT_SECRET_RULES, NAMED_PASSWORD, namedPasswordLines, passwordsSaidIn, type ArtifactSecretRule } from './secret-patterns.ts';

const log = createLogger('artifact-secrets');

/** Where in an artifact write a secret is. */
export type ArtifactSecretPlace =
  | { in: 'content' }
  /** An edit pair's `new` text, by its position (1 is the first). */
  | { in: 'edit'; edit: number }
  /** What a `data:` URI in the content holds, decoded. */
  | { in: 'embedded' }
  /** A `write_artifact_data` value, by its key path (`set.config.token`, `appendSeries.visits`). */
  | { in: 'data'; key: string }
  /** The artifact's name or description, which lists, cards and shares show. */
  | { in: 'field'; field: 'name' | 'description' };

export interface ArtifactSecretFinding {
  /** The rule's id, for logs. */
  rule: string;
  /** What it looks like ("an AWS access key"): never its value. */
  label: string;
  place: ArtifactSecretPlace;
  /** 1-based line in the text it was found in. */
  line?: number;
}

const MAX_EMBEDDED = 200;
const MAX_EMBEDDED_BYTES = 32 * 1024 * 1024;
// Every part has an end: a stranger's text may say `data:` and then the same letter for a megabyte
const EMBEDDED_DATA = /data:[a-z0-9.+-]{0,127}(?:\/[a-z0-9.+-]{0,127})?(?:;[a-z0-9.=_+-]{1,200}){0,10};base64,([A-Za-z0-9+/]+={0,2})/gi;

/** Each rule once per text, at its first line. */
function findIn(text: string, place: ArtifactSecretPlace, withLines: boolean): ArtifactSecretFinding[] {
  return credentialsInText(text).map(({ rule, label, line }) => ({ rule, label, place, ...(withLines ? { line } : {}) }));
}

/** What the `data:` URIs in `text` hold, decoded (Latin-1 keeps every byte of an image as one character), and where each begins. */
function embeddedTexts(text: string): Array<{ at: number; decoded: string }> {
  const found: Array<{ at: number; decoded: string }> = [];
  let bytes = 0;
  for (const match of text.matchAll(EMBEDDED_DATA)) {
    if (found.length >= MAX_EMBEDDED || bytes >= MAX_EMBEDDED_BYTES) break;
    const data = Buffer.from(match[1]!, 'base64');
    bytes += data.length;
    found.push({ at: match.index, decoded: data.toString('latin1') });
  }
  return found;
}

/** Secrets in a version's text: the text itself, then what its `data:` URIs hold. */
export function findSecretsInContent(content: string, place: ArtifactSecretPlace = { in: 'content' }): ArtifactSecretFinding[] {
  const found = findIn(content, place, true);
  const embedded = embeddedTexts(content).flatMap(({ decoded }) => findIn(decoded, { in: 'embedded' }, false));
  const seen = new Set(found.map(f => f.rule));
  for (const finding of embedded) {
    if (!seen.has(`embedded:${finding.rule}`)) {
      seen.add(`embedded:${finding.rule}`);
      found.push(finding);
    }
  }
  return found;
}

export interface HiddenPlace {
  rules: string[];
  from: number;
  to: number;
}

export interface HiddenSecrets {
  /** The text with as many lines as before. */
  text: string;
  /** Where they were, in their order: lines from 1, with every rule that names them. Lines that overlap are one place. */
  places: HiddenPlace[];
  /** How many lines were hidden, and how many of the text's lines have something on them. */
  hidden: number;
  lines: number;
}

/**
 * DRD-9: the text with `HIDDEN_SECRET_LINE` in place of every line that holds what `findSecretsInContent` finds, a private
 * key from its first line to its last. A row of a Markdown table stays one. `keep`: parts of a hidden line that the caller
 * wrote itself, which stay behind the words. `named`: also the lines that say a password next to its name (`namedPasswordLines`).
 *
 * Whoever stores the result checks it again: a secret that this does not see line by line must refuse the whole.
 */
export function maskSecretLines(content: string, keep?: RegExp, { named = false }: { named?: boolean } = {}): HiddenSecrets {
  const lines = content.split('\n');
  const found: CredentialLines[] = credentialLines(content);
  for (const { at, decoded } of embeddedTexts(content)) {
    const inside = credentialsInText(decoded);
    if (inside.length === 0) continue;
    let line = 1;
    for (let i = content.indexOf('\n'); i !== -1 && i < at; i = content.indexOf('\n', i + 1)) line += 1;
    found.push(...inside.map(({ rule }) => ({ rule, from: line, to: line })));
  }
  if (named) found.push(...namedPasswordLines(lines).map(line => ({ rule: NAMED_PASSWORD.id, from: line, to: line })));
  found.sort((a, b) => a.from - b.from || a.to - b.to);
  const places: HiddenPlace[] = [];
  for (const { rule, from, to } of found) {
    const last = places.at(-1);
    if (last && from <= last.to) {
      last.to = Math.max(last.to, to);
      if (!last.rules.includes(rule)) last.rules.push(rule);
    } else places.push({ rules: [rule], from, to });
  }
  const hidden = places.flatMap(({ from, to }) => Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i));
  const filled = lines.filter(line => line.trim() !== '').length;
  for (const i of hidden) {
    const line = lines[i]!;
    const words = [HIDDEN_SECRET_LINE, ...(keep ? line.match(keep) ?? [] : [])].join(' ');
    lines[i] = `${/^\s*\|.*\|\s*$/.test(line) ? `| ${words} |` : words}${line.endsWith('\r') ? '\r' : ''}`;
  }
  return { text: lines.join('\n'), places, hidden: hidden.length, lines: filled };
}

/** Secrets in the `new` text of edit pairs, each by its position. */
export function findSecretsInEdits(edits: ReadonlyArray<{ new?: unknown }>): ArtifactSecretFinding[] {
  return edits.flatMap((edit, index) =>
    typeof edit?.new === 'string' ? findSecretsInContent(edit.new, { in: 'edit', edit: index + 1 }) : [],
  );
}

/** Every string under `value` (keys too), with its key path. */
function stringsOf(value: unknown, path: string, out: Array<{ key: string; text: string }>, depth = 0): void {
  if (depth > 32) return;
  if (typeof value === 'string') {
    out.push({ key: path, text: value });
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => stringsOf(item, `${path}[${index}]`, out, depth + 1));
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      const child = path ? `${path}.${key}` : key;
      out.push({ key: child, text: key });
      stringsOf(item, child, out, depth + 1);
    }
  }
}

/** Secrets in a `write_artifact_data` payload (its keys and every string value), by key path. */
export function findSecretsInData(patch: unknown): ArtifactSecretFinding[] {
  const strings: Array<{ key: string; text: string }> = [];
  stringsOf(patch, '', strings);
  const found: ArtifactSecretFinding[] = [];
  const seen = new Set<string>();
  for (const { key, text } of strings) {
    for (const finding of findIn(text, { in: 'data', key }, false)) {
      const id = `${key}#${finding.rule}`;
      if (!seen.has(id)) {
        seen.add(id);
        found.push(finding);
      }
    }
  }
  return found;
}

/** Where a finding is, in words. */
export function describeSecretPlace(finding: ArtifactSecretFinding): string {
  const { place } = finding;
  const line = finding.line ? ` line ${finding.line}` : '';
  switch (place.in) {
    case 'content': return `the content,${line}`;
    case 'edit': return `edit ${place.edit} (its new text),${line}`;
    case 'embedded': return 'an embedded data: URI';
    case 'data': return `data key ${place.key}`;
    case 'field': return `the ${place.field}`;
  }
}

/** The findings a message names; the rest are counted. */
const NAMED = 3;

/** What was found and where, never the value: "an AWS access key in the content, line 3". */
export function describeSecretFindings(findings: readonly ArtifactSecretFinding[]): string {
  const named = findings.slice(0, NAMED).map(f => `${f.label} in ${describeSecretPlace(f).replace(/,$/, '')}`);
  const rest = findings.length - named.length;
  return rest > 0 ? `${named.join('; ')} and ${rest} more` : named.join('; ');
}

/** Refused because of a secret: `findings` say where, never what. */
export class ArtifactSecretError extends ArtifactStoreError {
  constructor(readonly findings: readonly ArtifactSecretFinding[], what: string) {
    super(
      'secret',
      `Refused: ${what} holds what looks like ${describeSecretFindings(findings)}. An artifact can be shared and exported, so it never holds a credential. Nothing was written. Leave the value out, or write a placeholder such as <API_KEY>, and say where the person keeps the real one.`,
      'content',
    );
    this.name = 'ArtifactSecretError';
  }
}

/** Logs a refusal by rule and place only. */
function logRefusal(action: string, id: string | undefined, findings: readonly ArtifactSecretFinding[]): void {
  log.info(`[artifacts] secret check refused ${action}${id ? ` of ${id}` : ''}: ${findings.map(f => `${f.rule} at ${JSON.stringify(f.place)}${f.line ? ` line ${f.line}` : ''}`).join(', ')}`);
}

/** Throws `ArtifactSecretError` when a version's content would hold a secret. */
export function assertNoSecretInContent(content: string, action: 'create' | 'update', id?: string): void {
  const findings = findSecretsInContent(content);
  if (findings.length === 0) return;
  logRefusal(action, id, findings);
  throw new ArtifactSecretError(findings, action === 'create' ? 'the new artifact' : 'the new version');
}

/** Throws `ArtifactSecretError` when the name or description holds a secret. */
export function assertNoSecretInMeta(meta: { name?: unknown; description?: unknown }, action: 'create' | 'rename', id?: string): void {
  const findings = (['name', 'description'] as const).flatMap(field =>
    typeof meta[field] === 'string' ? findIn(meta[field] as string, { in: 'field', field }, false) : [],
  );
  if (findings.length === 0) return;
  logRefusal(action, id, findings);
  throw new ArtifactSecretError(findings, action === 'create' ? 'the new artifact' : 'the new name');
}

/** How often each rule matches `text`, `data:` URIs decoded too. */
function ruleCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (rule: string, n: number) => { if (n > 0) counts.set(rule, (counts.get(rule) ?? 0) + n); };
  for (const source of [text, ...embeddedTexts(text).map(({ decoded }) => decoded)]) {
    for (const rule of ARTIFACT_SECRET_RULES) {
      const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`;
      add(rule.id, [...source.matchAll(new RegExp(rule.pattern.source, flags))].length);
    }
    add(URL_CREDENTIAL.id, [...source.matchAll(URL_USERINFO)].filter(match => !PLACEHOLDER_PASSWORD.test(match[1] ?? '')).length);
  }
  return counts;
}

/**
 * Throws `ArtifactSecretError` when edits leave a secret in the version that the base did not
 * hold: a key put together by two edits, or an edit that finishes one the base started, holds
 * no secret in any one edit's new text, so `assertNoSecretInEdits` alone lets it through.
 */
export function assertNoNewSecretAfterEdits(before: string, after: string, id: string): void {
  const had = ruleCounts(before);
  const has = ruleCounts(after);
  const added = [...has].filter(([rule, n]) => n > (had.get(rule) ?? 0)).map(([rule]) => rule);
  if (added.length === 0) return;
  const findings = findSecretsInContent(after).filter(finding => added.includes(finding.rule.replace(/^embedded:/, '')));
  const reported = findings.length > 0
    ? findings
    : added.map(rule => ({ rule, label: ARTIFACT_SECRET_RULES.find(r => r.id === rule)?.label ?? URL_CREDENTIAL.label, place: { in: 'content' } as const }));
  logRefusal('update', id, reported);
  throw new ArtifactSecretError(reported, 'the version these edits make');
}

/** Throws `ArtifactSecretError` when an edit pair's new text holds a secret. */
export function assertNoSecretInEdits(edits: ReadonlyArray<{ new?: unknown }>, id: string): void {
  const findings = findSecretsInEdits(edits);
  if (findings.length === 0) return;
  logRefusal('update', id, findings);
  throw new ArtifactSecretError(findings, 'the edit');
}

/** Throws `ArtifactSecretError` when a data write holds a secret. */
export function assertNoSecretInData(patch: unknown, id: string): void {
  const findings = findSecretsInData(patch);
  if (findings.length === 0) return;
  logRefusal('data write', id, findings);
  throw new ArtifactSecretError(findings, 'the data write');
}

/** The check before version `n` (the current one when left out) of an artifact leaves the app. */
export interface ArtifactVersionSecretCheck {
  id: string;
  name: string;
  version: number;
  /** None: it may leave. */
  findings: ArtifactSecretFinding[];
  /** Why it may not leave, in the words every path out uses; null when it may. */
  message: string | null;
}

/**
 * Checks a stored version for secrets before an export, copy or publish (ART-36, ART-41): an
 * older version written before this check, or one restored, may still hold one. Throws the
 * store's errors for an unknown artifact or version.
 */
export async function checkArtifactVersionSecrets(workspaceRootPath: string, id: string, n?: number): Promise<ArtifactVersionSecretCheck> {
  const read = await readArtifactVersion(workspaceRootPath, id, n);
  const findings = findSecretsInContent(read.content);
  if (findings.length > 0) logRefusal(`export of version ${read.version.n}`, id, findings);
  return {
    id,
    name: read.config.name,
    version: read.version.n,
    findings,
    message: findings.length === 0
      ? null
      : `"${read.config.name}" version ${read.version.n} holds what looks like ${describeSecretFindings(findings)}, so it cannot leave the app. Remove it in a new version, then export again.`,
  };
}
