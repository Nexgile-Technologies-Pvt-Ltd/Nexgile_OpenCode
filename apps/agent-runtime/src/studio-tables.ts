/**
 * What is in a test database, for the entries of the business map about its tables (DAT-4, docs/agents/questions.md). Studio has no way to a
 * database of a customer, so it orders three things here: the list of the tables, drafts of what some of them mean, and the checks of what
 * people wrote about them. Only a connection of an area for tests that the settings mark with `test: true` is asked, and nothing is written.
 *
 * Nothing is kept here: an order that comes a second time is done again.
 */
import { checkMap, resultsFile } from '@nexgile/agent-ontology/checks'
import { EMPTY_MAP, type BusinessMap } from '@nexgile/agent-ontology/entry'
import { ConnectionLost, draftAsFarAsItGoes, placeDrafts, SqlFailed, type DraftModel } from '@nexgile/agent-ontology/from-sql'
import type { Connectors } from '@nexgile/agent-runtime/connectors'
import { type ContentChecksOptions, createContentChecks, MemoryHiddenValues } from '@nexgile/agent-runtime/content-checks'
import type { Clock, Decimal, ModelClient } from '@nexgile/agent-runtime/contracts'
import { sum } from '@nexgile/agent-runtime/models'
import { askSeveral } from '@nexgile/agent-runtime/ontology-checks'
import { DraftModelFailed, draftModel } from '@nexgile/agent-runtime/sql-reader'
import { OrderFailed, OrderLeft, type OrderRunner } from '@nexgile/agent-runtime/studio-link'
import { startOf } from '@nexgile/agent-spec/cut'
import { TABLES_LIMITS as L, type TablesChecked, type TablesDrafted, type TablesListed, type TablesWork } from '@nexgile/agent-spec/studio-link'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { Log } from './log.ts'
import type { Settings } from './settings.ts'

export interface StudioTablesOptions {
  settings: Pick<Settings, 'areas'>
  areaSettings: Pick<AreaSettingsNow, 'of'>
  connectors: Pick<Connectors, 'catalogueOf'>
  models: Pick<ModelClient, 'call'>
  /** The rules of the areas. */
  content: Omit<ContentChecksOptions, 'values'>
  clock: Pick<Clock, 'now'>
  log: Log
}

/** The databases of an area that Studio may ask about: made for tests, in an area for tests. */
export const testDatabases = (area: Settings['areas'][number]): string[] => (area.forTests ? area.connections.filter(({ kind, forTests }) => kind === 'sql' && forTests).map(({ name }) => name) : [])

/** Few at once, so that what was read is kept when the database goes away. */
const DESCRIBE_AT_ONCE = 10
/** Values that a model sees of one column. */
const MOST_EXAMPLES = 20
const BY = { kind: 'program', name: 'from-sql' } as const

const upTo = (text: string, most: number): string => (text.length <= most ? text : `${startOf(text, most - 1)}…`)
const sentence = (text: string): string => upTo(text, L.sentence)

export function createStudioTables(options: StudioTablesOptions): OrderRunner<'tables'> {
  const { settings, connectors, log } = options
  return async ({ order: { id, area, connection, work }, stopped, closing, leaving }) => {
    const over = AbortSignal.any([stopped, closing, leaving])
    const known = settings.areas.find((one) => one.id === area)!
    if (!testDatabases(known).includes(connection)) {
      const row = known.connections.find(({ name }) => name === connection)
      throw new OrderFailed('could_not_run', !row ? `The area "${area}" has no connection "${connection}".`
        : row.kind !== 'sql' ? `The connection "${connection}" of the area "${area}" leads to no database.`
        : `The connection "${connection}" is not marked as one for tests. Its administrator writes "test: true" beside it when its database holds made-up data.`)
    }
    try {
      const database = await connectors.catalogueOf(area, connection, over)
      const done = work.do === 'list' ? await listTables(database) : work.do === 'draft' ? await draftTables(options, area, database, work, over) : await checkEntries(options, connection, database, work, over)
      log.info('studio_tables', { order: id, area, connection, work: work.do, ...counted(done) })
      return done
    } catch (error) {
      if (over.aborted) throw new OrderLeft('The work with the database was stopped, or this program ends.')
      if (error instanceof ConnectionLost || error instanceof SqlFailed) throw new OrderFailed('could_not_run', sentence(error.message))
      // the settings of the connection, or its secret: in words that name no value
      if (error instanceof Error && error.name === 'SqlFailure') throw new OrderFailed('could_not_run', sentence(error.message))
      throw error
    }
  }
}

type Database = Awaited<ReturnType<Connectors['catalogueOf']>>
type WorkOf<K extends TablesWork['do']> = Extract<TablesWork, { do: K }>

