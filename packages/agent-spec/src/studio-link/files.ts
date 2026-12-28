/**
 * The files of a value and the value without them (FIL-1): on the way between Studio and a Runtime they stand beside it, each with its place,
 * and not in it. What is a file, the shape of the value says.
 */
import type { DataSchema } from '../schema/data.ts'
import type { Json } from '../schema/values.ts'

export type PlaceOfFile = Array<string | number>
export interface FileAt<T = Json> {
  path: PlaceOfFile
  file: T
}

/** The value without its files, whose fields are missing then, and the files in their order. */
export function takeFilesOut(shape: DataSchema, value: Json): { value: Json; files: FileAt[] } {
  const files: FileAt[] = []
  const without = (shape: DataSchema, value: Json, path: PlaceOfFile): Json | undefined => {
    if (shape.type === 'string' && shape.format === 'file') {
      if (value === null) return null
      files.push({ path, file: value })
      return undefined
    }
    if (shape.type === 'array' && Array.isArray(value)) return value.map((one, index) => without(shape.items, one, [...path, index])).filter((one) => one !== undefined)
    if (shape.type !== 'object' || typeof value !== 'object' || value === null || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).flatMap(([name, one]): Array<[string, Json]> => {
      const left = Object.hasOwn(shape.properties, name) ? without(shape.properties[name]!, one, [...path, name]) : one
      return left === undefined ? [] : [[name, left]]
    }))
  }
  return { value: without(shape, value, []) ?? null, files }
}

/** The other way round. `ok: false`: at this place the shape has no file, or there is something already. */
export function putFilesIn(shape: DataSchema, value: Json, files: readonly FileAt[]): { ok: true; value: Json } | { ok: false; path: PlaceOfFile } {
  const holder = { all: structuredClone(value) }
  for (const { path, file } of files) if (!putIn({ type: 'object', properties: { all: shape } }, holder, ['all', ...path], file)) return { ok: false, path }
  return { ok: true, value: holder.all }
}

/** What a place holds that nothing stands in yet. */
const emptyOf = (shape: DataSchema): Json => (shape.type === 'array' ? [] : {})

function putIn(shape: DataSchema, value: Json, path: PlaceOfFile, file: Json): boolean {
  const [name, ...rest] = path
  const inner = shape.type === 'array' && typeof name === 'number' ? shape.items : shape.type === 'object' && typeof name === 'string' && Object.hasOwn(shape.properties, name) ? shape.properties[name]! : null
  if (inner === null || typeof value !== 'object' || value === null || Array.isArray(value) !== (shape.type === 'array')) return false
  const holder = value as Record<string | number, Json>
  // the files of a list come in their order, so none leaves a hole before it
  if (Array.isArray(value) && (name as number) > value.length) return false
  const there = Object.hasOwn(holder, name!) ? holder[name!] : undefined
  if (rest.length === 0) {
    if (inner.type !== 'string' || inner.format !== 'file' || (there !== undefined && there !== null)) return false
    holder[name!] = file
    return true
  }
  if (there === undefined || there === null) holder[name!] = emptyOf(inner)
  return putIn(inner, holder[name!]!, rest, file)
}
