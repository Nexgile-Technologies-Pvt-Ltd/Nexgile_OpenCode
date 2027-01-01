/**
 * Trying an entry of the company map (CMP-1): what can be said about it without asking a source. It is complete, the entries that it names are there, the tables and columns that it names are among those
 * that were read from the source, and it still holds. A try asks no source and keeps no value of one.
 *
 * `recordResults` is for whoever does ask a source, such as the program that looks at a number with a known answer: it keeps what came out beside exactly the content that was looked at. Only results make an
 * entry `tested`, and nothing here approves one.
 */
import type { OrgTx } from '@nexgile/db'
import { aloneBecause, hasSource, recordChecks, riskOf, type CheckResult, type EntryContent } from '@nexgile/agent-ontology/entry'
import { BIDI_CONTROLS_MESSAGE, COMPANY_MAP_LIMITS as L, noBidiControls, type CompanyMapCheckResult, type CompanyMapDecided, type CompanyMapKey, type CompanyMapTried, type CompanyMapTry } from '@nexgile/platform-client'
import type { z } from 'zod'
import { digestOf } from '../studio/ontology/store.ts'
import { earliestToday } from '../studio/ontology/view.ts'
import { askerOf, type OpenSources } from './access.ts'
import { isGroup, nameOf, namesIn } from './needs.ts'
import { withoutClosedParts } from './parts.ts'
import { lookingFor, MapRefused, onlyOpen, record, type Decider, type Doer, type MapEnv } from './service.ts'
import { tablesOf } from './sources/contents.ts'
import type { Asker } from './sources/store.ts'
import { asEntry, beginWrite, endWrite, fromEntry, lockMap, readEntries, readEntry, readNamed, writeAbout, writeEntries, type CompanyEntry, type NewRow } from './store.ts'
import { entryFor, notThere, problemsOf } from './view.ts'

/** The names of the results: the page has a sentence for each. */
export const CHECKS = { complete: 'complete', names: 'names', tables: 'tables', days: 'days' } as const

interface TableSeen {
  source: string
  schema: string
  name: string
  columns: string[]
}

/** The tables of these sources that were read, as this person may ask them, with their columns. `read`: the sources of which there are any. */
async function tablesRead(tx: OrgTx, now: number, asker: Asker, keys: ReadonlySet<string>): Promise<{ read: Set<string>; tables: TableSeen[] }> {
  const seen: { read: Set<string>; tables: TableSeen[] } = { read: new Set(), tables: [] }
  for (const source of keys) {
    // whether it answers at this moment does not matter: no question goes there
    const found = await tablesOf({ isDataOn: () => true, now: () => now }, tx, source, asker)
    if (!found?.readAt) continue
    seen.read.add(source)
    for (const { schema, name, state, columns } of found.tables) if (state === 'seen') seen.tables.push({ source, schema, name, columns: columns.map((column) => column.name) })
  }
  return seen
}

/** What an entry says about tables: in which source, which table, and which columns of it, where it says so. */
function tablesIn(content: EntryContent): Array<{ source: string; table: string; columns: string[] }> {
  const found: Array<{ source: string; table: string; columns: string[] }> = []
  for (const one of (Array.isArray(content.source) ? content.source : [content.source]) as unknown[]) {
    if (isGroup(one) && one.kind === 'database' && typeof one.ref === 'string' && typeof one.place === 'string') found.push({ source: one.ref, table: one.place, columns: [] })
  }
  return found
}

const isTable = ({ source, schema, name }: TableSeen, wanted: { source: string; table: string }): boolean =>
  source === wanted.source && [name, `${schema}.${name}`].some((known) => known.toLowerCase() === wanted.table.toLowerCase())
/** A place in a source is a table, or a column of one: `sales.invoices`, `sales.invoices.amount`. */
const isPlace = (table: TableSeen, wanted: { source: string; table: string }): boolean => {
  if (isTable(table, wanted)) return true
  const dot = wanted.table.lastIndexOf('.')
  return dot > 0 && isTable(table, { ...wanted, table: wanted.table.slice(0, dot) }) && table.columns.some((column) => column.toLowerCase() === wanted.table.slice(dot + 1).toLowerCase())
}

