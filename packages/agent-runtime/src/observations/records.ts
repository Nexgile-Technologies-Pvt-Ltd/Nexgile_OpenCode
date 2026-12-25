/**
 * Records in an answer of a system. A read gives one invoice, a list of them, or a customer with all invoices inside. The key of the business
 * object says where one is and which one it is, so the same record is found again when the order of the list is another one.
 */
import type { Json, JsonObject } from '../contracts/json.ts'
import { spelled } from '../ledger/key.ts'

export interface FoundRecord {
  /** Its key as a person reads it. */
  label: string
  key: readonly string[]
  /** More than one when the answer has the same key several times, as a join does. */
  rows: JsonObject[]
  /** There is no list around it, so what the system says about the version of the answer holds for it. */
  isAlone: boolean
}

const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
const isScalar = (value: Json | undefined): value is string | number => typeof value === 'string' || typeof value === 'number'

/** The records by their key. What lies inside of one is a part of it. */
export function recordsIn(answer: Json, key: readonly string[]): Map<string, FoundRecord> {
  const found = new Map<string, FoundRecord>()
  if (key.length === 0) return found
  const look = (value: Json, isAlone: boolean): void => {
    if (Array.isArray(value)) return value.forEach((one) => look(one, false))
    if (!isObject(value)) return
    const parts = key.map((name) => (Object.hasOwn(value, name) ? value[name] : undefined))
    if (!parts.every(isScalar)) return Object.values(value).forEach((one) => look(one, isAlone))
    const id = JSON.stringify(parts)
    const known = found.get(id)
    if (known) known.rows.push(value)
    else found.set(id, { label: parts.join(' / '), key: parts.map(String), rows: [value], isAlone })
  }
  look(answer, true)
  return found
}

/** Everything that has this name, however deep it lies. */
export function valuesNamed(answer: Json, name: string): Json[] {
  if (Array.isArray(answer)) return answer.flatMap((one) => valuesNamed(one, name))
  if (!isObject(answer)) return []
  return Object.entries(answer).flatMap(([field, value]) => (field === name ? [value] : valuesNamed(value, name)))
}

/** The answer without the fields of these names, however deep they lie. */
export function without(answer: Json, names: readonly string[]): Json {
  if (names.length === 0) return answer
  if (Array.isArray(answer)) return answer.map((one) => without(one, names))
  if (!isObject(answer)) return answer
  return Object.fromEntries(Object.entries(answer).flatMap(([field, value]) => (names.includes(field) ? [] : [[field, without(value, names)]])))
}

/** `invoiceId`, `invoice_id` and `Invoice-ID` are one name here. */
const plain = (name: string): string => name.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
/** Rather too many are the same than too few: what is named counts. */
const asWritten = (value: string): string => spelled(value).toLowerCase().replace(/^0+(?=\d)/, '')

/** The values of an input, each with the name of its field. */
export class NamedValues {
  private readonly byName = new Map<string, Set<string>>()
  private readonly all = new Set<string>()

  constructor(input: Json) {
    this.add('', input)
  }

  private add(name: string, value: Json): void {
    if (Array.isArray(value)) return value.forEach((one) => this.add(name, one))
    if (isObject(value)) return Object.entries(value).forEach(([field, one]) => this.add(plain(field), one))
    if (!isScalar(value)) return
    const text = asWritten(String(value))
    this.all.add(text)
    const known = this.byName.get(name)
    if (known) known.add(text)
    else this.byName.set(name, new Set([text]))
  }

  get isEmpty(): boolean {
    return this.all.size === 0
  }

  /** Whether this names the record with that key. A field with the name of the key is taken before all others. */
  names(object: string, fields: readonly string[], key: readonly string[]): boolean {
    return key.every((part, index) => {
      const own = [fields[index]!, `${object}${fields[index]!}`].flatMap((name) => [...(this.byName.get(plain(name)) ?? [])])
      return own.length > 0 ? own.includes(asWritten(part)) : this.all.has(asWritten(part))
    })
  }

  sharesOneWith(other: NamedValues): boolean {
    return [...this.all].some((text) => other.all.has(text))
  }
}
