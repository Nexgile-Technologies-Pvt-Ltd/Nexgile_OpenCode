/**
 * Which cases hold what is known of a person (RTM-8, #1637): somebody asks a company what it has about them, and all that they give is a name, an
 * address or a number. The values lie encrypted, so the database cannot look for them. This reads every run with the keys, a few at a time, and
 * keeps nothing of it. It writes nothing down, also not that somebody looked.
 */
import type { Json } from '../contracts/index.ts'
import { CannotDecrypt, type RuntimeKeys, unwrapCaseKey } from './case-keys.ts'
import { caseTestsOf } from './case-tests.ts'
import { BadEvent } from './event-schemas.ts'
import { opinionsOf } from './judged.ts'
import { type PersonText, textsIn } from './person-text.ts'
import { PrivatePartLost } from './private-part.ts'
import { openRow, readCaseKey } from './run-record.ts'
import { sheetsIn, spokenIn, summariesIn } from './talk.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import { signOf } from '../content-checks/signs.ts'
import { openHiddenValue } from '../content-checks/stored-hidden-values.ts'
import { openPage } from '../recognition/kept.ts'
import { openPieces, textsOfPieces } from '../recognition/pieces/kept.ts'
import { linesOf } from '../recognition/text.ts'
import { wordsOf } from '../recognition/words.ts'
import {
  countRuns, followAreaEvents, type HeldIn, type HeldOfRun, type HeldValue, listHeldEvents, listHeldNotes, listHeldValues, listHiddenValues, listPagePiecesOfRun, listReadPagesOfRun, listRunEvents, listRunsByCase, type RunEventRow, type RunOfCase, type Store, StoreError,
} from '../store/index.ts'

/** Where it stands. `row`: only there, and in no event of the run. */
export type FoundPlace =
  | { in: 'key' }
  | { in: 'hidden'; sign: string }
  | { in: 'name'; runId: string }
  | { in: 'event'; runId: string; number: number; type: string }
  | { in: 'row'; runId: string; what: HeldIn | 'sender' | 'note' | 'title' | 'message' | 'reply' | 'scan' | 'summary' | 'sheet' | 'judge' | 'mark' | 'test'; name: string }

export interface FoundCase {
  areaId: string
  caseId: string
  /** What the case is called in the business. */
  key: string
  package: string
  workflow: string
  isTry: boolean
  /** Its personal data was deleted: what was found stands where nothing can be changed, or in the key, which holds back a second start. */
  isForgotten: boolean
  runs: number
  /** Runs that are not over. As long as there is one, nothing of the case can be deleted. */
  openRuns: number
  from: Date
  to: Date
  /** The numbers of the texts that it holds, from 0. */
  texts: number[]
  /** The first of them. */
  places: FoundPlace[]
  morePlaces: number
}

/** Something that could not be read, so nobody knows what is in it. */
export interface NotRead {
  areaId: string
  caseId: string
  runId: string
  what: string
  message: string
}

export interface FindOptions {
  store: Store
  keys: RuntimeKeys
}

export interface FindListener {
  found(one: FoundCase): Promise<void> | void
  notRead(one: NotRead): Promise<void> | void
  /** After each page of runs. `upTo`: every case up to this run is told, so the next look can begin behind it. Null: the first case is not over yet. */
  progress?(seen: { runs: number; ofRuns: number; upTo: RunPlace | null }): Promise<void> | void
}

const RUNS_AT_ONCE = 5
const EVENTS_AT_ONCE = 100
const VALUES_AT_ONCE = 100
const MOST_PLACES = 10

/** What one run has, or what of a case belongs to no run. */
interface Seen {
  places: Array<{ place: FoundPlace; texts: number[] }>
  notRead: NotRead[]
}

/** Where a look goes on: the last run of a case. */
export interface RunPlace {
  caseId: string
  runId: string
}

