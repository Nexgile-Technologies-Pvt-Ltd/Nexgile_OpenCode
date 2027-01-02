/**
 * What keeps an entry from being complete: by the format of its file, and for a number, the rows that a role sees and the query of an example by the columns that they name, because a
 * database would find that only when somebody asks. The map of a project of Studio asks it (view.ts), and the map of the company (company-map/view.ts); `Look` says what each of them has.
 */
import type { EntryKind } from '@nexgile/agent-ontology'
import { exampleProblems, wordsOfDays } from '@nexgile/agent-ontology/checks'
import { currenciesElsewhere, fieldOf, namedInNumber, referencesIn, type EntryContent, type MapEntry } from '@nexgile/agent-ontology/entry'
import { namedIn } from '@nexgile/agent-spec/asked'
import { checkAcross, checkNumber, countsWorkingDays } from '@nexgile/agent-spec/meanings'
import { checkRatesOf, checkRowsOfRoles } from '@nexgile/agent-spec/places'
import { isObjectNumber, PACKAGE_PARTS, readPart, type AgentPackage, type BusinessObject, type PackageExample, type PackageNumber } from '@nexgile/agent-spec/schema'
import { wholeRuleOf } from '@nexgile/agent-spec/tables'
import { workingDaysIn } from '@nexgile/agent-spec/working-days'
import { STUDIO_MAP_LIMITS as L, type StudioMapProblem } from '@nexgile/platform-client'
import { partOfKind } from './catch-up.ts'

/** The other entries of the map that an entry is held against. Those that are out are never there. */
export interface Look {
  entries(keys: ReadonlyArray<{ kind: EntryKind; id: string }>): Promise<MapEntry[]>
  /** The links that have one of these objects on each side. */
  linksAmong(objects: readonly string[]): Promise<MapEntry[]>
  /** The links and the things that name one of these (`object/order`). */
  beside(names: readonly string[]): Promise<MapEntry[]>
  /** The words that say when the business year begins, or which days are working days. */
  ofDays(): Promise<MapEntry[]>
}

interface Found { path: readonly (string | number)[]; message: string; code?: string; from?: number; to?: number }
/** Where it goes wrong in a formula or a condition. What is wrong with the whole of it has no place, and neither has what stands in no text. */
const placeOf = ({ code, from = 0, to = 0 }: Found): { at?: number } => (to === 0 || (from === 0 && code === 'wrong_type') ? {} : { at: from + 1 })
export const asProblems = (problems: readonly Found[]): StudioMapProblem[] => problems.slice(0, L.problems).map((one) => ({ path: one.path.map(String), message: one.message, ...placeOf(one) }))

/** The same for every kind but a variant, which stands in the file of its rule. */
export async function problemsIn(look: Look, { kind, content }: { kind: EntryKind; content: EntryContent }): Promise<StudioMapProblem[]> {
  // of a table with variants, what each of them says is looked at with it, and not with the basis
  const whole = kind === 'rule' ? wholeRuleOf(content, () => null) : content
  const read = readPart(PACKAGE_PARTS[partOfKind(kind)].schema, { ...whole, state: 'draft' })
  if (!read.ok) return asProblems(read.problems)
  if (kind === 'object') return asProblems([...checkRowsOfRoles(read.value as BusinessObject), ...checkRatesOf(read.value as BusinessObject)].filter(({ severity }) => severity === 'error'))
  if (kind === 'example') return asProblems(await problemsOfExample(look, read.value as PackageExample))
  if (kind !== 'number') return []
  const number = read.value as PackageNumber
  const wrong = (message: string) => [{ path: ['object'], message }]
  if (!isObjectNumber(number)) return asProblems(await problemsAcross(look, number))
  const [entry] = await look.entries([{ kind: 'object', id: number.object }])
  if (!entry) return wrong(`The map has no business object "${number.object}".`)
  const object = readPart(PACKAGE_PARTS.objects.schema, { ...entry.content, state: 'draft' })
  if (!object.ok) return wrong(`Something is missing in the business object "${number.object}", so nobody can work out a number over its rows.`)
  const table = object.value as BusinessObject
  if (!table.questions) return wrong(`Agents are not asked about the business object "${number.object}" yet. Say there in which database it lies, and which rows each role sees.`)
  return asProblems(checkNumber(number, table, workingDaysIn(await daysOf(look, number))).problems.filter(({ severity }) => severity === 'error'))
}

