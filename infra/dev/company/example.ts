/**
 * The made-up company of the company map (PRV-5, #2480): somebody who has connected nothing yet opens Lumina Lamps in the application, and finds, reads, decides
 * and asks there. This writes the file of it, out of the right map, the tables and the known answers of the whole company.
 *
 *   bun infra/dev/company/example.ts    writes apps/web/src/company-map/example/lumina.json again, about ten seconds
 *
 * The right map is approved as a whole. In the example some of it still waits: a program has drafted it, and the one who tries the map decides. Nothing of a row
 * is in the file, and no answer but the ones that `EXAMPLE_QUESTIONS` names.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SYSTEMS, type SystemName, tablesOf } from './install.ts'
import { answersOf, inOrder, readQuestions, readUnanswerable } from './questions.ts'
import { approvedOf, KINDS, readMatches } from './right-map.ts'
import { type Dialect, typeOf } from './tables.ts'
import { type Company, makeCompany } from './truth.ts'

export const EXAMPLE_FILE = join(import.meta.dir, '../../../apps/web/src/company-map/example/lumina.json')

type Content = Record<string, unknown> & { id: string }
/** What a person has to look at before they decide. */
interface Point { kind: 'guess' | 'question' | 'warning'; code: string; field?: string; risk: 'low' | 'middle' | 'high'; text: string; value?: unknown; reason?: string }
interface Waiting {
  state?: 'draft' | 'outdated'
  open?: Point[]
  /** Why it does not count any more. */
  outdated?: string
  /** How a program found it. */
  foundBy?: { method: 'key' | 'match' | 'description' | 'model'; share?: number }
  /** What a program found since somebody approved it, field by field. */
  found?: Record<string, unknown>
}
export interface ExampleEntry extends Waiting { kind: string; area: string; content: Content }
export interface ExampleTable { schema: string; name: string; about: string | null; columns: Array<[name: string, type: string, about: string | null]>; primaryKey: string[]; references: Array<{ columns: string[]; to: { schema: string; name: string }; toColumns: string[] }> }
export interface ExampleSource { key: string; name: string; about: string; system: string; tables: ExampleTable[] }
export interface ExampleQuestion {
  id: string
  question: string
  /** The same in German, where somebody has written it. */
  de?: string
  unit: string
  sources: string[]
  /** The entries that the answer rests on, the one that says how it is counted first: `number/turnover`. One that does not count, and there is no answer. */
  rests: string[]
  /** What is asked for: the days, and by what. */
  rows?: Array<[name: string | null, value: number]>
  /** Instead of an answer: why there is none, or what the map asks back. */
  none?: { ask: boolean; says: string }
}
export interface Example { name: string; /** The last day that its systems know. */ today: string; sources: ExampleSource[]; entries: ExampleEntry[]; questions: ExampleQuestion[] }

const CALLED: Readonly<Record<SystemName, { name: string; about: string; system: string; types: Dialect }>> = {
  crm: { name: 'CRM', about: 'Companies, the people there, contracts and calls', system: 'postgresql', types: 'postgresql' },
  erp: { name: 'ERP', about: 'Orders, invoices, products and the stock', system: 'sqlserver', types: 'sqlserver' },
  support: { name: 'Support', about: 'Clients and their letters about claims', system: 'mysql', types: 'mysql' },
  warehouse: { name: 'Warehouse', about: 'Parcels, returns and the targets of each month', system: 'snowflake', types: 'postgresql' },
  salesforce: { name: 'Salesforce', about: 'Accounts and opportunities', system: 'salesforce', types: 'postgresql' },
}
const AREAS: Readonly<Record<string, string>> = { 'role:sales-head': 'Sales', 'role:finance-head': 'Finance', 'role:support-head': 'Support', 'role:logistics-head': 'Logistics' }