/** What can be checked about this content without asking a source. */
export async function lookAt(tx: OrgTx, { open, asker, now }: { open: OpenSources; asker: Asker; now: number }, entry: Pick<CompanyEntry, 'kind' | 'content'>): Promise<{ problems: CompanyMapTried['problems']; results: CompanyMapCheckResult[] }> {
  const problems = await problemsOf(tx, open, entry)
  const results: CompanyMapCheckResult[] = [problems.length === 0 ? { name: CHECKS.complete, outcome: 'passed', note: null } : { name: CHECKS.complete, outcome: 'failed', note: problems.slice(0, 5).map(({ path, message }) => `${path.join('.')}: ${message}`).join('\n').slice(0, L.checkNote) }]
  const { rows, known } = await readNamed(tx, entry.kind, entry.content, open)
  const there = new Set(rows.flatMap(({ removed, entry: { kind, content } }) => (removed ? [] : [nameOf({ kind, id: content.id })])))
  const names = namesIn(entry.kind, entry.content, known)
  if (names.length > 0) {
    const missing = names.map(nameOf).filter((name) => !there.has(name))
    results.push({ name: CHECKS.names, outcome: missing.length === 0 ? 'passed' : 'failed', note: missing.length === 0 ? null : `Not in the map, or taken out: ${missing.join(', ')}.`.slice(0, L.checkNote) })
  }
  const places = tablesIn(entry.content)
  if (places.length > 0) {
    const { read, tables } = await tablesRead(tx, now, asker, new Set(places.map(({ source }) => source)))
    const unread = places.filter(({ source }) => !read.has(source))
    const gone = places.filter((place) => read.has(place.source) && !tables.some((table) => isPlace(table, place)))
    results.push(gone.length > 0 ? { name: CHECKS.tables, outcome: 'failed', note: `The source has no table or column with this name that you can ask: ${gone.map(({ table }) => table).join(', ')}.`.slice(0, L.checkNote) }
      : unread.length > 0 ? { name: CHECKS.tables, outcome: 'not_run', note: `The tables of ${[...new Set(unread.map(({ source }) => source))].join(', ')} were not read yet.`.slice(0, L.checkNote) } : { name: CHECKS.tables, outcome: 'passed', note: null })
  }
  const until = isGroup(entry.content.valid) ? entry.content.valid.until : undefined
  results.push(typeof until === 'string' && until < earliestToday(now) ? { name: CHECKS.days, outcome: 'failed', note: `Its last day was ${until}.` } : { name: CHECKS.days, outcome: 'passed', note: null })
  return { problems, results }
}

/** A form that changes an entry does not speak of its source, and a change keeps it: so a try takes it too. Nothing for somebody who may not see all of the entry. */
async function sourceOf(tx: OrgTx, open: OpenSources, key: CompanyMapKey): Promise<unknown> {
  const row = await readEntry(tx, key, open)
  if (!row || row.removed) return undefined
  const [cut] = await withoutClosedParts(tx, open, 'entries', [{ kind: key.kind, content: row.entry.content }])
  return cut?.more === false ? cut.content.source : undefined
}

