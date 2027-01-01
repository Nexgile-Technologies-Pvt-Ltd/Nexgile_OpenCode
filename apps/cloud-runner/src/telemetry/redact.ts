/**
 * Redaction for every line the runner writes (RUN-12 step 2). A line never holds a secret, whatever a caller passes:
 *
 * 1. the exact value of every secret the runner holds, registered with `registerSecretValue` by the code that loads it
 *    (workspace secrets, RUN-04; GitHub tokens, RUN-03; the platform's OAuth values; the browser proxy's password,
 *    RUN-06), longest first, so a key with no known shape is still caught (`[redacted:registered]`);
 * 2. the runner's rules for what the shared rules miss: JWTs, any `Bearer` token, the platform's `nrb_`/`nrs_`/`ngp_`/
 *    `ngs_` tokens, GitHub tokens of any length (the stateless `ghs_<app id>_<JWT>` too), GitLab tokens (`glpat-`),
 *    Atlassian's (`ATCTT` of Bitbucket, `ATATT`) and Google access tokens (`ya29.`), a password in a URL, and any email address (OPS-04's PII rule, `[redacted:email]`);
 * 3. `ARTIFACT_SECRET_RULES` (ART-23: AWS keys, private key blocks, `sk-`, Stripe, GitHub, Slack, Google keys);
 * 4. the shapes of the shared `redactSecretsInText` (`Authorization: …`, `api_key=…`, `password: …`, short `sk-` keys),
 *    written here as runner rules so each match names its rule and an earlier marker is never replaced again.
 *
 * Each match becomes `[redacted:<rule id>]`. Values under a credential key name (`token`, `apiKey`, `password`,
 * `authorization`, `credential`, `secret`, `cookie`, `privateKey` and names ending in those, any case, `_` and `-`
 * ignored) become `[redacted:key]` whatever they hold; counters such as `inputTokens` or `maxTokens` keep their numbers.
 *
 * `registerSecretValue` keeps values of 4 characters or more (RUN-04's minimum; the issue proposes 8, but a shorter
 * minimum never lets a registered value through) and at most 2,000 of them, the oldest dropped first.
 */
import { ARTIFACT_SECRET_RULES } from '@nexgile/shared/artifacts/secret-check'
import { EMAIL_ADDRESS } from '@nexgile/shared/telemetry/log-schema'

export const MIN_REDACTED_SECRET_LENGTH = 4
export const MAX_REDACTED_SECRETS = 2_000

export interface RedactionRule {
  id: string
  pattern: RegExp
  /** What replaces a match; `$1` keeps a prefix such as `Bearer `. Default `[redacted:<id>]`. */
  replacement?: string
  /** Lower-case texts one of which a match always holds: the pattern is skipped when the text has none (speed). */
  hints?: readonly string[]
}

export const marker = (id: string): string => `[redacted:${id}]`
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * OPS-07: no file path of a repository in a line. The engine names the files its agent edits; the checkout's own
 * folder (`<the workspace>/<owner>/<repository>`) stays. In quotes a path may hold spaces.
 */
function pathRules(workspace: string, hints?: readonly string[], separator = String.raw`\/`, flags = 'g'): RedactionRule[] {
  const name = String.raw`[^\s"'\`/\\]+`
  const checkout = `${workspace}${separator}${name}${separator}${name}${separator}`
  return [
    { id: 'path', pattern: new RegExp(String.raw`(["'\`]${checkout})(?![\\/]*\[redacted:)[^"'\`\n]+`, flags), replacement: `$1${marker('path')}`, hints },
    { id: 'path', pattern: new RegExp(String.raw`(${checkout})(?![\\/]*\[redacted:)[^\s"'\`,;)\]}]+`, flags), replacement: `$1${marker('path')}`, hints },
  ]
}

