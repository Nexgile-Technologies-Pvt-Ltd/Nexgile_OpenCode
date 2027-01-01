/**
 * An answer with a word or a field that this version of the Runtime does not know.
 *
 * After a step back to an older version, and while two versions work side by side, a row can hold a word that only the newer one writes: the
 * role of an access key, the state of a channel. The answer does not have its form then, and one such row would take the whole list away from
 * the people who have to go on with their work. So the word goes out as it stands. Only a word does. A field that the form does not name stays
 * here, also where the form is strict, and everything else that it does not have stays an error.
 */
import { areTablesNewer } from '@nexgile/agent-runtime/store'
import type { z } from 'zod'
import type { Runtime } from '../runtime.ts'

const WORD = /^[a-z][a-z0-9._-]{0,62}$/i

type Way = readonly PropertyKey[]
const at = (value: unknown, way: Way): unknown => way.reduce<unknown>((inner, key) => (typeof inner === 'object' && inner !== null ? (inner as Record<PropertyKey, unknown>)[key] : undefined), value)
function put(value: unknown, way: Way, to: unknown): void {
  (at(value, way.slice(0, -1)) as Record<PropertyKey, unknown>)[way.at(-1)!] = to
}

interface Newer {
  way: Way
  word: string
  /** One that the form has in this place. */
  instead: string
}

/** An object with fields that the form does not name. */
interface More {
  way: Way
  fields: readonly string[]
}

/** The words that the form does not have and the fields that it does not name, when nothing else is wrong; else null. */
function newerIn(issues: readonly z.core.$ZodIssue[], value: unknown, before: Way = []): Array<Newer | More> | null {
  const all: Array<Newer | More> = []
  for (const issue of issues) {
    const way = [...before, ...issue.path]
    if (issue.code === 'invalid_value') {
      const [word, instead] = [at(value, way), issue.values.find((one) => typeof one === 'string')]
      if (way.length === 0 || instead === undefined || typeof word !== 'string' || !WORD.test(word)) return null
      all.push({ way, word, instead })
    } else if (issue.code === 'invalid_union') {
      // the form that would fit but for a word
      const inner = issue.errors.map((errors) => newerIn(errors, value, way)).find((one) => one !== null)
      if (!inner) return null
      all.push(...inner)
    } else if (issue.code === 'unrecognized_keys') all.push({ way, fields: issue.keys })
    else return null
  }
  return all
}

/** `value` in the form of `schema`, with the words in it that `error` was about. Null: something else is wrong with it. */
export function withNewerWords(schema: z.ZodType, value: unknown, error: z.ZodError): { answer: unknown; words: string[] } | null {
  const found = newerIn(error.issues, value)
  if (!found || found.length === 0) return null
  const newer = found.filter((one): one is Newer => 'word' in one)
  const more = found.filter((one): one is More => 'fields' in one)
  const copy = structuredClone(value)
  for (const { way, instead } of newer) put(copy, way, instead)
  for (const { way, fields } of more) for (const field of fields) delete (at(copy, way) as Record<string, unknown>)[field]
  const read = schema.safeParse(copy)
  // a form that makes something else of a word has it in another place
  if (!read.success || newer.some(({ way, instead }) => at(read.data, way) !== instead)) return null
  for (const { way, word } of newer) put(read.data, way, word)
  const named = (way: Way): string => way.filter((part) => typeof part === 'string').join('.')
  return { answer: read.data, words: [...new Set([...newer.map(({ way, word }) => `${named(way)}: ${word}`), ...more.flatMap(({ way, fields }) => fields.map((field) => `${named([...way, field])} left out`))])].slice(0, 20) }
}

/**
 * `value` in the form of `schema`, for an answer: a field that the form does not name does not leave. One that does not have its form is a mistake
 * of ours, unless a newer version of the Runtime has changed the tables: then a word of it may stand there, and the log names it.
 */
export async function inForm<T extends z.ZodType>(schema: T, value: unknown, { store, log }: Pick<Runtime, 'store' | 'log'>, about: { route: string; request: string }): Promise<z.output<T>> {
  const read = schema.safeParse(value)
  if (read.success) return read.data
  const newer = withNewerWords(schema, value, read.error)
  if (newer === null || !(await areTablesNewer(store))) throw read.error
  log.warn('answer_has_newer_words', { ...about, words: newer.words.join(', ') })
  return newer.answer as z.output<T>
}
