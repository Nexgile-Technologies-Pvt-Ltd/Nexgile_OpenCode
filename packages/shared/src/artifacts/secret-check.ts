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
 * Node-only (the code scan's rule list lives in a Node module). Model-facing messages: English.
 */

import { CODE_RULES } from '../security-scan/code-scan.ts';
import { createLogger } from '../utils/debug.ts';
import { ArtifactStoreError, readArtifactVersion } from './store.ts';

const log = createLogger('artifact-secrets');

/** A credential shape: its id (for logs), what it is (for people and agents), and how it looks. */
export interface ArtifactSecretRule {
  id: string;
  label: string;
  pattern: RegExp;
}

/** How the code scan's credential rules read in a refusal. */
const CODE_SCAN_LABELS: Readonly<Record<string, string>> = {
  'secret.aws-access-key': 'an AWS access key',
  'secret.private-key': 'a private key block',
  'secret.api-token': 'an API token',
};

/** Shapes added for artifacts (CodingAgent `artifactSecretCheck.ts` and `core/secrets`). */
const ARTIFACT_ONLY_RULES: readonly ArtifactSecretRule[] = [
  { id: 'secret.jwt', label: 'a JSON Web Token', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}/ },
  // A token after "Bearer": long, and holding a digit, so "Bearer token" in prose is not one
  { id: 'secret.bearer-token', label: 'a bearer token', pattern: /\bBearer\s+(?=[A-Za-z0-9._~+/-]*\d)[A-Za-z0-9._~+/-]{20,}=*/ },
  // sk-test-…, sk-live-…, sk-svcacct-…: the key part holds a digit and a capital, so a CSS class
  // of the same shape (sk-circle-bounce-delay) is not taken for a key
  { id: 'secret.sk-key', label: 'an API secret key', pattern: /\bsk-[a-z]{2,12}-(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{20,}/ },
  { id: 'secret.stripe-key', label: 'a Stripe secret key', pattern: /\b[rs]k_(?:test|live)_[A-Za-z0-9]{16,}/ },
  { id: 'secret.github-fine-grained', label: 'a GitHub token', pattern: /\bgithub_pat_[A-Za-z0-9_]{40,}/ },
  { id: 'secret.slack-webhook', label: 'a Slack webhook URL', pattern: /hooks\.slack\.com\/services\/T[A-Z0-9]{6,}\/B[A-Z0-9]{6,}\/[A-Za-z0-9]{16,}/ },
];

/** Every rule an artifact is checked against, the code scan's first. */
export const ARTIFACT_SECRET_RULES: readonly ArtifactSecretRule[] = [
  ...CODE_RULES
    .filter(rule => rule.id.startsWith('secret.') && rule.id !== 'secret.hardcoded-password')
    .map(rule => ({ id: rule.id, label: CODE_SCAN_LABELS[rule.id] ?? rule.message.toLowerCase(), pattern: rule.pattern })),
  ...ARTIFACT_ONLY_RULES,
];

/** `scheme://user:password@host`: a credential when the password is not a placeholder. */
const URL_USERINFO = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@'"<>]{1,64}:([^\s@/'"<>]{1,128})@[^\s/'"<>]/gi;
const PLACEHOLDER_PASSWORD = /^(?:password|passwd|pass|pwd|secret|changeme|example|test|user|username|x+|\*+|\.+|-+|_+)$|^[<{[$%].*|.*[>}\]]$/i;
const URL_CREDENTIAL = { id: 'secret.url-credentials', label: 'a password in a connection string or URL' } as const;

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
const EMBEDDED_DATA = /data:[a-z0-9.+-]*\/?[a-z0-9.+-]*(?:;[a-z0-9.=_+-]+)*;base64,([A-Za-z0-9+/]+={0,2})/gi;

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** Each rule once per text, at its first line. */
function findIn(text: string, place: ArtifactSecretPlace, withLines: boolean): ArtifactSecretFinding[] {
  const found: ArtifactSecretFinding[] = [];
  for (const rule of ARTIFACT_SECRET_RULES) {
    const match = rule.pattern.exec(text);
    if (match) found.push({ rule: rule.id, label: rule.label, place, ...(withLines ? { line: lineAt(text, match.index) } : {}) });
  }
  for (const match of text.matchAll(URL_USERINFO)) {
    const password = match[1] ?? '';
    if (!PLACEHOLDER_PASSWORD.test(password)) {
      found.push({ rule: URL_CREDENTIAL.id, label: URL_CREDENTIAL.label, place, ...(withLines ? { line: lineAt(text, match.index) } : {}) });
      break;
    }
  }
  return found;
}

/** What the `data:` URIs in `text` hold, decoded (Latin-1 keeps every byte of an image as one character). */
function embeddedTexts(text: string): string[] {
  const decoded: string[] = [];
  let bytes = 0;
  for (const match of text.matchAll(EMBEDDED_DATA)) {
    if (decoded.length >= MAX_EMBEDDED || bytes >= MAX_EMBEDDED_BYTES) break;
    const data = Buffer.from(match[1]!, 'base64');
    bytes += data.length;
    decoded.push(data.toString('latin1'));
  }
  return decoded;
}

/** Secrets in a version's text: the text itself, then what its `data:` URIs hold. */
export function findSecretsInContent(content: string, place: ArtifactSecretPlace = { in: 'content' }): ArtifactSecretFinding[] {
  const found = findIn(content, place, true);
  const embedded = embeddedTexts(content).flatMap(text => findIn(text, { in: 'embedded' }, false));
  const seen = new Set(found.map(f => f.rule));
  for (const finding of embedded) {
    if (!seen.has(`embedded:${finding.rule}`)) {
      seen.add(`embedded:${finding.rule}`);
      found.push(finding);
    }
  }
  return found;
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
  for (const source of [text, ...embeddedTexts(text)]) {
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