/** For the log: numbers alone. */
const counted = (done: TablesListed | TablesDrafted | TablesChecked): Record<string, number | string> =>
  'tables' in done ? { tables: done.tables.length + done.more } : 'finds' in done ? { finds: done.finds.length, missed: done.missed.length, costUsd: done.costUsd } : { entries: done.entries.length }

export async function listTables({ reader, title }: Database): Promise<TablesListed> {
  const { tooMuch } = await reader.account()
  const tables = await reader.list()
  // no name of a package is so long, so nobody could draft it
  const named = tables.filter(({ schema, name }) => name !== '' && schema !== '' && name.length <= L.name && schema.length <= L.name)
  return {
    system: title,
    warnings: tooMuch.slice(0, 50).map(sentence),
    tables: named.slice(0, L.listed).map(({ schema, name, kind, columns, rows, readable, comment }) => ({ schema, name, kind, columns, rows: rows.count, readable, ...(comment !== undefined && { comment: sentence(comment) }) })),
    more: Math.max(0, named.length - L.listed),
  }
}

async function draftTables({ areaSettings, models, content, clock }: StudioTablesOptions, area: string, { reader }: Database, { tables, model: role, examples }: WorkOf<'draft'>, signal: AbortSignal): Promise<TablesDrafted> {
  const costs: Decimal[] = []
  let model: DraftModel | undefined
  if (role !== null) {
    if (!Object.hasOwn(areaSettings.of(area, 'models'), role)) throw new OrderFailed('could_not_run', `The settings of the area "${area}" name no model for the role "${role}".`)
    // the signs of hidden values are for this order alone, so they need no place in the database
    const checks = createContentChecks({ ...content, values: new MemoryHiddenValues() })
    model = draftModel(models, area, signal, {
      role,
      onCost: (usd) => costs.push(usd),
      async allowed(text) {
        const checked = await checks.check({ areaId: area, caseId: 'draft', place: 'to_model', value: text }, signal)
        if (checked.verdict === 'pass') return checked.value
        throw new DraftModelFailed('not_allowed', checked.refusedBy ? `The check "${checked.refusedBy.name}" of this area does not let the names of the tables go to a model: ${checked.refusedBy.reason}` : 'The rules of this area do not let the names and comments of these tables go to a model.')
      },
    })
  }
  const { drafts, missed, broke, modelBroke } = await draftAsFarAsItGoes({ reader, tables, questions: true, exampleValues: examples, maxExamples: MOST_EXAMPLES, describeAtOnce: DESCRIBE_AT_ONCE, signal, ...(model && { model }) })
  const { map, notNumbers, questions } = await placeDrafts(EMPTY_MAP, reader, drafts, BY, clock.now().toISOString(), { ask: reader.name })
  return {
    finds: map.entries.slice(0, L.finds).map(({ kind, content, open }) => ({ kind: kind as 'object' | 'link' | 'number', content, ...(open && { open: open.slice(0, 200).map((point) => ({ ...point })) }) })),
    leftOut: drafts.leftOut.map(({ table, why, message }) => ({ table: sentence(table), why, ...(message !== undefined && { message: sentence(message) }) })),
    missed, broke: broke === null ? null : sentence(broke), modelBroke: modelBroke === null ? null : sentence(modelBroke),
    questions: questions.slice(0, 200).map(({ text }) => sentence(text)),
    notNumbers: notNumbers.map(sentence),
    model: drafts.model?.model ?? null, unanswered: drafts.unanswered, costUsd: sum(costs),
  }
}

/** The entries as Studio has them: they are checked and nothing more, whatever else they say. */
async function checkEntries({ clock }: StudioTablesOptions, connection: string, { reader, rows, zone }: Database, { entries }: WorkOf<'check'>, signal: AbortSignal): Promise<TablesChecked> {
  const at = clock.now().toISOString()
  const map: BusinessMap = {
    entries: entries.map(({ kind, id, content }) => ({ kind, content: { title: '', ...content, id }, state: 'draft', writtenBy: { kind: 'program', name: 'studio' }, writtenAt: at })), removed: [],
  }
  const looks = await checkMap({ map, databases: new Map([[connection, { reader, rows, ...(zone !== null && { zone }) }]]), today: at.slice(0, 10), examples: false, several: askSeveral, signal })
  const file = resultsFile(looks, 'studio-tables', at)
  return { at, entries: file.entries.map(({ results, ...one }) => ({ ...one, results: results.map(({ name, outcome, note }) => ({ name, outcome, ...(note !== undefined && { note: sentence(note) }) })) })) }
}
