/** The answer of a database to a question of an agent (#2007) as HTML. In the browser: apps/web/e2e/studio/try-tables.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { readPackage } from '@nexgile/agent-spec/files'
import { TryStep, type TryTool } from '@nexgile/agent-spec/studio-link'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { Tool } from '../StepCard'
import { asksTables, tableIn } from '../TableOfTool'
import { step } from './made-up'

setupI18n()
const FOLDER = join(import.meta.dirname, '../../../../../../packages/agent-spec/fixtures/v1/figures')
const files = readdirSync(FOLDER, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name))
const read = readPackage(new Map(files.map((path) => [relative(FOLDER, path).replaceAll(sep, '/'), readFileSync(path)])))
if (!read.ok) throw new Error(JSON.stringify(read.problems))
const { model } = read.package

const ANSWER = {
  columns: [{ title: 'region', kind: 'text' }, { title: 'Turnover', kind: 'number', unit: 'EUR', number: 'turnover' }],
  rows: [['DE <b>\u202e', '1200.5'], ['AT', '80'], [null, '3']], facts: ['Turnover is highest for DE.'],
}
const QUERY = {
  system: 'postgresql', sql: 'select r."region" from "trade"."orders" t0 where t0."st" <> $1', values: ['cancelled'], tables: ['order', 'gone'], numbers: ['turnover'], today: '2027-06-01',
  most: { rows: 1000, bytes: 500_000_000 }, ms: 412, readBytes: 1_140_000, statedBytes: 2_000_000,
}
const asked = (more: Partial<TryTool> = {}): TryTool =>
  TryStep.parse(step({ key: 'answer', tools: [{ key: 'ask', kind: 'read', id: 'ask-figures', input: { value: { query: 'SELECT region, turnover FROM order GROUP BY region' } }, state: 'done', output: { value: ANSWER }, problem: null, query: QUERY, ...more }] })).tools[0]!
const show = (tool: TryTool): string => renderToStaticMarkup(<I18nextProvider i18n={i18n}><ul><Tool tool={tool} model={model} files={{}} /></ul></I18nextProvider>)
const words = (html: string): string => html.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&#x27;', "'").replaceAll(/\s+/g, ' ')

describe('a question about tables', () => {
  test('shows the bars, the query that ran, with its values, whose rows it read, what it read of its limit, and the day', () => {
    const page = show(asked())
    const text = words(page)
    for (const part of ['From Orders and gone', 'Checked against the rules', '1,200.50 EUR', '80.00 EUR', 'empty', 'Turnover in EUR', 'Table', 'Save as CSV', 'How this was asked', '412 ms · 3 lines · 1.1 MB read of at most 500 MB', QUERY.sql, 'cancelled', 'the roles of this made-up person', 'agreed on for: Turnover.', 'Jun 1, 2027', 'Turnover is highest for DE.', 'SELECT region, turnover']) expect(text).toContain(part)
    expect(text).not.toMatch(/\{\{|studio\.try|undefined|NaN/)
    // what a database holds is a text, and none of it turns the others around
    expect(text).toContain('DE <b>')
    expect(page).not.toMatch(/<b>|\u202e/)
  })
  test('writes a sign that nobody sees as its number, in a value and in a sentence about the lines too', () => {
    const page = show(asked({ output: { value: { ...ANSWER, facts: ['Turnover is highest for D\u202eE.'] } }, query: { ...QUERY, values: ['a', 'can\u202ecelled'] } }))
    expect(words(page)).toContain('can[U+202E]celled')
    expect(words(page)).toContain('highest for D[U+202E]E')
    expect(page).not.toContain('\u202e')
  })
  test('says what it knows of the reading: what the database said before, that there is no limit, or nothing', () => {
    expect(words(show(asked({ query: { ...QUERY, readBytes: null } })))).toContain('3 lines · about 2 MB read, by the word of the database')
    expect(words(show(asked({ query: { ...QUERY, most: { rows: 1000, bytes: null } } })))).toContain('3 lines · 1.1 MB read ')
    expect(words(show(asked({ query: { ...QUERY, ms: null, readBytes: null, statedBytes: null } })))).toContain('How this was asked 3 lines ')
  })
  test('says beside the numbers that only some rows count, and of a person who sees all of them it says nothing', () => {
    const partly = show(asked({ query: { ...QUERY, partly: ['order'] } }))
    // not in the part that is closed
    expect(words(partly.slice(0, partly.indexOf('data-how-asked')))).toContain('Only the rows of Orders count that the roles of this made-up person show.')
    expect(show(asked())).not.toContain('data-only-some-rows')
  })
  test('says what the numbers mean, when the tables were read, and what else the agent was told about it', () => {
    const more = {
      meanings: [{ id: 'turnover', about: 'What customers pay.\u202e', formula: 'sum(net_amount)', where: 'state != "cancelled"' }, { id: 'gone', about: null, formula: 'count()', where: null }],
      at: '2027-06-01T08:30:00.000Z', notes: ['The database is a copy and can be 2 minutes behind.'],
    }
    const text = words(show(asked({ query: { ...QUERY, ...more } })))
    for (const part of ['Turnover What customers pay.[U+202E] Worked out as sum(net_amount), of the rows with state != "cancelled".', 'gone Worked out as count().', 'The tables were read on Jun 1, 2027', 'can be 2 minutes behind.']) expect(text).toContain(part)
    // a Runtime from before says none of it
    expect(words(show(asked()))).not.toMatch(/Worked out|were read on|undefined/)
  })
  test('of a Runtime that does not say how it asked, or with a pinned answer, shows the lines alone', () => {
    const text = words(show(asked({ query: undefined, pinned: true })))
    expect(text).toContain('1,200.50 EUR')
    expect(text).not.toMatch(/How this was asked|Checked against the rules/)
  })
  test('is a table only for a read that asks tables, with all of its answer here', () => {
    expect(asksTables(model, { kind: 'read', id: 'ask-figures' })).toBe(true)
    expect(['constructor', 'gone'].map((id) => asksTables(model, { kind: 'read', id }))).toEqual([false, false])
    expect(asksTables(model, { kind: 'action', id: 'ask-figures' })).toBe(false)
    expect([asked({ output: null }), asked({ output: { cut: '{"columns":[', bytes: 200_000 } }), asked({ output: { value: 'nothing' } })].map((tool) => tableIn(model, tool))).toEqual([null, null, null])
    expect(words(show(asked({ output: { cut: '{"columns":[', bytes: 200_000 } })))).toContain('{"columns":[')
  })
})
