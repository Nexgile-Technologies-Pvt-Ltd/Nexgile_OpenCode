/**
 * Secret Redaction Utilities
 *
 * Single source of truth for scrubbing credentials out of anything that
 * leaves the process boundary as diagnostics: Sentry events, debug logs,
 * audit trails. Previously this logic existed only as two hand-drifting
 * copies inside the Sentry beforeSend hooks (main + renderer).
 *
 * Semantics intentionally match the historical beforeSend behavior:
 * key-NAME based matching (a key containing token/key/secret/... is
 * redacted), not value-pattern matching.
 */

export const REDACTED_VALUE = '[REDACTED]';

/**
 * Header names whose values must never appear in logs/reports.
 * Compared case-insensitively.
 */
export const SENSITIVE_HEADER_NAMES = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-csrf-token',
  'x-gitlab-token',
  'x-hub-signature-256',
] as const;

const SENSITIVE_HEADER_SET = new Set<string>(SENSITIVE_HEADER_NAMES);

/**
 * Key-name heuristic for object scrubbing. Deliberately broad (matches
 * "monkey" via "key", "author" via "auth") — over-redacting diagnostics is
 * cheap, leaking a credential is not.
 */
const SENSITIVE_KEY_PATTERN = /token|key|secret|password|credential|auth|cookie/i;

/** True when a key name looks credential-bearing. */
export function isSensitiveKeyName(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

/**
 * Return a copy of a headers record with sensitive header VALUES replaced.
 * Non-sensitive headers pass through untouched. Key casing is preserved.
 */
export function redactSensitiveHeaders<T>(headers: Record<string, T>): Record<string, T | string> {
  const result: Record<string, T | string> = {};
  for (const [name, value] of Object.entries(headers)) {
    result[name] = SENSITIVE_HEADER_SET.has(name.toLowerCase()) ? REDACTED_VALUE : value;
  }
  return result;
}

/**
 * Mutate a headers-shaped record in place, redacting sensitive values.
 * Matches the Sentry beforeSend call shape (event.request.headers).
 */
export function redactSensitiveHeadersInPlace(headers: Record<string, unknown>): void {
  for (const name of Object.keys(headers)) {
    if (SENSITIVE_HEADER_SET.has(name.toLowerCase()) && headers[name] !== undefined) {
      headers[name] = REDACTED_VALUE;
    }
  }
}

/**
 * Mutate a flat data record in place, redacting values whose KEY matches the
 * sensitive-name heuristic. Matches the historical Sentry breadcrumb scrub.
 */
export function redactSensitiveKeysInPlace(data: Record<string, unknown>): void {
  for (const key of Object.keys(data)) {
    if (isSensitiveKeyName(key)) {
      data[key] = REDACTED_VALUE;
    }
  }
}

/**
 * Loggable form of a request URL: origin + path, with every query VALUE
 * replaced (names kept for debuggability). Query strings are a credential
 * channel for query-auth APIs (`?api_key=…`, `?access_token=…`), and origin
 * drops userinfo (`user:pass@host`) and the fragment for free. Unparseable
 * input yields a fixed placeholder — never the raw string, which is exactly
 * the case where we cannot tell what it contains.
 */
export function redactUrlForLog(url: string): string {
  try {
    const parsed = new URL(url);
    const names = [...new Set(parsed.searchParams.keys())];
    const query = names.length > 0 ? `?${names.map((n) => `${n}=${REDACTED_VALUE}`).join('&')}` : '';
    return `${parsed.origin}${parsed.pathname}${query}`;
  } catch {
    return '[unparseable-url]';
  }
}

const MAX_REDACTION_DEPTH = 8;

/**
 * Deep-copy a JSON-ish value, replacing every value whose key matches the
 * sensitive-name heuristic. Cycle-safe (cycles become '[Circular]') and
 * depth-capped. Use for audit-log payloads and error reports that embed
 * caller-provided objects.
 */
export function redactSensitiveValues<T>(value: T): T {
  // Tracks ANCESTORS of the current node, not everything ever visited: a node
  // is a cycle only when it appears on its own path. A permanent visited-set
  // would also flag diamonds (one object referenced from two keys) as
  // '[Circular]' and silently drop real data from audit payloads.
  const ancestors = new WeakSet<object>();

  const walk = (node: unknown, depth: number): unknown => {
    if (node === null || typeof node !== 'object') return node;
    if (depth >= MAX_REDACTION_DEPTH) return '[MaxDepth]';
    if (ancestors.has(node)) return '[Circular]';
    ancestors.add(node);

    try {
      if (Array.isArray(node)) {
        return node.map((item) => walk(item, depth + 1));
      }

      const result: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(node)) {
        result[key] = isSensitiveKeyName(key) ? REDACTED_VALUE : walk(entry, depth + 1);
      }
      return result;
    } finally {
      ancestors.delete(node);
    }
  };

  return walk(value, 0) as T;
}

