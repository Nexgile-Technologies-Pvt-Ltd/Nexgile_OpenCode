/**
 * What a check that changes nothing can ask of an account (RDY-3, docs/agents/check-a-connection.md): what lies there already. A list gives the tasks, one
 * of them is read, and its comments after that. The fields of the catalogue have the same names in what one action gives and what another one takes, so
 * nobody has to write for each system how they fit together. All of it stays in the memory for as long as the check runs.
 */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../json.ts'
import type { There } from './round.ts'

type Entry = Readonly<Record<string, Json>>
interface Chosen {
  value: string
  within: Readonly<Record<string, string>>
}
export interface Wanted {
  input: ObjectData
  /** Which fields take one of the choices of the system. */
  choices?: Readonly<Record<string, string>>
}

const MOST_ENTRIES = 300
/** So many things of one kind are tried to find something with them. */
const MOST_OF_ONE = 3
const DAY = 86_400_000
const isPlain = (value: Json | undefined): value is string | number | boolean => (typeof value === 'string' && value !== '' && value.length <= 1_000) || typeof value === 'number' || typeof value === 'boolean'
const isRecord = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
/** The fields in which things have a name. */
const NAMED = ['name', 'title', 'subject', 'displayName']

export class Around {
  /** Everything that an answer has shown, with what somebody had to say to see it: an issue is one of its repository. */
  private readonly entries: Entry[] = []
  private readonly chosen = new Map<string, Chosen[]>()

  constructor(private readonly given: Readonly<Record<string, string>>, private readonly account: { name: string; id: string }, private readonly today: number) {}

  sees(output: unknown, input: JsonObject): void {
    this.walk(output, plainOf(input))
  }
  seesChoices(of: string, within: Readonly<Record<string, string>>, output: unknown): void {
    const values = (Array.isArray(output) ? output : []).flatMap((one) => (isRecord(one) && typeof one.value === 'string' ? [{ value: one.value, within }] : []))
    this.chosen.set(of, [...(this.chosen.get(of) ?? []), ...values])
  }
  /** Within which others the choices can be asked. Empty: something that they need is not known yet. */
  withinFor(within: Readonly<Record<string, 'needed' | 'optional'>>): Array<Record<string, string>> {
    const needed = Object.keys(within).filter((one) => within[one] === 'needed')
    if (needed.length === 0) return [{}]
    const [last] = needed.toReversed()
    // the last one stands within the ones before it
    return (this.chosen.get(last!) ?? []).map(({ value, within: around }) => ({ ...around, [last!]: value })).filter((one) => needed.every((name) => Object.hasOwn(one, name))).concat(this.given[last!] === undefined ? [] : [{ [last!]: this.given[last!]! }]).slice(0, 3)
  }

  /** With what an action can be asked, what fits best first. Empty: something that it needs is not known yet. */
  inputsFor(wanted: Wanted, there: There = {}): JsonObject[] {
    return several([...this.fitting(wanted.input.required ?? [], wanted, there)])
  }
  /** The same with one more field, for an action that has to hear what to look for. */
  narrower(wanted: Wanted, there: There = {}, input: JsonObject): JsonObject[] {
    const { properties, required = [] } = wanted.input
    const open = Object.keys(properties).filter((name) => !Object.hasOwn(input, name))
    const isTime = (name: string) => ['date', 'date-time'].includes(String((properties[name] as { format?: string }).format))
    const free = (names: string[]) => names.flatMap((name) => { const value = this.free(name, properties[name]!); return value === undefined ? [] : [{ ...input, [name]: value }] })
    const found = open.filter((name) => name !== 'words' && !isTime(name)).flatMap((name) => several([...this.fitting([...required, name], wanted, there)].filter((one) => Object.hasOwn(one, name))).slice(0, MOST_OF_ONE))
    // a word or a day finds more than the number of one thing
    return several([...free(open.filter((name) => name === 'words')), ...free(open.filter(isTime)), ...found])
  }

