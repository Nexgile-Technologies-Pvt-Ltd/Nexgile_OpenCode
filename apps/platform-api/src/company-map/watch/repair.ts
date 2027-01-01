/**
 * "Ask the agent for a repair" (CMP-8, docs/cloud/company-map-changes.md). A program finds the new name of a column that stands where the old one stood. The agent is asked about the others: which
 * of the names that are there now holds the same. What it finds stands beside the change for everybody who sees it, and changes nothing: an entry gets the new name when a person who may approve
 * says "It is the same", as with every other name.
 *
 * The model hears names of tables and columns with their types, and the words of the entries that need them, as far as the person who asks may see them. It never gets a row.
 */
import type { OrgTx } from '@nexgile/db'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { type Fit, isSameSort, namesTheSame, type SourceChange, type SourceTable } from '@nexgile/agent-ontology/evidence'
import { placeOf } from '@nexgile/agent-ontology/from-sql'
import type { CompanyMapRepairAsked } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { ModelRefused, type WikiModels } from '../../wiki/model.ts'
import { askerOf } from '../access.ts'
import { isGroup, nameOf } from '../needs.ts'
import { type Decider, MapRefused, record } from '../service.ts'
import { tablesOf } from '../sources/contents.ts'
import { titleOf } from '../store.ts'
import type { WatchEnv } from './env.ts'
import { placeKey } from './judge.ts'
import { engineOf } from './look.ts'
import { ASKED_TOGETHER, COLUMNS_THERE, type GoneColumn, type GoneTable, newNamesIn, questionAbout, TABLES_THERE, type WhatIsGone } from './new-names.ts'
import { type FoundName, lockWatch, putWatched, readLook, readPrints } from './store.ts'
import { type ChangeGroup, isForAgent, mayLook, type SeenChanges, seenChanges, type SeenSource } from './view.ts'

const ANSWER_TOKENS = 12_000
const LONGEST_MS = 80_000
/** So many entries say for what a column is used. */
const MOST_USES = 3

/** "Customer, Country: where the customer lives". */
function usesOf({ rows, change: { table, column } }: ChangeGroup, hits: SeenChanges['hits'], engine: ReturnType<typeof engineOf>): string[] {
  const texts = rows.flatMap(({ key }) => { const hit = hits.get(nameOf(key)); return hit && !hit.isCut ? [hit.text] : [] })
  const words = (content: Record<string, unknown>, title: string) => (typeof content.description === 'string' && content.description !== '' ? `${title}: ${content.description}` : title)
  return texts.slice(0, MOST_USES).map(({ kind, content }) => {
    const title = titleOf(content)
    const field = kind === 'object' && column !== null && isGroup(content.fields)
      ? Object.entries(content.fields).find(([name, one]) => isGroup(one) && namesTheSame(typeof one.column === 'string' ? one.column : name, column, engine)) : undefined
    return field && isGroup(field[1]) ? `${title}, ${words(field[1], typeof field[1].title === 'string' ? field[1].title : field[0])}` : words(content, title === '' ? table.name : title)
  })
}

/** The columns that the objects among these entries name already for something else. */
function columnsInUse({ rows }: ChangeGroup, hits: SeenChanges['hits']): string[] {
  return rows.flatMap(({ key }) => {
    const content: EntryContent | undefined = hits.get(nameOf(key))?.text.content
    return key.kind === 'object' && isGroup(content?.fields) ? Object.entries(content.fields).flatMap(([name, one]) => (isGroup(one) ? [typeof one.column === 'string' ? one.column : name] : [])) : []
  })
}

interface Asked {
  gone: WhatIsGone
  /** What each answer is about: the id of the change, and what stands for each name. */
  changes: ReadonlyMap<string, { change: string; fits: ReadonlyMap<string, Fit> }>
}

