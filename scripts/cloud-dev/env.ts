/**
 * The environment of the local cloud stack (OPS-01 step 9).
 *
 * `infra/.env.example` is the one list of variables the stack sets. On first start cloud:dev
 * writes `infra/.env.local` from it, filling each value under a `# @generated` line with 32
 * random bytes (base64). Later starts never change a value the developer set; variables added to
 * the example later are appended. For a run, the file is layered under the NEXGILE_DEV_* values
 * of the shell, `${NAME}` references are resolved, and empty values are dropped (empty = unset).
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

export interface EnvEntry {
  key: string
  value: string
  /** Marked `# @generated` in the example: filled with a random secret in `.env.local`. */
  generated: boolean
  /** Comment lines directly above the entry (without the leading `#`). */
  comments: string[]
}

const KEY_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/
export const GENERATED_MARK = '@generated'

/** Parses a dotenv file: `KEY=value` lines, `#` comments, optional quotes. */
export function parseEnvFile(text: string): EnvEntry[] {
  const entries: EnvEntry[] = []
  let comments: string[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    if (line.trim() === '') { comments = []; continue }
    if (line.trimStart().startsWith('#')) { comments.push(line.trimStart().replace(/^#\s?/, '')); continue }
    const match = KEY_LINE.exec(line)
    if (!match) { comments = []; continue }
    const key = match[1]!
    entries.push({ key, value: unquote(match[2]!.trim()), generated: comments.some(c => c.trim() === GENERATED_MARK), comments })
    comments = []
  }
  return entries
}

function unquote(value: string): string {
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1)
  }
  return value
}

/** A value with a space stands in quotes, as in the example: some tests and people read the file with a shell (`set -a; . infra/.env.local`). */
const asInAShell = (value: string): string => (/\s/.test(value) ? `"${value}"` : value)

/** 32 random bytes, base64: the value of a generated development secret. */
export function generateSecret(): string {
  return randomBytes(32).toString('base64')
}

export interface SyncResult {
  /** `.env.local` did not exist and was written from the example. */
  created: boolean
  /** Keys appended because the example has them and `.env.local` did not. */
  added: string[]
  /** Generated keys that were empty in `.env.local` and got a value. */
  filled: string[]
}

/**
 * Writes `localPath` from `examplePath` when it is missing; otherwise appends the example's keys it
 * lacks and fills generated keys left empty. Never changes a value that is set. Mode 0600.
 */
export function syncEnvLocal(examplePath: string, localPath: string, secret: () => string = generateSecret): SyncResult {
  const exampleText = readFileSync(examplePath, 'utf8')
  const example = parseEnvFile(exampleText)
  const generatedKeys = new Set(example.filter(e => e.generated).map(e => e.key))

  if (!existsSync(localPath)) {
    const header = '# Written by `bun run cloud:dev` from infra/.env.example. Edit freely: cloud:dev never\n'
      + '# overwrites a value you set here. Local development values only; never commit this file.\n\n'
    const lines = exampleText.split(/\r?\n/).map((line) => {
      const match = KEY_LINE.exec(line)
      if (match && generatedKeys.has(match[1]!) && match[2]!.trim() === '') return `${match[1]}=${secret()}`
      return line
    })
    writeFileSync(localPath, header + lines.join('\n'), { mode: 0o600 })
    chmodSync(localPath, 0o600)
    return { created: true, added: [], filled: [] }
  }

  const localText = readFileSync(localPath, 'utf8')
  const local = parseEnvFile(localText)
  const localKeys = new Set(local.map(e => e.key))
  const filled: string[] = []
  // Fill generated keys that are present but empty (empty means unset, so no value is overwritten).
  const updatedLines = localText.split(/\r?\n/).map((line) => {
    const match = KEY_LINE.exec(line)
    if (match && generatedKeys.has(match[1]!) && unquote(match[2]!.trim()) === '') {
      filled.push(match[1]!)
      return `${match[1]}=${secret()}`
    }
    return line
  })
  const missing = example.filter(e => !localKeys.has(e.key))
  let text = updatedLines.join('\n')
  if (missing.length > 0) {
    if (!text.endsWith('\n')) text += '\n'
    text += `\n# Added by cloud:dev from a newer infra/.env.example (${new Date().toISOString().slice(0, 10)}).\n`
    for (const entry of missing) {
      for (const comment of entry.comments) if (comment.trim() !== GENERATED_MARK) text += `# ${comment}\n`
      text += `${entry.key}=${entry.generated && entry.value === '' ? secret() : asInAShell(entry.value)}\n`
    }
  }
  if (missing.length > 0 || filled.length > 0) {
    writeFileSync(localPath, text, { mode: 0o600 })
  }
  chmodSync(localPath, 0o600)
  return { created: false, added: missing.map(e => e.key), filled }
}

/**
 * Resolves `${NAME}` and `${NAME:-default}` references. A reference to a name that is neither in
 * `values` nor in `extra` resolves to the empty string (or its default). Cycles resolve to ''.
 */
export function resolveReferences(values: Record<string, string>, extra: Record<string, string> = {}): Record<string, string> {
  const resolved: Record<string, string> = {}
  const resolving = new Set<string>()
  const lookup = (name: string): string | undefined => {
    if (name in resolved) return resolved[name]
    if (name in values) {
      if (resolving.has(name)) return ''
      resolving.add(name)
      const value = expand(values[name]!)
      resolving.delete(name)
      resolved[name] = value
      return value
    }
    return extra[name]
  }
  const expand = (value: string): string =>
    value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_m, name: string, fallback?: string) => {
      const found = lookup(name)
      return found !== undefined && found !== '' ? found : (fallback ?? '')
    })
  for (const key of Object.keys(values)) lookup(key)
  return resolved
}

