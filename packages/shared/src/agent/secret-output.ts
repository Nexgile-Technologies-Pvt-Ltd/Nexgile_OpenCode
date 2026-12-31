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
 *
 * The same holds for what else a command's output reaches: a hook's answer, a skill's `!` command, a thread's setup, and
 * the output of a project's Run and Run setup on its page (`commandSecrets`). A person's own terminal shows everything.
 *
 * A sign-in to a cloud account (MCH-13) is no variable and is renewed all the time, so it is known by what stands in it (`maskCloudSignIns`).
 *
 * The names of the variables that are secret travel in `SECRET_ENV_NAMES_ENV` with the variables themselves.
 */
import { SECRET_ENV_NAMES_ENV } from '../sandbox/command-env.ts'
import { SESSION_IDENTITY_ENV } from '../sandbox/session-identity.ts'
import { getSecretCommandEnv } from './extra-env.ts'

export { SECRET_ENV_NAMES_ENV }

export type SecretMask = (text: string) => string

const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Grep', 'Glob', 'LS', 'Ls', 'Find'])

/** Whether a tool answers with the text of files, which an edit has to match, or with their names. */
export function answersWithFileText(toolName: string | undefined): boolean {
  return FILE_TOOLS.has(toolName ?? '')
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

/** The ways a value is printed: as it is, in JSON, in a URL, in base64, and line by line when it has several (a key file). */
function formsOf(value: string): string[] {
  const text = value.trim()
  if (!isMaskable(text)) return []
  const lines = text.includes('\n') ? text.split('\n').map(line => line.trim()).filter(line => line.length >= 16 && !line.startsWith('-----')) : []
  return [value, text, JSON.stringify(text).slice(1, -1), encodeURIComponent(text.replace(/\p{Surrogate}/gu, '\uFFFD')), ...base64FormsOf(text), ...lines]
}

export interface SecretForm {
  /** One way in which the value is printed. */
  text: string
  /** What stands there instead. */
  mark: string
}

/** The ways in which the values of `secrets` (name to value) are printed. The longest first: a value that holds another one is replaced as a whole. */
export function secretForms(secrets: Readonly<Record<string, string>>): SecretForm[] {
  const names = new Map<string, string>()
  for (const [name, value] of Object.entries(secrets)) {
    for (const form of formsOf(value)) if (!names.has(form)) names.set(form, name)
  }
  return [...names].sort(([a], [b]) => b.length - a.length).map(([text, name]) => ({ text, mark: `[secret ${name}]` }))
}

/** Replaces the values of `secrets` (name to value) in a text; null when there is nothing to replace. */
export function createSecretMask(secrets: Readonly<Record<string, string>>): SecretMask | null {
  const forms = secretForms(secrets)
  if (forms.length === 0) return null
  return (text) => {
    let masked = text
    for (const { text: form, mark } of forms) if (masked.includes(form)) masked = masked.replaceAll(form, () => mark)
    return masked
  }
}

/** The variables of `env` that `SECRET_ENV_NAMES_ENV` names. */
export function namedSecrets(env: Readonly<Record<string, string | undefined>> | undefined): Record<string, string> {
  const secrets: Record<string, string> = {}
  for (const name of (env?.[SECRET_ENV_NAMES_ENV] ?? '').split(',')) {
    const value = env?.[name]
    if (name && value) secrets[name] = value
  }
  return secrets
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
export const maskCloudSignIns: SecretMask = (text) =>
  text.includes('eyJ') ? text.replace(/\beyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g, (token, claims: string) => (isCloudSignIn(claims) ? '[secret cloud sign-in]' : token)) : text

/** The mask of a session: the workspace's secrets (the cloud's; none on the desktop), the project's, from its `envOverrides`, and the sign-ins to cloud accounts. */
export function sessionSecretMask(envOverrides: Readonly<Record<string, string | undefined>> | undefined): SecretMask | null {
  const mask = createSecretMask({ ...getSecretCommandEnv(), ...namedSecrets(envOverrides) })
  if (!process.env[SESSION_IDENTITY_ENV]) return mask
  return mask ? (text) => mask(maskCloudSignIns(text)) : maskCloudSignIns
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
