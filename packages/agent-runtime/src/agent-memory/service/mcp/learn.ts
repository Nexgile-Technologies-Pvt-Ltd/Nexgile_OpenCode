/**
 * Finds out where the answers of the tools have the entries (REM-2): nobody has to read the JSON of a server to join it. Two made-up entries are written
 * and looked for in what the tools answer. Whatever an administrator has said by themselves stays as it is, and none of the two entries is left behind.
 */
import { pause } from '../../../clock/index.ts'
import type { Clock } from '../../../contracts/index.ts'
import { asksById, elementsIn, inTrial, isWhole, lineOf, nameOf, saidIn, valuesOf, type WholeJoin, withWords } from './door.ts'
import { at, type Join, type JoinValues, opened, uses } from './join.ts'
import { type McpMemoryServer, ToolError } from './server.ts'

/** So long a server has time to show what it was told, and one of its ids to show that it is the right one. */
const SHOWS_WITHIN_MS = 15_000
const GONE_WITHIN_MS = 5_000
const LOOK_EVERY_MS = 500
const MOST_CANDIDATES = 6
const MOST_LEVELS = 8
const TEXTS = ['A made-up customer wants letters in German.', 'A made-up customer wants letters about their garden once a month.']
const QUESTION = 'Which letters does the customer want?'

/** `call`: where it is wrong. `path`: which place in the answer an administrator can say by hand. */
export type Learned = { ok: true; join: WholeJoin } | { ok: false; call: keyof Join; path?: 'entries' | 'id' | 'text'; problem: string }
class Unclear extends Error {
  constructor(readonly call: keyof Join, message: string, readonly path?: 'entries' | 'id' | 'text') {
    super(message)
  }
}

type Leaf = { path: string[]; value: string | number }
/** Every text and number of an answer, also of JSON that stands in a text of it. */
function* leaves(value: unknown, path: string[] = []): Generator<Leaf> {
  const read = opened(value)
  if (typeof read === 'string' || typeof read === 'number') yield { path, value: read }
  else if (typeof read === 'object' && read !== null && path.length < MOST_LEVELS) for (const [name, one] of Object.entries(read)) if (!/[.{}]/.test(name)) yield* leaves(one, [...path, name])
}
const isPlace = (name: string): boolean => /^\d+$/.test(name)
const common = (one: string[], other: string[]): number => one.findIndex((name, index) => name !== other[index])

/** The usual names of an id, the likely ones first. Nothing else is tried: a number that is no id could be the one of somebody else's entry. */
const ID_NAMES = [/(^|\.)_?(id|uuid)$/i, /(^|\.)(memory|entry|record|item|node|document|doc|note|fact)_?-?(id|uuid)$/i, /(id|uuid)$/i, /(^|\.)(key|name|slug|ref|uri)$/i]
const rankOf = (path: string): number => ID_NAMES.findIndex((form) => form.test(path))
const LIKENESS = /(^|\.)(score|similarity|relevance|likeness|relevance_score|similarity_score)$/i
const NEXT = /(^|\.)(next|next_?-?(cursor|page|page_?token|token|key|offset)|cursor|continuation(_?token)?)$/i

