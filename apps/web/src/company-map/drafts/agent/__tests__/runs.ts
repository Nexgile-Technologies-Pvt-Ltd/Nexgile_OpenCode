/** Made-up drafts of the agent, one for each state in which a page can show one. */
import type { CompanyMapDraftEntry, CompanyMapDraftNumber, CompanyMapDraftQuestion, CompanyMapDraftRun } from '@nexgile/platform-client'

export const OLIVIA = { id: '019c2b0a-0000-7000-8000-0000000000a1', name: 'Olivia Owner' }
const entry = (kind: CompanyMapDraftEntry['kind'], id: string, title: string, more: Partial<CompanyMapDraftEntry> = {}): CompanyMapDraftEntry => ({ kind, id, title, state: 'draft', risk: 'high', alone: null, sources: ['database crm'], isOpen: true, ...more })
export const QUESTION: CompanyMapDraftQuestion = {
  id: '019c2b0a-0000-7000-8000-0000000000b1', asks: 'which_table', text: 'ERP has two tables of the same things, KNA1 and CUST_ALL. Which one counts?', because: '',
  reasons: [{ sign: 'named_by', tables: 3 }, { sign: 'most_keys' }], source: 'erp', options: [{ id: '1', text: 'KNA1' }, { id: '2', text: 'CUST_ALL' }], papers: [], numbers: [], rows: null, askedAt: '2027-01-01T09:01:00.000Z', answer: null, answeredBy: null, answeredAt: null,
}
/** The one of the picture in the issue: it works for six minutes, and asks. */
export const draft = (over: Partial<CompanyMapDraftRun> = {}): CompanyMapDraftRun => ({
  id: '019c2b0a-0000-7000-8000-0000000000c1', state: 'waiting', why: null, pause: null, person: OLIVIA, sources: [{ key: 'crm', name: 'CRM' }, { key: 'erp', name: 'ERP' }], areas: [], model: 'deepseek-flash', mostUsd: 10, usd: 1.84,
  at: '2027-01-01T09:00:00.000Z', endedAt: null, seconds: 360, drafts: 9, openDrafts: 9, openQuestions: 1, tokens: { in: 120_000, out: 9_000 }, asked: { sources: 210, model: 12 },
  steps: [
    { do: 'read', isDone: true, sources: 2, tables: 74, columns: 1120 }, { do: 'found', isDone: true, things: 21, several: 4 }, { do: 'tried', isDone: true, links: 61, hold: 52, dropped: 9 }, { do: 'named', isDone: false, tables: 10, of: 40 },
  ],
  questions: [QUESTION],
  groups: [
    { id: 'thing crm sales.accounts', kind: 'thing', title: 'Customer', entries: [entry('object', 'account', 'Customer account'), entry('thing', 'customer', 'Customer', { sources: ['database crm', 'database erp'] })] },
    { id: 'area Sales', kind: 'area', title: 'Sales', entries: [...'abcdefgh'].map((letter) => entry('object', `deal-${letter}`, `Deal ${letter}`, letter === 'a' ? { state: 'approved', isOpen: false } : {})) },
    { id: 'source erp', kind: 'source', title: 'ERP', entries: [entry('link', 'x-y', 'X → Y', { state: 'approved', isOpen: false })] },
  ],
  papers: [], paperCount: 0, numbers: [], leftOut: [], openPoints: [], may: { stop: true, answer: true }, ...over,
})

const CRM = 'database 019c2b0a-0000-7000-8000-0000000000e1'
/** A number that a draft found in the view `sales.v_sales_month`, with what came out of the try. */
export const number = (view: string, more: Partial<CompanyMapDraftNumber> = {}): CompanyMapDraftNumber => ({
  id: `${CRM} view sales.${view} net`, title: 'Net sales', unit: 'EUR', state: 'proposed', entry: { id: `n-${view}`, title: 'Net sales' }, formula: 'sum(net)', where: "status = 'posted'", day: 'ordered', source: 'crm',
  places: [{ kind: 'view', source: 'crm', name: `sales.${view}`, column: 'net', file: null, answer: null, times: null }],
  tried: { from: '2026-11-01', to: '2026-11-30', value: '683736.19', there: '683736.19', isSame: true, percent: 0 }, differs: null, notTried: null, why: null, ...more,
})
/** Two views that count the same in different ways, and the question about them. */
export const APART = [
  number('v_orders_month', { title: 'Orders', unit: null, state: 'asks', entry: null, formula: 'count()', where: null, tried: { from: '2026-11-01', to: '2026-11-30', value: '1040', there: '1040', isSame: true, percent: 0 } }),
  number('v_orders_all', { title: 'Orders', unit: null, state: 'asks', entry: null, formula: 'count()', where: "status <> 'draft'", tried: { from: '2026-11-01', to: '2026-11-30', value: '1000', there: '1000', isSame: true, percent: 0 }, differs: -3.8 }),
]
export const WHICH_NUMBER: CompanyMapDraftQuestion = {
  ...QUESTION, id: '019c2b0a-0000-7000-8000-0000000000b2', asks: 'which_number', text: 'Two places count "Orders" in different ways. Which one counts?', reasons: [], source: 'crm', numbers: APART.map(({ id }) => id),
  options: [{ id: '1', text: 'sales.v_orders_month.net' }, { id: '2', text: 'sales.v_orders_all.net' }, { id: 'each', text: 'Each of them: they are different numbers' }],
}

/** Numbers of a model: one out of a document, one out of a table, and two about which somebody has to say something first. */
const OF_MODEL = (id: string, more: Partial<CompanyMapDraftNumber>): CompanyMapDraftNumber => number(id, {
  id: `${CRM} model ${id} ${id}`, where: null, places: [{ kind: 'table', source: 'crm', name: `sales.${id}`, column: null, file: null, answer: null, times: null }], tried: null, ...more,
})
export const PAPER = { kind: 'paper', source: 'crm', name: 'sales-handbook.md', column: null, file: '019c2b0a-0000-7000-8000-0000000000f1', answer: null, times: null } as const
export const LOST = OF_MODEL('parcels', { title: 'Lost parcels', unit: 'parcels', formula: 'count()', where: 'days_between(sent, today()) > 30', places: [PAPER], tried: { from: null, to: null, value: '239', there: null, isSame: null, percent: null }, notTried: 'no_place' })
export const CHURN = OF_MODEL('churn', { title: 'Churn', unit: null, state: 'asks', entry: null, formula: 'count(days_between(last_order, today()) > {limit})', places: [PAPER] })
export const PIECES = OF_MODEL('pieces', { title: 'Pieces sold', unit: 'pieces', state: 'asks', entry: null, formula: 'sum(pieces)' })
export const LIMIT: CompanyMapDraftQuestion = {
  ...QUESTION, id: '019c2b0a-0000-7000-8000-0000000000b3', asks: 'limit', text: 'Nobody has written down where the limit of "Churn" is. Which one counts?', because: 'After how many days without an order is a customer lost?', reasons: [], source: 'crm', numbers: [CHURN.id], options: ['30', '60', '90'].map((text, at) => ({ id: String(at + 1), text })),
}
export const ROWS: CompanyMapDraftQuestion = {
  ...QUESTION, id: '019c2b0a-0000-7000-8000-0000000000b4', asks: 'limit', text: '"Turnover" leaves out what has "X" as "State" in "Order". Does it count in "Pieces sold"?', reasons: [], source: 'crm', numbers: [PIECES.id],
  rows: { like: 'Turnover', table: 'Order', column: 'State', values: ['X'] }, options: [{ id: 'out', text: 'No, leave it out' }, { id: 'in', text: 'Yes, it counts' }],
}
