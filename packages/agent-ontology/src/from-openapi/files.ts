/**
 * Which part of a description is a file (FIL-8, docs/agents/drafts-from-openapi.md#calls-with-files). A description says it in one of three ways: its bytes
 * stand there as they are (`format: binary`, or in 3.1 a `contentMediaType` alone), as Base64 inside of a text (`format: byte`, in 3.1
 * `contentEncoding: base64`), or the whole body has a kind that is no text, such as `application/pdf`.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { PACKAGE_LIMITS, type DataSchema, type TextData } from '@nexgile/agent-spec/schema'
import { field, textOf, type Fields } from './file.ts'
import { wordsOf } from './words.ts'

/** What a draft takes at most of a file that comes back, as the Runtime does when nobody says it. */
export const USUAL_MOST = 25_000_000

const JSON_OR_XML = /^(?:application|text)\/(?:[\w.+-]*\+)?(?:json|xml)$/
const IS_TEXT = /^text\/|^application\/(?:x-www-form-urlencoded|(?:x-)?(?:ndjson|yaml|javascript)|jsonl|graphql|sql)$/
/** A kind as it can stand in a package: `application/pdf`, `image/*`. */
const KIND = /^(?!\*)[a-z0-9.+-]{1,60}\/[a-z0-9.+*-]{1,80}$/
/** These say only that it is a file. */
const ANY_KIND = /^(?:\*\/\*|application\/(?:\*|octet-stream|binary|force-download|x-download)|binary\/octet-stream)$/

/** True for a kind of which no value could be read, such as a PDF, a picture or a program. */
export const isKindOfFile = (type: string): boolean => /^(?:image|audio|video|font|model|binary)\//.test(type) || (type.startsWith('application/') && type !== 'application/*' && !JSON_OR_XML.test(type) && !IS_TEXT.test(type))

/** The kinds that a package can name. Nothing when one of them can be every kind. */
export function kindsOf(types: readonly string[]): { types?: string[] } {
  const all = [...new Set(types.map((type) => type.split(';')[0]!.trim().toLowerCase()).filter((type) => type !== ''))]
  return all.length === 0 || all.length > PACKAGE_LIMITS.conditions || all.some((type) => ANY_KIND.test(type) || !KIND.test(type)) ? {} : { types: all }
}

/** Words in the name of a field that hold a file as Base64, and those that say that it is something else, such as a key or a digest. */
const OF_FILE: ReadonlySet<string> = new Set('attachment attachments audio base64 binary blob body bytes content contents data document doc docx file files image images jpeg jpg logo pdf photo photos picture pictures png scan scans upload video xlsx zip'.split(' '))
const OF_OTHERS: ReadonlySet<string> = new Set('certificate checksum cursor digest etag fingerprint hash hmac iv key mac md5 nonce password salt secret sha sha1 sha256 sha512 signature thumbprint token version'.split(' '))
const SAYS_FILE = /\b(?:attachment|audio|document|file|image|pdf|photo|picture|scan|video)s?\b/i

/** `bytes`: they stand there as they are. `base64`: as a text, and `why` says from what one sees that it is a file. `text`: Base64 of something else. */
export type Held = { as: 'bytes' } | { as: 'base64'; why: string } | { as: 'text' }

/** Whether this field holds a file. Null: it is a value like any other. */
export function heldBy(schema: Fields, name: string): Held | null {
  const [format, kind, encoding] = [textOf(field(schema, 'format')), textOf(field(schema, 'contentMediaType'))?.toLowerCase() ?? null, textOf(field(schema, 'contentEncoding'))?.toLowerCase() ?? null]
  if (format === 'binary') return { as: 'bytes' }
  if (format === 'byte' || format === 'base64' || encoding === 'base64') {
    if (kind !== null) return { as: 'base64', why: `The file names its kind, ${startOf(kind, 100)}.` }
    const words = wordsOf(name)
    if (words.some((word) => OF_OTHERS.has(word))) return { as: 'text' }
    if (words.some((word) => OF_FILE.has(word))) return { as: 'base64', why: 'It is Base64, and its name says so.' }
    return SAYS_FILE.test(textOf(field(schema, 'description')) ?? '') ? { as: 'base64', why: 'It is Base64, and its description says so.' } : { as: 'text' }
  }
  return kind !== null && encoding === null && isKindOfFile(kind) ? { as: 'bytes' } : null
}

/** The field of a file, with what the description says about its kind and its size. `Base64` has four signs for three bytes. */
export function fileField(schema: Fields, base: Pick<TextData, 'description' | 'nullable'>, isBase64: boolean): TextData {
  const kind = textOf(field(schema, 'contentMediaType'))
  const signs = field(schema, 'maxLength')
  const most = typeof signs === 'number' ? Math.floor(isBase64 ? (signs * 3) / 4 : signs) : 0
  return { type: 'string', ...base, format: 'file', ...(kind === null ? {} : kindsOf([kind])), ...(Number.isSafeInteger(most) && most > 0 && most <= PACKAGE_LIMITS.fieldFileBytes ? { max_bytes: most } : {}) }
}

export const isFile = (schema: DataSchema | undefined): schema is TextData => schema?.type === 'string' && schema.format === 'file'
export const hasFile = (schema: DataSchema): boolean => isFile(schema) || (schema.type === 'array' ? hasFile(schema.items) : schema.type === 'object' && Object.values(schema.properties).some(hasFile))

/** What of the inputs is sent: a file inside of JSON goes as Base64, so a group with one is written out. `ref`: its place, `input.document`. */
export type Sent = string | { [name: string]: Sent }
export function sentIn(schema: DataSchema, ref: string): Sent {
  if (isFile(schema)) return `\${${ref}.base64}`
  return schema.type === 'object' && hasFile(schema) ? Object.fromEntries(Object.entries(schema.properties).map(([name, inner]) => [name, sentIn(inner, `${ref}.${name}`)])) : `\${${ref}}`
}
