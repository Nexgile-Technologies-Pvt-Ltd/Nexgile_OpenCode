/**
 * Reads the notes and the terms that no program has read, or that were changed since, and keeps what became of each (CMP-6, docs/cloud/company-map-notes.md).
 *
 * The model is asked between two transactions, because it takes minutes. The second one holds the map, looks at everything once more and writes all of it or nothing: a note that was changed
 * meanwhile, or whose entry was, waits for the next time. So a worker that is killed leaves nothing half done, and two workers at once write nothing twice.
 *
 * What comes out is a draft, in the name of whoever wrote the sentence: that person does not approve it alone. What was written in a project that not everybody may read, or about a table that
 * nobody may ask, is not read at all.
 */
import type { DraftModel } from '@nexgile/agent-ontology/from-sql'
import { readSayings, tableOfRule, textOfEntry, wordsOfEntry, type Became, type KnownEntry, type Saying, type SayingsRun } from '@nexgile/agent-ontology/sayings'
import type { Db, OrgTx } from '@nexgile/db'
import { COMPANY_MAP_LIMITS, COMPANY_NOTE_LIMITS, type CompanyMapKey } from '@nexgile/platform-client'
import { EVERYTHING, type Viewer } from '../access.ts'
import { putFinds, type CompanyFind } from '../drafts.ts'
import { keyOfName, nameOf } from '../needs.ts'
import type { Doer, MapEnv } from '../service.ts'
import { asEntry, countEntries, countsNow, keyOfRow, lockMap, readEntries, readTexts, type MapRow } from '../store.ts'
import { dueSayings, keepRead, membersAmong, type DueRow, type NewRow, takenPlaces } from './store.ts'
import { termsUse } from './term-uses.ts'

/** What the map names as the program that put a draft in. */
export const NOTES = 'notes'
/** So many at a time. The rest is read a minute later. */
export const NOTES_AT_ONCE = 400
/** Programs of ours see every source, and nobody reads what they see: each person gets the entries by their own rights. */
const PROGRAM: Viewer = { userId: null, standing: { role: 'owner' }, isPerson: false }
const ITSELF: Doer = { audit: { type: 'system', id: null }, meta: { requestId: null, ip: null, userAgent: null } }
const PLACE_CHARS = 170

export interface NotesEnv extends MapEnv {
  db: Db
  /** The model of this organisation, or null: it has none, or its budget is used up. */
  modelOf: (orgId: string) => Promise<DraftModel | null>
}
export interface ReadNotes {
  read: number
  entries: number
  differ: number
  /** What could not be written, because it was changed while the program read it. */
  again: number
  run: SayingsRun | null
}

const aboutOf = ({ word, schema, table }: Pick<DueRow, 'word' | 'schema' | 'table'>): Saying['about'] => (word !== null ? { word } : { table: `${schema}.${table}` })
/** Where it stands, as the source of an entry names it: by the key of the database, which stays when that gets another name. */
const whereOf = ({ from, sourceKey, placeKey }: DueRow): string => (from === 'note' ? `Note on the database ${sourceKey}` : placeKey === null ? 'Term of Specs' : `Term of Specs, project ${placeKey}`)

/** Each one has a place of its own, and keeps it: by it the entry is found again when the words of the note change. */
function placesFor(due: readonly DueRow[], taken: Set<string>): string[] {
  return due.map((row) => {
    if (row.place !== null) return row.place
    const about = aboutOf(row)
    const base = ('word' in about ? about.word : about.table).slice(0, PLACE_CHARS).trim()
    let place = base
    for (let n = 2; taken.has(place); n++) place = `${base} (${n})`
    taken.add(place)
    return place
  })
}

const isMadeOf = ({ entry }: MapRow, place: string): boolean => {
  const { source } = entry.content
  return (Array.isArray(source) ? source : source ? [source] : []).some((one) => one.kind === 'person' && one.place === place)
}

interface Look {
  due: DueRow[]
  sayings: Saying[]
  places: string[]
  known: (KnownEntry & { key: CompanyMapKey; digest: string })[]
  tables: MapRow[]
}
/**
 * What these entries say for everybody: while a change waits beside what counts, the text that counts. A contradiction with that one is there until somebody decides or approves, whatever a draft
 * says. By the words of both it is found.
 */
