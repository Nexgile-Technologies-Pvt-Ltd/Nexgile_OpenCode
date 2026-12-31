/** An answer that is a message which people read in another system, taken apart for a picture of how it looks there. */
import type { DataSchema } from '@nexgile/agent-spec/schema'

export interface Message {
  by: string | null
  at: string
  /** It answers another one, or a talk. */
  isAnswer: boolean
  isDeleted: boolean
  subject: string | null
  /** Its text in pieces. `isName`: a person or a group that hears of it. */
  pieces: Array<{ text: string; isName: boolean }>
  /** The names of its files. */
  files: string[]
}

const MARKED = /\[@([^\]\n]{1,200})\]\(mention:[^)\s]{0,400}\)/g
const isGroup = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)
const nameIn = (one: unknown): string | null => textOf(isGroup(one) ? one.name : one)
const namesIn = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((one) => nameIn(one) ?? []) : [])

/** The text with `@Name` as a piece of its own. The longest name comes first: "Mia Member" is not "Mia". */
function piecesOf(text: string, names: readonly string[]): Message['pieces'] {
  const plain = text.replace(MARKED, '@$1')
  const all = [...new Set([...names, ...[...text.matchAll(MARKED)].map(([, name]) => name!)].map((name) => `@${name.replace(/^@/, '')}`))].sort((one, other) => other.length - one.length)
  if (all.length === 0) return [{ text: plain, isName: false }]
  const signs = new RegExp(`(${all.map((name) => name.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&')).join('|')})`, 'u')
  return plain.split(signs).flatMap((piece, index) => (piece === '' ? [] : [{ text: piece, isName: index % 2 === 1 }]))
}

/** Null: the answer is something else. `input`: what was written, because it says who is named. */
export function messageIn(schema: DataSchema, value: unknown, input: Readonly<Record<string, unknown>>): Message | null {
  if (schema.type !== 'object' || !isGroup(value) || !['message', 'writtenAt', 'text'].every((name) => Object.hasOwn(schema.properties, name))) return null
  const [at, text] = [textOf(value.writtenAt), typeof value.text === 'string' ? value.text : null]
  if (at === null || text === null || Number.isNaN(Date.parse(at))) return null
  const named = [...namesIn(value.mentions), ...[...(textOf(input.text) ?? '').matchAll(MARKED)].map(([, name]) => name!)]
  return { by: textOf(value.writtenBy), at, isAnswer: textOf(value.answerTo) !== null, isDeleted: value.isDeleted === true, subject: textOf(value.subject), pieces: piecesOf(text, named), files: namesIn(value.files) }
}