export interface StackEnvInput {
  /** Entries of `infra/.env.local`. */
  file: EnvEntry[]
  /** The shell's environment: only its NEXGILE_DEV_* variables are taken. */
  shell: Record<string, string | undefined>
  repoRoot: string
}

/** The environment for one run: `.env.local` under the shell's NEXGILE_DEV_* values, resolved, empties dropped. */
export function buildStackEnv(input: StackEnvInput): Record<string, string> {
  const values: Record<string, string> = {}
  for (const entry of input.file) values[entry.key] = entry.value
  for (const [key, value] of Object.entries(input.shell)) {
    if (key.startsWith('NEXGILE_DEV_') && value !== undefined) values[key] = value
  }
  const resolved = resolveReferences(values, { [ROOT_KEY]: input.repoRoot })
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(resolved)) if (value !== '') env[key] = value
  return env
}

const ROOT_KEY = 'NEXGILE_REPO_ROOT'

/**
 * Keeps this checkout's folder in `.env.local`. The values that name a file (`${NEXGILE_REPO_ROOT}/infra/.data/…`)
 * are then right for everyone who reads the file, also for `bun --env-file=infra/.env.local <script>`, which knows
 * nothing of cloud:dev. It is a fact and no choice, so a checkout that was moved gets its new folder.
 */
export function keepRepoRoot(localPath: string, repoRoot: string): void {
  const text = readFileSync(localPath, 'utf8')
  const line = `${ROOT_KEY}=${repoRoot}`
  const at = text.split(/\r?\n/).find(l => KEY_LINE.exec(l)?.[1] === ROOT_KEY)
  if (at === line) return
  writeFileSync(localPath, at === undefined ? `# The folder of this checkout, kept by cloud:dev.\n${line}\n\n${text}` : text.replace(at, () => line), { mode: 0o600 })
}

/** Reads `.env.local` (synced first) and builds the run's environment. */
export function loadStackEnv(examplePath: string, localPath: string, repoRoot: string, shell: Record<string, string | undefined> = process.env): { env: Record<string, string>; sync: SyncResult } {
  const sync = syncEnvLocal(examplePath, localPath)
  keepRepoRoot(localPath, repoRoot)
  const file = parseEnvFile(readFileSync(localPath, 'utf8')).filter(e => e.key !== ROOT_KEY)
  return { env: buildStackEnv({ file, shell, repoRoot }), sync }
}

/** A port from the stack's environment, with its default. */
export function portOf(env: Record<string, string>, name: string, fallback: number): number {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${name}=${raw} is not a port number (1 to 65535)`)
  return port
}
