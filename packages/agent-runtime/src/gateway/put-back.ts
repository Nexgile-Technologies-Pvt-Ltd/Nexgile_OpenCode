import type { DataSchema } from '@nexgile/agent-spec/schema'
import { isoDay } from '../content-checks/days/kept.ts'
import type { Json, RevealedValue } from '../contracts/index.ts'

/**
 * The input of a tool with its hidden values back in their places. A number that was hidden became a text, because a sign is one: where the
 * tool takes a whole number, it is a number again. And where it takes a date, a day that stood in a text as `3 May 2026` is one.
 */
export function inputPutBack(schema: DataSchema, { value, revealed }: RevealedValue): Json {
  if (revealed.length === 0) return value
  const places = new Set(revealed.map(({ path }) => path))
  const walk = (shape: DataSchema | undefined, node: Json, path: string): Json => {
    if (shape?.type === 'integer' && typeof node === 'string' && places.has(path) && String(Number(node)) === node) return Number(node)
    if (shape?.type === 'string' && shape.format === 'date' && typeof node === 'string' && places.has(path)) return isoDay(node) ?? node
    if (shape?.type === 'array' && Array.isArray(node)) return node.map((item, i) => walk(shape.items, item, `${path}/${i}`))
    if (shape?.type === 'object' && typeof node === 'object' && node !== null && !Array.isArray(node)) {
      return Object.fromEntries(Object.entries(node).map(([name, item]) => [name, walk(Object.hasOwn(shape.properties, name) ? shape.properties[name] : undefined, item, `${path}/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`)]))
    }
    return node
  }
  return walk(schema, value, '')
}