const WAITING: Readonly<Record<string, Waiting>> = {
  'number/margin': {
    state: 'draft', foundBy: { method: 'model' },
    open: [{ kind: 'question', code: 'two_ways', field: 'formula', risk: 'high', text: 'The ERP has two reports of the margin, v_margin and v_margin_alt, and they do not show the same. Which one is right?', value: 'v_margin', reason: 'The glossary of finance says that v_margin_alt counts cancelled orders, and that nobody should use it any more.' }],
  },
  'word/active': {
    state: 'draft', foundBy: { method: 'model' },
    open: [{ kind: 'guess', code: 'old_paper', field: 'description', risk: 'middle', text: 'An older handbook says twelve months instead of 90 days.', value: '90 days', reason: 'The handbook with 90 days is valid from 1 October 2026. The other one is from 2023.' }],
  },
  'link/claim-product': { state: 'draft', foundBy: { method: 'match', share: 97 } },
  'link/target-region': { state: 'draft', foundBy: { method: 'match', share: 100 } },
  'object/call': { state: 'draft', foundBy: { method: 'description' } },
  'object/refund': { state: 'draft', foundBy: { method: 'key' } },
  'word/quiet': { state: 'draft', foundBy: { method: 'model' } },
  'word/contact': { state: 'draft', foundBy: { method: 'model' } },
  'word/deckungsbeitrag': { state: 'draft', foundBy: { method: 'model' } },
  'number/stars': { state: 'draft', foundBy: { method: 'model' } },
  'thing/return': { state: 'draft', foundBy: { method: 'match', share: 100 } },
  'number/shipping-cost': { state: 'outdated', outdated: 'The column COST of LOGISTICS.SHIPMENTS has another name since this morning.' },
  'object/product': { found: { description: 'All lamps, shades and bulbs that we sell or have sold, and their spare parts.', title: 'Products and spare parts' } },
}

const SOURCE = (ref: string, quote?: string, kind = 'document') => ({ kind, ref, ...(quote !== undefined && { quote }) })
const VALID = { from: '2027-01-01', until: null }
/** One entry of each kind that the right map has none of, so that all of them can be seen. */
const MORE: readonly ExampleEntry[] = [
  {
    kind: 'rule', area: 'Finance', content: {
      id: 'return-paid-back-on-time', title: 'When a return is paid back on time', description: 'The money goes back within 5 days after the parcel arrived with us.',
      input: { type: 'object', properties: { days: { type: 'integer', title: 'Days since it arrived', minimum: 0 } }, required: ['days'] },
      output: { type: 'object', properties: { on_time: { type: 'boolean', title: 'On time' }, reason: { type: 'string', title: 'Reason' } }, required: ['on_time', 'reason'] },
      table: { fits: 'one', rows: [
        { id: 'in-time', when: { days: { at_most: 5 } }, then: { on_time: true, reason: 'At most 5 days.' } },
        { id: 'too-late', when: { days: { more: 5 } }, then: { on_time: false, reason: 'More than 5 days.' } },
      ] },
      source: SOURCE('sales-handbook.md', 'Returns are paid back within 5 days after they arrived with us.'), owner: 'role:finance-head', valid: VALID,
    },
  },
  {
    kind: 'read', area: 'Support', content: {
      id: 'get-claim', title: 'Look up a claim', description: 'All letters of one claim, the first one first.', object: 'claim-letter', connection: 'support-desk', call: { method: 'GET', path: '/claims/{claim}' },
      input: { type: 'object', properties: { claim: { type: 'string', title: 'Number of the claim', minLength: 1, maxLength: 20 } }, required: ['claim'] },
      output: { type: 'object', properties: { state: { type: 'string', title: 'State' }, letters: { type: 'integer', title: 'Letters' } }, required: ['state'] },
      source: SOURCE('support-desk', undefined, 'service'), owner: 'role:support-head', valid: VALID,
    },
  },
  {
    kind: 'action', area: 'Support', state: 'draft', foundBy: { method: 'description' }, content: {
      id: 'close-claim', title: 'Close a claim', description: 'The client gets a last letter, and may give stars.', object: 'claim-letter', connection: 'support-desk', call: { method: 'POST', path: '/claims/{claim}/close' },
      input: { type: 'object', properties: { claim: { type: 'string', title: 'Number of the claim', minLength: 1, maxLength: 20 } }, required: ['claim'] },
      output: { type: 'object', properties: { state: { type: 'string' } }, required: ['state'] },
      effect: 'final', undo: null, key: ['${run.caseId}', '${input.claim}'], key_sent_as: { header: 'Idempotency-Key' }, limit: { count_of: 'actions', max: 50, per: 'day', for: 'agent' }, approval: { when: 'never', reason: 'A client who is not content writes again, and that is a new claim.' }, check: { read: 'get-claim', expect: "${output.state} == 'closed'" },
      source: SOURCE('support-desk', undefined, 'service'), owner: 'role:support-head', valid: VALID,
    },
  },
  {
    kind: 'example', area: 'Sales', content: {
      id: 'turnover-by-country', title: 'Turnover by country', description: 'The country with the most turnover comes first.', question: 'What was our turnover last year, by country?', also: ['Where did we sell the most last year?'],
      query: "SELECT country, turnover FROM order WHERE during('last year') GROUP BY country ORDER BY turnover DESC",
      source: SOURCE('The lead of sales', 'This answer was right.', 'person'), owner: 'role:sales-head', valid: VALID,
    },
  },
]