async function saysNow(tx: OrgTx, rows: readonly MapRow[]): Promise<Look['known']> {
  const changing = rows.filter(({ entry }) => entry.inUse !== undefined).map(keyOfRow)
  const counting = new Map((await readTexts(tx, EVERYTHING, { keys: changing, state: 'approved' })).map((text) => [nameOf({ kind: text.kind, id: text.content.id }), text]))
  return rows.map((row) => {
    const [key, { kind, content }] = [keyOfRow(row), asEntry(row.entry)]
    const text = counting.get(nameOf(key))
    if (!text) return { kind, key, content, digest: row.digest }
    const also = [...new Set([...wordsOfEntry(text.content), ...wordsOfEntry(content)])].filter((word) => word !== text.content.title)
    return { kind, key, content: also.length === 0 ? text.content : { ...text.content, also }, digest: text.digest }
  })
}

async function look(tx: OrgTx, at: Date): Promise<Look> {
  const nothing: Look = { due: [], sayings: [], places: [], known: [], tables: [] }
  const room = COMPANY_MAP_LIMITS.entries - (await countEntries(tx))
  const due = await dueSayings(tx, { at, limit: Math.min(NOTES_AT_ONCE, Math.max(room, 0)) })
  if (due.length === 0) return nothing
  const members = await membersAmong(tx, [...new Set(due.flatMap(({ writerId, ownerId }) => [writerId, ownerId].filter((id) => id !== null)))])
  const places = placesFor(due, await takenPlaces(tx))
  const sayings = due.map((row, index): Saying => {
    const owner = [row.ownerId, row.writerId].find((id) => id !== null && members.has(id))
    return {
      about: aboutOf(row), text: row.text, also: row.also, avoid: row.avoid, since: row.saidAt.toISOString().slice(0, 10), where: whereOf(row), place: places[index]!,
      ...(row.language !== null && { language: row.language }), ...(owner && { owner: `person:${owner}` }), ...(row.sourceKey !== null && { source: row.sourceKey }),
    }
  })
  const here = (await readEntries(tx, null)).filter(({ removed }) => !removed)
  // a draft that was made of one of these sentences is no other meaning of it: the new words take the place of the old ones
  const own = new Set(here.filter((row) => !countsNow(row) && due.some(({ entryId, kind }, index) => entryId === row.entry.content.id && kind === row.entry.kind && isMadeOf(row, places[index]!))))
  // a thing is one of them: what somebody wrote about "Customer" is about the thing Customer, and a word of its own beside it would be a second meaning. Or somebody said that a term means it (USE-5)
  const known = here.filter((row) => !own.has(row) && (row.entry.kind === 'word' || row.entry.kind === 'number' || row.entry.kind === 'thing' || (row.entry.kind === 'rule' && tableOfRule(row.entry.content) !== null)))
  return { due, sayings, places, known: await saysNow(tx, known), tables: here.filter(({ entry }) => entry.kind === 'object') }
}

/** What somebody decided that the note is right, and the entry was approved with its words: they are one now, and nobody has to compare them. */
const isSettled = ({ became, nowDigest, entryDigest, saidVersion, readVersion }: DueRow): boolean => became === 'chosen' && nowDigest !== null && nowDigest === entryDigest && saidVersion === readVersion

async function keep(tx: OrgTx, rows: readonly NewRow[], at: Date): Promise<void> {
  await keepRead(tx, rows, at)
  await termsUse(tx, rows.map(({ from, id, became, key }) => ({ from, id, entry: became === 'entry' ? key : null })), at)
}

