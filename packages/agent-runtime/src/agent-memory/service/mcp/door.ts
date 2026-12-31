/**
 * The seven calls of a memory service, done with the tools of an MCP server (REM-2). A tool knows nothing of an area, of a person or of the key of an
 * entry, and nobody here knows who has written it. So:
 *
 * - Each text has a last line that says which entry it is, and whose. It is cut away before anybody reads the text. Whatever has no such line was not
 *   written by the Runtime, and is neither shown nor deleted.
 * - What the list of the server says holds: whether an entry stands there, and whether it is gone. An answer without a list where it was before is no
 *   empty list, but a server that has changed.
 * - An entry is called by its key here and not by the id of the server, so that the same one stands there once, also after an answer that was lost.
 */
import { createHash } from 'node:crypto'
import type { MemoryRequest, NewMemory } from '@nexgile/agent-spec/memory-service'
import { pause } from '../../../clock/index.ts'
import type { Clock } from '../../../contracts/index.ts'
import { placeOfOwner, SCOPES } from '../azure-foundry.ts'
import type { ServiceAnswer } from '../http.ts'
import type { MemoryDoor } from '../own-service.ts'
import { NoRoomThere, ServiceProblem } from '../service.ts'
import { at, type Join, type JoinValues, opened, uses } from './join.ts'
import { type McpMemoryServer, OtherTool, ToolError } from './server.ts'

/** The Runtime asks for so many at once where a tool can be told that. */
const PAGE = 100
const MOST_PAGES = 1_000
/** So often a trial asks a server again that wants patience. */
const MOST_TURNS = 8
/** Somebody gives it more room one day, or something goes. */
const NO_ROOM_MS = 10 * 60_000
const PROBE = 'A trial of the Nexgile Runtime.'

/** The join with the places in the answers, which the trial has found out. */
export type WholeJoin = Join & { list: { entries: string; text: string } }
export const isWhole = (join: Join): join is WholeJoin => join.list.entries !== undefined && join.list.text !== undefined && (join.list.id !== undefined || !asksById(join))
/** Whether a tool wants the id that the server has given. */
export const asksById = (join: Join): boolean => (['read', 'change', 'delete'] as const).some((call) => join[call] !== undefined && uses(join[call], 'id'))

const OUR_LINE = /\s?\[nexgile:([\w-]{1,100}):([\w-]{1,100}\/\d{1,9}):([0-9a-f]{40}):([0-9a-z]{1,12})\]/g
/** `stamp`: when it was written. Of two with the same key, such as after a change that was cut in the middle, the later one holds. */
export const lineOf = (area: string, key: string, owner: string, stamp: number): string => `[nexgile:${area}:${key}:${owner}:${stamp.toString(36)}]`
export const nameOf = (key: string): string => `nexgile-${key.replace('/', '-')}`
const shareOf = (area: string, share: number): string => `${area}-${String(share).padStart(2, '0')}`

const ENTRY = /^([0-9a-f]{40})\.([\w-]{1,100}\/\d{1,9})$/
const idOf = (owner: string, key: string): string => `${owner}.${key}`
/** What the tools get for an owner: another one in each area, for tools that know no areas. */
const ownerThere = (area: string, owner: string): string => sha256(`${area} ${owner}`).slice(0, 40)
export const valuesOf = (area: string, owner: string | undefined, more: JoinValues = {}): JoinValues => ({ area, ...(owner !== undefined && { owner: ownerThere(area, owner), share: shareOf(area, placeOfOwner(owner)) }), ...more })
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** An entry of the Runtime, as the server shows it. */
interface Shown {
  /** Its id at the server. Null: no tool asks for it. */
  there: string | number | null
  id: string
  owner: string
  key: string
  text: string
  stamp: number
}
/** Where somebody is in a list: in which share of the owners, and what the tool gets for the next page. */
interface Place {
  share?: number
  next?: string | number
  page?: number
  offset?: number
  /** The first one of the page before. A tool that does not know its field for the page gives the same one again. */
  first?: string
}