/** What the map says of working days, for a number that counts them. */
const daysOf = async (look: Look, number: PackageNumber): Promise<ReturnType<typeof wordsOfDays>> => (countsWorkingDays(number) ? wordsOfDays(await look.ofDays()) : {})

/** How far from the things of a number the map is read: no way of a question is longer. */
const FAR = 6
/** More than the map around one number has, unless everything in it hangs together. */
const MOST_AROUND = 2_000

/**
 * What is wrong with a number over a thing. Whether each row of a sum counts once is said by the links around it, so the map is read from the number outwards: what it names, what these
 * name, and so on, until the number comes out or nothing new is there.
 */
async function problemsAcross(look: Look, number: PackageNumber): Promise<{ path: readonly (string | number)[]; message: string }[]> {
  const around = new Around(look, [])
  around.take([{ kind: 'number', content: number as unknown as EntryContent } as MapEntry])
  const { unfinished } = around
  const map = { ...around.map, words: await daysOf(look, number) }
  let result = checkAcross(number.id, map)
  for (let far = 0; far < FAR; far++) {
    const isMore = await around.goOn()
    result = checkAcross(number.id, map)
    // a shorter way, or a second one that is as long, would have been read by now
    const longest = Math.max(0, ...(result.number?.parts ?? []).flatMap(({ ways }) => [...ways.values()].map((way) => way.length)))
    if ((result.number !== null && longest <= far) || !isMore) break
  }
  if (!Object.hasOwn(map.things, number.thing!)) return [{ path: ['thing'], message: unfinished.includes(`thing/${number.thing}`) ? `Something is missing in the thing "${number.thing}", so nobody can work out a number over it.` : `The map has no thing "${number.thing}".` }]
  const problems = result.problems.filter(({ severity }) => severity === 'error')
  // what is missing in a table is the reason for everything that is not found in it
  const [broken] = problems.length === 0 ? [] : unfinished.filter((name) => namesOf('number', number as unknown as EntryContent).includes(name) || Object.values(map.things[number.thing!]!.in).some(({ object }) => name === `object/${object}`))
  return broken === undefined ? problems : [{ path: ['formula'], message: `Something is missing in ${broken.slice(0, broken.indexOf('/'))} "${broken.slice(broken.indexOf('/') + 1)}", so nobody can work this number out yet.` }]
}

/** Why nobody can ask the query of an example. One about a thing, or a number over several sources, needs the links around it too, and they are read when nothing nearer answers it. */
async function problemsOfExample(look: Look, example: PackageExample): Promise<{ path: string[]; message: string }[]> {
  const today = new Date().toISOString().slice(0, 10)
  const ofDays = await look.ofDays()
  const near = exampleProblems(example, [...(await namedByQuery(look, example.query)), ...ofDays], today)
  if (near.length === 0) return near
  const around = new Around(look, idsIn(example.query).flatMap((id) => [`thing/${id}`, `object/${id}`, `number/${id}`]))
  let problems = near
  for (let far = 0; far < FAR; far++) {
    const isMore = await around.goOn()
    if (far === 0 && Object.keys(around.map.things).length + Object.keys(around.map.numbers).length === 0) return near
    problems = exampleProblems(example, [...around.entries, ...ofDays], today)
    if (problems.length === 0 || !isMore) break
  }
  return problems
}