/** Reads every run of the area and says which cases hold one of the texts, by the ids of the cases. Answers how many runs it read, and the events of the area that hold one: those stay. `behind`: the cases up to there were read before. */
export async function findCases({ store, keys }: FindOptions, areaId: string, texts: readonly PersonText[], listener: FindListener, behind: RunPlace | null = null): Promise<{ runs: number; areaEvents: number[] }> {
  const sealer = createSealer(keys)
  const areaEvents = await inAreaEvents(store, areaId, texts)
  const ofRuns = await heldBesides(store, areaId, texts)
  const count = await store.inArea(areaId, countRuns, 'record.find')

  let current: Collected | null = null
  let runs = 0
  let upTo = behind
  let before = behind
  for (let after = behind; ; ) {
    const page = await store.inArea(areaId, (tx) => listRunsByCase(tx, { ...(after && { after }), limit: 100 }), 'record.find')
    if (page.length === 0) break
    for (let from = 0; from < page.length; from += RUNS_AT_ONCE) {
      const some = page.slice(from, from + RUNS_AT_ONCE)
      const seen = await Promise.all(some.map((run) => lookInto({ store, keys }, areaId, run, texts)))
      for (const [i, run] of some.entries()) {
        if (current?.first.caseId !== run.caseId) {
          await tell(areaId, current, listener)
          upTo = before
          current = { first: run, runs: [], seen: [await lookAtCase(store, sealer, areaId, run, texts)] }
        }
        before = { caseId: run.caseId, runId: run.runId }
        current.runs.push(run)
        current.seen.push({ places: ofRuns.get(run.runId) ?? [], notRead: [] }, seen[i]!)
      }
    }
    runs += page.length
    const last = page.at(-1)!
    after = { caseId: last.caseId, runId: last.runId }
    await listener.progress?.({ runs, ofRuns: Math.max(count, runs), upTo })
  }
  await tell(areaId, current, listener)
  return { runs, areaEvents }
}

interface Collected {
  first: RunOfCase
  runs: RunOfCase[]
  seen: Seen[]
}

async function tell(areaId: string, collected: Collected | null, listener: FindListener): Promise<void> {
  if (!collected) return
  const { first, runs, seen } = collected
  for (const one of seen.flatMap(({ notRead }) => notRead)) await listener.notRead(one)
  const places = seen.flatMap((one) => one.places)
  if (places.length === 0) return
  const { caseId, key, package: name, workflow, isTry, isForgotten } = first
  const times = runs.flatMap(({ createdAt, endedAt }) => [createdAt.getTime(), endedAt?.getTime() ?? createdAt.getTime()])
  await listener.found({
    areaId, caseId, key, package: name, workflow, isTry, isForgotten, runs: runs.length, openRuns: runs.filter(({ endedAt }) => endedAt === null).length,
    from: new Date(Math.min(...times)), to: new Date(Math.max(...times)), texts: [...new Set(places.flatMap((one) => one.texts))].sort((a, b) => a - b),
    places: places.slice(0, MOST_PLACES).map(({ place }) => place), morePlaces: Math.max(0, places.length - MOST_PLACES),
  })
}

/** The key of the case and its hidden values. */
async function lookAtCase(store: Store, sealer: Sealer, areaId: string, run: RunOfCase, texts: readonly PersonText[]): Promise<Seen> {
  const { caseId, runId, key } = run
  const seen: Seen = { places: [], notRead: [] }
  add(seen, texts, key, { in: 'key' })
  for (const row of await store.inArea(areaId, (tx) => listHiddenValues(tx, caseId), 'record.find')) {
    const sign = signOf(row.kind, row.number, row.tag)
    await orSay(seen, { areaId, caseId, runId, what: sign }, () => add(seen, texts, openHiddenValue(sealer, { areaId, caseId }, row), { in: 'hidden', sign }))
  }
  return seen
}

