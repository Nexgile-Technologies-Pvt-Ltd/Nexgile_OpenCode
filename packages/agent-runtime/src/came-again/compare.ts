/**
 * Something else comes for a case that has its run already, such as a second letter about the same invoice (#2215). The start gets that run, as ever, so nothing is done twice. What came
 * is kept in the record of the run, and the package says what else becomes of it (`case.again`). Exactly the same once more is nothing new.
 *
 * It is compared with what came last for the case: when 800 became 80 and 800 comes again, that is news too.
 */
import type { AgainOpen, AgainOver, DataSchema } from '@nexgile/agent-spec/schema'
import { calculate, type Fields, fieldsOf } from '@nexgile/agent-spec/values'
import type { Json, JsonObject } from '../contracts/index.ts'
import { fieldOf, fileIdsIn, sameFile } from '../files/index.ts'
import { spelled } from '../ledger/key.ts'
import type { StoredRunRecord } from '../record/index.ts'
import { type AreaTx, cameAgainOf, FINAL_RUN_STATES, getFiles, getRun, isRunDeleted, isWorkTakenOn, listCameAgain, type Store } from '../store/index.ts'

/** The entry for the operators: so much has come for one case that nothing more is kept. */
export const CAME_TOO_OFTEN = 'case.came_too_often'

/** What of two texts is the same for the package. */
interface Counts {
  /** These fields are nothing new alone. */
  ignore?: ReadonlySet<string>
  /** How a text is meant, by its place such as `lines.price`: 900 and 900.00 are one amount, and two clocks can say one moment. */
  forms?: Fields['forms']
}
interface Again extends Required<Counts> {
  open: AgainOpen
  over: AgainOver
}

/** What the package says, and what holds without a word. */
export const againOf = ({ case: { again }, input }: { case: { again?: { open?: AgainOpen; over?: AgainOver; ignore?: readonly string[] } }; input: DataSchema }): Again =>
  ({ open: again?.open ?? 'tell', over: again?.over ?? 'tell', ignore: new Set(again?.ignore), forms: fieldsOf(input).forms })

/** So many fields are named. A form has less, and a list of a thousand lines that are all new says it with its first ones. */
const MOST_CHANGED = 1_000
const MOST_IN_NAME = 300

/** One field whose value is another one. `field`: as a person reads it, `amount` or `lines.2.price` for the second line. Null: it is not there. */
export interface Difference {
  field: string
  path: Array<string | number>
  before: Json
  now: Json
}

/**
 * What is different. None: it is the same once more. A space more is nothing new, and neither is a field that the package does not count, when nothing else has changed.
 */
export function differences(before: JsonObject, now: JsonObject, { ignore, forms = {} }: Counts = {}): Difference[] {
  const found: Difference[] = []
  let isNew = false
  const look = (a: Json | undefined, b: Json | undefined, path: ReadonlyArray<string | number>): void => {
    if (isNew && found.length >= MOST_CHANGED) return
    if (isHolder(a) && isHolder(b) && Array.isArray(a) === Array.isArray(b)) {
      const names = Array.isArray(a) ? Array.from({ length: Math.max(a.length, (b as Json[]).length) }, (_, index) => index) : [...new Set([...Object.keys(a), ...Object.keys(b)])]
      for (const name of names) look((a as Record<string, Json>)[name], (b as Record<string, Json>)[name], [...path, name])
      return
    }
    // a field that is left out and one that is null say the same: nothing
    if ((a ?? null) === (b ?? null) || (typeof a === 'string' && typeof b === 'string' && (spelled(a) === spelled(b) || isMeantAlike(forms[path.filter((part) => typeof part === 'string').join('.')]?.format, a, b)))) return
    if (found.length < MOST_CHANGED) found.push({ field: fieldOf({ path: [...path] }).slice(0, MOST_IN_NAME), path: [...path], before: a ?? null, now: b ?? null })
    isNew ||= ignore?.has(String(path[0])) !== true
  }
  look(before, now, [])
  return isNew ? found : []
}
const isMeantAlike = (format: 'decimal' | 'date-time' | undefined, a: string, b: string): boolean => {
  const left = format === 'decimal' ? calculate(a, '-', b) : null
  return format === 'date-time' ? Date.parse(a) === Date.parse(b) : left !== null && Number(left) === 0
}
const isHolder = (value: Json | undefined): value is JsonObject | Json[] => typeof value === 'object' && value !== null