/** The runner's own rules, run before ART-23's (they are broader for the runner's tokens). */
export const RUNNER_SECRET_RULES: readonly RedactionRule[] = [
  // `Authorization: <scheme> <value>` (and Proxy-Authorization), whatever the scheme
  { id: 'authorization', pattern: /\b((?:proxy-)?authorization\s*[:=]\s*)(?:(?:bearer|basic|token|digest)\s+)?(?!\[redacted:)[^\s,;"'\[]+/gi, replacement: `$1${marker('authorization')}`, hints: ['authorization'] },
  // Any token after "Bearer" (also the short `Bearer abc.def` the shared rules need 8+ or 20+ characters for)
  { id: 'bearer', pattern: /\b(bearer)\s+[A-Za-z0-9._~+/-]+=*/gi, replacement: `$1 ${marker('bearer')}`, hints: ['bearer'] },
  // A JWT (`eyJ…` header, then up to two more parts) and any fragment that starts like one
  { id: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{4,}(?:\.[A-Za-z0-9_-]*){0,2}/g, hints: ['eyj'] },
  // The platform's tokens: bootstrap and session credentials (PLT-15), personal and service tokens (PLT-09)
  { id: 'platform-token', pattern: /\b(?:nrb|nrs|ngp|ngs)_[A-Za-z0-9_.~+/=-]{4,}/g, hints: ['nrb_', 'nrs_', 'ngp_', 'ngs_'] },
  // GitHub tokens of any length, the stateless installation token `ghs_<app id>_<JWT>` included (RUN-03)
  { id: 'github-token', pattern: /\bgh[pousr]_[A-Za-z0-9_.-]{8,}/g, hints: ['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_'] },
  { id: 'github-token', pattern: /\bgithub_pat_[A-Za-z0-9_]{8,}/g, hints: ['github_pat_'] },
  // GitLab personal, deploy, runner, pipeline-trigger and CI job tokens (RUN-19)
  { id: 'gitlab-token', pattern: /\bgl(?:pat|dt|rt|ptt|cbt|oas)-[A-Za-z0-9_-]{8,}/g, hints: ['gl'] },
  // Bitbucket's access tokens and a person's Atlassian API tokens (RPO-4)
  { id: 'atlassian-token', pattern: /\bAT[AC]TT[A-Za-z0-9_=-]{8,}/g, hints: ['atctt', 'atatt'] },
  // Google OAuth access tokens
  { id: 'google-access-token', pattern: /\bya29\.[A-Za-z0-9_-]{8,}/g, hints: ['ya29.'] },
  // scheme://user:password@host
  { id: 'url-credentials', pattern: /(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@'"<>]{1,64}:)(?!\[redacted:)[^\s@/'"<>]{1,256}@/gi, replacement: `$1${marker('url-credentials')}@`, hints: ['://'] },  // OPS-04's PII rule: no email address in a line (an SSH remote such as git@github.com:owner/repo is no person's)
  { id: 'email', pattern: EMAIL_ADDRESS, hints: ['@'] },
  ...pathRules(String.raw`\/data\/workspace`, ['/data/workspace/']),
]

/** ART-23's rules as global patterns, each replacing with its own id. */
const ARTIFACT_RULES: readonly RedactionRule[] = ARTIFACT_SECRET_RULES.map(rule => ({
  id: rule.id,
  pattern: new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`),
}))

/** The shared rule's broader shapes, run last so a token a narrower rule knows keeps that rule's id. */
export const FALLBACK_RULES: readonly RedactionRule[] = [
  // `api_key=…`, `"token": "…"`, `password: …` (the shared rule's names)
  { id: 'key-value', pattern: /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|passwd|token)["']?\s*[:=]\s*["']?)(?!\[redacted:)[^\s"',;&\[]+/gi, replacement: `$1${marker('key-value')}`, hints: ['key', 'token', 'secret', 'passw'] },
  // `sk-` keys of 16 characters or more holding a digit (ART-23's rule needs 24; a CSS class has no digit)
  { id: 'api-key', pattern: /\bsk-(?:ant-|proj-)?(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{16,}/g, hints: ['sk-'] },
]

export const ALL_RULES: readonly RedactionRule[] = [...RUNNER_SECRET_RULES, ...ARTIFACT_RULES, ...FALLBACK_RULES]

let rules = ALL_RULES
/** MCH-11: on a company's own Windows or Mac the workspace lies at `folder`, which Windows writes with either stroke, and Git Bash as `/c/…`. Null: as in a container. */
export function setRedactedWorkspace(folder: string | null): void {
  const separator = String.raw`[\\/]+`
  const parts = (folder ?? '').split(/[\\/]+/).map((part, at) => (at === 0 && /^[a-z]:$/i.test(part) ? `(?:${part}|/${part[0]})` : escapeRegExp(part)))
  rules = folder === null ? ALL_RULES : [...pathRules(parts.join(separator), undefined, separator, 'gi'), ...ALL_RULES]
}

// ---------------------------------------------------------------------------
// Registered values

const secretValues = new Set<string>()
let valuesPattern: RegExp | null = null
let valuesDirty = false
let added = 0

/** Keep `value` out of every line from now on (values under 4 characters are ignored: they would hide ordinary words). */
export function registerSecretValue(value: string | undefined | null): void {
  if (typeof value !== 'string' || value.length < MIN_REDACTED_SECRET_LENGTH || secretValues.has(value)) return
  if (secretValues.size >= MAX_REDACTED_SECRETS) secretValues.delete(secretValues.values().next().value!)
  secretValues.add(value)
  valuesDirty = true
  added++
}

/** Tests only. */
export function clearSecretValues(): void {
  secretValues.clear()
  valuesPattern = null
  valuesDirty = false
}

/** Another number whenever there is another value. */
export const secretValuesNow = (): number => added

export function registeredSecretCount(): number {
  return secretValues.size
}

function registeredPattern(): RegExp | null {
  if (valuesDirty) {
    // Longest first, so a value that holds another is replaced whole
    const sorted = [...secretValues].sort((a, b) => b.length - a.length)
    valuesPattern = sorted.length > 0 ? new RegExp(sorted.map(escapeRegExp).join('|'), 'g') : null
    valuesDirty = false
  }
  return valuesPattern
}

// ---------------------------------------------------------------------------
// Text

/** The same text with `mark` in the place of every registered value, and nothing else changed: for what a person reads and no log keeps. */
export function withoutSecretValues(text: string, mark: string): string {
  const values = registeredPattern()
  return values ? text.replace(values, () => mark) : text
}

/** A line's free text with every secret replaced (idempotent: a marker matches no rule). */
export function redactText(text: string): string {
  if (text.length === 0) return text
  let out = text
  const values = registeredPattern()
  if (values) out = out.replace(values, marker('registered'))
  let lower: string | undefined
  for (const rule of rules) {
    if (rule.hints) {
      lower ??= out.toLowerCase()
      if (!rule.hints.some(hint => lower!.includes(hint))) continue
    }
    rule.pattern.lastIndex = 0
    const next = out.replace(rule.pattern, rule.replacement ?? marker(rule.id))
    if (next !== out) {
      out = next
      lower = undefined
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Fields

/** Key names whose value is a credential whatever it holds (compared lower-case, `_` and `-` removed). */
const SECRET_KEY_ENDINGS = ['token', 'apikey', 'password', 'passwd', 'passphrase', 'authorization', 'credential', 'credentials', 'secret', 'cookie', 'privatekey', 'sessionkey']
const SECRET_KEYS_EXACT = new Set(['auth', 'key', 'pat', 'jwt', 'bearer', 'setcookie'])

/** True for `token`, `apiKey`, `api_key`, `Authorization`, `clientSecret`, `githubToken`… never for `inputTokens` or `tokenUsage`. */
export function isSecretKeyName(key: string): boolean {
  const k = key.toLowerCase().replace(/[_-]/g, '')
  return SECRET_KEYS_EXACT.has(k) || SECRET_KEY_ENDINGS.some(ending => k.endsWith(ending))
}

export const KEY_MARKER = marker('key')
const MAX_DEPTH = 8

/**
 * A field value made safe to write: strings redacted, credential keys replaced at any depth, errors as
 * `{ name, message, stack, code?, cause? }`, bigints as strings, functions and symbols as their kind,
 * cycles as `[circular]`, depth past 8 as `[depth]`.
 */
export function redactValue(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): unknown {
  if (value === null || value === undefined) return value
  switch (typeof value) {
    case 'string': return redactText(value)
    case 'number': return Number.isFinite(value) ? value : String(value)
    case 'boolean': return value
    case 'bigint': return value.toString()
    case 'symbol': return '[symbol]'
    case 'function': return '[function]'
  }
  const obj = value as object
  if (obj instanceof Error) return serializeError(obj, depth, seen)
  if (obj instanceof Date) return Number.isNaN(obj.getTime()) ? 'Invalid Date' : obj.toISOString()
  if (seen.has(obj)) return '[circular]'
  if (depth >= MAX_DEPTH) return '[depth]'
  seen.add(obj)
  try {
    if (Array.isArray(obj)) {
      const out = obj.slice(0, 200).map(item => redactValue(item, depth + 1, seen))
      if (obj.length > 200) out.push(`[${obj.length - 200} more]`)
      return out
    }
    if (obj instanceof Map) return redactValue(Object.fromEntries([...obj.entries()].map(([k, v]) => [String(k), v])), depth, seen)
    if (obj instanceof Set) return redactValue([...obj], depth, seen)
    if (ArrayBuffer.isView(obj) || obj instanceof ArrayBuffer) return `[${(obj as ArrayBufferLike).byteLength} bytes]`
    const out: Record<string, unknown> = {}
    let count = 0
    for (const key of Object.keys(obj)) {
      if (++count > 200) {
        out['…'] = 'more keys'
        break
      }
      let entry: unknown
      try {
        entry = (obj as Record<string, unknown>)[key]
      } catch {
        entry = '[unreadable]'
      }
      // A yes/no (`hasToken: true`) or an empty value says nothing secret; anything else under a credential name goes
      out[redactText(key)] = isSecretKeyName(key) && entry !== undefined && entry !== null && entry !== '' && typeof entry !== 'boolean' ? KEY_MARKER : redactValue(entry, depth + 1, seen)
    }
    return out
  } finally {
    seen.delete(obj)
  }
}

export interface SerializedError {
  name: string
  message: string
  stack?: string
  code?: string | number
  cause?: SerializedError | unknown
}

function safeRead<T>(read: () => T, fallback: T): T {
  try {
    return read()
  } catch {
    return fallback
  }
}

/** An error as log fields, every text redacted; `cause` followed 4 levels deep. Never throws. */
export function serializeError(err: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): SerializedError {
  if (!(err instanceof Error)) {
    if (err !== null && typeof err === 'object') {
      const message = safeRead(() => (typeof (err as { message?: unknown }).message === 'string' ? (err as { message: string }).message : JSON.stringify(redactValue(err))), '[unreadable]')
      return { name: 'NonError', message: redactText(String(message)) }
    }
    return { name: 'NonError', message: redactText(String(err)) }
  }
  const name = safeRead(() => String(err.name || 'Error'), 'Error')
  const message = safeRead(() => String(err.message ?? ''), '[unreadable message]')
  const stack = safeRead(() => (typeof err.stack === 'string' ? err.stack : undefined), undefined)
  const out: SerializedError = { name: redactText(name), message: redactText(message) }
  if (stack) out.stack = redactText(stack)
  const code = safeRead(() => (err as { code?: unknown }).code, undefined)
  if (typeof code === 'string' || typeof code === 'number') out.code = typeof code === 'string' ? redactText(code) : code
  const cause = safeRead(() => err.cause, undefined)
  if (cause !== undefined && cause !== err && depth < 4 && !(typeof cause === 'object' && cause !== null && seen.has(cause))) {
    if (typeof cause === 'object' && cause !== null) seen.add(cause)
    out.cause = serializeError(cause, depth + 1, seen)
  }
  return out
}