/** The questions of the example: what each rests on. Questions and answers are those of `questions.yaml` and `unanswerable.yaml`. */
export const EXAMPLE_QUESTIONS: Readonly<Record<string, readonly string[]>> = {
  'turnover-november': ['number/turnover', 'object/order', 'thing/customer'],
  'turnover-2026-by-country': ['number/turnover', 'object/order', 'thing/customer'],
  'five-largest-customers': ['number/turnover', 'thing/customer'],
  'margin-third-quarter': ['number/margin', 'object/order-line', 'object/product'],
  'active-customers': ['number/active-customers', 'word/active', 'thing/customer'],
  'orders-on-time-december': ['number/orders-on-time', 'word/on-time'],
  'claims-2026-by-region': ['number/claims', 'thing/claim', 'thing/customer'],
  'turnover-against-target-by-region': ['number/target-reached', 'number/turnover', 'number/target', 'link/target-region'],
  'shipping-cost-of-turnover-third-quarter': ['number/shipping-cost', 'number/turnover'],
  'turnover-by-person-in-charge': ['number/turnover', 'thing/customer'],
  'salaries-2026': [],
}

const exampleEntry = (kind: string, { state: _state, ...content }: Record<string, unknown> & { id: string }): ExampleEntry =>
  ({ kind, area: AREAS[String(content.owner)]!, ...WAITING[`${kind}/${content.id}`], content })
export const exampleEntries = (): ExampleEntry[] => [
  ...KINDS.flatMap((folder) => [...approvedOf(folder)].map(([id, entry]) => exampleEntry(folder.slice(0, -1), { id, ...entry }))),
  ...readMatches().map((match) => exampleEntry('match', match)),
  ...MORE,
]

/** The tables without a row. Their names, keys and columns are the same for every size of the company. */
export const exampleSources = (company: Company): ExampleSource[] => SYSTEMS.map((key) => {
  const { types, ...said } = CALLED[key]
  return {
    key, ...said,
    tables: tablesOf(key, company).map(({ schema, name, note, columns, key: primaryKey, links = [] }) => ({
      schema, name, about: note ?? null, columns: columns.map(({ name: column, kind, note: about }) => [column, typeOf(kind, types), about ?? null]), primaryKey: [...primaryKey],
      references: links.map(({ columns: from, to, toColumns }) => ({ columns: [...from], to: { schema, name: to }, toColumns: [...toColumns] })),
    })),
  }
})

export function exampleQuestions(company: Company): ExampleQuestion[] {
  const known = readQuestions()
  const none = readUnanswerable()
  const answers = answersOf(company, known.filter(({ id }) => EXAMPLE_QUESTIONS[id]))
  return Object.entries(EXAMPLE_QUESTIONS).map(([id, rests]) => {
    const one = known.find((other) => other.id === id)
    if (one) {
      const answer = answers.get(id)!
      if (!('rows' in answer)) throw new Error(`The owner gets no answer to ${id}.`)
      return { id, question: one.question, ...(one.de !== undefined && { de: one.de }), unit: one.unit, sources: [...one.sources], rests: [...rests], rows: inOrder(one, answer.rows).map(([name, value]) => [name, Number(value.toFixed(2))]) }
    }
    const no = none.find((other) => other.id === id)
    if (!no) throw new Error(`There is no question ${id}.`)
    return { id, question: no.question, unit: '', sources: [...no.sources], rests: [...rests], none: { ask: no.right === 'ask', says: no.says } }
  })
}

/** One line for each entry, table and question, so a change of one is a change of one line. */
export const textOf = ({ sources, entries, questions, ...head }: Example): string => {
  const lines = (all: readonly unknown[], deep: string): string => all.map((one) => `\n${deep}${JSON.stringify(one)}`).join(',')
  const source = ({ tables, ...one }: ExampleSource): string => `\n    ${JSON.stringify(one).slice(0, -1)},"tables":[${lines(tables, '      ')}\n    ]}`
  return `{\n${Object.entries(head).map(([name, value]) => `  ${JSON.stringify(name)}: ${JSON.stringify(value)},\n`).join('')}  "sources": [${sources.map(source).join(',')}\n  ],\n  "entries": [${lines(entries, '    ')}\n  ],\n  "questions": [${lines(questions, '    ')}\n  ]\n}\n`
}

export const exampleOf = (company: Company): Example => ({ name: 'Lumina Lamps', today: '2026-12-31', sources: exampleSources(company), entries: exampleEntries(), questions: exampleQuestions(company) })

if (import.meta.main) {
  writeFileSync(EXAMPLE_FILE, textOf(exampleOf(makeCompany({ size: 'full' }))))
  console.log(`Written: ${EXAMPLE_FILE}`)
}