/**
 * Value patterns that look like credentials inside free text (log lines,
 * stderr of MCP servers). Each match keeps its prefix (the key name or
 * scheme) so the line stays readable.
 */
const TEXT_SECRET_PATTERNS: Array<[RegExp, string]> = [
  // Authorization: Bearer abc / Basic abc
  [/\b(authorization\s*[:=]\s*)(?:bearer|basic|token)?\s*[^\s,;"']+/gi, `$1${REDACTED_VALUE}`],
  [/\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, `$1${REDACTED_VALUE}`],
  // api_key=..., "token": "...", password: ...
  [/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|passwd|token)["']?\s*[:=]\s*["']?)[^\s"',;&]+/gi, `$1${REDACTED_VALUE}`],
  // Well-known token shapes
  [/\b(sk-(?:ant-)?)[A-Za-z0-9_-]{16,}/g, `$1${REDACTED_VALUE}`],
  // GitHub tokens: classic `ghs_` + 36 letters and digits, and the stateless installation token
  // `ghs_<app id>_<JWT>` (dots, dashes and underscores) GitHub began rolling out on 2026-04-27.
  [/\b(gh[pousr]_)[A-Za-z0-9_.-]{20,}/g, `$1${REDACTED_VALUE}`],
  [/\b(xox[abprs]-)[A-Za-z0-9-]{10,}/g, `$1${REDACTED_VALUE}`],
  [/\b(AKIA)[A-Z0-9]{16}\b/g, `$1${REDACTED_VALUE}`],
  // user:password@host in URLs
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, `$1${REDACTED_VALUE}@`],
];

/**
 * Redact credential-looking values inside free text. Value-pattern based
 * (unlike the key-name helpers above) because log lines have no keys.
 */
export function redactSecretsInText(text: string): string {
  let out = text;
  for (const [pattern, replacement] of TEXT_SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/** Who the app runs as, for {@link redactEventInPlace}. Both optional: the renderer knows neither name. */
export interface EventRedactionContext {
  /** The home folder, e.g. `os.homedir()` */
  home?: string;
  /** The OS user name, e.g. `os.userInfo().username`; ignored when shorter than 3 characters */
  userName?: string;
  /** Compare paths in any letter case: true on Windows and macOS (the default), false on Linux */
  caseInsensitive?: boolean;
}

/** What replaces the home folder, the user name and an email address in a crash report. */
export const HOME_PLACEHOLDER = '~';
export const USER_PLACEHOLDER = '<user>';
export const EMAIL_PLACEHOLDER = '<email>';

/**
 * An email address inside free text (DSK-08: no email in a crash report). The part before `@` must not follow
 * another address character or a path separator, so `node_modules/@scope/pkg`, `assets/icon@2x.png` and
 * `pkg@1.2.3` (no letters after the last dot) stay; a home folder named like an address is already `~`.
 */
const EMAIL_PATTERN = /(?<![A-Za-z0-9._%+\-/\\])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9-])/g;

/**
 * Keys whose values are the person's own words or files (a prompt, a message, a file's text), not
 * diagnostics. In `extra` and breadcrumb `data`, their values are removed whatever they hold.
 */
