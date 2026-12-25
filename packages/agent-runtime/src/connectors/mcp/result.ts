/** What a tool gave back, as one value: its structured part, or its text. */
import type { Json, JsonObject } from '../../contracts/index.ts'
import { readJson } from '../json.ts'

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
 * A link is never followed, and pictures are left out: a note says so.
 */
export function valueOf(result: JsonObject): { value: Json; notes: string[] } {
  const parts = Array.isArray(result.content) ? result.content.filter(isObject) : []
  const texts: string[] = []
  const counts = new Map<string, number>()
  for (const part of parts) {
    const text = part.type === 'text' ? part.text : part.type === 'resource' && isObject(part.resource) ? part.resource.text : undefined
    if (typeof text === 'string') texts.push(text)
    else {
      const kind = typeof part.type === 'string' && Object.hasOwn(LEFT_OUT, part.type) ? part.type : 'other'
      counts.set(kind, (counts.get(kind) ?? 0) + 1)
    }
  }
  const named = [...counts].map(([kind, count]) => (kind === 'other' ? `${count} ${count === 1 ? 'part' : 'parts'} of an unknown kind` : count === 1 ? LEFT_OUT[kind]![0] : `${count} ${LEFT_OUT[kind]![1]}`))
  const notes = named.length > 0 ? [`The answer of the tool also had ${named.join(', ')}. This is left out.`] : []

  const { structuredContent } = result
  if (structuredContent !== undefined) {
    if (texts.length > 0 && !texts.some((text) => isSame(readJson(text), structuredContent))) notes.push('The answer of the tool also had a text beside its data. The text is left out.')
    return { value: structuredContent, notes }
  }
  const single = texts.length === 1 ? readJson(texts[0]!) : undefined
  return { value: typeof single === 'object' && single !== null ? single : { text: texts.join('\n') }, notes }
}

function isSame(a: Json | undefined, b: Json): boolean {
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return a === b
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const [left, right] = [a as JsonObject, b as JsonObject]
  const names = Object.keys(left)
  return names.length === Object.keys(right).length && names.every((name) => Object.hasOwn(right, name) && isSame(left[name], right[name]!))
}
