/**
 * What a step `protect` does with a value (STP-1): the whole of it, or fields of an object or of each item of a list. What is no text is written as JSON
 * with its fields in the order of the alphabet, so that the same value is always the same text, on both sides.
 */
import { SIGNATURE_FIELD } from '@nexgile/agent-spec/schema'
import { asText, type Checked, checkText, lockValue, type Locking, once, openValue, ProtectProblem, type Signing, signText, utf8 } from '@nexgile/protect'
import type { Json, JsonObject } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'

/** So long a list holds up nobody else. */
const TURN_MS = 20
export class Turns {
  private began = performance.now()
  constructor(private readonly signal: AbortSignal | undefined) {}
  async next(): Promise<void> {
    if (performance.now() - this.began < TURN_MS) return
    await new Promise<void>((done) => setImmediate(done))
    this.signal?.throwIfAborted()
    this.began = performance.now()
  }
}

/** A text as it is, and everything else as JSON. */
export const textOfValue = (value: Json): string => (typeof value === 'string' ? value : canonicalJson(value))

export const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Which place a problem is about, for a person: a list can have thousands of items. */
const inItem = (item: number | null, field: string, error: unknown): unknown =>
  error instanceof ProtectProblem ? new ProtectProblem(error.code, `${item === null ? '' : `Item ${item}, `}"${field}": ${error.message}`) : error

/** The value with something else in the fields at these paths. A list on the way is gone through. What is missing, is null or an empty list of them stays. */
export async function changeFields(value: Json, fields: readonly string[], change: (is: Json, field: string) => Promise<Json>, signal?: AbortSignal): Promise<{ value: Json; count: number }> {
  const turns = new Turns(signal)
  let count = 0
  const walk = async (node: Json, at: readonly string[], field: string, item: number | null): Promise<Json> => {
    if (Array.isArray(node) && at.length > 0) {
      const items: Json[] = []
      for (const [index, one] of node.entries()) items.push(await walk(one, at, field, item ?? index + 1))
      return items
    }
    const [name, ...rest] = at
    if (name === undefined) {
      await turns.next()
      if (node === null) return null
      count++
      try {
        return await change(node, field)
      } catch (error) {
        throw inItem(item, field, error)
      }
    }
    if (!isObject(node) || !Object.hasOwn(node, name)) return node
    return { ...node, [name]: await walk(node[name]!, rest, field, item) }
  }
  let made = value
  for (const field of fields) made = await walk(made, field.split('.'), field, null)
  return { value: made, count }
}

/** The same value with nothing but these fields, for whoever looks at what is encrypted: the rest of it stays in the run. */
export function onlyFields(value: Json, fields: readonly string[]): Json {
  if (Array.isArray(value)) return value.map((one) => onlyFields(one, fields))
  if (!isObject(value)) return value
  const inside = new Map<string, string[]>()
  for (const field of fields) {
    const [name, ...rest] = field.split('.')
    if (Object.hasOwn(value, name!)) inside.set(name!, [...(inside.get(name!) ?? []), ...(rest.length > 0 ? [rest.join('.')] : [])])
  }
  return Object.fromEntries([...inside].map(([name, more]) => [name, fields.includes(name) ? value[name]! : onlyFields(value[name]!, more)]))
}

/** What stands at a path. Of a list on the way, all of them. Undefined: nothing is there. */
export function fieldAt(value: Json, path: readonly string[]): Json | undefined {
  const [name, ...rest] = path
  if (name === undefined) return value
  if (Array.isArray(value)) {
    const found = value.flatMap((one) => fieldAt(one, path) ?? [])
    return found.length === 0 ? undefined : found
  }
  return isObject(value) && Object.hasOwn(value, name) ? fieldAt(value[name]!, rest) : undefined
}

/** The text of an item that is signed: the named fields that it has, by their names. */
export const textOfFields = (item: Json, fields: readonly string[]): string =>
  canonicalJson(Object.fromEntries(fields.flatMap((field) => {
    const is = fieldAt(item, field.split('.'))
    return is === undefined ? [] : [[field, is] as const]
  })))

export async function lockedText(value: Json, locking: Locking): Promise<{ text: string; key: string }> {
  return lockValue(utf8(textOfValue(value)), locking)
}

export async function openedText(text: Json, locking: Locking): Promise<{ text: string; key: string; signedBy: string[] }> {
  if (typeof text !== 'string') throw new ProtectProblem('not_locked', 'This is no encrypted text.')
  const { clear, key, signatures } = await openValue(text, locking)
  const opened = asText(clear)
  if (opened === null) throw new ProtectProblem('not_locked', 'It was opened, and what is in it is no text in UTF-8. A step can open such a thing only as a file.')
  return { text: opened, key, signedBy: namesOf(signatures) }
}

/** The names of the keys of the area that have signed it rightly. */
export const namesOf = (signatures: Checked['signatures']): string[] => [...new Set(signatures.flatMap(({ key, problem }) => (key === null || problem !== null ? [] : [key.slice(0, key.lastIndexOf('.'))])))]

/** The signature of each item, over the named fields of it. */
export async function signaturesOf(items: readonly Json[], fields: readonly string[], signing: Signing, signal?: AbortSignal): Promise<{ signatures: string[]; key: string | null }> {
  const turns = new Turns(signal)
  let key: string | null = null
  const signatures: string[] = []
  for (const item of items) {
    await turns.next()
    const signed = await signText(once(utf8(textOfFields(item, fields))), signing)
    key = signed.key
    signatures.push(signed.signature)
  }
  return { signatures, key }
}
export const withSignatures = (items: readonly Json[], signatures: readonly string[]): Json[] => items.map((item, index) => ({ ...(item as JsonObject), [SIGNATURE_FIELD]: signatures[index]! }))

/** `wrong`: the places of the items whose signature is not right, and the first is 1. */
export async function checkItems(value: Json, fields: readonly string[], signing: Signing, signal?: AbortSignal): Promise<{ wrong: number[]; first: Checked | null; signedBy: string[]; keys: string[]; count: number }> {
  const turns = new Turns(signal)
  const items = Array.isArray(value) ? value : [value]
  const wrong: number[] = []
  let first: Checked | null = null
  const signedBy = new Set<string>()
  const keys = new Set<string>()
  for (const [index, item] of items.entries()) {
    await turns.next()
    const signature = isObject(item) ? item[SIGNATURE_FIELD] : undefined
    const checked = await checkText(once(utf8(textOfFields(item, fields))), typeof signature === 'string' ? signature : '', signing)
    for (const { key } of checked.signatures) if (key !== null) keys.add(key)
    if (checked.valid) for (const name of namesOf(checked.signatures)) signedBy.add(name)
    else {
      wrong.push(index + 1)
      first ??= checked
    }
  }
  return { wrong, first, signedBy: [...signedBy], keys: [...keys], count: items.length }
}
