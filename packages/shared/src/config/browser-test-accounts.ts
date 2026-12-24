/**
 * Test accounts the agent signs in with, by name (BRW-12, issue #138).
 *
 * An approved `.nexgile/browser.json` names where each account's values live (`secret:<key>`,
 * `env:<NAME>`, `op://…`, `vault:<name>/<key>`, `seed`/`generate`, or a plain email or user name).
 * The agent types a NAME such as `STAGING_ADMIN_PASSWORD`, the browser swaps the value in as it
 * types, and every result is scrubbed of the values it typed, so the transcript never holds one.
 *
 * Node-only (it reads `.env` files, the keychain and runs vault commands); the pure parts are
 * exported for tests.
 */

import { execFile } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ACCOUNT_FIELDS,
  fillName,
  parseSecretRef,
  type AccountField,
  type BrowserEnvironment,
  type ParsedBrowserProjectFile,
  type SecretRef,
} from './browser-project-file.ts'
import { parseSitePattern, siteMatchesPattern } from './browser-site-policy.ts'
import { getBrowserSecret } from './browser-credentials.ts'

/** What the agent typed when it typed a fill name. */
export interface BrowserFillTarget {
  name: string
  environment: BrowserEnvironment
  account: string
  field: AccountField
  ref: SecretRef
}

/** A fill name: upper case letters, digits and `_`, as `fillName` builds them. */
const FILL_NAME = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/

/** The account field a fill name stands for, or null when the text is not one of the file's names. */
export function findFillTarget(parsed: ParsedBrowserProjectFile, text: string): BrowserFillTarget | null {
  const name = text.trim()
  if (!FILL_NAME.test(name)) return null
  for (const environment of parsed.environments) {
    for (const [account, config] of Object.entries(environment.accounts)) {
      for (const field of ACCOUNT_FIELDS) {
        const raw = config[field]
        if (raw === undefined || fillName(environment.name, account, field) !== name) continue
        const ref = parseSecretRef(raw, field)
        if (!ref.ok) throw new Error(`${name} cannot be filled: environments.${environment.name}.accounts.${account}.${field} in .nexgile/browser.json is not valid (${ref.message})`)
        return { name, environment, account, field, ref: ref.ref }
      }
    }
  }
  return null
}

/** The hosts an environment's pages are on: its address and its sites. */
function environmentPatterns(environment: BrowserEnvironment) {
  const patterns = []
  if (environment.url) {
    try {
      const url = new URL(environment.url)
      const parsed = parseSitePattern(`${url.protocol}//${url.host}`)
      if (parsed.ok) patterns.push(parsed.pattern)
    } catch {
      // checked when the file was read
    }
  }
  for (const site of environment.sites) {
    if (site.trim().startsWith('!')) continue
    const parsed = parseSitePattern(site)
    if (parsed.ok) patterns.push(parsed.pattern)
  }
  return patterns
}

/** The environment a page belongs to: the first whose address or sites match it. */
export function environmentForUrl(parsed: ParsedBrowserProjectFile, rawUrl: string): BrowserEnvironment | null {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return parsed.environments.find(environment => environmentPatterns(environment).some(pattern => siteMatchesPattern(url, pattern))) ?? null
}

/** Whether a cookie's domain belongs to the environment (so a saved sign-in keeps it). */
export function cookieBelongsToEnvironment(environment: BrowserEnvironment, cookieDomain: string): boolean {
  const domain = cookieDomain.replace(/^\./, '').toLowerCase()
  if (!domain) return false
  const patterns = environmentPatterns(environment)
  for (const scheme of ['https', 'http']) {
    try {
      if (patterns.some(pattern => siteMatchesPattern(new URL(`${scheme}://${domain}/`), pattern))) return true
    } catch {
      return false
    }
  }
  // A cookie for the parent domain (`.example.com`) of the environment's host
  if (environment.url) {
    try {
      const host = new URL(environment.url).hostname.toLowerCase()
      if (host === domain || host.endsWith(`.${domain}`)) return true
    } catch {
      // checked when the file was read
    }
  }
  return false
}

/** The names the agent may type, per environment, with the plain values (email, user name) it may see. */
export function listFillNames(parsed: ParsedBrowserProjectFile): Array<{ environment: BrowserEnvironment; names: Array<{ name: string; field: AccountField; shown?: string }> }> {
  return parsed.environments
    .map(environment => ({
      environment,
      names: Object.entries(environment.accounts).flatMap(([account, config]) =>
        ACCOUNT_FIELDS.filter(field => config[field] !== undefined).map((field) => {
          const ref = parseSecretRef(config[field], field)
          return {
            name: fillName(environment.name, account, field),
            field,
            ...(ref.ok && ref.ref.kind === 'literal' ? { shown: ref.ref.value } : {}),
          }
        })),
    }))
    .filter(entry => entry.names.length > 0)
}

