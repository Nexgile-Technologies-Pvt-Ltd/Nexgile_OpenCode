/**
 * Keeps the values of secrets out of what an agent's tools answer.
 *
 * A workspace's secrets and a project's reach every command as environment variables, so `env`, a build that prints its
 * settings or a failing `curl -v` puts their values into the tool's result: into the chat, its file on disk, what the
 * AI provider is sent, and in front of everyone who can open the workspace. They are replaced by `[secret NAME]` there,
 * which still tells the agent which value stood in that place.
 *
 * - The tools that read and change files are left as they are (`answersWithFileText`): an edit must match the file's
 *   text. A command that prints a file is masked.
 * - A value that ordinary text could hold is not masked (`isMaskable`): with `postgres` as a database password every
 *   mention of PostgreSQL would become a placeholder.
 * - This is against accidents. A command that wants to send a value somewhere can encode it first; what stops that is
 *   the network allow-list (RUN-09).
 * - A tool cuts a long text, perhaps in the middle of a value. So the text of a command is masked while it comes, before anything cuts it or writes it into a file
 *   (`MaskedStream`); where the engine does that itself, what is left of a value at the place of the cut is masked too.
 * - In the cloud the files into which an engine writes what its commands printed are masked when they are read, whoever reads them (`isEngineOutput`).
 *
 * The same holds for what else a command's output reaches: a hook's answer, a skill's `!` command, a thread's setup, and
 * the output of a project's Run and Run setup on its page (`commandSecrets`). A person's own terminal shows everything.
 *
 * A sign-in to a cloud account (MCH-13) is no variable and is renewed all the time, so it is known by what stands in it (`maskCloudSignIns`).
 *
 * The own secrets of the people in a workspace (CTL-8) are masked in everybody's chats, whoever's they are: one that somebody's program wrote into a file of the
 * shared folder comes up in the chat of whoever looks at that file.
 *
 * Of what a person brought along themselves, in the shell that `nexgile` is used from or in the environment of the app, nobody said which is a secret: their
 * names and values do (`secret-names.ts`). They are masked too, or a token for a registry would stand in the log of a build server.
 *
 * The names of the variables that are secret travel in `SECRET_ENV_NAMES_ENV` with the variables themselves.
 */
import { SECRET_ENV_NAMES_ENV } from '../sandbox/command-env.ts'
import { SESSION_IDENTITY_ENV } from '../sandbox/session-identity.ts'
import { ownSecretsKnown } from '../sandbox/session-secrets.ts'
import { isEngineOutput } from './core/engine-output.ts'
import { getSecretCommandEnv, replacedSecrets } from './extra-env.ts'
import { secretNamesOf } from './secret-names.ts'
import { spellingsOf } from './secret-spellings.ts'

export { SECRET_ENV_NAMES_ENV }

export interface SecretMask {
  (text: string): string
  /** Where something that is hidden begins that goes on behind the end of this text, perhaps; the length of the text when nothing does. */
  opensAt(text: string): number
}

const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Grep', 'Glob', 'LS', 'Ls', 'Find'])

/** Whether a tool answers with the text of files, which an edit has to match, or with their names. */
export function answersWithFileText(toolName: string | undefined): boolean {
  return FILE_TOOLS.has(toolName ?? '')
}

/** Whether nothing is hidden in a tool's answer: it has the text of files, and not of one that an engine wrote of a command's output. */
export function showsSecrets(toolName: string | undefined, input: Readonly<Record<string, unknown>> | undefined, cwd: string): boolean {
  return answersWithFileText(toolName) && !isEngineOutput(input, cwd)
}

/** At least 8 characters, and not just a word: only letters count from 16. */
function isMaskable(value: string): boolean {
  return value.length >= 8 && (value.length >= 16 || !/^\p{L}+$/u.test(value))
}

/**
 * A value in base64: alone, and inside a longer text as in the header `Basic base64(user:token)`. The characters depend
 * on how many bytes stand before the value, so there are three spellings, each without the ends its neighbours change.
 */
function base64FormsOf(text: string): string[] {
  const bytes = Buffer.from(text)
  const inside = [0, 1, 2].map(before =>
    Buffer.concat([Buffer.alloc(before), bytes]).toString('base64').slice(Math.ceil((before * 8) / 6), Math.floor(((before + bytes.length) * 8) / 6)))
  return [bytes.toString('base64'), ...inside].flatMap(form => [form, form.replaceAll('+', '-').replaceAll('/', '_')])
}

/** The ways a value is printed: as it is, as a shell, JSON, a program, a URL or a page spells its special signs, in base64, and line by line when it has several (a key file). */
function formsOf(value: string): string[] {
  const text = value.trim()
  if (!isMaskable(text)) return []
  const lines = text.includes('\n') ? text.split('\n').map(line => line.trim()).filter(line => line.length >= 16 && !line.startsWith('-----')) : []
  return [value, ...spellingsOf(text), ...base64FormsOf(text), ...lines]
}

