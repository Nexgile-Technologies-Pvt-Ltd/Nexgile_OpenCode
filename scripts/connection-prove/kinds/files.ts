/** The file with the settings of a connection, as they stand in the settings file of the Runtime, and the secrets that it only names. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'yaml'
import { partsOfKind, type SecretPart } from '@nexgile/agent-connectors/secrets'
import { localSecrets, type SecretSource } from '../../../packages/agent-runtime/src/secrets/index.ts'
import { CannotSignIn } from '../cannot-sign-in.ts'
import type { Terminal } from '../terminal.ts'

export function settingsIn(file: string | undefined, option: string, example: string): Record<string, unknown> {
  if (file === undefined) throw new CannotSignIn(`Write the settings of the connection into a file, as they stand in the settings file of the Runtime, and name it with "--${option}". Such as:\n\n${example.replaceAll(/^/gm, '  ')}`)
  let text: string
  try {
    text = readFileSync(resolve(file), 'utf8')
  } catch (error) {
    throw new CannotSignIn(`The file ${file} cannot be read (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).`)
  }
  let given: unknown
  try {
    given = parse(text)
  } catch {
    // the sentence of the parser would show a line of the file, and a secret may stand in it
    throw new CannotSignIn(`The file ${file} is no YAML.`)
  }
  if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new CannotSignIn(`The file ${file} has to hold names with a value each, such as:\n\n${example.replaceAll(/^/gm, '  ')}`)
  return given as Record<string, unknown>
}

/** The words of our own schemas say what is wrong, and never what stood there. */
export const wrongIn = (file: string, problem: string): CannotSignIn => new CannotSignIn(`In ${file}: ${problem}`)

/** Asks for the secret of a connection to a database or an index, as the page of the Console does. */
export async function secretFor(terminal: Terminal, kind: 'sql' | 'index', settings: Readonly<Record<string, unknown>>, whose: string): Promise<string | null> {
  const parts = partsOfKind(kind, settings)
  if (parts.length === 0) return null
  const given: Record<string, string> = {}
  for (const part of parts) {
    const value = await valueOf(terminal, part, whose)
    if (value !== '') given[part.name] = value
  }
  // one word is the secret as it stands
  return parts.length === 1 ? Object.values(given)[0]! : JSON.stringify(given)
}
async function valueOf(terminal: Terminal, { name, isRequired, isLong }: SecretPart, whose: string): Promise<string> {
  const words = name.replaceAll('_', ' ')
  for (;;) {
    const answer = isLong
      ? await terminal.ask(`The file with the ${words} of ${whose}${isRequired ? '' : ' (Enter alone: there is none)'}:`)
      : await terminal.ask(`The ${words} of ${whose} (what you type is not shown${isRequired ? '' : '; Enter alone: there is none'}):`, { hidden: true })
    if (answer === '') {
      if (!isRequired) return ''
      terminal.say('It is needed.')
      continue
    }
    if (!isLong) return answer
    try {
      return readFileSync(resolve(answer), 'utf8')
    } catch {
      terminal.say('This file cannot be read.')
    }
  }
}

/** The secrets that settings name as `{ env: NAME }`. What the machine does not have is asked for now, and kept nowhere. */
export async function namedSecrets(terminal: Terminal, settings: unknown, env: Record<string, string | undefined> = process.env): Promise<SecretSource> {
  const known: Record<string, string | undefined> = { ...env }
  for (const name of namesIn(settings)) if (!known[name]?.trim()) known[name] = await terminal.ask(`${name} (what you type is not shown):`, { hidden: true })
  return localSecrets(known, process.cwd())
}
function namesIn(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) return []
  const { env } = value as { env?: unknown }
  return typeof env === 'string' ? [env] : [...new Set(Object.values(value).flatMap(namesIn))]
}