const answer = (status: number, json: Record<string, unknown> = {}): ServiceAnswer => ({ status, json, headers: new Headers(), isEmpty: false })
const NOT_THERE = answer(404)
const otherForm = (what: string): ServiceProblem => new ServiceProblem('away', `${what} is not where it was when the tools were joined.`)

export function doorOf(server: McpMemoryServer, join: WholeJoin, clock: Pick<Clock, 'now'>): MemoryDoor {
  const now = (): number => clock.now().getTime()
  const isShared = uses(join.list, 'share')
  const byId = asksById(join)

  const marked = (area: string, { key, owner, text }: Pick<NewMemory, 'key' | 'owner' | 'text'>, stamp: number): string => `${text}\n${lineOf(area, key, owner, stamp)}`

  /** What of an element is an entry of this area: none when the Runtime has not written it here, and several when somebody has joined them there. */
  function shownIn(element: unknown, area: string, paths: { text: string; id?: string }): Shown[] {
    const text = at(element, paths.text)
    if (typeof text !== 'string') return []
    const ours = [...text.matchAll(OUR_LINE)].filter(([, of]) => of === area)
    if (ours.length === 0) return []
    const there = paths.id === undefined ? null : at(element, paths.id)
    if (byId && paths.id !== undefined && typeof there !== 'string' && typeof there !== 'number') throw otherForm('The id of an entry')
    // with something behind the line, or two of them, it is another text than the one that was given: that is seen, and not taken for one that is gone
    const [first] = ours
    const says = ours.length === 1 && text.slice(first!.index + first![0].length).trim() === '' ? text.slice(0, first!.index) : text.replace(OUR_LINE, '')
    return ours.map(([, , key, owner, stamp]) => ({ there: typeof there === 'string' || typeof there === 'number' ? there : null, id: idOf(owner!, key!), owner: owner!, key: key!, text: says, stamp: Number.parseInt(stamp!, 36) }))
  }

  /** A page of the list, with everything that the tool gives for this owner. */
  async function pageOf(area: string, owner: string | undefined, memory: string | undefined, place: Place, signal: AbortSignal, { isOfAll = false } = {}): Promise<{ shown: Shown[]; next: Place | null }> {
    const { share, next, page = join.list.from ?? 1, offset = 0, first } = place
    const values = { ...valuesOf(area, owner), ...(owner === undefined && isShared && { share: shareOf(area, share ?? 0) }), ...(memory !== undefined && { memory }), most: PAGE, ...(next !== undefined && { next }), page, offset }
    const { got, most } = await server.listed(join.list, values, signal)
    const all = elementsIn(got, join.list.entries, join.list.none === undefined ? undefined : inWords(join.list.none, values))
    if (all.length > 0 && all.every((one) => typeof at(one, join.list.text) !== 'string')) throw otherForm('The text of an entry')
    const beginsWith = all.length === 0 ? undefined : sha256(JSON.stringify(all[0]) ?? '')
    /** There is no way to a next page. When as many came as were asked for, the rest would be missing, and nobody would see that. */
    const whole = (): null => {
      if (all.length >= most) throw new ServiceProblem('away', `Its list ends after ${all.length} entries, and nobody has joined how to come to the ones after them.`)
      return null
    }
    const isSamePage = beginsWith !== undefined && beginsWith === first
    const after = ((): Place | null => {
      if (isSamePage) return whole()
      const seen = { ...(share !== undefined && { share }), ...(beginsWith !== undefined && { first: beginsWith }) }
      if (uses(join.list, 'page')) return all.length === 0 ? null : { ...seen, page: page + 1 }
      if (uses(join.list, 'offset')) return all.length === 0 ? null : { ...seen, offset: offset + all.length }
      if (!uses(join.list, 'next')) return whole()
      const place = join.list.next ?? nextPlaceIn(got, join.list.entries)
      if (place === null) return whole()
      const more = at(got, place)
      return (typeof more === 'string' || typeof more === 'number') && more !== '' ? { ...seen, next: more } : null
    })()
    const isWithin = ({ owner: of, key }: Shown): boolean => isOfAll || (owner === undefined || of === owner) && (memory === undefined || key.startsWith(`${memory}/`))
    return {
      shown: isSamePage ? [] : all.flatMap((one) => shownIn(one, area, join.list)).filter(isWithin),
      // without an owner, one share after the other
      next: after ?? (owner === undefined && isShared && (share ?? 0) + 1 < SCOPES ? { share: (share ?? 0) + 1 } : null),
    }
  }
  /** Another way to ask shows another list. */
  const listed = sha256(JSON.stringify(join.list))
  /** Whose entries the tool lists when it is asked about this owner. */
  const scopeOf = (area: string, owner: string): string => `${listed} ${area} ${uses(join.list, 'owner') ? owner : isShared ? placeOfOwner(owner) : ''}`
  /** Every entry that the server shows when it is asked about an owner, the newest first, and its ids there. The same key can stand there twice, when an answer was lost. */
  async function everyOne(area: string, owner: string, signal: AbortSignal): Promise<Shown[]> {
    const all: Shown[] = []
    const seen = new Set<string>()
    for (let [place, page]: [Place | null, number] = [{}, 0]; place !== null; page++) {
      const got: Awaited<ReturnType<typeof pageOf>> = await pageOf(area, owner, undefined, place, signal, { isOfAll: true })
      all.push(...got.shown)
      place = got.next
      const name = JSON.stringify(place)
      if (page === MOST_PAGES || (place !== null && seen.has(name))) throw new ServiceProblem('away', 'Its list has no end: it names a page that was there before.')
      seen.add(name)
    }
    all.sort((one, other) => other.stamp - one.stamp)
    for (const [id, some] of Map.groupBy(all, ({ id }) => id)) server.keepIds(`${area} ${id}`, some.flatMap(({ there }) => there ?? []), some[0]!.stamp)
    return all
  }
  const ofOwner = async (area: string, owner: string, signal: AbortSignal): Promise<Shown[]> => (await everyOne(area, owner, signal)).filter((one) => one.owner === owner)
  /** Those that stand there for one entry, the one that holds first. */
  const standing = async (area: string, id: string, signal: AbortSignal): Promise<Shown[]> => {
    const owner = ENTRY.exec(id)![1]!
    // whoever waits for the same list can have more time than the one who has asked for it
    const all = await server.listFor(scopeOf(area, owner), `${area} ${id}`, () => everyOne(area, owner, signal)).catch((error: unknown) => {
      signal.throwIfAborted()
      if (error instanceof ServiceProblem && error.code !== 'away') throw error
      return everyOne(area, owner, signal)
    })
    return all.filter((one) => one.id === id)
  }
  /** The same, for whoever changes it. When the list does not show yet what was written a moment ago, they come again. */
  async function theOnes(area: string, id: string, signal: AbortSignal): Promise<Shown[]> {
    const some = await standing(area, id, signal)
    if (server.isNew(`${area} ${id}`)) throw new ServiceProblem('busy', 'It does not show an entry yet that it has just taken.', 1_000)
    return some
  }

  const valuesFor = (area: string, id: string, there: string | number | null): JoinValues => {
    const [, owner, key] = ENTRY.exec(id)!
    return valuesOf(area, owner, { memory: key!.split('/')[0]!, name: nameOf(key!), ...(there !== null && { id: there }) })
  }
  /** Takes these away, and not the one of `mine`. A tool that says no has done it all the same when the list does not show it any more. */
  async function take(area: string, id: string, theres: readonly (string | number | null)[], signal: AbortSignal, mine?: number): Promise<void> {
    for (const there of new Set(theres)) {
      try {
        await server.call(join.delete, valuesFor(area, id, there), signal)
      } catch (error) {
        if (!(error instanceof ToolError)) throw error
        const left = (await ofOwner(area, ENTRY.exec(id)![1]!, signal)).filter((one) => one.id === id)
        if (left.some((one) => one.there === there)) throw error
        // somebody has put another one in its place
        for (const one of left) if (!theres.includes(one.there) && one.stamp !== mine) await server.call(join.delete, valuesFor(area, id, one.there), signal)
      }
    }
    server.dropIds(`${area} ${id}`)
  }
  /** The tool does not take what it was given. Whether that is about this one text, says another one: a server without room, or in trouble, takes neither. */
  async function given(area: string, owner: string, work: Promise<unknown>, signal: AbortSignal): Promise<void> {
    try {
      await work
    } catch (error) {
      if (!(error instanceof ToolError)) throw error
      const memory = `memory-${crypto.randomUUID()}`
      const [key, stamp] = [`${memory}/1`, now()]
      const until = new Date(stamp + 86_400_000).toISOString()
      try {
        await server.call(join.write, valuesOf(area, owner, { text: marked(area, { key, owner, text: PROBE }, stamp), memory, name: nameOf(key), at: new Date(stamp).toISOString(), until }), signal)
      } catch (again) {
        throw again instanceof ToolError ? new NoRoomThere('busy', `Its tool "${error.tool}" answers an error to every text, so it takes no new entries.`, NO_ROOM_MS) : again
      }
      // one that its list does not show yet goes with everything else of this owner
      const probes = (await ofOwner(area, owner, signal)).filter((one) => one.key === key)
      if (probes.length > 0) await take(area, probes[0]!.id, probes.map(({ there }) => there), signal)
      throw new Refused(error.tool, error.said)
    }
  }

  /** Gives the stamp with which it stands there. */
  const write = async (area: string, entry: Omit<NewMemory, 'agent'>, signal: AbortSignal): Promise<number> => {
    const { key, owner, memory, at, until } = entry
    const stamp = now()
    server.dropIds(`${area} ${idOf(owner, key)}`)
    await given(area, owner, server.call(join.write, valuesOf(area, owner, { text: marked(area, entry, stamp), memory, name: nameOf(key), at, until }), signal), signal)
    server.keepNew(`${area} ${idOf(owner, key)}`, stamp)
    return stamp
  }
  /** Gives an entry that is there another text. False: somebody has deleted it a moment ago. */
  async function change(area: string, those: Shown[], text: string, until: string, signal: AbortSignal): Promise<boolean> {
    const { id, key, owner } = those[0]!
    const [{ there }, ...others] = those as [Shown, ...Shown[]]
    const stamp = now()
    if (join.change) {
      const work = server.call(join.change, { ...valuesFor(area, id, there), text: marked(area, { key, owner, text }, stamp), until }, signal)
      const isGone = await work.then(() => false, async (error: unknown) => error instanceof ToolError && !(await ofOwner(area, owner, signal)).some((one) => one.id === id))
      if (isGone) return false
      await given(area, owner, work, signal)
      if (others.length > 0) await take(area, id, others.map((one) => one.there), signal)
      server.keepNew(`${area} ${id}`, stamp)
      return true
    }
    const written = await write(area, { key, owner, memory: key.split('/')[0]!, text, at: new Date(stamp).toISOString(), until }, signal)
    // one with the same name of ours takes the place of the one before, or the trial has not let it pass
    if (byId) await take(area, id, those.map((one) => one.there), signal, written)
    server.keepNew(`${area} ${id}`, written)
    return true
  }

  async function read(area: string, id: string, signal: AbortSignal): Promise<Shown | null> {
    const theres = server.idsOf(`${area} ${id}`)
    const there = theres?.[0] ?? null
    if (join.read?.text !== undefined && (there !== null || !uses(join.read, 'id'))) {
      try {
        const one = shownIn(await server.call(join.read, valuesFor(area, id, there), signal), area, { text: join.read.text }).find((some) => some.id === id)
        if (one) return one
      } catch (error) {
        if (!(error instanceof ToolError)) throw error
      }
    }
    return (await standing(area, id, signal))[0] ?? null
  }

  async function find(area: string, { question, most, owner, memory }: { question: string; most: number; owner: string; memory?: string }, signal: AbortSignal): Promise<ServiceAnswer> {
    const by = join.find!
    // others stand among them, so more are asked for
    const values = { ...valuesOf(area, owner, { question, most: uses(by, 'share') || memory !== undefined ? PAGE : Math.min(most, PAGE) }), ...(memory !== undefined && { memory }) }
    const all = elementsIn(await server.call(by, values, signal), by.entries ?? join.list.entries, null)
    const byThere = by.text === undefined && all.length > 0 ? new Map((await ofOwner(area, owner, signal)).map((one) => [String(one.there), one])) : null
    const found = all.flatMap((one) => {
      const shown = byThere ? [byThere.get(String(at(one, by.id ?? 'id')))] : shownIn(one, area, { text: by.text! })
      const likeness = by.likeness === undefined ? undefined : at(one, by.likeness)
      return shown.flatMap((some) => (some && some.owner === owner && (memory === undefined || some.key.startsWith(`${memory}/`)) ? [{ id: some.id, ...(typeof likeness === 'number' && { likeness }) }] : []))
    })
    return answer(200, { entries: found.slice(0, most) })
  }

  return async ({ call, body, of: { area, id, owner, memory, after } }: MemoryRequest, signal, { mayBeThere = false } = {}): Promise<ServiceAnswer> => {
    if (call === 'write') {
      const entry = body as unknown as NewMemory
      const there = mayBeThere ? await theOnes(area, idOf(entry.owner, entry.key), signal) : []
      if (there.length === 0 || !(await change(area, there, entry.text, entry.until, signal))) await write(area, entry, signal)
      return answer(200, { id: idOf(entry.owner, entry.key) })
    }
    if (call === 'find') return join.find && owner !== undefined ? find(area, { ...(body as { question: string; most: number }), owner, ...(memory !== undefined && { memory }) }, signal) : answer(501)
    if (call === 'list') {
      const { shown, next } = await pageOf(area, owner, memory, after == null ? {} : (JSON.parse(after) as Place), signal)
      const once = [...Map.groupBy(shown, (one) => one.id).values()].map((some) => some.reduce((one, other) => (other.stamp > one.stamp ? other : one)))
      return answer(200, { entries: once.map(({ id, key, text }) => ({ id, key, text })), next: next && JSON.stringify(next) })
    }
    if (call === 'forget') {
      if (!join.forget) return answer(501)
      try {
        await server.call(join.forget, valuesOf(area, owner), signal)
      } catch (error) {
        // some say no when there is nothing to delete
        if (!(error instanceof ToolError) || (await ofOwner(area, owner!, signal)).length > 0) throw error
      }
      return answer(200)
    }
    if (!ENTRY.test(id!)) {
      // no entry has this id. Whether the key holds, says the list of somebody whom nobody knows
      await pageOf(area, '0'.repeat(40), undefined, {}, signal)
      return NOT_THERE
    }
    if (call === 'read') {
      const one = await read(area, id!, signal)
      return one ? answer(200, { id: one.id, key: one.key, text: one.text }) : NOT_THERE
    }
    if (call === 'delete') {
      // without a tool that changes, another program can have put another one in its place
      const known = byId && join.change ? (server.idsOf(`${area} ${id}`) ?? []) : []
      const theres = known.length > 0 ? known : (await theOnes(area, id!, signal)).map(({ there }) => there)
      if (theres.length === 0) return NOT_THERE
      await take(area, id!, theres, signal)
      return answer(200)
    }
    // whoever changes an entry looks anew: one that somebody has deleted there a moment ago does not come back
    server.touch(`${area} ${id}`)
    const there = await theOnes(area, id!, signal)
    const { text, until } = body as { text: string; until: string }
    return there.length > 0 && (await change(area, there, text, until, signal)) ? answer(200) : NOT_THERE
  }
}

