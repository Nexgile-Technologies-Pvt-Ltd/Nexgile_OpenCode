/** The cards and forms of tables and numbers without a browser (DAT-4). In the browser: apps/web/e2e/studio/tables-meaning.e2e.ts. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { StudioAsked, StudioMapEntry } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { readPackage, type PackageModel } from '@nexgile/agent-spec/files'
import { ChangeForm } from '../../ChangeForm'
import { EntryView, type EntryViewProps } from '../../EntryView'
import { InFile, Uses } from '../../InPackage'
import { projectMap } from '../../map-calls'
import { AskedList } from '../AskedList'
import { AskedForm, drawnFields } from '../AskedForm'
import { AskersPage, type AskersPageProps } from '../AskersPage'
import { SALES, shown } from './made-up'

setupI18n()
beforeAll(async () => void (await i18n.changeLanguage('en')))
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const RAW = /studio\.(changes|words|map|form)\.|\{\{|\}\}|undefined|\[object|NaN/
const CLIENT = { call: () => new Promise<never>(() => {}) }
const PARAMS = { orgId: 'o', projectId: 'p' }
const CALLS = projectMap(CLIENT, PARAMS)
const NO_MODEL = {} as PackageModel
const view = (entry: StudioMapEntry, over: Partial<EntryViewProps> = {}) => html(
  <EntryView calls={CALLS} entry={entry} was={null} refused={null} busy={false} mayDecide uses={<Uses model={NO_MODEL} entry={entry} />} keptIn={<InFile entry={entry} />} hrefOf={({ kind, id }) => `#${kind}/${id}`} asked={SALES} onDecide={() => {}} onSeen={() => {}} {...over} />,
)
const DIGEST = `sha256:${'a'.repeat(64)}`

describe('an entry about questions', () => {
  test('a table is drawn with its columns, its numbers and its roles, and can be approved at its name', () => {
    const page = view(shown('object', 'order', { digest: DIGEST }))
    const text = textOf(page)
    expect(text).toMatch(/Orders sales\.orders in the connection “warehouse”/)
    expect(text).toMatch(/ctry_cd Region The country to which we deliver\..* Show, group/)
    expect(text).toMatch(/iban Bank account Personal data\. Never/)
    expect(text).toMatch(/Turnover Number with one meaning Approved sum\(Net amount\) of Orders where State is not “cancelled”/)
    expect(text).toMatch(/Who Rows sales-de Region is “DE” .*finance-lead All rows Everybody else None/)
    expect(page.match(/data-decide="approve"/g)).toHaveLength(1)
    expect(text).not.toMatch(RAW)
  })
  test('says who answers for it, and which of its words also mean something else', () => {
    const text = textOf(view(shown('object', 'order')))
    expect(text).toContain('Owner: sales-head. Holds from Jan 1, 2027.')
    expect(text).not.toContain('Whoever asks for it')
    const { fields } = shown('object', 'order').content as { fields: Record<string, object> }
    const twice = view(shown('object', 'order', {}, { fields: { ...fields, net_amount: { ...fields.net_amount, also: ['Revenue'] } } }))
    expect(textOf(twice)).toContain('“Revenue” means “Net amount” here, and also the number “Turnover”. Whoever asks for it can get the wrong one.')
  })
  test('a guess is confirmed by the approval, a question leads to its field, and the column that it is about has the way too', () => {
    const point = { risk: 'high', value: undefined, reason: null } as const
    const open = [
      { ...point, kind: 'guess', field: 'formula', value: 'sum(net_amount) where state != "cancelled"', text: 'Is this what your company means?' }, { ...point, kind: 'question', field: 'known', text: 'What was it last year?' },
    ] as unknown as StudioMapEntry['open']
    const page = view(shown('number', 'turnover', { open }), { onAnswer: () => {} })
    expect(textOf(page)).toContain('your approval says so')
    // its card says it with the names that people gave the columns
    expect(textOf(page)).not.toContain('Guessed:')
    expect(page).toContain('data-answer-point="known"')
    const column = [{ ...point, kind: 'question', field: 'fields.pieces.agents_may', text: 'What may agents do with it?' }] as unknown as StudioMapEntry['open']
    expect(view(shown('object', 'order', { open: column }), { onAnswer: () => {} })).toContain('data-answer-point="fields.pieces.agents_may"')
    expect(view(shown('object', 'order', { open: column }))).not.toContain('data-answer-point')
  })
  test('a known answer that the database gives too says so, and one that nobody compared does not', () => {
    const checks = (outcome: 'passed' | 'not_run') => ({ at: '2026-12-28T08:00:00.000Z', results: [{ name: 'known answer', outcome, note: null }] }) as unknown as StudioMapEntry['checks']
    expect(textOf(view(shown('number', 'turnover', { checks: checks('passed') })))).toContain('The database gives the same answer.')
    expect(textOf(view(shown('number', 'turnover', { checks: checks('not_run') })))).not.toContain('The database gives the same answer.')
  })
  test('nobody without the right is shown the button, and nobody at all while something is in the way', () => {
    expect(view(shown('object', 'order', { digest: DIGEST }), { mayDecide: false })).not.toContain('data-decide')
    expect(view(shown('object', 'order', { digest: DIGEST, blocks: ['open'] as unknown as StudioMapEntry['blocks'] }))).not.toContain('data-decide="approve"')
  })
  test('while this part of Studio is off, the entry looks as any other', () => {
    const page = html(<EntryView calls={CALLS} entry={shown('object', 'order')} was={null} refused={null} busy={false} mayDecide uses={<Uses model={NO_MODEL} entry={shown('object', 'order')} />} keptIn={<InFile entry={shown('object', 'order')} />} hrefOf={() => '#'} onDecide={() => {}} onSeen={() => {}} />)
    expect(page).not.toContain('data-asked-table')
    expect(textOf(page)).not.toMatch(RAW)
  })
  test('signs that turn or hide words are written out, and markup is text', () => {
    const page = view(shown('object', 'order', { title: 'Orders <b>\u202E' }, { title: 'Orders <b>\u202E', table: '<script>x</script>' }))
    expect(page).not.toMatch(/<b>|<script>|\u202E/)
  })
  test('a table without a number and without a role says so', () => {
    const text = textOf(view(shown('object', 'order', {}, { questions: { connection: 'warehouse', rows: [] } }), { asked: { ...SALES, numbers: [] } }))
    expect(text).toContain('No number is worked out from these rows yet.')
    expect(text).toMatch(/Rows Everybody None/)
  })
})

describe('the list', () => {
  const list = (asked: StudioAsked | null, error: unknown = null) => html(<AskedList snapshot={{ asked, error, reading: false }} open={{ kind: 'object', id: 'order' }} hrefOf={({ kind, id }) => `#${kind}/${id}`} onOpen={() => {}} onRetry={() => {}} />)
  test('has both groups, the open entry, and what no longer holds', () => {
    const page = list({ ...SALES, numbers: SALES.numbers.map((one, at) => ({ ...one, checks: at === 0 ? 'failed' : 'passed' })) })
    expect(textOf(page)).toMatch(/Tables that agents may ask .*Orders.*Numbers with one meaning/)
    expect(page.match(/data-asked-failed/g)).toHaveLength(1)
    expect(page).toMatch(/aria-current="(true|page)"[^>]*href="#object\/order"|href="#object\/order"[^>]*aria-current="(true|page)"/)
    expect(textOf(page)).not.toMatch(RAW)
  })
  test('without anything says what to do first', () => {
    expect(textOf(list({ tables: [], numbers: [], links: [], others: 3, more: false }))).toContain('Agents may not ask any table yet.')
    expect(list(null, new Error('gone'))).toMatch(/role="alert"|Try again/)
  })
})

describe('the page that lets an agent ask', () => {
  const file = (text: string) => new TextEncoder().encode(text)
  const HEAD = 'format: nexgile.agents/v1\nname: sales\nversion: 0.1.0\ntitle: Sales\ndescription: Sales.\nowner: role:sales-head\n'
  const AGENT = (tools: string) => file(`id: helper\ntitle: Sales helper\ndescription: Answers.\nrole: You answer.\ninstructions: Answer.\nmodel: main\nmode: read\ntools: ${tools}\nmax_model_calls: 4\noutput: { type: object, properties: { answer: { type: string } }, required: [answer] }\nbudget: { money: { amount: "0.30", currency: EUR } }\n`)
  const TABLE = (id: string, rows: string) => file(`id: ${id}\ntitle: ${id}\ndescription: Rows.\ntable: shop.${id}\nkey: [no]\nquestions: { connection: warehouse, rows: ${rows} }\nfields: { no: { type: integer, title: Number, agents_may: [show] } }\nstate: approved\nsource: { kind: person, ref: Mia }\nowner: role:sales-head\nvalid: { from: 2027-01-01, until: null }\n`)
  const FILES = new Map([['agent-package.yaml', file(HEAD)], ['connections.yaml', file('connections:\n  warehouse: { kind: sql, title: Warehouse, access: itself }\n')], ['ontology/objects/orders.yaml', TABLE('orders', '[{ who: role:sales, all: true }]')], ['ontology/objects/returns.yaml', TABLE('returns', '[]')]])
  const page = (files: AskersPageProps['files']) => html(
    <AskersPage client={CLIENT} params={PARAMS} files={files} model={readPackage(files).package.model} version={3} asked={null} tryHref={(agent) => `#try/${agent}`} agentsHref="#agents" onReload={() => Promise.resolve()} onClose={() => {}} />,
  )

  test('offers every table to an agent that asks none, and says which of them gives nobody a row', () => {
    const shown = page(new Map([...FILES, ['agents/helper.yaml', AGENT('[]')]]))
    expect(shown.match(/type="checkbox"[^>]*checked=""/g)).toHaveLength(2)
    expect(shown).toMatch(/data-nobody-sees="1"/)
    const text = textOf(shown)
    expect(text).toContain('Tables of “Warehouse” that it may ask')
    expect(text).toContain('No role sees a row of "returns" yet.')
    expect(text).not.toMatch(RAW)
    expect(shown).not.toMatch(/disabled=""[^>]*data-save-asking/)
  })
  test('without an agent leads to where one is made, and has nothing to save', () => {
    const shown = page(FILES)
    expect(textOf(shown)).toContain('This project has no agent yet. Make one first')
    expect(shown).toContain('href="#agents"')
    expect(shown).not.toContain('data-save-asking')
  })
})

describe('the form', () => {
  const form = (entry: StudioMapEntry, asked: StudioAsked | undefined = SALES) => html(<ChangeForm entry={entry} busy={false} asked={asked} calls={CALLS} onSave={() => {}} onCancel={() => {}} />)
  test('of a table has every column with its rights, and never offers what a kind cannot do', () => {
    const page = form(shown('object', 'order'))
    expect(page.match(/data-change-column=/g)).toHaveLength(12)
    const boxes = (column: string) => [...page.slice(page.indexOf(`data-change-column="${column}"`)).split('</fieldset>')[0]!.matchAll(/<input[^>]*data-column-may="([a-z_]+)"[^>]*>/g)].map(([all, right]) => `${right}${/ checked=/.test(all) ? '+' : ''}${/ disabled=/.test(all) ? '-' : ''}`)
    expect(boxes('region')).toEqual(['show+', 'group+', 'add_up-', 'join', 'never'])
    expect(boxes('net_amount')).toEqual(['show+', 'group', 'add_up+', 'join', 'never'])
    expect(boxes('bank_account')).toEqual(['show', 'group', 'add_up-', 'join', 'never+'])
    expect(page.match(/data-role-form=/g)).toHaveLength(3)
    expect(textOf(page)).not.toMatch(RAW)
  })
  test('asks of each amount whether the tax is in it, and of nothing else', () => {
    const order = shown('object', 'order')
    const fields = order.content.fields as Record<string, object>
    const choices = (page: string) => [...page.matchAll(/<select[^>]*data-column-tax="".*?<\/select>/g)].map(([all]) => all)
    const [only, ...others] = choices(form(order))
    expect([textOf(only!).trim(), others]).toEqual(['Nobody has said The tax is in it Without the tax The tax itself', []])
    const page = form({ ...order, content: { ...order.content, fields: { ...fields, net_amount: { ...fields.net_amount, tax: 'excluded' } } } } as StudioMapEntry)
    expect(choices(page)[0]).toContain('<option value="excluded" selected="">Without the tax</option>')
  })
  test('asks of each number that is no money in what it is counted: the same in every row, or what a column says in each', () => {
    const order = shown('object', 'order')
    const fields = order.content.fields as Record<string, object>
    const withFields = (more: Record<string, object>) => form({ ...order, content: { ...order.content, fields: { ...fields, uom: { type: 'string', title: 'Unit of the line' }, ...more } } } as StudioMapEntry)
    const choices = (page: string) => [...page.matchAll(/<select[^>]*data-column-unit="".*?<\/select>/g)].map(([all]) => all)
    const before = choices(form(order)).length
    const [boxes] = choices(withFields({ boxes: { type: 'integer', title: 'Boxes' } })).slice(before)
    expect(textOf(boxes!)).toContain('Nobody has said The same unit in every row Each row has its own, in')
    const byRow = withFields({ boxes: { type: 'integer', unit_field: 'uom' } })
    expect(byRow).toContain('<option value="uom" selected="">Each row has its own, in Unit of the line</option>')
    expect(byRow).not.toContain('data-column-unit-name')
    // what stands in another table stays as it is, and a weight is asked for no tax
    const weight = withFields({ weight: { type: 'string', format: 'decimal', unit_field: 'material.unit' } })
    expect(weight).toContain('<option value="material.unit" selected="">')
    const inKilos = withFields({ weight: { type: 'string', format: 'decimal', unit: 'kg' } })
    expect(inKilos).toMatch(/<input[^>]*data-column-unit-name=""[^>]*value="kg"/)
    expect(inKilos.match(/data-column-tax/g)).toHaveLength(1)
    // money is counted in its currency
    expect(choices(withFields({ paid: { type: 'string', format: 'decimal', currency: 'EUR' } }))).toHaveLength(before)
  })
  test('asks of each number whether the source keeps it in full, with an example for each answer', () => {
    const order = shown('object', 'order')
    const fields = order.content.fields as Record<string, object>
    const withFields = (more: Record<string, object>) => form({ ...order, content: { ...order.content, fields: { ...fields, ...more } } } as StudioMapEntry)
    const choices = (page: string) => [...page.matchAll(/<select[^>]*data-column-kept="".*?<\/select>/g)].map(([all]) => all)
    const before = choices(form(order)).length
    const [cents, ...others] = choices(withFields({ paid_ct: { type: 'integer', title: 'Paid' } })).slice(before)
    expect([textOf(cents!).trim(), others]).toEqual([expect.stringMatching(/^In full, as it stands there 4,711 means 47\.11 12 means 12,000 12 means 12,000,000 /), []])
    const coins = withFields({ paid: { type: 'string', format: 'decimal', currency_field: 'currency', kept_in: 'minor_units' } })
    expect(choices(coins).at(-1)).toContain('<option value="minor_units" selected="">4,711 means 47.11 euros, or 4,711 yen</option>')
    expect(textOf(view({ ...order, content: { ...order.content, fields: { ...fields, paid: { type: 'string', format: 'decimal', kept_in: 'thousands', currency: 'EUR' } } } } as StudioMapEntry))).toContain('In the source, 12 means 12,000.')
  })
  test('asks of an amount without a currency whether it is the exchange rate of its row, and shows which way round it is', () => {
    const order = shown('object', 'order')
    const fields = order.content.fields as Record<string, object>
    const withFields = (more: Record<string, object>) => ({ ...order, content: { ...order.content, fields: { ...fields, waers: { type: 'string', title: 'Currency of the order' }, ...more } } } as StudioMapEntry)
    const part = (page: string) => /<div[^>]*data-rate-of="kurs".*?(?=<div[^>]*data-rate-of=|<\/details>)/.exec(page)?.[0] ?? ''
    const kurs = { type: 'string', format: 'decimal', title: 'Rate' }
    expect(textOf(part(form(withFields({ kurs }))))).toContain('Not an exchange rate An amount times it is in the other currency An amount divided by it is in the other currency')
    expect(part(form(withFields({ kurs })))).not.toContain('data-rate-amount')
    const factor = withFields({ kurs: { ...kurs, rate: { from: 'EUR', to: 'waers' } } })
    const page = part(form(factor))
    expect(page).toContain('<option value="divided" selected="">')
    expect(page).toContain('<option value="waers" selected="">Currency of the order</option>')
    expect(page).toMatch(/<input[^>]*data-rate-code=""[^>]*value="EUR"/)
    // a rate has no tax and no unit
    expect(page).not.toMatch(/data-column-(?:tax|unit)/)
    expect(textOf(view(factor))).toContain('Exchange rate of its row: what one unit of EUR is worth in Currency of the order.')
  })
  test('the card of a table says in what each of its numbers is counted', () => {
    const order = shown('object', 'order')
    const text = textOf(view({ ...order, content: { ...order.content, fields: { ...(order.content.fields as object), uom: { type: 'string', title: 'Unit of the line' }, boxes: { type: 'integer', unit_field: 'uom' }, weight: { type: 'string', format: 'decimal', unit: 'kg' } } } } as StudioMapEntry))
    expect(text).toContain('Each row has the unit that is in Unit of the line.')
    expect(text).toContain('In kg.')
  })
  test('of a number has its formula and its known answer', () => {
    const page = form(shown('number', 'turnover'))
    expect(page).toContain('data-number-fields')
    expect(page).toContain('value="4812330.10"')
    // the columns are not read yet: the one of the formula stands there by its name, and nothing is lost
    expect(page).toMatch(/<option value="net_amount"[^>]*>net_amount</)
    expect(textOf(page)).not.toMatch(RAW)
  })
  test('of a number over a thing says that other numbers can stand in its formula', () => {
    const { object: _object, known: _known, ...content } = shown('number', 'turnover').content
    const page = (over: object) => textOf(html(<AskedForm kind="number" content={{ ...content, ...over, formula: '1000 * claims / orders' }} disabled={false} asked={SALES} calls={CALLS} onChange={() => {}} />))
    expect(page({ thing: 'order' })).toContain('Other numbers of the map can stand in it too')
    expect(page({ object: 'order' })).not.toContain('Other numbers of the map can stand in it too')
  })
  test('of an object that agents may not ask offers to let them, and of a rule nothing of this', () => {
    const plain = shown('object', 'order')
    const { questions: _questions, ...content } = plain.content
    expect(form({ ...plain, content })).toContain('data-let-ask')
    expect(html(<AskedForm kind="rule" content={{ table: 'x' }} disabled={false} asked={SALES} calls={CALLS} onChange={() => {}} />)).toBe('')
    expect([...drawnFields('object', content, true)]).toEqual([])
    expect([...drawnFields('object', plain.content, false)]).toEqual([])
    expect([...drawnFields('object', plain.content, true)]).toEqual(['questions', 'fields'])
  })
  test('while this part is off has the single values of before', () => {
    const page = html(<ChangeForm entry={shown('object', 'order')} busy={false} onSave={() => {}} onCancel={() => {}} />)
    expect(page).not.toContain('data-change-column')
    expect(page).toContain('data-change-value="fields.region.title"')
  })
})