export async function learn(server: McpMemoryServer, join: Join, { clock, signal }: { clock: Clock; signal: AbortSignal }): Promise<Learned> {
  const area = `nexgile-check-${random(24)}`
  const owner = random(40)
  const stamp = clock.now().getTime()
  const entries = TEXTS.map((text) => {
    const memory = `memory-${random(32)}`
    const key = `${memory}/1`
    return { key, line: lineOf(area, key, owner, stamp), values: { ...valuesOf(area, owner), memory, name: nameOf(key), at: new Date(stamp).toISOString(), until: new Date(stamp + 86_400_000).toISOString(), text: `${text}\n${lineOf(area, key, owner, stamp)}` } satisfies JoinValues }
  }) as [Made, Made]
  const [first, second] = entries
  const known: Join = structuredClone(join)
  const { list } = known
  let ids: [string | number | null, string | number | null] = [null, null]
  let taken = 0
  let gone = 0
  let isTaken = false

  const holds = async (is: () => Promise<boolean>, withinMs = SHOWS_WITHIN_MS): Promise<boolean> => {
    for (const until = clock.now().getTime() + withinMs; ; await pause(clock, LOOK_EVERY_MS, signal)) {
      if (await is()) return true
      if (clock.now().getTime() >= until) return false
    }
  }
  const listed = (most = 100, page = list.from ?? 1): Promise<unknown> => server.call(list, { ...valuesOf(area, owner), most, page, offset: 0 }, signal)
  /** Where the text of each of the two stands. */
  const placesIn = (got: unknown): Array<string[] | null> => {
    const all = [...leaves(got)]
    return entries.map(({ line }) => all.find(({ value }) => typeof value === 'string' && value.includes(line))?.path ?? null)
  }

  async function places(before: unknown): Promise<void> {
    let got: unknown
    let found: Array<string[] | null> = [null, null]
    const areThere = async (page?: 0): Promise<boolean> => (found = placesIn((got = await listed(100, page)))).every((one) => one !== null)
    const isShown = await holds(async () => {
      if (await areThere()) return true
      // some count their pages from 0
      if (!uses(list, 'page') || list.from !== undefined || found.some((one) => one !== null) || !(await areThere(0))) return false
      list.from = 0
      return true
    })
    if (!isShown) throw new Unclear('list', `${list.tool}: the ${found.every((one) => one === null) ? 'made-up entries are' : 'second made-up entry is'} not in its answer ${SHOWS_WITHIN_MS / 1000} seconds after "${known.write.tool}" took ${found.every((one) => one === null) ? 'them' : 'it'}. The list has to show the whole text of each entry as it was given. A tool that makes facts of its own out of a text often has a field that turns that off`, 'text')
    const [one, other] = found as [string[], string[]]
    const differs = common(one, other)
    if (list.entries === undefined) {
      if (differs < 0 || !isPlace(one[differs]!)) throw new Unclear('list', `${list.tool}: both made-up entries stand in one text. The list has to show each one by itself`, 'entries')
      list.entries = one.slice(0, differs).join('.')
    }
    const inside = one.slice(list.entries === '' ? 1 : list.entries.split('.').length + 1).join('.')
    list.text ??= inside
    if (elementOf(got, list.entries, first.line, list.text) === undefined) throw new Unclear('list', `${list.tool}: the text of an entry does not stand at "${[list.entries, '0', list.text].filter((part) => part !== '').join('.')}"`, 'text')
    // a tool with nothing to show often says so in words, and not with an empty list
    if (list.none === undefined && !Array.isArray(opened(at(before, list.entries)))) list.none = withWords(saidIn(before), valuesOf(area, owner)).slice(0, 300) || undefined
    if (uses(list, 'next') && list.next === undefined) list.next = await nextIn(got)
  }
  /** With one entry on a page, the answer has what leads to the next one. */
  async function nextIn(whole: unknown): Promise<string | undefined> {
    const short = uses(list, 'most') ? await listed(1) : whole
    const inEntries = list.entries === '' ? null : `${list.entries}.`
    return [...leaves(short)].map(({ path, value }) => ({ path: path.join('.'), value })).find(({ path, value }) => NEXT.test(path) && value !== '' && inEntries !== null && !path.startsWith(inEntries))?.path
  }
  const elements = async (): Promise<[unknown, unknown]> => {
    const got = await listed()
    return [elementOf(got, list.entries!, first.line, list.text!), elementOf(got, list.entries!, second.line, list.text!)]
  }

  /** The id is the one with which the first entry can be deleted, and nothing else goes with it. */
  async function idByDeleting(): Promise<void> {
    const [one, other] = await elements()
    const ofOther = new Map([...leaves(other)].map(({ path, value }) => [path.join('.'), value]))
    // in a memory there are more entries than the one of the trial
    const memories = entries.map(({ values }) => values.memory)
    const candidates = list.id !== undefined ? [list.id] : [...leaves(one)]
      .filter(({ path, value }) => value !== ofOther.get(path.join('.')) && ofOther.has(path.join('.')) && path.join('.') !== list.text && !memories.includes(String(value)) && String(value).length <= 500 && String(value) !== '')
      .map(({ path }) => path.join('.')).filter((path) => rankOf(path) >= 0).sort((a, b) => rankOf(a) - rankOf(b)).slice(0, MOST_CANDIDATES)
    let said: string | null = null
    for (const path of candidates) {
      const [here, there] = [at(one, path), ofOther.get(path)]
      if (typeof here !== 'string' && typeof here !== 'number') continue
      try {
        await server.call(known.delete, { ...first.values, id: here }, signal)
      } catch (error) {
        if (!(error instanceof ToolError)) throw error
        said ??= inTrial(error)
        continue
      }
      let left: [unknown, unknown] = [undefined, undefined]
      const isGone = await holds(async () => (left = await elements())[0] === undefined, GONE_WITHIN_MS)
      if (!isGone) continue
      if (left[1] === undefined) throw new Unclear('delete', `${known.delete.tool}: it has deleted the other made-up entry too, and not only the one that it was asked for`)
      gone = 1
      list.id = path
      ids = [null, there ?? null]
      return
    }
    if (candidates.length === 0) throw new Unclear('list', `${list.tool}: no field of an entry looks like its id, and "${known.delete.tool}" asks for one`, 'id')
    throw new Unclear('delete', `${known.delete.tool}: no entry goes away with the id at ${candidates.map((path) => `"${path}"`).join(', ')}${said === null ? '' : `. ${said}`}`)
  }
  async function reads(): Promise<void> {
    if (!known.read || known.read.text !== undefined) return
    const got = await server.call(known.read, { ...second.values, ...(ids[1] !== null && { id: ids[1] }) }, signal)
    const place = [...leaves(got)].find(({ value }) => typeof value === 'string' && value.includes(second.line))?.path
    if (place === undefined) throw new Unclear('read', `${known.read.tool}: its answer does not have the text of the entry that it was asked for. Leave this call out: the Runtime then reads the list`, 'text')
    known.read.text = place.join('.')
  }

  async function finds(): Promise<void> {
    const { find } = known
    if (!find || (find.entries !== undefined && (find.text !== undefined || find.id !== undefined))) return
    const id = ids[1] === null ? null : String(ids[1])
    let place: string[] | undefined
    let isText = true
    let got: unknown
    await holds(async () => {
      got = await server.call(find, { ...valuesOf(area, owner), memory: second.values.memory, question: QUESTION, most: 100 }, signal)
      const all = [...leaves(got)]
      place = all.find(({ value }) => typeof value === 'string' && value.includes(second.line))?.path
      isText = place !== undefined
      place ??= id === null ? undefined : all.find(({ value }) => String(value) === id)?.path
      return place !== undefined
    })
    if (place === undefined) throw new Unclear('find', `${find.tool}: it does not find a made-up entry by a question about it. Leave this call out: the Runtime then compares by itself`, 'entries')
    // the list that is nearest to the entry, as in the list of all
    const inEntries = list.entries === '' ? [] : list.entries!.split('.')
    const index = isPlace(place[inEntries.length] ?? '') && inEntries.every((name, level) => place![level] === name) ? inEntries.length : place.findIndex(isPlace)
    // one entry alone, and no list around it: a tool that gives one text for each has just this one
    find.entries ??= place.slice(0, Math.max(0, index)).join('.')
    const inside = place.slice(index + 1).join('.')
    if (find.text === undefined && find.id === undefined) find[isText ? 'text' : 'id'] = inside
    const element = at(got, place.slice(0, index + 1).join('.'))
    find.likeness ??= [...leaves(element)].find(({ path, value }) => typeof value === 'number' && value >= 0 && value <= 1 && LIKENESS.test(path.join('.')))?.path.join('.')
  }

  try {
    const before = await listed()
    for (const { values } of entries) {
      // also one whose answer is lost can stand there
      taken++
      await server.call(known.write, values, signal).catch((error: unknown) => {
        if (error instanceof ToolError) taken--
        throw error
      })
    }
    await places(before)
    if (asksById(known)) await idByDeleting()
    await reads()
    await finds()
    if (!isWhole(known)) throw new Unclear('list', `${list.tool}: it is not clear where its answer has the entries`, 'entries')
    return { ok: true, join: JSON.parse(JSON.stringify(known)) as WholeJoin }
  } catch (error) {
    isTaken = true
    const left = await tidy()
    if (error instanceof Unclear) return { ok: false, call: error.call, problem: `${error.message}${left}`, ...(error.path && { path: error.path }) }
    if (error instanceof ToolError) return { ok: false, call: (Object.entries(known).find(([, one]) => one?.tool === error.tool)?.[0] ?? 'write') as keyof Join, problem: `${inTrial(error).replace(/\.$/, '')}${left}` }
    throw error
  } finally {
    if (!isTaken) await tidy()
  }

  /** Takes the two away with what it knows by now, and says what may have stayed: without its id, or with another text, nobody can delete an entry there. */
  async function tidy(): Promise<string> {
    if (taken === 0) return ''
    if (known.forget && (await server.call(known.forget, valuesOf(area, owner), signal).then(() => true, () => false))) return ''
    const got = await listed().catch(() => null)
    let left = taken - gone
    for (const { line, values } of entries) {
      const element = list.entries === undefined || list.text === undefined || got === null ? undefined : elementOf(got, list.entries, line, list.text)
      if (element === undefined) continue
      const id = list.id === undefined ? undefined : (at(element, list.id) as string | number | undefined)
      if (await server.call(known.delete, { ...values, ...(id !== undefined && { id }) }, signal).then(() => true, () => false)) left--
    }
    return left <= 0 ? '' : `. ${left === 1 ? 'One made-up entry of this trial' : 'Two made-up entries of this trial'} may still stand there: delete what belongs to "${area}"`
  }
}
interface Made {
  key: string
  line: string
  values: JoinValues & { memory: string }
}

/** The element of the list that has this text. */
function elementOf(got: unknown, entries: string, line: string, text: string): unknown {
  return elementsIn(got, entries, null).find((one) => String(at(one, text) ?? '').includes(line))
}
const random = (length: number): string => Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) => (byte % 16).toString(16)).join('')
