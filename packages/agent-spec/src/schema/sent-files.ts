/**
 * How a call over HTTP sends a file (docs/agents/http.md): in a form with parts, or its bytes alone. In JSON, in a form of single values and in
 * XML it stands as a text: "${input.letter.base64}".
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { text } from './text.ts'
import { type Json, JsonSchema, TemplateSchema } from './values.ts'

export const SENT_AS = ['multipart', 'file'] as const
export const SentAsSchema = z
  .enum(SENT_AS, { error: 'Write "multipart" for a form with files in it, or "file" for the bytes of one file. Without "as", the "Content-Type" says how "body" is sent.' })
  .describe('How "body" is sent when it holds a file. "multipart": a form with a part for each field, as a page sends it; there { file: "${input.letter}" } is a file. "file": the bytes of the one file that "body" names, and nothing else. Without it, the "Content-Type" says it.')

const MEDIA_TYPE = /^[A-Za-z0-9!#$&^_.+-]{1,60}\/[A-Za-z0-9!#$&^_.+-]{1,80}$/

/** A part of a form that is a file, or several with one name when the field holds a list. */
export const FilePartSchema = z.strictObject({
  file: TemplateSchema.describe('A field of the input with "format: file", or a list of them.'),
  name: TemplateSchema.describe('What the file is called there. Without it, as it is called here.').optional(),
  type: text({ max: PACKAGE_LIMITS.value, lines: 'one' }).regex(MEDIA_TYPE, { error: 'Write the kind of the file as its media type, such as "application/pdf".' }).describe('Its media type, when the system wants another one than the file has.').optional(),
})
/** A part of a form that is JSON, for a system that takes its values this way. */
export const JsonPartSchema = z.strictObject({ json: JsonSchema })
export type FilePart = z.infer<typeof FilePartSchema>

/** What a field of a form with parts is: a file, JSON, or one or more single values. Null: nothing of it. */
export type FormPart = { file: FilePart } | { json: Json } | { values: Json[] }
export function formPartOf(value: Json): FormPart | null {
  if (typeof value !== 'object' || value === null) return { values: [value] }
  if (Array.isArray(value)) return value.every((one) => typeof one !== 'object' || one === null) ? { values: value } : null
  const json = JsonPartSchema.safeParse(value)
  if (json.success) return { json: json.data.json }
  const file = FilePartSchema.safeParse(value)
  return file.success ? { file: file.data } : null
}

interface Call {
  headers?: Readonly<Record<string, string>>
  as?: (typeof SENT_AS)[number]
  body?: Json
}

/** What "as" has to do with the body and with the headers. */
export function checkSentFiles({ as, body, headers = {} }: Call, ctx: z.core.$RefinementCtx): void {
  const add = (message: string, ...path: string[]) => ctx.addIssue({ code: 'custom', message, path })
  if (as === undefined) return
  if (body === undefined) return add(`"as: ${as}" says how "body" is sent, and there is no "body". ${as === 'file' ? 'Write the file into it: "${input.letter}".' : 'Write its parts into it: { file: { file: "${input.letter}" } }.'}`, 'body')
  if (as === 'file') {
    if (typeof body !== 'string') add('With "as: file", the bytes of one file are all that is sent. "body" is its field: "${input.letter}".', 'body')
    return
  }
  for (const name of Object.keys(headers)) if (/^content-type$/i.test(name)) add('With "as: multipart", the program writes this header: it names the line that stands between the parts.', 'headers', name)
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return add('A form with parts has a name for each of them: { comment: "${input.comment}", file: { file: "${input.letter}" } }.', 'body')
  if (Object.keys(body).length === 0) add('Name at least one part.', 'body')
  for (const [name, value] of Object.entries(body)) {
    if (formPartOf(value) !== null) continue
    add('A part is a value, a list of values, a file as { file: "${input.letter}" }, or { json: … }. A file can have a "name" and a "type" of its own there.', 'body', name)
  }
}