/** Where an entry stands in the map. A match says by what the records of two parts of a thing find each other, so a number can go over it. */
const PART_OF = { object: 'objects', thing: 'things', link: 'links', number: 'numbers', match: 'matches' } as const
type AroundKind = keyof typeof PART_OF
/** The map from a few entries outwards: what these name, what names them, and so on. */
class Around {
  readonly map = { objects: {}, things: {}, links: {}, numbers: {}, matches: {} } as { [Part in (typeof PART_OF)[AroundKind]]: Record<string, AgentPackage[Part][string]> }
  readonly entries: MapEntry[] = []
  /** Those in which something is missing. */
  readonly unfinished: string[] = []
  private readonly seen = new Set<string>()
  private readonly look: Look
  private next: string[]

  constructor(look: Look, names: readonly string[]) {
    this.look = look
    this.next = [...names]
  }

  take(entries: readonly MapEntry[]): void {
    for (const entry of entries) {
      const { kind, content } = entry
      if (!isAround(kind)) continue
      this.seen.add(`${kind}/${content.id}`)
      const value = readPart(PACKAGE_PARTS[PART_OF[kind]].schema, { ...content, state: 'draft' })
      if (!value.ok) { this.unfinished.push(`${kind}/${content.id}`); continue }
      this.map[PART_OF[kind]][content.id] = value.value as never
      this.entries.push(entry)
      this.next.push(...namesOf(kind, content))
    }
  }

  /** One step further. False: nothing is left, or so much was read that it is enough. */
  async goOn(): Promise<boolean> {
    const unread = [...new Set(this.next)].filter((name) => !this.seen.has(name))
    this.next = []
    for (const name of unread) this.seen.add(name)
    const named = await this.look.entries(unread.map(keyOfName))
    this.take(named)
    const beside = await this.look.beside(named.filter(({ kind }) => kind === 'object' || kind === 'thing').map(({ kind, content }) => `${kind}/${content.id}`))
    this.take(beside.filter(({ kind, content }) => !this.seen.has(`${kind}/${content.id}`)))
    return this.seen.size < MOST_AROUND && this.next.some((name) => !this.seen.has(name))
  }
}
const isAround = (kind: EntryKind): kind is AroundKind => Object.hasOwn(PART_OF, kind)
const keyOfName = (name: string): { kind: EntryKind; id: string } => ({ kind: name.slice(0, name.indexOf('/')) as EntryKind, id: name.slice(name.indexOf('/') + 1) })
/** What an entry names, each as `object/order`. A table in a formula can be a thing or an object, and both are looked for. */
function namesOf(kind: AroundKind, content: EntryContent): string[] {
  const named = kind === 'number' ? namedInNumber(content) : null
  return [
    ...referencesIn(kind, content).flatMap(([field, to]) => { const id = fieldOf(content, field); return typeof id === 'string' ? [`${to}/${id}`] : [] }),
    ...(kind === 'object' ? currenciesElsewhere(content) : (named?.tables ?? [])).flatMap(({ id }) => [`thing/${id}`, `object/${id}`]), ...(named?.numbers ?? []).map((id) => `number/${id}`),
  ]
}

const idsIn = (query: string): string[] => [...namedIn(query)].map((name) => name.replaceAll('_', '-'))
/** The tables and numbers that a query names, and the links between these tables. */
export async function namedByQuery(look: Look, query: string): Promise<MapEntry[]> {
  const ids = idsIn(query)
  const named = await look.entries(ids.flatMap((id) => [{ kind: 'object', id }, { kind: 'number', id }] as const))
  // a number is worked out over the rows of a table that the query does not have to name
  const others = named.flatMap(({ kind, content }) => (kind === 'number' && typeof content.object === 'string' && !ids.includes(content.object) ? [content.object] : []))
  const tables = others.length === 0 ? [] : await look.entries(others.map((id) => ({ kind: 'object', id })))
  const all = [...named, ...tables]
  return [...all, ...(await look.linksAmong(all.flatMap(({ kind, content }) => (kind === 'object' ? [content.id] : []))))]
}
