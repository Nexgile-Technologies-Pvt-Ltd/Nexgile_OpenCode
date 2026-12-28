/** One text for one value, so that whoever approves something and whoever uses it come to the same digest. */
import { bytesOf, sha256 } from '../release/bytes.ts'
import type { Json } from '../schema/values.ts'

export type JsonObject = { [key: string]: Json }

export const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The fields of an object in the order of their names, compared as JavaScript compares texts, and no spaces. */
export const canonical = (value: Json): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (!isObject(value)) return JSON.stringify(value)
  return `{${Object.keys(value)
    .sort()
    .map((name) => `${JSON.stringify(name)}:${canonical(value[name]!)}`)
    .join(',')}}`
}

/** `sha256:…` */
export const digestOf = async (value: Json): Promise<string> => `sha256:${await sha256(bytesOf(canonical(value)))}`