/** The events of a run, and what its rows hold beside them. */
async function lookInto({ store, keys }: FindOptions, areaId: string, run: RunOfCase, texts: readonly PersonText[]): Promise<Seen> {
  const { caseId, runId } = run
  const seen: Seen = { places: [], notRead: [] }
  if (run.subject !== null) add(seen, texts, run.subject, { in: 'name', runId })
  const about = (what: string): Omit<NotRead, 'message'> => ({ areaId, caseId, runId, what })
  const first = await store.inArea(areaId, async (tx) => ({ key: await caseKeyOr(() => readCaseKey(keys, tx, { areaId, caseId }, unwrapCaseKey)), events: await listRunEvents(tx, runId, { limit: EVENTS_AT_ONCE }), held: await listHeldValues(tx, runId, { limit: VALUES_AT_ONCE }) }), 'record.find')
  if (first.key instanceof Error) seen.notRead.push({ ...about('the key of the case'), message: first.key.message })
  const caseKey = first.key instanceof Error ? null : first.key

  for (let events: RunEventRow[] = first.events; events.length > 0; ) {
    for (const row of events) {
      await orSay(seen, about(`event ${row.number}`), async () => {
        const { event } = await openRow(store, { areaId, runId, caseId }, row, caseKey)
        const { type, ...rest } = event as unknown as { [name: string]: Json }
        add(seen, texts, rest, { in: 'event', runId, number: row.number, type: String(type) })
      })
    }
    if (events.length < EVENTS_AT_ONCE) break
    events = await store.inArea(areaId, (tx) => listRunEvents(tx, runId, { after: events.at(-1)!.number, limit: EVENTS_AT_ONCE }), 'record.find')
  }

  const spoken = await spokenIn(store, { areaId, runId }, caseKey)
  if (spoken) {
    const { conversationId: name, number, messages, title } = spoken
    if (title !== null) add(seen, texts, title, { in: 'row', runId, what: 'title', name })
    for (const { by, text, sources } of messages) {
      const what = by === 'person' ? 'message' : 'reply'
      if (text !== null) add(seen, texts, [text, ...sources.map((source) => source.title)], { in: 'row', runId, what, name: `${number}` })
      // without the key of the case it was said above
      else if (caseKey) seen.notRead.push({ ...about(`${what} ${number} of the conversation ${name}`), message: 'its bytes are lost' })
    }
  }

  for (const one of await opinionsOf(store, { areaId, runId }, caseKey)) {
    const [what, name] = one.by === 'judge' ? (['judge', one.title] as const) : (['mark', one.personId] as const)
    if (one.text !== null) add(seen, texts, one.text, { in: 'row', runId, what, name })
    else if (one.isLost && caseKey) seen.notRead.push({ ...about(`what ${name} said of the run`), message: 'its bytes are lost' })
  }

  for (const { test, replaced, why, rest, isLost } of await caseTestsOf(store, { areaId, runId }, caseKey)) {
    add(seen, texts, [...replaced.map(({ value }) => value), why, rest], { in: 'row', runId, what: 'test', name: test })
    if (isLost && caseKey) seen.notRead.push({ ...about(`the test ${test}`), message: 'its bytes are lost' })
  }

  // what a program has read from the scans and photos that belong to the run
  if (caseKey) {
    for (const row of await store.inArea(areaId, (tx) => listReadPagesOfRun(tx, runId), 'record.find')) {
      const name = `${row.fileId}, page ${row.page}`
      await orSay(seen, about(`the scan ${name}`), () => {
        const page = openPage(areaId, row, caseKey).content!
        add(seen, texts, [...linesOf(page, { saysUnsure: false }), ...wordsOf(page).flatMap(({ corrected }) => corrected?.was ?? [])], { in: 'row', runId, what: 'scan', name })
      })
    }
    for (const row of await store.inArea(areaId, (tx) => listPagePiecesOfRun(tx, runId), 'record.find')) {
      const name = `${row.fileId}, page ${row.page}`
      await orSay(seen, about(`the scan ${name}`), () => {
        add(seen, texts, textsOfPieces(openPieces(caseKey, { areaId, fileId: row.fileId, page: row.page }, row.content!)), { in: 'row', runId, what: 'scan', name })
      })
    }
  }

  for (const { conversationId, number, holds } of await summariesIn(store, { areaId, runId }, caseKey)) {
    if (holds) add(seen, texts, holds as unknown as Json, { in: 'row', runId, what: 'summary', name: `${number}` })
    else if (caseKey) seen.notRead.push({ ...about(`summary ${number} of the conversation ${conversationId}`), message: 'its bytes are lost' })
  }

  for (const { conversationId, sheet, version, title, holds } of await sheetsIn(store, { areaId, runId }, caseKey)) {
    const name = `${sheet}, version ${version}`
    // the drawing of a diagram says what its text says
    if (holds) add(seen, texts, [title, holds.kind === 'diagram' ? holds.text : (holds as unknown as Json)], { in: 'row', runId, what: 'sheet', name })
    else if (caseKey) seen.notRead.push({ ...about(`the sheet ${name} of the conversation ${conversationId}`), message: 'its bytes are lost' })
  }

  // the rows say mostly the same once more: only what no event has is named
  const known = new Set(seen.places.flatMap((one) => one.texts))
  const read = new Set<string>()
  for (let held: HeldValue[] = first.held; held.length > 0 && known.size < texts.length; ) {
    for (const one of held) {
      const place: FoundPlace = { in: 'row', runId, what: one.in, name: one.name }
      const more = add({ places: [], notRead: [] }, texts, one.values, place).filter((text) => !known.has(text))
      for (const { digest, size } of one.large) {
        if (read.has(digest)) continue
        read.add(digest)
        await orSay(seen, about(`a large value of ${one.in} ${one.name}`), async () => void more.push(...textsIn(texts, await store.load(areaId, { owner: `runs/${runId}`, digest, size })).filter((text) => !known.has(text))))
      }
      if (more.length === 0) continue
      seen.places.push({ place, texts: [...new Set(more)] })
      for (const text of more) known.add(text)
    }
    if (held.length < VALUES_AT_ONCE) break
    held = await store.inArea(areaId, (tx) => listHeldValues(tx, runId, { after: held.at(-1)!.place, limit: VALUES_AT_ONCE }), 'record.find')
  }
  return seen
}

