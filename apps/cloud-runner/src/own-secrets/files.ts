/**
 * CTL-8: what a bash reads in the folder of a person's own secrets (docs/cloud/personal-secrets.md). The file says of itself which state it is: a shell that has it
 * already changes nothing, so that what somebody sets by hand stays as they set it.
 */
import { randomBytes } from 'node:crypto'
import { renameSync, writeFileSync } from 'node:fs'
import { personalSecretNameProblem } from '@nexgile/platform-client/schemas/personal-secrets'

export interface OwnValues {
  /** What the commands get. */
  env: Readonly<Record<string, string>>
  /** The person has these, and nobody can say right now what is in them. Null: nor whether they have any. */
  missing: readonly string[] | null
  /** Names that a shell of this folder may have from before. */
  before: readonly string[]
  /** The variables that every command of the workspace has: they come back where a person's own is gone. */
  everybodys: Readonly<Record<string, string>>
}

/** A value as a shell reads it, whatever is in it. */
export const quoted = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`

/** The names that a shell can take: the platform refuses the others when they are saved, and this is the last look before a file that a shell runs. */
export const onlyVariables = (env: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(Object.entries(env).filter(([name, value]) => personalSecretNameProblem(name) === null && !value.includes('\0')))

const whatIsMissing = (names: readonly string[] | null): string =>
  names === null ? 'your own secrets are not here' : names.length > 1 ? `your own secrets ${names.join(', ')} are not here` : `your own secret ${names[0]} is not here`

/** What is in the file besides its state: two that are the same need no new one. */
export function shellText({ env, missing, before, everybodys }: OwnValues): string {
  const gone = before.filter((name) => env[name] === undefined)
  const back = gone.filter((name) => everybodys[name] !== undefined)
  const none = gone.filter((name) => everybodys[name] === undefined)
  return [
    // a program that starts has none from before, and may have a variable of that name from elsewhere
    ...(none.length > 0 ? [`  [ -z "\${NEXGILE_OWN_STATE:-}" ] || unset -v ${none.join(' ')}`] : []),
    ...back.map((name) => `  export ${name}=${quoted(everybodys[name]!)}`),
    ...Object.entries(env).map(([name, value]) => `  export ${name}=${quoted(value)}`),
    ...(missing === null || missing.length > 0 ? [`  echo ${quoted(`nexgile: ${whatIsMissing(missing)} right now, because Nexgile's service does not answer. This goes on without.`)} >&2`] : []),
  ].join('\n')
}

/** Whoever reads the file while it changes gets the old one or the new one, never a part. */
export function put(path: string, text: string): void {
  const next = `${path}.next`
  writeFileSync(next, text, { mode: 0o600 })
  renameSync(next, path)
}

export function writeShellFile(path: string, text: string): void {
  const state = randomBytes(6).toString('hex')
  put(path, `if [ "\${NEXGILE_OWN_STATE:-}" != ${state} ]; then\n${text ? `${text}\n` : ''}  export NEXGILE_OWN_STATE=${state}\nfi\n`)
}