  /** What needs no thing of the account. */
  private free(name: string, schema: DataSchema): Json | undefined {
    if ('enum' in schema && schema.enum) return schema.enum[0] as Json
    if (schema.type === 'boolean') return false
    if (schema.type !== 'string') return undefined
    if (name === 'words') return this.given.words ?? this.word()
    const isEnd = /^(to|until|before|end|ends)/i.test(name)
    if (schema.format === 'date') return new Date(this.today + (isEnd ? 1 : -7) * DAY).toISOString().slice(0, 10)
    if (schema.format === 'date-time') return new Date(this.today + (isEnd ? 1 : -7) * DAY).toISOString()
    return undefined
  }
  /** One that stands in the name of something. */
  private word(): string {
    for (const entry of this.entries) for (const name of NAMED) {
      const found = typeof entry[name] === 'string' ? /\p{L}{4,}/u.exec(entry[name])?.[0] : undefined
      if (found !== undefined) return found
    }
    return 'test'
  }

  /** What each thing gives for these fields, and then what else of it belongs there, such as the library in which a file lies. */
  private *fitting(names: readonly string[], { input: { properties }, choices = {} }: Wanted, there: There): Generator<JsonObject> {
    if (isSeveral(there)) {
      for (const one of there) yield* this.fitting(names, { input: { type: 'object', properties }, choices }, one)
      return
    }
    const more = { day: (days: number) => new Date(this.today + days * DAY).toISOString(), any: (field: string) => this.entries.find((one) => one[field] !== undefined)?.[field] ?? undefined, account: this.account }
    const [files, folders] = [this.entries.filter((one) => one.kind !== 'folder'), this.entries.filter((one) => one.kind === 'folder')]
    // what somebody has named for the check goes first
    for (const entry of [{}, ...bySize(files), ...folders] as Entry[]) {
      const thing = { ...this.given, ...entry }
      const says = typeof there === 'function' ? there(thing, more) : there
      if (says === null || Object.values(says).some((value) => value === undefined || value === null)) continue
      const input: JsonObject = { ...says }
      for (const name of names) if (!Object.hasOwn(input, name)) {
        const schema = properties[name]!
        const value = asSchema(entry[name] ?? this.given[name] ?? this.given[choices[name] ?? name], schema) ?? this.free(name, schema) ?? asSchema(this.chosenFor(choices[name], entry), schema)
        if (value === undefined) break
        input[name] = value
      }
      if (!names.every((name) => Object.hasOwn(input, name))) continue
      yield input
      const also = Object.keys(properties).filter((name) => !Object.hasOwn(input, name) && !Object.hasOwn(properties[name]!, 'enum') && asSchema(entry[name], properties[name]!) !== undefined)
      if (also.length > 0) yield { ...input, ...Object.fromEntries(also.map((name) => [name, asSchema(entry[name], properties[name]!)!])) }
    }
  }
  private chosenFor(choice: string | undefined, entry: Entry): string | undefined {
    if (choice === undefined) return undefined
    return (this.chosen.get(choice) ?? []).find(({ within }) => Object.entries(within).every(([name, value]) => entry[name] === undefined || entry[name] === value))?.value
  }

  private walk(value: unknown, around: Entry): void {
    if (this.entries.length >= MOST_ENTRIES) return
    if (Array.isArray(value)) for (const one of value) this.walk(one, around)
    else if (isRecord(value)) {
      const entry = { ...around, ...plainOf(value) }
      this.entries.push(entry)
      for (const one of Object.values(value)) if (typeof one === 'object') this.walk(one, entry)
    }
  }
}

const isSeveral = (there: There): there is Extract<There, readonly unknown[]> => Array.isArray(there)
const several = (inputs: readonly JsonObject[]): JsonObject[] => [...new Map(inputs.map((one) => [JSON.stringify(one), one])).values()]
/** A list of numbers of things too, such as the pictures of a message. */
const plainOf = (value: JsonObject): Entry => Object.fromEntries(Object.entries(value).filter(([, one]) => isPlain(one) || (Array.isArray(one) && one.length > 0 && one.every(isPlain))))
/** A small file says as much as a large one. */
const bySize = (entries: readonly Entry[]): Entry[] => entries.toSorted((a, b) => (typeof a.size === 'number' && typeof b.size === 'number' ? a.size - b.size : 0))

function asSchema(value: Json | undefined, schema: DataSchema): Json | undefined {
  if (value === undefined || value === null) return undefined
  if (schema.type === 'array') {
    const one = asSchema(value, schema.items!)
    return one === undefined ? undefined : [one]
  }
  if (schema.type === 'string') return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : undefined
  if (schema.type === 'integer') return typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : undefined
  return undefined
}