/** The tool does not take this one text, and works for others. */
export class Refused extends ServiceProblem {
  constructor(readonly tool: string, readonly said: string | null) {
    super('refused', `It answers an error to "${tool}".`)
  }
}

/** The list in an answer. `none`: what the tool says instead when nothing is there. Null: a search, where nothing proves nothing, so anything will do. */
export function elementsIn(got: unknown, path: string, none: string | null | undefined): unknown[] {
  const all = opened(at(got, path))
  if (Array.isArray(all)) return all
  // a tool that gives one text for each entry gives nothing but that one when there is only one
  if (path === '' && typeof all === 'object' && all !== null && none !== saidIn(got)) return [all]
  if (all === null || none === null || (none !== undefined && none === saidIn(got))) return []
  throw otherForm('The list of the entries')
}
type Leaf = { path: string[]; value: string | number }
const MOST_LEVELS = 8
/** Every text and number of an answer, also of JSON that stands in a text of it. */
export function* leaves(value: unknown, path: string[] = []): Generator<Leaf> {
  const read = opened(value)
  if (typeof read === 'string' || typeof read === 'number') yield { path, value: read }
  else if (typeof read === 'object' && read !== null && path.length < MOST_LEVELS) for (const [name, one] of Object.entries(read)) if (!/[.{}]/.test(name)) yield* leaves(one, [...path, name])
}
/** One that says "next" holds before one that can also be the mark of this page. */
const NEXT = [/(^|\.)next(_?-?(cursor|page|page_?token|token|key|offset))?$/i, /(^|\.)(cursor|continuation(_?token)?)$/i]
/** Where the answer says how the list goes on, by its usual names, and not in one of the entries. Null: nowhere, as on many a last page. */
export function nextPlaceIn(got: unknown, entries: string): string | null {
  if (entries === '') return null
  const places = [...leaves(got)].map(({ path }) => path.join('.')).filter((place) => !place.startsWith(`${entries}.`))
  return NEXT.flatMap((form) => places.find((place) => form.test(place)) ?? [])[0] ?? null
}
/** An answer as one text. */
export const saidIn = (got: unknown): string => {
  const text = typeof got === 'object' && got !== null && Object.keys(got).length === 1 ? (got as { text?: unknown }).text : undefined
  return typeof text === 'string' ? text.trim() : (JSON.stringify(got) ?? '')
}
/** What the tool says when nothing is there can name whom it was asked about. */
export const inWords = (template: string, values: JoinValues): string => template.replace(/\{(owner|share|area)\}/g, (_, word: 'owner' | 'share' | 'area') => String(values[word] ?? ''))
export const withWords = (said: string, values: JoinValues): string => (['owner', 'share', 'area'] as const).reduce((text, word) => (values[word] === undefined ? text : text.replaceAll(String(values[word]), `{${word}}`)), said)

