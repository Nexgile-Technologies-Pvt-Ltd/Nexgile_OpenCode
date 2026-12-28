/** What a message of somebody else means here: the fields of an input or of a form, and the files that come with it (OPN-4). */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import { fieldForText, fieldsOf } from './card.ts'
import { AskedError, invalid, isObject, type Message, type Part, type Violation } from './protocol.ts'

export interface SentFile {
  field: string
  name: string
  type: string
  bytes: Uint8Array
  /** `message.parts[1]` */
  at: string
}
export interface Meant {
  input: Record<string, unknown>
  files: SentFile[]
  /** Where in the message a field of the input stands, for whoever hears that it is wrong. */
  placeOf(field: string): string
}

const isFileField = (schema: DataSchema): boolean => (schema.type === 'string' && schema.format === 'file') || (schema.type === 'array' && isFileField(schema.items))
const mediaTypeOf = ({ mediaType }: Part): string | null => mediaType?.split(';')[0]!.trim().toLowerCase() || null
const placeIn = (index: number, inside = ''): string => `message.parts[${index}]${inside}`

/** Says what the agent takes, for whoever sent something else. */
export function wanted(form: ObjectData): string {
  const fields = fieldsOf(form)
  return fields.length === 0 ? 'It needs no fields: send {} as data.' : `It takes one part "data" with these fields: ${fields.map(({ name, is, needed }) => `${name} (${is}${needed ? '' : ', can be left out'})`).join(', ')}.`
}

/**
 * The parts of a message as the fields of `form`. Data parts are put together. A text is JSON, or it stands for the only field that it can be
 * meant for. Bytes go into the field for files that their part names, or into the only one. An address of a file is never read: the Runtime
 * fetches nothing that a stranger names.
 */
export function meantBy({ parts }: Pick<Message, 'parts'>, form: ObjectData, { takesFiles }: { takesFiles: boolean }): Meant {
  const wrong: Violation[] = []
  const input: Record<string, unknown> = {}
  const places = new Map<string, string>()
  const files: SentFile[] = []
  const texts: Array<{ text: string; at: string }> = []
  let first: string | null = null
  const put = (data: Record<string, unknown>, at: string): void => {
    first ??= at
    for (const [name, value] of Object.entries(data)) {
      if (places.has(name) && JSON.stringify(input[name]) !== JSON.stringify(value)) wrong.push({ field: `${at}.${name}`, description: 'is there twice, with different values' })
      input[name] = value
      places.set(name, `${at}.${name}`)
    }
  }
  const fileFields = Object.entries(form.properties).filter(([, schema]) => isFileField(schema)).map(([name]) => name)

  parts.forEach((part, index) => {
    const type = mediaTypeOf(part)
    const notTaken = (what: string) => new AskedError('CONTENT_TYPE_NOT_SUPPORTED', `${placeIn(index)}: ${what} ${wanted(form)}`, { about: { part: String(index) } })
    if (part.data !== undefined) {
      if (type !== null && type !== 'application/json' && !type.endsWith('+json')) throw notTaken('data has the type application/json here.')
      if (isObject(part.data)) put(part.data, placeIn(index, '.data'))
      else wrong.push({ field: placeIn(index, '.data'), description: 'is not an object with the fields of the input' })
    } else if (part.text !== undefined) {
      const data = objectIn(part.text)
      if (data) put(data, placeIn(index, '.text'))
      else if (type === 'application/json') wrong.push({ field: placeIn(index, '.text'), description: 'is not an object in JSON' })
      else texts.push({ text: part.text, at: placeIn(index, '.text') })
    } else if (part.raw !== undefined) {
      if (!takesFiles || fileFields.length === 0) throw notTaken('This agent takes no files.')
      const named = part.metadata?.field
      const field = typeof named === 'string' ? named : fileFields.length === 1 ? fileFields[0]! : null
      if (field === null || !fileFields.includes(field)) wrong.push({ field: placeIn(index, '.metadata.field'), description: `names the field for this file: ${fileFields.join(', ')}` })
      else files.push(fileOf(part.raw, part, field, index))
    } else throw notTaken('This agent reads no address. Send the bytes of a file in "raw".')
  })

  const words = texts.map(({ text }) => text).join('\n')
  if (words.trim() !== '') {
    const field = fieldForText(form)
    if (field !== null && !places.has(field)) {
      input[field] = words
      places.set(field, texts[0]!.at)
    } else wrong.push({ field: texts[0]!.at, description: `is a text, and this agent has no field for it. ${wanted(form)}` })
  } else if (texts.length > 0 && first === null && files.length === 0) wrong.push({ field: texts[0]!.at, description: `is empty. ${wanted(form)}` })
  for (const { field, at } of files) if (places.has(field)) wrong.push({ field: at, description: `is for the field ${field}, which has a value already` })
  if (wrong.length > 0) throw invalid(wrong)

  const start = first ?? placeIn(0)
  return {
    input, files,
    placeOf: (field) => {
      const [name = '', ...inside] = field.split('.')
      const file = files.find((one) => one.field === name)
      const at = places.get(name) ?? file?.at
      if (at !== undefined) return [at, ...inside].join('.')
      return field === '' || field === 'input' ? start : `${start}.${field}`
    },
  }
}

/** What somebody says to an agent with which people talk: words, and files beside them. */
export function saidIn({ parts }: Pick<Message, 'parts'>, { takesFiles }: { takesFiles: boolean }): { text: string; files: SentFile[] } {
  const files: SentFile[] = []
  const texts: string[] = []
  parts.forEach((part, index) => {
    if (part.text !== undefined) texts.push(part.text)
    else if (part.raw !== undefined && takesFiles) files.push(fileOf(part.raw, part, 'files', index))
    else throw new AskedError('CONTENT_TYPE_NOT_SUPPORTED', `${placeIn(index)}: This agent reads texts${takesFiles ? ', and files whose bytes stand in "raw"' : ' and nothing else'}.`, { about: { part: String(index) } })
  })
  return { text: texts.join('\n'), files }
}

const fileOf = (raw: string, part: Part, field: string, index: number): SentFile =>
  ({ field, name: part.filename || 'file', type: mediaTypeOf(part) ?? 'application/octet-stream', bytes: Buffer.from(raw, raw.includes('-') || raw.includes('_') ? 'base64url' : 'base64'), at: placeIn(index) })

/** A text that is a JSON object. Many callers have no other way than texts. */
function objectIn(text: string): Record<string, unknown> | null {
  if (!/^\s*\{/.test(text)) return null
  try {
    const value: unknown = JSON.parse(text)
    return isObject(value) ? value : null
  } catch {
    return null
  }
}