async function write(env: NotesEnv, tx: OrgTx, { due, sayings, places, known }: Look, became: readonly Became[], model: string | null, at: Date): Promise<Omit<ReadNotes, 'run'>> {
  await lockMap(tx)
  const still = new Map((await dueSayings(tx, { at, limit: due.length, among: due.map(({ id }) => id) })).map((row) => [row.id, row]))
  const named = known.filter((_, index) => became.some((one) => one.is === 'joins' && 'entry' in one.to && one.to.entry === index))
  const now = new Map((await saysNow(tx, (await readEntries(tx, named.map(({ key }) => key))).filter(({ removed }) => !removed))).map(({ key, digest }) => [nameOf(key), digest]))
  const isSame = (index: number): boolean => { const [one, before] = [still.get(due[index]!.id), due[index]!]; return one !== undefined && one.saidVersion === before.saidVersion && one.version === before.version }

  // each person once, so that nobody approves words of their own
  const byWriter = new Map<string | null, number[]>()
  for (const [index, one] of became.entries()) if (one.is === 'entry' && isSame(index)) { const { writerId } = due[index]!; byWriter.set(writerId, [...(byWriter.get(writerId) ?? []), index]) }
  const placed = new Map<number, string | null>()
  for (const [writer, indexes] of byWriter) {
    const finds = indexes.map((index): CompanyFind => (became[index] as Extract<Became, { is: 'entry' }>).find as CompanyFind)
    const put = await putFinds(env, tx, ITSELF, PROGRAM, { from: NOTES, finds, writer })
    for (const [at, index] of indexes.entries()) placed.set(index, put.placed[at]!)
  }
  const made = await readEntries(tx, [...placed.values()].flatMap((name) => (name === null ? [] : [keyOfName(name)])))
  const digests = new Map([...now, ...made.map((row) => [nameOf(keyOfRow(row)), row.digest] as const)])

  const textOf = new Map(made.map((row) => [nameOf(keyOfRow(row)), textOfEntry(row.entry.content)]))
  /** The entry of another sentence that was read now says that sentence. Where somebody had written something else into its draft, that stays, and it is another text than the one that was compared. */
  const saysSentence = (to: number, name: string): boolean => { const other = became[to]!; return other.is === 'entry' && textOf.get(name) === textOfEntry(other.find.content) }

  const rows: NewRow[] = []
  for (const [index, one] of became.entries()) {
    if (!isSame(index)) continue
    const row = due[index]!
    const base = { from: row.from, id: row.id, saidVersion: row.saidVersion, rowId: row.rowId, place: places[index]!, by: null, entryDigest: null, byModel: model, isNews: row.readVersion !== row.saidVersion }
    if (one.is === 'none') { rows.push({ ...base, became: 'none', reason: one.because, key: null }); continue }
    if (one.is === 'entry') {
      const name = placed.get(index) ?? null
      // somebody took its entry out of the map, or it has signs in it that no entry can have
      if (name === null) rows.push({ ...base, became: 'none', reason: row.entryId !== null ? 'turned_down' : 'not_readable', key: null })
      else rows.push({ ...base, became: 'entry', reason: null, key: keyOfName(name), entryDigest: digests.get(name) ?? null })
      continue
    }
    const to = one.to
    const key: CompanyMapKey | null = 'entry' in to ? known[to.entry]!.key : placed.get(to.saying) ? keyOfName(placed.get(to.saying)!) : null
    const digest = key && digests.get(nameOf(key))
    // what it was compared with is not there any more, or says something else now: the next time
    if (!key || !digest || ('entry' in to ? digest !== known[to.entry]!.digest : !saysSentence(to.saying, nameOf(key)))) continue
    rows.push({ ...base, became: one.says === 'same' ? 'entry' : 'differs', reason: null, key, by: one.says === 'differs' ? (one.by?.slice(0, COMPANY_NOTE_LIMITS.queryChars) ?? null) : null, entryDigest: digest, byModel: one.says === 'unsure' ? null : model })
  }
  await keep(tx, rows, at)
  return { read: rows.length, entries: rows.filter((row) => row.became === 'entry').length, differ: rows.filter((row) => row.became === 'differs').length, again: due.length - rows.length }
}

export async function readNotes(env: NotesEnv, orgId: string, signal: AbortSignal): Promise<ReadNotes> {
  const at = new Date(env.now())
  const found = await env.db.withOrg(orgId, (tx) => look(tx, at), { name: 'company_notes.look' })
  const settled = found.due.filter(isSettled)
  if (settled.length > 0) {
    await env.db.withOrg(orgId, async (tx) => {
      await lockMap(tx)
      const still = await dueSayings(tx, { at, limit: settled.length, among: settled.map(({ id }) => id) })
      await keep(tx, still.filter(isSettled).map((row) => ({ from: row.from, id: row.id, saidVersion: row.saidVersion, rowId: row.rowId, became: 'entry', reason: null, key: { kind: row.kind!, id: row.entryId! }, place: row.place!, by: null, entryDigest: row.nowDigest, byModel: row.byModel, isNews: false })), at)
    }, { name: 'company_notes.settle' })
  }
  const left = found.due.flatMap((row, index) => (isSettled(row) ? [] : [index]))
  if (left.length === 0) return { read: settled.length, entries: settled.length, differ: 0, again: 0, run: null }
  const pick = <T>(list: readonly T[]): T[] => left.map((index) => list[index]!)
  const open: Look = { ...found, due: pick(found.due), sayings: pick(found.sayings), places: pick(found.places) }
  const { became, run } = await readSayings(open.sayings, { known: open.known, tables: open.tables.map(({ entry }) => entry.content), at: at.toISOString(), model: await env.modelOf(orgId), signal })
  signal.throwIfAborted()
  const kept = await env.db.withOrg(orgId, (tx) => write(env, tx, open, became, run.model, at), { name: 'company_notes.keep' })
  return { ...kept, read: kept.read + settled.length, entries: kept.entries + settled.length, run }
}