/** What a tool has said in a trial, with its words. */
export const inTrial = (error: ServiceProblem): string => (error instanceof ToolError || error instanceof Refused ? `${error.message.replace(/\.$/, '')}${error.said === null ? '' : `: "${error.said}"`}` : error.message)

/**
 * The same with another key, and with none, for the check. A server that lets anybody in and has its tools refuse has refused as well, and so has one that
 * shows its tools to nobody else.
 */
export const doorWithKeys = (servers: Record<'right' | 'wrong' | 'none', McpMemoryServer>, join: WholeJoin, clock: Clock): MemoryDoor => {
  const doors = { right: doorOf(servers.right, join, clock), wrong: doorOf(servers.wrong, join, clock), none: doorOf(servers.none, join, clock) }
  /** A server that shows what it was told a little later, or wants a little patience, is asked again. */
  async function patient(ask: () => Promise<ServiceAnswer>, signal: AbortSignal): Promise<ServiceAnswer> {
    for (let turn = 0; ; turn++) {
      try {
        return await ask()
      } catch (error) {
        if (!(error instanceof ServiceProblem) || error.code !== 'busy' || error instanceof NoRoomThere || turn === MOST_TURNS) throw error
        await pause(clock, Math.min(error.waitMs ?? 1_000, 2_000), signal).catch(() => {})
        if (signal.aborted) throw error
      }
    }
  }
  return async (request, signal, how = {}) => {
    const { as = 'right' } = how
    try {
      return await patient(() => doors[as](request, signal, how), signal)
    } catch (error) {
      if (error instanceof ServiceProblem && (error.code === 'key' || (as !== 'right' && (error instanceof ToolError || error instanceof OtherTool)))) return answer(401)
      if (error instanceof ToolError || error instanceof Refused) throw new ServiceProblem(error.code, inTrial(error))
      throw error
    }
  }
}