export const changedFields = (...given: Parameters<typeof differences>): string[] => [...new Set(differences(...given).map(({ field }) => field))]

/** The same file has another number each time that somebody sends it, so its digest stands in place of it. */
export function withDigests<Value extends Json>(value: Value, digests: ReadonlyMap<string, string | null>): Value {
  if (digests.size === 0) return value
  const change = (one: Json): Json => (typeof one === 'string' ? (digests.get(one) ?? one) : Array.isArray(one) ? one.map(change) : isHolder(one) ? Object.fromEntries(Object.entries(one).map(([name, inside]) => [name, change(inside)])) : one)
  return change(value) as Value
}

/** Where a case stands that somebody starts once more. */
export interface CaseNow {
  /** No run does its work any more, and none will by itself. */
  isOver: boolean
  /** What came last for it and said more than thanks, with the digests of its files. Null: its data is deleted, or cannot be read any more. */
  last: JsonObject | null
  /** What came after it and nobody has to read: a thank-you, or the same letter over another way. Null: nothing did. */
  thanks: JsonObject | null
  /** How many things have come since its run began. */
  came: number
}

export interface ReadsCase {
  store: Pick<Store, 'load'>
  record: Pick<StoredRunRecord, 'readIn'>
}

export async function caseNow(reads: ReadsCase & { store: Store }, areaId: string, runId: string): Promise<CaseNow | null> {
  return reads.store.inArea(areaId, async (tx) => {
    const stand = await cameAgainOf(tx, runId)
    return stand && { isOver: await isOver(tx, runId), came: stand.came, ...(await lastOfCase(reads, tx, runId)) }
  }, 'starts.again')
}

export async function isOver(tx: AreaTx, runId: string): Promise<boolean> {
  const run = await getRun(tx, runId)
  return run !== null && (FINAL_RUN_STATES as readonly string[]).includes(run.state) && !(await isWorkTakenOn(tx, runId))
}

/** What came last for the case of this run, with the digests of its files: the last thing that came later, or what its run began with. A thank-you takes nothing of it back. */
export async function lastOfCase(reads: ReadsCase, tx: AreaTx, runId: string): Promise<Pick<CaseNow, 'last' | 'thanks'>> {
  const stand = await cameAgainOf(tx, runId)
  const input = (await lastThing(reads, tx, runId))?.input ?? (await inputOfRun(reads, tx, runId))
  const thanks = stand && stand.toRead < stand.came ? ((await thingsOf(reads, tx, runId, 1))[0]?.input ?? null) : null
  const digests = await digestsOf(tx, ...[input, thanks].filter((one) => one !== null))
  return { last: input && withDigests(input, digests), thanks: thanks && withDigests(thanks, digests) }
}

export async function inputOfRun({ store }: ReadsCase, tx: AreaTx, runId: string): Promise<JsonObject | null> {
  const run = await getRun(tx, runId)
  return run && !(await isRunDeleted(tx, runId)) ? ((await store.load(tx.area, run.input)) as JsonObject | null) : null
}

/** The last thing that said more than thanks. Null: none has come since its run began, or the data of the case is deleted. */
export async function lastThing(reads: ReadsCase, tx: AreaTx, runId: string): Promise<CameLater | null> {
  const stand = await cameAgainOf(tx, runId)
  return stand && stand.toRead > 0 ? ((await thingsOf(reads, tx, runId, 1, stand.came - stand.toRead))[0] ?? null) : null
}

/** One thing that came later, as the record has it. */
export interface CameLater {
  /** The run in whose record it stands. */
  runId: string
  number: number
  at: string
  start: string
  startedBy: { kind: 'person' | 'event' | 'api'; id: string }
  /** Null: it is deleted. */
  input: JsonObject | null
  changed: string[]
  waits: boolean
  /** It says nothing but thanks, and nobody has to read it. */
  isThanks: boolean
  /** It is the letter that the case has already, and came over another way, such as to another address of ours. Nobody has to read it. */
  isSameLetter: boolean
}

