/**
 * Trying an entry of the company map (CMP-1): what can be said about it without asking a source. It is complete, the entries that it names are there, the tables and columns that it names are among those
 * that were read from the source, nothing else in the map has its name, and it still holds. A try asks no source and keeps no value of one.
 *
 * `recordResults` is for whoever does ask a source, such as the program that looks at a number with a known answer: it keeps what came out beside exactly the content that was looked at. Only results make an
 * entry `tested`, and nothing here approves one.
 */
import type { OrgTx } from '@nexgile/db'
import { sourceChanges, type DatabaseNeed, type SourceNow } from '@nexgile/agent-ontology/evidence'
import { aloneBecause, hasSource, recordChecks, riskOf, type CheckResult, type EntryContent } from '@nexgile/agent-ontology/entry'
import { BIDI_CONTROLS_MESSAGE, COMPANY_MAP_LIMITS as L, noBidiControls, type CompanyMapCheckResult, type CompanyMapDecided, type CompanyMapKey, type CompanyMapKind, type CompanyMapTried, type CompanyMapTry } from '@nexgile/platform-client'
import type { z } from 'zod'
import { isAskedState } from '../data-connections/seen.ts'
import { digestOf } from '../studio/ontology/store.ts'
import { earliestToday } from '../studio/ontology/view.ts'
import { askerOf, type OpenSources } from './access.ts'
import { isGroup, keysIn, nameOf, namesIn } from './needs.ts'
import { withoutClosedParts } from './parts.ts'
import { lookingFor, MapRefused, onlyOpen, record, tablePlace, type Decider, type Doer, type MapEnv } from './service.ts'
import { tablesOf } from './sources/contents.ts'
import type { Asker } from './sources/store.ts'
import { asEntry, beginWrite, endWrite, fromEntry, lockMap, readEntries, readEntry, readNamed, writeAbout, writeEntries, type CompanyEntry, type NewRow } from './store.ts'
import { entryFor, notThere, problemsOf } from './view.ts'
import { warningsOf } from './warnings.ts'
import { engineOf, isCutAt } from './watch/look.ts'
import { needsOfEntries } from './watch/needs.ts'

/** The names of the results: the page has a sentence for each. The last two are said only when something is wrong. */
export const CHECKS = { complete: 'complete', names: 'names', tables: 'tables', days: 'days', oneName: 'one name', joins: 'joins', leads: 'leads' } as const

/** The tables of these sources, as this person may ask them, with their columns. None of a source that nobody has read yet. */
async function sourcesRead(tx: OrgTx, now: number, asker: Asker, keys: ReadonlySet<string>): Promise<Map<string, SourceNow>> {
  const read = new Map<string, SourceNow>()
  for (const source of keys) {
    // whether it answers at this moment does not matter: no question goes there
    const found = await tablesOf({ isDataOn: () => true, now: () => now }, tx, source, asker)
    if (!found?.readAt || !found.way) continue
    const tables = found.tables.filter(({ state }) => isAskedState(state)).map(({ schema, name, kind, columns }) => ({ schema, name, kind, columns: columns.map(({ name: column, type }) => ({ name: column, type })) }))
    read.set(source, { engine: engineOf(found.system), tables, ...((await isCutAt(tx, found.way)) && { isCut: true }) })
  }
  return read
}

/**
 * The tables that an entry needs, and the columns of them, by its source. An object and a lookup name them; the others say where they come from, as a table or a column of one: `sales.invoices.amount`.
 * It is what the daily look at the sources holds an entry against (watch/needs.ts), so nobody hears tonight what nobody said when they wrote it.
 */
function needsIn({ kind, content }: Pick<CompanyEntry, 'kind' | 'content'>): Array<{ source: string; need: DatabaseNeed }> {
  const own: Array<{ source: string; need: DatabaseNeed }> = kind === 'object' || kind === 'read' ? needsOfEntries([{ kind, content }], keysIn(content)).needs.map(({ source, need }) => ({ source, need })) : []
  const add = (source: string, table: string) => { if (!own.some((one) => one.source === source)) own.push({ source, need: { kind: 'database', ref: source, query: null, tables: [{ table, columns: [], isPlace: true }] } }) }
  // somebody is still writing it, and has said the table already
  if (kind === 'object' && typeof content.table === 'string' && content.table.trim() !== '' && isGroup(content.questions) && typeof content.questions.connection === 'string') add(content.questions.connection, content.table.trim())
  for (const one of (Array.isArray(content.source) ? content.source : [content.source]) as unknown[]) if (isGroup(one) && one.kind === 'database' && typeof one.ref === 'string' && typeof one.place === 'string') add(one.ref, one.place)
  return own
}