async function whatIsGone(env: WatchEnv, tx: OrgTx, viewer: Decider['viewer'], { source, groups }: SeenSource, hits: SeenChanges['hits']): Promise<Asked> {
  const engine = engineOf(source.system)
  const asked = groups.filter((group) => isForAgent(group, hits)).slice(0, ASKED_TOGETHER)
  const changes = new Map<string, { change: string; fits: ReadonlyMap<string, Fit> }>()
  const columns = new Map<string, GoneColumn[]>()
  const tables: GoneTable[] = []
  const nothing: Asked = { gone: { source: source.name, columns, tables }, changes }
  if (asked.length === 0) return nothing
  const isWhole = asked.some(({ change }) => change.column === null)
  const since = new Map((await readLook(tx, source.id))?.tables.map(([schema, name, at]) => [placeKey({ schema, name }), at]))
  // what this person may ask, without the columns that Cowork keeps to itself
  const there = (await tablesOf(env, tx, source.key, askerOf(viewer), isWhole ? null : asked.map(({ change: { table } }) => table)))?.tables ?? []
  const open = there.map((table) => ({ ...table, columns: table.columns.filter(({ shown }) => shown === 'all') }))
  const prints = await readPrints(tx, [...new Set(asked.flatMap(({ rows }) => rows.flatMap((row) => row.tables)))])
  const before = (rows: ChangeGroup['rows'], { table }: SourceChange): SourceTable | undefined => rows.flatMap((row) => row.tables.flatMap((print) => prints.get(print) ?? [])).find((one) => placeKey(one) === placeKey(table))

  for (const [index, { id: of, change, rows }] of asked.entries()) {
    const id = String(index + 1)
    const old = before(rows, change)
    const had = new Set(old?.columns.map(({ name }) => name))
    const used = usesOf(asked[index]!, hits, engine)
    const fitOf = (fit: Pick<Fit, 'table' | 'column'>, isSameType: boolean): Fit =>
      change.fits.find((one) => placeKey(one.table) === placeKey(fit.table) && one.column === fit.column) ?? { table: { schema: fit.table.schema, name: fit.table.name }, column: fit.column, isAtSamePlace: false, isSameType }
    if (change.column === null) {
      const needed = [...had]
      const shareOf = (names: readonly string[]): number => (needed.length === 0 ? 0 : needed.filter((name) => names.includes(name)).length / needed.length)
      // the longest list of tables has thousands. Those that share nothing with the old one and were there before are no new name of it
      const those = open.filter((one) => placeKey(one) !== placeKey(change.table)).map((one) => ({ one, share: shareOf(one.columns.map(({ name }) => name)), isNew: rows.every(({ rightAt }) => rightAt !== null && (since.get(placeKey(one)) ?? Infinity) > rightAt.getTime()) }))
        .filter(({ share, isNew }) => share > 0 || isNew).sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.share - a.share).slice(0, TABLES_THERE)
      if (those.length === 0) continue
      tables.push({ id, table: placeOf(change.table), columns: needed, used, there: those.map(({ one, isNew }) => ({ table: placeOf(one), columns: one.columns.map(({ name }) => name), isNew })) })
      changes.set(id, { change: of, fits: new Map(those.map(({ one }) => [placeOf(one), fitOf({ table: one, column: null }, one.kind === old?.kind)])) })
      continue
    }
    const table = open.find((one) => placeKey(one) === placeKey(change.table))
    const inUse = columnsInUse(asked[index]!, hits)
    const those = (table?.columns ?? []).filter(({ name, type }) => (change.was === null || isSameSort(type, change.was, engine)) && !inUse.some((one) => namesTheSame(name, one, engine)))
      .map(({ name, type }) => ({ name, type, isNew: old !== undefined && !had.has(name) })).sort((a, b) => Number(b.isNew) - Number(a.isNew)).slice(0, COLUMNS_THERE)
    if (!table || those.length === 0) continue
    const place = placeOf(table)
    columns.set(place, [...(columns.get(place) ?? []), { id, column: change.column, type: change.was, used, there: those }])
    changes.set(id, { change: of, fits: new Map(those.map(({ name, type }) => [name, fitOf({ table, column: name }, type === change.was)])) })
  }
  return nothing
}

