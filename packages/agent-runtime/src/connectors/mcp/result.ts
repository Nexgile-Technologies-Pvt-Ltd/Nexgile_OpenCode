/** What a tool gave back, as one value: its structured part, or its text. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { CameAlong, Json, JsonObject } from '../../contracts/index.ts'
import { readJson } from '../json.ts'
import { fileIn, type FileInAnswer, UNREADABLE, wantedFiles, withFiles } from './files.ts'

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Parts of an answer that are left out, and how they are called when there is one and when there are more. */
const LEFT_OUT: Record<string, [string, string]> = {
  image: ['a picture', 'pictures'],
  audio: ['a sound', 'sounds'],
  resource_link: ['a link to a document', 'links to documents'],
  resource: ['a file', 'files'],
}

/**
 * The value of an answer:
 *
 * 1. `structuredContent`, when the server gives it. A text beside it is the same once more for older clients.
 * 2. One text that is JSON.
 * 3. Any other text as `{ text }`, so that the package can name it as a field of its output.
 *
 * A link is never followed. Pictures, sounds and files are left out unless the package takes files, and a note says so.
 */
export function valueOf(result: JsonObject, schema: DataSchema | null = null, system = 'the server'): { value: Json; notes: string[]; files?: CameAlong[] } {
  const isWanted = wantedFiles(schema) !== null
  const parts = Array.isArray(result.content) ? result.content.filter(isObject) : []
  const texts: string[] = []
  const counts = new Map<string, number>()
  const files: FileInAnswer[] = []
  let unreadable = 0
  for (const part of parts) {
    const file = isWanted ? fileIn(part) : null
    if (file !== null) {
      if (file === 'unreadable') unreadable++
      else files.push(file)
      continue
    }
    const text = part.type === 'text' ? part.text : part.type === 'resource' && isObject(part.resource) ? part.resource.text : undefined
    if (typeof text === 'string') texts.push(text)
    else {
      const kind = typeof part.type === 'string' && Object.hasOwn(LEFT_OUT, part.type) ? part.type : 'other'
      counts.set(kind, (counts.get(kind) ?? 0) + 1)
    }
  }
  const named = [...counts].map(([kind, count]) => (kind === 'other' ? `${count} ${count === 1 ? 'part' : 'parts'} of an unknown kind` : count === 1 ? LEFT_OUT[kind]![0] : `${count} ${LEFT_OUT[kind]![1]}`))
  const notes = named.length > 0 ? [`The answer of the tool also had ${named.join(', ')}. This is left out.`] : []

  if (unreadable > 0) notes.push(UNREADABLE(unreadable))
  const whole = (value: Json): ReturnType<typeof valueOf> => {
    if (!isWanted) return { value, notes }
    const found = withFiles(schema, value, files, system)
    return { ...found, notes: [...notes, ...found.notes] }
  }

  const { structuredContent } = result
  if (structuredContent !== undefined) {
    if (texts.length > 0 && !texts.some((text) => isSame(readJson(text), structuredContent))) notes.push('The answer of the tool also had a text beside its data. The text is left out.')
    return whole(structuredContent)
  }
  const single = texts.length === 1 ? readJson(texts[0]!) : undefined
  return whole(typeof single === 'object' && single !== null ? single : { text: texts.join('\n') })
}

function isSame(a: Json | undefined, b: Json): boolean {
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return a === b
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const [left, right] = [a as JsonObject, b as JsonObject]
  const names = Object.keys(left)
  return names.length === Object.keys(right).length && names.every((name) => Object.hasOwn(right, name) && isSame(left[name], right[name]!))
}
