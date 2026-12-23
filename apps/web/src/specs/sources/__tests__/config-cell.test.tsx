/**
 * DBR-2: a cell of a configuration table in the Sources tab, on **Sources to check** and in the form: its row, its value
 * and its day, both values once an export had another one, a row and a table that are gone, the switch, the table and the
 * row that a person chooses, and the refusals.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { RequirementSource, type SourceToCheck } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { detail, table } from '../../config-tables/__tests__/fixtures'
import { emptySide } from '../../open-points/model'
import { actionsOf } from '../../sources-to-check/model'
import { SourceRow } from '../../sources-to-check/SourcesToCheckPage'
import { ADD_KINDS, bodyOf, checkAdd, emptyValues, SHARED_ADD_KINDS, targetOf } from '../add-source'
import { rowChoices, tableChoices } from '../choices'
import { changedAtOf, groupSources, placesOfList, sourceProblem, toCheck } from '../model'
import { SourcesPanelView, type SourcesPanelViewProps } from '../SourcesPanel'
import { ColumnField } from '../SourceTarget'
import { A, CELL, cell, CELL_CHANGED, DOCUMENT, hidden, ORG, places, PROJECT, text } from './fixtures'

const noop = () => undefined
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const anchors = places(text([1, A]))
const PAGE = '/o/acme-dev/specs/SHO/s/orders/requirements'
const view = (sources: RequirementSource[], extra: Partial<SourcesPanelViewProps> = {}) =>
  render(createElement(SourcesPanelView, { status: 'ready', problem: null, versionName: null, groups: groupSources(sources, placesOfList(sources, new Map(), anchors), anchors), waiting: [], mayEdit: true, locked: false, notice: null, orgId: ORG, projectId: PROJECT, pathname: PAGE, onAdd: noop, onPlace: noop, onRemove: noop, onOpenComment: noop, onRetry: noop, ...extra }))
const said = (markup: string) => [...markup.matchAll(/data-cell-said="(\w+)"/g)].map((m) => m[1])
const sides = (markup: string) => [...markup.matchAll(/data-cell-value="(\w+)"/g)].map((m) => m[1])
const GONE = { state: 'gone' as const, lastTakenOn: '2027-04-04', changedAt: '2027-04-05T10:00:00.000Z' }

describe('in the Sources tab', () => {
  test('the fixtures are what the API answers', () => {
    for (const one of [cell(), cell(CELL_CHANGED), cell(GONE)]) expect(RequirementSource.parse(one)).toEqual(one)
  })
  test('the table, the row by its key, the column, the value and the day of the export, and the way to the table', () => {
    const markup = view([cell()])
    for (const part of ['A row of a configuration table', 'T_LIMITS (ERP): NEW · DE, LIMIT_VALUE', 'CUSTOMER_TYPE = NEW', 'COUNTRY = DE', 'LIMIT_VALUE', 'Export of Mar 3, 2027', '5000', 'Open the table T_LIMITS']) expect(textOf(markup)).toContain(part)
    expect(markup).toContain(`href="/o/acme-dev/specs/SHO/config-tables/${CELL.tableId}"`)
    expect([said(markup), sides(markup)]).toEqual([[], ['was']])
    expect(markup).not.toMatch(/data-source-to-check|data-source-quote|<del|<ins/)
  })
  test('a later export with the same value says so', () => {
    const markup = view([cell({ lastTakenOn: '2027-04-04' })])
    expect(said(markup)).toEqual(['still'])
    expect(textOf(markup)).toContain('The export of Apr 4, 2027 has the same value.')
  })
  test('another value: both with their days, and "Still right" for who may say so', () => {
    const mine = cell(CELL_CHANGED)
    expect([toCheck(mine), toCheck(cell()), changedAtOf(mine), changedAtOf(cell())]).toEqual([true, false, CELL_CHANGED.changedAt!, null])
    const markup = view([mine], { onStillRight: noop })
    expect(sides(markup)).toEqual(['was', 'now'])
    expect(markup).toMatch(/<del[^>]*><bdi>5000<\/bdi><\/del>/)
    expect(markup).toMatch(/<ins[^>]*><bdi>7500<\/bdi><\/ins>/)
    for (const part of ['The export of Apr 4, 2027 has another value.', 'As it was', 'As it is now', 'the value of the last export becomes its source']) expect(textOf(markup)).toContain(part)
    expect(markup).toContain('aria-label="Still right: T_LIMITS (ERP): NEW · DE, LIMIT_VALUE"')
    expect(view([mine])).not.toContain('data-source-still-right')
    // the switch is off: nothing can be taken over, and the table's page would only say so
    const off = view([mine], { onStillRight: noop, configTablesOn: false })
    expect(off).not.toMatch(/data-source-still-right|data-cell-open/)
  })
  test('a cell that is empty now says so in words', () => {
    const markup = view([cell({ ...CELL_CHANGED, now: { value: '', takenOn: '2027-04-04', version: 2 } })])
    expect(textOf(markup)).toContain('(empty)')
  })
  test('a row that is gone keeps its last value, and there is nothing to say yes to', () => {
    const gone = cell(GONE)
    expect([toCheck(gone), changedAtOf(gone)]).toEqual([true, null])
    const markup = view([gone], { onStillRight: noop })
    expect(textOf(markup)).toContain('The export of Apr 4, 2027 no longer has this row or column. This is the last value.')
    expect(sides(markup)).toEqual(['was'])
    expect(markup).not.toContain('data-source-still-right')
  })
  test('a table that was removed leaves what was read, without a way to a page that is gone', () => {
    const markup = view([cell({ removed: true })])
    expect(said(markup)).toEqual(['removed'])
    expect(markup).not.toContain('data-cell-open')
    expect(textOf(markup)).toContain('5000')
  })
  test('outside its project, and for a reader who may not open it, there is no way to the table', () => {
    expect(view([cell()], { pathname: '/shared/x' })).not.toContain('data-cell-open')
    const closed = view([hidden({ kind: 'config_row' })])
    expect(closed).not.toMatch(/data-cell|T_LIMITS|5000/)
  })
  test('values that try to be markup are text', () => {
    const markup = view([cell({ key: [{ column: '<b>c</b>', value: '<img src=x onerror=alert(1)>' }], seen: { value: '<script>x</script>', takenOn: '2027-03-03', version: 1 } })])
    expect(markup).not.toMatch(/<img|<script|<b>c/)
  })
})

test('on Sources to check: both values, the way to the table, and only a cell that is gone can be taken away', () => {
  const entry = (source: RequirementSource): SourceToCheck => ({ source, openers: [], allowed: ['confirm', 'suggest', 'remove'], document: { id: DOCUMENT, kind: 'requirements', name: null, title: 'requirements.md', specId: '00000000-0000-4000-8000-000000000c01', specSlug: 'orders', specTitle: 'Orders', approved: false, phase: 'requirements', ownerName: null } })
  const at = { orgId: ORG, orgSlug: 'acme-dev', projectId: PROJECT, projectKey: 'SHO' }
  const row = (source: RequirementSource) => render(createElement(SourceRow, { item: entry(source), at, agent: true, busy: false, onAction: noop }))
  const changed = row(cell(CELL_CHANGED))
  for (const part of ['A row of a configuration table: T_LIMITS (ERP): NEW · DE, LIMIT_VALUE', '5000', '7500', 'The export of Apr 4, 2027 has another value.']) expect(textOf(changed)).toContain(part)
  expect(changed).toContain(`href="/o/acme-dev/specs/SHO/config-tables/${CELL.tableId}"`)
  expect(actionsOf(entry(cell(CELL_CHANGED)), true)).toEqual(['confirm', 'suggest'])
  expect(actionsOf({ ...entry(cell(GONE)), allowed: ['suggest', 'remove'] }, true)).toEqual(['suggest', 'remove'])
})

describe('adding one', () => {
  const chosen = { ...emptyValues('1.1', 'config_row' as const), table: { id: CELL.tableId, text: 'T_LIMITS (ERP)', note: '' }, row: { id: '["NEW","DE"]', text: 'NEW · DE', note: '', key: ['NEW', 'DE'], cells: [{ column: 'LIMIT_VALUE', value: '5000' }, { column: 'NOTE', value: '' }] }, column: 'LIMIT_VALUE' }
  test('needs the table, then its row, then the column', () => {
    const missing = (over: Partial<typeof chosen>) => Object.keys(checkAdd({ ...chosen, ...over }))
    expect([missing({ table: null as never, row: null as never, column: '' }), missing({ row: null as never, column: '' }), missing({ column: '' }), missing({})]).toEqual([['table'], ['row'], ['column'], []])
    expect(bodyOf(chosen)).toEqual({ anchor: '1.1', target: { kind: 'config_row', tableId: CELL.tableId, key: ['NEW', 'DE'], column: 'LIMIT_VALUE' } })
  })
  test('is a kind for the people of the project, not on a shared document, and never the side of an open point', () => {
    expect(ADD_KINDS).toContain('config_row')
    expect(SHARED_ADD_KINDS).not.toContain('config_row')
    expect(() => targetOf(chosen)).toThrow('no side of an open point')
    expect(emptySide().target.table).toBeNull()
  })
  const client = (answers: Record<string, unknown>) => {
    const asked: unknown[] = []
    return { asked, call: (async (id: string, input: unknown) => {
      asked.push([id, input])
      return answers[id]
    }) as never }
  }
  const AT = { orgId: ORG, projectId: PROJECT }
  test('the tables, found by the words of their name or their system', async () => {
    const items = [table(), table({ id: '00000000-0000-4000-8000-00000000c002', name: 'T_FEES', system: null })]
    const find = async (query: string) => (await tableChoices(client({ 'specs.configTables.list': { items, allowed: [] } }), AT, query, t)).items
    expect((await find('')).map((c) => [c.text, c.note])).toEqual([['T_LIMITS (ERP, production)', '3 rows · Export of Mar 3, 2027'], ['T_FEES', '3 rows · Export of Mar 3, 2027']])
    expect((await find('erp LIM')).map((c) => c.id)).toEqual([CELL.tableId])
    expect(await find('nothing')).toEqual([])
  })
  test('the rows: named by their key in its order, each with its other values', async () => {
    const one = client({ 'specs.configTables.get': detail({ table: table({ key: ['COUNTRY', 'CUSTOMER_TYPE'] }), total: 240 }) })
    const { items, more } = await rowChoices(one, { ...AT, tableId: CELL.tableId }, ' de ')
    expect(items[0]).toEqual({ id: '["DE","NEW"]', text: 'DE · NEW', note: 'LIMIT_VALUE: 5000', key: ['DE', 'NEW'], cells: [{ column: 'LIMIT_VALUE', value: '5000' }] })
    expect([more, one.asked]).toEqual([true, [['specs.configTables.get', { params: { ...AT, tableId: CELL.tableId }, query: { search: 'de' } }]]])
  })
  test('the column with its value beside its name, and its fault under it', () => {
    const markup = render(createElement(ColumnField, { row: chosen.row, column: '', fault: t('specs.sources.add.columnMissing'), onColumn: noop }))
    for (const part of ['Column with the value', 'LIMIT_VALUE: 5000', 'NOTE: (empty)', 'Choose the column with the value it rests on.']) expect(textOf(markup)).toContain(part)
    expect(markup).toMatch(/aria-invalid="true" aria-describedby="[^"]+-fault"/)
  })
  test('each refusal in words', () => {
    const words = (error: unknown) => {
      const problem = sourceProblem(error)
      return en(problem.key, problem.values)
    }
    const all = ['config_table_not_found', 'config_row_not_found', 'config_column_not_found', 'config_value_differs'].map((problem) => words({ status: 422, code: 'source_refused', details: { problem } }))
    expect(new Set(all).size).toBe(4)
    for (const one of all) expect(one).toMatch(/^[A-Z].*\.$/)
    expect(words({ status: 409, code: 'conflict', details: { reason: 'no_row' } })).toBe('There is nothing new to take over: the table no longer has this row or column.')
  })
})