/** The last things that came for the case of this run since it began, the newest first. Those that came for an earlier run of the case are none of them. `after`: so many of the newest ones are left out. */
export async function thingsOf({ record }: ReadsCase, tx: AreaTx, runId: string, limit: number, after = 0): Promise<CameLater[]> {
  const stand = await cameAgainOf(tx, runId)
  if (!stand || stand.came <= after) return []
  const isDeleted = await isRunDeleted(tx, runId)
  const found: CameLater[] = []
  for (const place of await listCameAgain(tx, stand.caseId, Math.min(limit, stand.came - after), 'case.came_again', after)) {
    const [kept] = await record.readIn(tx, { runId: place.runId, after: place.number - 1, limit: 1 })
    if (kept?.event.type !== 'case.came_again') continue
    const { number, start, startedBy, input, changed, waits } = kept.event
    found.push({ runId: place.runId, number, at: kept.at, start, startedBy, input: isDeleted || kept.personalDataDeleted ? null : input, changed, waits, isThanks: kept.event.v === 2, isSameLetter: kept.event.v === 3 })
  }
  return found
}

/** Who was the last to read what came, and up to which one. Null: nobody has read any of it. */
export async function lastLook({ record }: ReadsCase, tx: AreaTx, runId: string): Promise<{ at: string; person: string; upTo: number } | null> {
  const stand = await cameAgainOf(tx, runId)
  const [place] = stand && stand.read > 0 ? await listCameAgain(tx, stand.caseId, 1, 'case.looked_at') : []
  const [kept] = place ? await record.readIn(tx, { runId: place.runId, after: place.number - 1, limit: 1 }) : []
  return kept?.event.type === 'case.looked_at' ? { at: kept.at, person: kept.event.person, upTo: kept.event.upTo } : null
}

export async function digestsOf(tx: AreaTx, ...inputs: readonly JsonObject[]): Promise<Map<string, string | null>> {
  const ids = [...new Set(inputs.flatMap(fileIdsIn))]
  return ids.length === 0 ? new Map() : new Map([...(await getFiles(tx, ids))].map(([id, file]) => [id, sameFile(file)]))
}

/** What whoever has to say yes reads: how many things came, the last one of them, and what it says that the run has otherwise. Thanks after it are left out. */
export interface News {
  /** As `CameAgain.toRead`. */
  came: number
  /** Up to this one, somebody has read them. */
  read: number
  last: CameLater
  /** Empty: what came last says the same as the run has. */
  differs: Difference[]
}

/** For the run that has the case now, and for those that it has started. Null: nothing came. `forms`: as the package means its fields. Without them, 900 stands there beside 900.00. */
export async function newsOf(reads: ReadsCase, tx: AreaTx, runId: string, forms?: Fields['forms']): Promise<News | null> {
  const stand = await cameAgainOf(tx, runId)
  const last = stand && (await lastThing(reads, tx, runId))
  if (!stand || !last) return null
  return { came: stand.toRead, read: stand.read, last, differs: (await againstRun(reads, tx, stand.runId, [last], forms))[0]! }
}

/** What each of them says otherwise than the run has. */
export async function againstRun(reads: ReadsCase, tx: AreaTx, runId: string, things: readonly CameLater[], forms?: Fields['forms']): Promise<Difference[][]> {
  const has = await inputOfRun(reads, tx, runId)
  if (!has) return things.map(() => [])
  const digests = await digestsOf(tx, has, ...things.flatMap(({ input }) => (input ? [input] : [])))
  // the same file under another number is the same, and of another one the number stays: a page shows its name
  const isOther = ({ before, now }: Difference): boolean => changedFields({ it: withDigests(before, digests) }, { it: withDigests(now, digests) }).length > 0
  return things.map(({ input }) => (input ? differences(has, input, { ...(forms && { forms }) }).filter(isOther) : []))
}