/** Tries a content that nobody has saved. Nothing of it is kept. */
export async function tryContent(env: MapEnv, tx: OrgTx, viewer: Decider['viewer'] | Parameters<typeof lookingFor>[2], { kind, id, content: sent }: z.output<typeof CompanyMapTry>): Promise<CompanyMapTried> {
  const { open } = await lookingFor(env, tx, viewer)
  const { state: _state, approved: _approved, ...said } = sent
  const source = id === undefined || said.source !== undefined ? undefined : await sourceOf(tx, open, { kind, id })
  const fields = source === undefined ? said : { source, ...said }
  const content = { ...fields, id: id ?? (typeof fields.id === 'string' ? fields.id : 'new'), title: typeof fields.title === 'string' ? fields.title : '' } as EntryContent
  const no = (message: string): CompanyMapTried => ({ problems: [{ path: [], message }], checks: [], risk: 'low', alone: null })
  if (!noBidiControls(JSON.stringify(content))) return no(BIDI_CONTROLS_MESSAGE)
  if ((await digestOf({ kind: kind as 'object', content })) === null) return no('This holds a value that no entry can have, such as a number with a point. Write it as a text.')
  await onlyOpen({ tx, open }, kind, content)
  const entry = { kind, content } as CompanyEntry
  const { problems, results } = await lookAt(tx, { open, asker: askerOf(viewer), now: env.now() }, entry)
  return { problems, checks: results, risk: riskOf(asEntry(entry)), alone: aloneBecause(asEntry(entry)) }
}

/** Keeps what came out beside the entry. The program that did it is named `from`. Null: the entry says something else by now, or is not there. */
export async function recordResults(env: MapEnv, tx: OrgTx, act: Doer, { from, key, digest, results }: { from: string; key: CompanyMapKey; digest: string; results: CheckResult[] }): Promise<boolean> {
  const head = await lockMap(tx)
  const row = await readEntry(tx, key)
  if (!row || row.removed || row.digest !== digest) return false
  const write = beginWrite(head, env.now())
  const given = results.slice(0, L.checks).map((one) => (one.note === undefined ? one : { ...one, note: one.note.slice(0, L.checkNote) }))
  const { revision: _revision, digest: _digest, countsFrom: _countsFrom, needs: _needs, sources: _sources, proposed: _proposed, updatedAt: _updatedAt, ...rest } = row
  // without a source nobody could say what it was held against: the results are kept, and it stays a draft
  const report = { at: write.at.toISOString(), by: { kind: 'program' as const, name: from }, digest, results: given }
  const checked = hasSource(row.entry.content) ? await recordChecks(asEntry(row.entry), report) : { ok: true as const, entry: { ...asEntry(row.entry), checks: report } }
  if (!checked.ok) throw new Error(`${nameOf(key)}: ${checked.code}`)
  const next: NewRow = { ...rest, entry: fromEntry(checked.entry) }
  // somebody who has it open can still decide: what it says is the same, only its state is another
  if (checked.entry.state === row.entry.state) await writeAbout(tx, [next])
  if (checked.entry.state !== row.entry.state) await writeEntries(tx, write, [next])
  await endWrite(tx, write, { by: null, decision: 'checks', entries: 1, note: '' })
  const outcome = (which: CheckResult['outcome']) => given.filter((one) => one.outcome === which).length
  await record(env, tx, act, 'company_map.entry_tried', { entry: nameOf(key), from, passed: outcome('passed'), failed: outcome('failed'), notKnown: outcome('not_run') })
  return true
}

/** Tries an entry as it is written now, and keeps what came out. */
export async function tryEntry(env: MapEnv, tx: OrgTx, act: Decider, key: CompanyMapKey, revision: number): Promise<CompanyMapDecided> {
  await lockMap(tx)
  const looking = await lookingFor(env, tx, act.viewer)
  const row = await readEntry(tx, key, looking.open)
  const seen = await entryFor(tx, looking, key)
  if (!seen) throw notThere()
  if (!row || !seen.may.write) throw new MapRefused('more', { reason: 'more', entry: seen })
  if (row.removed) throw new MapRefused('taken_out', { reason: 'taken_out', entry: seen })
  if (row.revision !== revision) throw new MapRefused('changed', { reason: 'changed', entry: seen })
  const { results } = await lookAt(tx, { open: looking.open, asker: askerOf(act.viewer), now: env.now() }, row.entry)
  await recordResults(env, tx, act, { from: 'try', key, digest: row.digest, results: results.map(({ note, ...one }) => ({ ...one, ...(note !== null && { note }) })) })
  return { entry: (await entryFor(tx, looking, key))!, version: null }
}