export interface SecretForm {
  /** One way in which the value is printed. */
  text: string
  /** What stands there instead. */
  mark: string
}

/** By name, or as pairs where a name has several values. */
export type SecretValues = Readonly<Record<string, string>> | ReadonlyArray<readonly [name: string, value: string]>

/** The ways in which the values of `secrets` are printed. The longest first: a value that holds another one is replaced as a whole. */
export function secretForms(secrets: SecretValues): SecretForm[] {
  const names = new Map<string, string>()
  for (const [name, value] of Array.isArray(secrets) ? secrets as ReadonlyArray<readonly [string, string]> : Object.entries(secrets)) {
    for (const form of formsOf(value)) if (!names.has(form)) names.set(form, name)
  }
  return [...names].sort(([a], [b]) => b.length - a.length).map(([text, name]) => ({ text, mark: `[secret ${name}]` }))
}

/** A shorter text was not cut by any tool. */
const CUT_TEXT = 1_000
/** So much of a value says something of it. */
const CUT_VALUE = 16
/** What a tool writes below a text that it cut. */
const CUT_NOTE = /(?:\s*(?:\.{3} ?)?\[[^\]\n]{1,300}\](?: ?\.{3})?)?\s*$/

/** Where the end of `text` is the beginning of `form`, `least` characters of it or more; -1: nowhere. */
function begunAt(text: string, form: string, least: number): number {
  const first = Math.max(0, text.length - form.length + 1)
  const needle = form.slice(0, Math.max(least, 8))
  for (let at = text.indexOf(needle, first); at !== -1; at = text.indexOf(needle, at + 1)) if (form.startsWith(text.slice(at))) return at
  for (let at = Math.max(first, text.length - needle.length + 1); at <= text.length - least; at++) if (form.startsWith(text.slice(at))) return at
  return -1
}

/** What a cut left of a value: its end at the beginning of the text, its beginning at the end. */
function withoutCutValues(text: string, forms: readonly SecretForm[]): string {
  if (text.length < CUT_TEXT) return text
  const note = CUT_NOTE.exec(text.slice(-400))![0]
  let body = text.slice(0, text.length - note.length)
  for (const { text: form, mark } of forms) {
    if (form.length <= CUT_VALUE) continue
    const begins = begunAt(body, form, CUT_VALUE)
    if (begins !== -1) body = body.slice(0, begins) + mark
    const last = form.slice(-CUT_VALUE)
    const window = body.slice(0, form.length - 1)
    for (let at = window.indexOf(last); at !== -1; at = window.indexOf(last, at + 1)) {
      if (!form.endsWith(window.slice(0, at + CUT_VALUE))) continue
      body = mark + body.slice(at + CUT_VALUE)
      break
    }
  }
  return body + note
}

/** Replaces the values of `secrets` in a text; null when there is nothing to replace. */
export function createSecretMask(secrets: SecretValues): SecretMask | null {
  const forms = secretForms(secrets)
  if (forms.length === 0) return null
  // before its whole lines are marks, of which what a cut left of the value is made too
  const ofLines = forms.filter(({ text }) => text.includes('\n'))
  const mask = (text: string): string => {
    let masked = withoutCutValues(text, ofLines)
    for (const { text: form, mark } of forms) if (masked.includes(form)) masked = masked.replaceAll(form, () => mark)
    return withoutCutValues(masked, forms)
  }
  const opensAt = (text: string): number => {
    let from = text.length
    for (const { text: form } of forms) {
      const begins = begunAt(text, form, 1)
      if (begins !== -1) from = Math.min(from, begins)
    }
    // one that is whole, but goes over that place, stays whole
    for (let before = -1; before !== from;) {
      before = from
      for (const { text: form } of forms) {
        const at = text.indexOf(form, Math.max(0, from - form.length + 1))
        if (at !== -1 && at < from) from = at
      }
    }
    return from
  }
  return Object.assign(mask, { opensAt })
}

/** Masks a text that comes in pieces, also a value of which two pieces have a part. What could be the beginning of one waits for the next piece, or for `end`. */
export class MaskedStream {
  private held = ''

  /** `mask` is asked anew for each piece: people's own secrets come and go. */
  constructor(private readonly mask: () => SecretMask | null) {}

  write(text: string): string {
    const mask = this.mask()
    const all = this.held + text
    const from = mask?.opensAt(all) ?? all.length
    this.held = all.slice(from)
    return mask?.(all.slice(0, from)) ?? all
  }

  end(): string {
    const rest = this.held
    this.held = ''
    return this.mask()?.(rest) ?? rest
  }
}

/** Stands before the name of a secret that came out of the person's own shell. Their own editor may show it, as their own terminal does. */
const OF_THEIR_SHELL = '~'