/** What can be checked about this content without asking a source. */
export async function lookAt(tx: OrgTx, { open, asker, now, lacks = [] }: { open: OpenSources; asker: Asker; now: number; /** What is missing in it beside what is looked at here. */ lacks?: CompanyMapTried['problems'] }, entry: Pick<CompanyEntry, 'kind' | 'content'>): Promise<{ problems: CompanyMapTried['problems']; results: CompanyMapCheckResult[] }> {
  const problems = [...lacks, ...(await problemsOf(tx, open, entry))]
  const results: CompanyMapCheckResult[] = [problems.length === 0 ? { name: CHECKS.complete, outcome: 'passed', note: null } : { name: CHECKS.complete, outcome: 'failed', note: problems.slice(0, 5).map(({ path, message }) => `${path.join('.')}: ${message}`).join('\n').slice(0, L.checkNote) }]
  const { rows, known } = await readNamed(tx, entry.kind, entry.content, open)
  const there = new Set(rows.flatMap(({ removed, entry: { kind, content } }) => (removed ? [] : [nameOf({ kind, id: content.id })])))
  const names = namesIn(entry.kind, entry.content, known)
  if (names.length > 0) {
    const missing = names.map(nameOf).filter((name) => !there.has(name))
    results.push({ name: CHECKS.names, outcome: missing.length === 0 ? 'passed' : 'failed', note: missing.length === 0 ? null : `Not in the map, or taken out: ${missing.join(', ')}.`.slice(0, L.checkNote) })
  }
  const needs = needsIn(entry)
  if (needs.length > 0) {
    const read = await sourcesRead(tx, now, asker, new Set(needs.map(({ source }) => source)))
    const unread = new Set(needs.flatMap(({ source }) => (read.has(source) ? [] : [source])))
    // before it was approved there is nothing that it could have been: only what is not there is said
    const gone = new Set(needs.flatMap(({ source, need }) => { const there = read.get(source); return there ? sourceChanges(need, null, there, '').map(({ place }) => place) : [] }))
    results.push(gone.size > 0 ? { name: CHECKS.tables, outcome: 'failed', note: `The source has no table or column with this name that you can ask: ${[...gone].join(', ')}.`.slice(0, L.checkNote) }
      : unread.size > 0 ? { name: CHECKS.tables, outcome: 'not_run', note: `The tables of ${[...unread].join(', ')} were not read yet.`.slice(0, L.checkNote) } : { name: CHECKS.tables, outcome: 'passed', note: null })
  }
  const warnings = await warningsOf(tx, open, entry, rows.flatMap(({ removed, entry: other }) => (removed ? [] : [other])))
  for (const [name, codes] of [[CHECKS.oneName, ['same_name', 'same_id']], [CHECKS.joins, ['not_joined']], [CHECKS.leads, ['leads_kept']]] as const) {
    const said = warnings.filter(({ code }) => (codes as readonly string[]).includes(code))
    if (said.length > 0) results.push({ name, outcome: 'failed', note: said.map(({ text }) => text).join(' ').slice(0, L.checkNote) })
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

/** What saving puts into a new entry by itself. While one of them is missing nobody hears of a mistake in the rest, such as in a formula that somebody is typing. */
const withAdded = (kind: CompanyMapKind, content: EntryContent, now: number): EntryContent =>
  ({ source: tablePlace(kind, content) ?? { kind: 'person', ref: 'person:new' }, owner: 'person:new', valid: { from: new Date(now).toISOString().slice(0, 10), until: null }, ...content })
const isAdded = ({ path }: CompanyMapTried['problems'][number], content: EntryContent): boolean => path.length === 1 && ['source', 'owner', 'valid'].includes(path[0]!) && content[path[0]!] === undefined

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
  const now = env.now()
  const lacks = id === undefined ? (await problemsOf(tx, open, entry)).filter((one) => isAdded(one, content)) : []
  const { problems, results } = await lookAt(tx, { open, asker: askerOf(viewer), now, lacks }, lacks.length > 0 ? { kind, content: withAdded(kind, content, now) } : entry)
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