/** The note that tells the agent which names it may type (once per browser session). */
export function testAccountsNote(parsed: ParsedBrowserProjectFile): string | null {
  const environments = listFillNames(parsed)
  if (environments.length === 0) return null
  const lines = environments.map(({ environment, names }) =>
    `- ${environment.name} (${environment.kind}${environment.url ? `, ${environment.url}` : ''}): ${names.map(n => n.shown ? `${n.name} (${n.shown})` : n.name).join(', ')}`)
  return [
    'Test accounts of this project (.nexgile/browser.json). To fill one of these values, pass its NAME as the text of `type` or `fill` (for example `fill @e3 STAGING_ADMIN_PASSWORD`): the browser types the value, only on that environment\'s pages, and never shows it to you. Never ask the user for these values.',
    ...lines,
  ].join('\n')
}

/** The note for a file that has test accounts the user has not approved. */
export function unapprovedAccountsNote(parsed: ParsedBrowserProjectFile): string | null {
  return listFillNames(parsed).length > 0
    ? 'This project\'s .nexgile/browser.json has test accounts, but the user has not approved the file (or it changed since), so their names fill nothing. They approve it in Settings > Browser.'
    : null
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/** `KEY=value` lines of a `.env` file (quotes removed, `#` comments and `export ` ignored). */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!match) continue
    let value = match[2]!
    const quote = value[0]
    if ((quote === '"' || quote === '\'') && value.endsWith(quote) && value.length >= 2) {
      value = value.slice(1, -1)
      if (quote === '"') value = value.replace(/\\n/g, '\n')
    } else {
      value = value.replace(/\s+#.*$/, '').trim()
    }
    out[match[1]!] = value
  }
  return out
}

/** The project's `.env.local` then `.env`, read when a name needs them. */
function readProjectEnv(folder: string, name: string): string | undefined {
  for (const file of ['.env.local', '.env']) {
    try {
      const values = parseDotEnv(readFileSync(join(folder, file), 'utf8'))
      if (values[name] !== undefined) return values[name]
    } catch {
      // no such file
    }
  }
  return undefined
}

function decodeBase32(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const clean = input.toUpperCase().replace(/[\s=-]/g, '')
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const char of clean) {
    const index = alphabet.indexOf(char)
    if (index === -1) throw new Error('The authenticator key is not base32.')
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

/**
 * The current code of an authenticator (RFC 6238: SHA-1, 6 digits, 30 seconds). The key is the
 * base32 secret, or an `otpauth://` address carrying one.
 */
export function totpCode(key: string, now = Date.now()): string {
  let secret = key.trim()
  if (secret.toLowerCase().startsWith('otpauth://')) {
    const fromUri = new URL(secret).searchParams.get('secret')
    if (!fromUri) throw new Error('The authenticator address has no secret.')
    secret = fromUri
  }
  const counter = Math.floor(now / 1000 / 30)
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(counter))
  const hmac = createHmac('sha1', decodeBase32(secret)).update(message).digest()
  const offset = hmac[hmac.length - 1]! & 0x0f
  const binary = ((hmac[offset]! & 0x7f) << 24) | (hmac[offset + 1]! << 16) | (hmac[offset + 2]! << 8) | hmac[offset + 3]!
  return String(binary % 1_000_000).padStart(6, '0')
}

function runCommand(program: string, args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // argv only, never a shell; a vault that does not answer in time fails
    execFile(program, args, { cwd, timeout: 20_000, maxBuffer: 64 * 1024, windowsHide: true }, (error, stdout) => {
      if (error) {
        const code = (error as NodeJS.ErrnoException).code
        reject(new Error(code === 'ENOENT' ? `${program} is not installed or not on PATH.` : `${program} failed (${error.message.split('\n')[0]}).`))
        return
      }
      resolve(String(stdout).replace(/\r?\n$/, ''))
    })
  })
}

export interface ResolveFillContext {
  folder: string
  parsed: ParsedBrowserProjectFile
  /** Passwords `seed` and `generate` made for this browser session, by name. */
  generated: Map<string, string>
}

/** The value behind a fill name. Errors never carry a value. */
export async function resolveFillValue(target: BrowserFillTarget, context: ResolveFillContext): Promise<string> {
  const value = await resolveAccountValue(target, context)
  return target.field === 'authenticator' ? totpCode(value) : value
}

/**
 * The stored value behind an account field, as written: an authenticator's key, not its current
 * code. `run_journeys` (BRW-09) hands these to a rerun as `E2E_` variables. Errors never carry a value.
 */