async function answerOf(models: WikiModels, orgId: string, userId: string, gone: WhatIsGone, signal: AbortSignal): Promise<NonNullable<ReturnType<typeof newNamesIn>>> {
  const model = await models.of(orgId, null, { userId })
  if (!model) throw new ApiError('conflict', 'No AI model is connected, so nobody can be asked for a repair.', { details: { reason: 'no_model' } })
  try {
    const { text } = await model.ask(questionAbout(gone), { signal: AbortSignal.any([signal, AbortSignal.timeout(LONGEST_MS)]), maxTokens: ANSWER_TOKENS })
    const found = newNamesIn(text, gone)
    if (!found) throw new ModelRefused('answer', true, 0)
    return found
  } catch (error) {
    if (!(error instanceof ModelRefused)) throw error
    throw error.isPassing
      ? new ApiError('unavailable', 'The AI model gave no answer. Try again in a minute.', { details: { reason: error.problem === 'busy' ? 'busy' : 'model' } })
      : new ApiError('conflict', 'The AI model cannot be asked now.', { details: { reason: error.problem } })
  }
}

interface AskOfRepair {
  orgId: string
  source: string
  signal: AbortSignal
  /** Whether the person is still signed in and may still ask, once the model has answered. */
  mayGoOn(): Promise<boolean>
}
/** The model is asked between two transactions, because it can take a minute. What changed meanwhile is not written over. */
export async function askRepair(env: WatchEnv, models: WikiModels, act: Decider, { orgId, source: key, signal, mayGoOn }: AskOfRepair): Promise<CompanyMapRepairAsked> {
  const { userId } = act.viewer
  const { gone, changes } = await env.db.withOrg(orgId, async (tx) => {
    const { sources: [seen], hits } = await seenChanges(env, tx, act.viewer, key)
    if (!seen) throw new ApiError('not_found')
    return whatIsGone(env, tx, act.viewer, seen, hits)
  }, { name: 'company_map.repair_read' })
  const found = changes.size === 0 ? new Map<string, never>() : await answerOf(models, orgId, userId, gone, signal)
  if (changes.size > 0 && !(await mayGoOn())) throw new ApiError('forbidden')

  return env.db.withOrg(orgId, async (tx) => {
    await lockWatch(tx)
    const standing = await memberNow(tx, userId)
    const viewer = standing && { ...act.viewer, standing }
    if (!viewer || !mayLook(viewer)) throw new ApiError('forbidden')
    const { sources: [seen], hits } = await seenChanges(env, tx, viewer, key)
    if (!seen) throw new MapRefused('changed', { reason: 'changed' })
    const rows = [...found].flatMap(([id, { is, because }]) => {
      const { change: of, fits } = changes.get(id)!
      const group = seen.groups.find((one) => one.id === of)
      // somebody has answered meanwhile, or the source is as it was
      if (!group || !isForAgent(group, hits)) return []
      const { table, column } = group.change
      return group.rows.map((row) => ({ row, name: { from: { table, column }, fit: fits.get(is)!, because } satisfies FoundName }))
    })
    const byRow = Map.groupBy(rows, ({ row }) => row)
    const isOther = (names: readonly FoundName[], { from }: FoundName): boolean => !names.some((one) => one.from.column === from.column && placeKey(one.from.table) === placeKey(from.table))
    await putWatched(tx, [...byRow].map(([row, news]) => { const names = news.map(({ name }) => name); return { ...row, found: [...row.found.filter((one) => isOther(names, one)), ...names] } }))
    // two people asked at the same time: what came first stands, and both hear that there is a name
    const meanwhile = [...changes.values()].filter(({ change: of }) => seen.groups.some(({ id, change }) => id === of && change.fits.some(({ because }) => because !== undefined))).length
    const count = new Set(rows.map(({ name }) => JSON.stringify(name.from))).size + meanwhile
    await record(env, tx, act, 'company_map.repair_asked', { source: seen.source.key, asked: changes.size, found: count })
    const left = rows.length === 0 ? seen : (await seenChanges(env, tx, viewer, key)).sources[0]
    return { source: left && left.view.total + left.view.newTables.total > 0 ? left.view : null, asked: changes.size, found: count }
  }, { name: 'company_map.repair_write' })
}