const CONTENT_KEY_PATTERN = /prompt|^(?:content|contents|text|input|inputs|messages|query|body|transcript|response|completion|output)$/i;

const MAX_EVENT_DEPTH = 12;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The spellings a home folder takes in a report: as given, with `/` or `\`, and URL-encoded. */
function homeSpellings(home: string): string[] {
  const trimmed = home.replace(/[\\/]+$/, '');
  if (trimmed.length < 2) return [];
  const forward = trimmed.replace(/\\/g, '/');
  const backward = trimmed.replace(/\//g, '\\');
  const spellings = new Set([trimmed, forward, backward]);
  try {
    spellings.add(encodeURI(forward));
  } catch {
    // a lone surrogate: no encoded spelling
  }
  // Longest first, so a longer spelling is replaced before a shorter one inside it
  return [...spellings].sort((a, b) => b.length - a.length);
}

/** Builds the string redaction a report's text gets: home folder, user name, credentials, then email addresses. */
export function eventTextRedactor(context: EventRedactionContext): (text: string) => string {
  const flags = context.caseInsensitive === false ? 'g' : 'gi';
  const home = context.home ? homeSpellings(context.home) : [];
  const homePattern = home.length ? new RegExp(home.map(escapeRegExp).join('|'), flags) : undefined;
  const userName = context.userName?.trim();
  // The name only where it is not part of a longer word ("dev" stays in "devtools")
  const userPattern = userName && userName.length >= 3
    ? new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(userName)}(?![\\p{L}\\p{N}_])`, 'giu')
    : undefined;
  return (text: string) => {
    let out = text;
    if (homePattern) out = out.replace(homePattern, HOME_PLACEHOLDER);
    if (userPattern) out = out.replace(userPattern, USER_PLACEHOLDER);
    return redactSecretsInText(out).replace(EMAIL_PATTERN, EMAIL_PLACEHOLDER);
  };
}

/**
 * Remove personal data from a Sentry event in place before it is sent (DSK-08). Every string in it
 * (exception values, stack frame `filename`, `abs_path` and `module`, `message`, breadcrumb
 * messages, `extra`, `contexts`, `tags`, debug image paths) loses the home folder (to `~`), the
 * OS user name (to `<user>`), credential-looking values (`[REDACTED]`, as Export logs does) and email
 * addresses (to `<email>`);
 * frame paths keep their file names and line numbers, and are rewritten the same way as the debug
 * images, so source maps still match. Values of content keys (a prompt, a message's text) in
 * `extra` and breadcrumb `data` are removed, and `server_name` (the machine's name) is dropped.
 */
export function redactEventInPlace<E extends object>(event: E, context: EventRedactionContext = {}): E {
  const redact = eventTextRedactor(context);
  const ancestors = new WeakSet<object>();

  const walk = (node: unknown, depth: number, dropContent: boolean): unknown => {
    if (typeof node === 'string') return redact(node);
    if (node === null || typeof node !== 'object' || depth >= MAX_EVENT_DEPTH || ancestors.has(node)) return node;
    ancestors.add(node);
    try {
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) node[i] = walk(node[i], depth + 1, dropContent);
        return node;
      }
      const record = node as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        const value = record[key];
        if (dropContent && value !== null && value !== undefined && CONTENT_KEY_PATTERN.test(key)) {
          record[key] = REDACTED_VALUE;
        } else {
          record[key] = walk(value, depth + 1, dropContent);
        }
      }
      return node;
    } finally {
      ancestors.delete(node);
    }
  };

  const record = event as Record<string, unknown>;
  delete record.server_name;
  for (const key of Object.keys(record)) {
    if (key === 'breadcrumbs' && Array.isArray(record.breadcrumbs)) {
      for (const crumb of record.breadcrumbs as Array<Record<string, unknown>>) {
        if (!crumb || typeof crumb !== 'object') continue;
        for (const field of Object.keys(crumb)) crumb[field] = walk(crumb[field], 1, field === 'data');
      }
    } else {
      record[key] = walk(record[key], 0, key === 'extra');
    }
  }
  return event;
}