function add(seen: Seen, texts: readonly PersonText[], value: Json, place: FoundPlace): number[] {
  const found = textsIn(texts, value)
  if (found.length > 0) seen.places.push({ place, texts: found })
  return found
}

/** Also an event that somebody changed in the database, so that it is no event any more: the check of the record names it. */
const isLost = (err: unknown): err is Error => err instanceof CannotDecrypt || err instanceof PrivatePartLost || err instanceof BadEvent || (err instanceof StoreError && err.code === 'value_lost')
const caseKeyOr = (read: () => Promise<Uint8Array | null>): Promise<Uint8Array | null | Error> =>
  read().catch((err: unknown) => {
    if (isLost(err)) return err
    throw err
  })
/** What is lost, or needs a key that the settings lack, does not hold up the search. Whoever looks hears of it. */
async function orSay(seen: Seen, about: Omit<NotRead, 'message'>, read: () => Promise<void> | unknown): Promise<void> {
  try {
    await read()
  } catch (err) {
    if (!isLost(err)) throw err
    seen.notRead.push({ ...about, message: err.message })
  }
}

/** The names that senders gave to their events, and notes of people about sources, by run. */
async function heldBesides(store: Store, areaId: string, texts: readonly PersonText[]): Promise<Map<string, Seen['places']>> {
  const found = new Map<string, Seen['places']>()
  const look = (what: 'sender' | 'note', { id, runId, values }: HeldOfRun) => {
    const held = textsIn(texts, values)
    if (held.length > 0) found.set(runId, [...(found.get(runId) ?? []), { place: { in: 'row', runId, what, name: id }, texts: held }])
  }
  for (const note of await store.inArea(areaId, listHeldNotes, 'record.find')) look('note', note)
  for (let after = ''; ; ) {
    const page = await store.inArea(areaId, (tx) => listHeldEvents(tx, { after }), 'record.find')
    if (page.length === 0) return found
    for (const one of page) look('sender', one)
    after = page.at(-1)!.id
  }
}

/** Such as a reason in which somebody wrote a name. Nobody can change these. */
async function inAreaEvents(store: Store, areaId: string, texts: readonly PersonText[]): Promise<number[]> {
  const found: number[] = []
  for (let after = 0; ; ) {
    const page = await store.inArea(areaId, (tx) => followAreaEvents(tx, { after, limit: EVENTS_AT_ONCE }), 'record.find')
    if (page.length === 0) return found
    for (const { number, details } of page) if (textsIn(texts, details as Json).length > 0) found.push(number)
    after = page.at(-1)!.number
  }
}