export async function resolveAccountValue(target: Pick<BrowserFillTarget, 'name' | 'ref' | 'field'>, context: ResolveFillContext): Promise<string> {
  const { ref, name } = target
  let value: string | undefined
  switch (ref.kind) {
    case 'literal':
      value = ref.value
      break
    case 'secret':
      value = (await getBrowserSecret(ref.key)) ?? undefined
      if (!value) throw new Error(`${name} has no value yet: set secret:${ref.key} in Settings > Browser > Test accounts.`)
      break
    case 'env':
      value = process.env[ref.name] ?? readProjectEnv(context.folder, ref.name)
      if (!value) throw new Error(`${name} has no value: set the environment variable ${ref.name}, or add it to the project's .env file.`)
      break
    case 'op':
      value = await runCommand('op', ['read', ref.ref], context.folder)
      break
    case 'vault': {
      const command = context.parsed.vaults[ref.vault]
      if (!command) throw new Error(`${name} cannot be filled: .nexgile/browser.json has no vault named "${ref.vault}".`)
      value = await runCommand(command[0]!, command.slice(1).map(arg => arg === '{key}' ? ref.key : arg), context.folder)
      break
    }
    case 'seed':
    case 'generate': {
      value = context.generated.get(name)
      if (!value) {
        value = `Nx-${randomBytes(12).toString('base64url')}9!`
        context.generated.set(name, value)
      }
      break
    }
  }
  if (!value) throw new Error(`${name} has no value.`)
  return value
}

/** Written the same way everywhere: in an address, a form, JSON and HTML. */
const PLAIN_VALUE = /^[A-Za-z0-9._-]+$/

/** The ways a result shows a value: as typed, in an address or a sent form, in JSON, in HTML, and with its spaces run together. */
function shownForms(value: string): string[] {
  if (PLAIN_VALUE.test(value)) return [value]
  const html = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const forms = [
    value,
    new URLSearchParams({ v: value }).toString().slice(2),
    JSON.stringify(value).slice(1, -1),
    html,
    html.replace(/"/g, '&quot;'),
    html.replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
    value.replace(/\s+/g, ' ').trim(),
  ]
  try {
    forms.push(encodeURIComponent(value))
  } catch {
    // Half of a surrogate pair: no address can hold it
  }
  return [...new Set(forms)].filter(form => form.length >= 3)
}

/** Where a result was cut short ("You typed hunter2-se…"), and from how many characters a piece of a value beside it counts. */
const CUT = /…|\.\.\./g
const CUT_PIECE_MIN = 4

/** The text before and after each cut, without the piece of a value that the cut left there. */
function redactCutPieces(text: string, forms: ReadonlyArray<readonly [form: string, name: string]>): string {
  let out = ''
  let copied = 0
  for (const cut of text.matchAll(CUT)) {
    const start = cut.index
    const end = start + cut[0].length
    let before: { from: number; name: string } | null = null
    let after: { to: number; name: string } | null = null
    for (const [form, name] of forms) {
      for (let length = Math.min(form.length - 1, start - copied); length >= CUT_PIECE_MIN && (!before || start - length < before.from); length--) {
        if (text[start - 1] === form[length - 1] && text.startsWith(form.slice(0, length), start - length)) before = { from: start - length, name }
      }
      for (let length = Math.min(form.length - 1, text.length - end); length >= CUT_PIECE_MIN && (!after || end + length > after.to); length--) {
        if (text[end] === form[form.length - length] && text.startsWith(form.slice(-length), end)) after = { to: end + length, name }
      }
    }
    if (before) {
      out += `${text.slice(copied, before.from)}[${before.name}]`
      copied = start
    }
    if (after) {
      out += `${text.slice(copied, end)}[${after.name}]`
      copied = after.to
    }
  }
  return copied === 0 ? text : out + text.slice(copied)
}

/**
 * Text with every value typed by name replaced by `[NAME]`, longest first, so a result, an error or a page that echoes a
 * value never shows it: also not as an address, a form or JSON writes it, and not the piece of it that is left where a
 * result was cut short.
 */
export function redactFilledValues(text: string, values: ReadonlyMap<string, string>): string {
  if (!text || values.size === 0) return text
  const forms = [...values.entries()]
    .filter(([value]) => value.length >= 3)
    .flatMap(([value, name]) => shownForms(value).map(form => [form, name] as const))
    .sort((a, b) => b[0].length - a[0].length)
  let out = text
  for (const [form, name] of forms) {
    if (out.includes(form)) out = out.split(form).join(`[${name}]`)
  }
  return redactCutPieces(out, forms)
}