/** The variables of `env` that `SECRET_ENV_NAMES_ENV` names. `isShellLeftOut`: without those of the person's own shell. */
export function namedSecrets(env: Readonly<Record<string, string | undefined>> | undefined, isShellLeftOut = false): Record<string, string> {
  const secrets: Record<string, string> = {}
  for (const entry of (env?.[SECRET_ENV_NAMES_ENV] ?? '').split(',')) {
    const isOfShell = entry.startsWith(OF_THEIR_SHELL)
    if (isOfShell && isShellLeftOut) continue
    const name = isOfShell ? entry.slice(1) : entry
    const value = env?.[name]
    if (name && value) secrets[name] = value
  }
  return secrets
}

/** The variables of a person's own shell, and beside them which hold a secret (`secret-names.ts`). */
export function shellSecretsNamed(env: Readonly<Record<string, string>>): Record<string, string> {
  const names = secretNamesOf(env)
  return names.length > 0 ? { ...env, [SECRET_ENV_NAMES_ENV]: names.map((name) => OF_THEIR_SHELL + name).join(',') } : { ...env }
}

/** Several environments as one, the later ones first in rank. What one of them names as a secret stays one. */
export function joinedEnv(...parts: ReadonlyArray<Readonly<Record<string, string>>>): Record<string, string> {
  const names = parts.map((part) => part[SECRET_ENV_NAMES_ENV]).filter(Boolean).join(',')
  return { ...Object.assign({}, ...parts) as Record<string, string>, ...(names ? { [SECRET_ENV_NAMES_ENV]: names } : {}) }
}

const isCloudSignIn = (claims: string): boolean => {
  try {
    const { sub, organization_id: organization, started_by: by } = JSON.parse(Buffer.from(claims, 'base64url').toString()) as Record<string, unknown>
    return typeof sub === 'string' && /^(?:outside:)?org:/.test(sub) && typeof organization === 'string' && typeof by === 'string'
  } catch {
    return false
  }
}
/** The tokens of this workspace's sign-ins to cloud accounts, whichever work they are for. Another token that a command prints stays: it may be what somebody works at. */
export const maskCloudSignIns: SecretMask = Object.assign(
  (text: string): string =>
    text.includes('eyJ') ? text.replace(/\beyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g, (token, claims: string) => (isCloudSignIn(claims) ? '[secret cloud sign-in]' : token)) : text,
  // none is as long as 8,000 characters
  { opensAt: (text: string): number => text.length - (/\b(?:e|ey|eyJ[\w.-]*)$/.exec(text.slice(-8_000))?.[0].length ?? 0) },
)

let ownMask: { of: ReadonlyArray<readonly [string, string]>; mask: SecretMask | null } | null = null
/** The own secrets that the people of this workspace had in their commands since it started; null: none. Another one as soon as there is another value. */
export function ownSecretMask(): SecretMask | null {
  const known = ownSecretsKnown()
  if (known.length === 0) return null
  if (ownMask?.of !== known) ownMask = { of: known, mask: createSecretMask(known) }
  return ownMask.mask
}

/** Several masks as one, those that there are. */
export const together = (...masks: Array<SecretMask | null>): SecretMask | null => {
  const all = masks.filter((mask) => mask !== null)
  if (all.length < 2) return all[0] ?? null
  return Object.assign((text: string) => all.reduce((masked, mask) => mask(masked), text), { opensAt: (text: string) => Math.min(...all.map((mask) => mask.opensAt(text))) })
}

/** The mask of a session: the workspace's secrets (the cloud's; none on the desktop), also as they were before somebody replaced them, the project's, from its `envOverrides`, people's own, and the sign-ins to cloud accounts. */
export function sessionSecretMask(envOverrides: Readonly<Record<string, string | undefined>> | undefined, isShellLeftOut = false): SecretMask | null {
  const mask = createSecretMask([...Object.entries({ ...getSecretCommandEnv(), ...namedSecrets(envOverrides, isShellLeftOut) }), ...replacedSecrets()])
  return together(process.env[SESSION_IDENTITY_ENV] ? maskCloudSignIns : null, ownSecretMask(), mask)
}

/** The environment a command gets, without the list of its secrets, and the mask of what it prints. */
export function commandSecrets<V extends string | undefined>(env: Readonly<Record<string, V>>): { env: Record<string, V>; mask: SecretMask | null } {
  const { [SECRET_ENV_NAMES_ENV]: _names, ...rest } = env
  return { env: rest as Record<string, V>, mask: sessionSecretMask(env) }
}

/** `value` with `mask` applied to every text in it, however deep; the same object when nothing changed. */
export function maskTexts<T>(value: T, mask: SecretMask): T {
  if (typeof value === 'string') return mask(value) as T
  if (Array.isArray(value)) {
    const next = value.map(item => maskTexts(item, mask))
    return next.some((item, i) => item !== value[i]) ? next as T : value
  }
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value
  const entries = Object.entries(value)
  const next = entries.map(([key, item]) => [key, maskTexts(item, mask)] as const)
  return next.some(([, item], i) => item !== entries[i]![1]) ? Object.fromEntries(next) as T : value
}
