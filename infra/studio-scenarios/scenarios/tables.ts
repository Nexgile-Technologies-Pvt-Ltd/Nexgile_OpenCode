/** Decision tables, expressions over lists and DMN files: each one is saved in Studio and decided by the connected Runtime, not by a function here. */
import { parse, stringify as asYaml } from 'yaml'
import { readDmn, writeDmn } from '../../../packages/agent-spec/src/dmn/index.ts'
import type { Rule } from '../../../packages/agent-spec/src/schema/index.ts'
import { readDraft, sidesOf } from '../../../packages/agent-spec/src/tables/index.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import type { TextFile } from '../studio.ts'
import { ending, outputOf, tryIt, type Seen } from '../tries.ts'

const AREA = 'try-out'
/** A package has no names for parts of a file (`&a1`), so what stands in two places is written twice. */
const stringify = (value: unknown): string => asYaml(value, { aliasDuplicateObjects: false })
type Fields = Record<string, unknown>
interface Asked { input: Fields; output: Fields; required?: string[]; optional?: string[]; body: Fields }

/** A workflow that asks one rule and answers with what the rule said. */
export function askedBy({ input, output, required = Object.keys(input), optional = [], body }: Asked): TextFile[] {
  const rule = { id: 'the-rule', title: 'The rule', input: { type: 'object', properties: input, required }, output: { type: 'object', properties: output, required: Object.keys(output).filter((name) => !optional.includes(name)) }, ...body, state: 'approved', source: { kind: 'person', ref: 'finance-lead' }, owner: 'role:finance-lead', valid: { from: '2020-01-01', until: null } }
  const workflow = {
    id: 'ask', title: 'Ask the rule', time_zone: 'Europe/Berlin', case: { key: '${input.caseId}', keep: '1d' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: { caseId: { type: 'string' }, ...input }, required: ['caseId', ...required] },
    steps: [{ id: 'decide', title: 'Decide', kind: 'rule', rule: 'the-rule', with: Object.fromEntries(Object.keys(input).map((name) => [name, `\${input.${name}}`])) }],
    output: Object.fromEntries(Object.keys(output).map((name) => [name, `\${steps.decide.output.${name}}`])), deadline: '1h',
  }
  return [
    { path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: rule-scenario\nversion: "0.1.0"\ntitle: A rule\ndescription: One workflow that asks one rule.\nowner: role:finance-lead\n' },
    { path: 'ontology/rules/the-rule.yaml', content: stringify(rule) },
    { path: 'workflows/ask.yaml', content: stringify(workflow) },
  ]
}
const decide = (files: TextFile[], input: Fields): Promise<Seen> => tryIt(files, { area: AREA, start: { kind: 'workflow', id: 'ask' }, input: { caseId: crypto.randomUUID(), ...input } })

/** What a case has to end with: these values, or a stop whose reason has these words. */
type Wanted = Fields | RegExp
async function cases(files: TextFile[], all: Array<[input: Fields, wanted: Wanted]>): Promise<string> {
  const seen = await Promise.all(all.map(async ([input, wanted]) => {
    const one = await decide(files, input)
    if (wanted instanceof RegExp) {
      must(one.result?.state !== 'done', `${short(JSON.stringify(input), 120)} was decided: ${ending(one)}`)
      must(wanted.test(ending(one)), `${short(JSON.stringify(input), 120)} stopped for another reason: ${ending(one)}`)
      return `${short(JSON.stringify(input), 60)}: stopped`
    }
    must(one.result?.state === 'done', `${short(JSON.stringify(input), 120)}: ${ending(one)}`)
    same(outputOf(one), wanted, short(JSON.stringify(input), 120))
    return `${short(JSON.stringify(input), 60)}: ${short(JSON.stringify(wanted), 60)}`
  }))
  return short(seen.join(' | '), 700)
}
const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>, issue?: number): Scenario => ({ id, area: 'tables', kind, priority, title, steps: `Save a workflow that asks one rule, and try it on the connected Runtime. ${steps}`, expected, ...(issue && { issue }), run })

const euro = { type: 'string', format: 'decimal', currency: 'EUR' }
const text = { type: 'string' }, whole = { type: 'integer' }, day = { type: 'string', format: 'date' }, moment = { type: 'string', format: 'date-time' }
const table = (fits: 'one' | 'first', ...rows: Array<[when: Fields, then: Fields]>) => ({ table: { fits, rows: rows.map(([when, then], at) => ({ id: `row-${at + 1}`, when, then })) } })
const told = (name: string) => ({ who: name })
const WHO = { who: text }

const decided: Scenario[] = [
  row('TAB-101', 'Boundary', 'P0', 'An amount exactly at the edge of a row', 'Rows: at most 5000.00, more than 5000.00. Cases: 4999.99, 5000.00, 5000.01, 0.00, -0.01.', 'Each amount is decided by exactly one row, and 5000.00 belongs to the first.', () =>
    cases(askedBy({ input: { amount: euro }, output: WHO, body: table('one', [{ amount: { at_most: '5000.00' } }, told('team')], [{ amount: { more: '5000.00' } }, told('finance')]) }),
      [['4999.99', 'team'], ['5000.00', 'team'], ['5000.01', 'finance'], ['0.00', 'team'], ['-0.01', 'team']].map(([amount, who]) => [{ amount }, told(who!)]))),
  row('TAB-102', 'Boundary', 'P0', 'Amounts that a floating-point number cannot hold', 'The edge is 90071992547409.93. Cases: one cent below, the edge, one cent above.', 'All three are decided exactly. No cent is lost.', () =>
    cases(askedBy({ input: { amount: euro }, output: WHO, body: table('one', [{ amount: { less: '90071992547409.93' } }, told('below')], [{ amount: '90071992547409.93' }, told('edge')], [{ amount: { more: '90071992547409.93' } }, told('above')]) }),
      [['90071992547409.92', 'below'], ['90071992547409.93', 'edge'], ['90071992547409.94', 'above']].map(([amount, who]) => [{ amount }, told(who!)]))),
  row('TAB-103', 'Boundary', 'P1', 'A moment is compared with its parts of a second and its time zone', 'The edge is 2027-06-01T12:30:00.5Z. Cases: 12:30:00.4Z, 12:30:00.5Z, and 14:30:00.6+02:00.', 'The parts of a second and the time zone count.', () =>
    cases(askedBy({ input: { at: moment }, output: WHO, body: table('one', [{ at: { less: '2027-06-01T12:30:00.5Z' } }, told('before')], [{ at: { at_least: '2027-06-01T12:30:00.5Z' } }, told('after')]) }),
      [['2027-06-01T12:30:00.4Z', 'before'], ['2027-06-01T12:30:00.5Z', 'after'], ['2027-06-01T14:30:00.6+02:00', 'after']].map(([at, who]) => [{ at }, told(who!)])), 1781),
  row('TAB-104', 'Boundary', 'P1', 'The last day of February in a leap year', 'Rows: until 2028-02-28, from 2028-02-29. Cases: both days, 1 March, and 2027-02-29, which is no day.', 'Each day has its row. The day that does not exist is refused before the rule is asked.', async () => {
    const files = askedBy({ input: { on: day }, output: WHO, body: table('one', [{ on: { at_most: '2028-02-28' } }, told('before')], [{ on: { at_least: '2028-02-29' } }, told('after')]) })
    const seen = await cases(files, [[{ on: '2028-02-28' }, told('before')], [{ on: '2028-02-29' }, told('after')], [{ on: '2028-03-01' }, told('after')]])
    const wrong = await decide(files, { on: '2027-02-29' }).then(ending, (error: Error) => error.message)
    must(!/"state":"done"/.test(wrong), `a day that does not exist was decided: ${wrong}`)
    return `${seen} | 2027-02-29: ${short(wrong, 160)}`
  }),
  row('TAB-105', 'Function', 'P0', 'The first row that fits decides, although a later one fits too', 'Rows in this order: country DE, amount above 100, everything. Cases that fit one, two and three rows.', 'The order of the rows decides.', () =>
    cases(askedBy({ input: { country: text, amount: euro }, output: WHO, body: table('first', [{ country: 'DE' }, told('de')], [{ amount: { more: '100' } }, told('large')], [{}, told('rest')]) }),
      [[{ country: 'DE', amount: '500' }, told('de')], [{ country: 'FR', amount: '500' }, told('large')], [{ country: 'FR', amount: '100' }, told('rest')]])),
  row('TAB-106', 'Negative', 'P0', 'No row fits', 'Rows for DE and AT only. Case: CH.', 'The run stops and says that no row fits. It does not go on with an empty answer.', () =>
    cases(askedBy({ input: { country: text }, output: WHO, body: table('one', [{ country: 'DE' }, told('a')], [{ country: 'AT' }, told('b')]) }), [[{ country: 'AT' }, told('b')], [{ country: 'CH' }, /row|fits/i]])),
  row('TAB-107', 'Negative', 'P0', 'Two rows fit although exactly one may', 'Rows: at least 100, at most 100. Case: 100.', 'The run stops. Neither row is taken by chance.', () =>
    cases(askedBy({ input: { amount: euro }, output: WHO, body: table('one', [{ amount: { at_least: '100' } }, told('a')], [{ amount: { at_most: '100' } }, told('b')]) }), [[{ amount: '101' }, told('a')], [{ amount: '100' }, /row|fits|damaged|check/i]])),
  row('TAB-108', 'Data integrity', 'P1', 'Texts that look the same and are not', 'Row for "Straße". Cases: "Straße", "STRASSE", "straße", "Straße " with a blank.', 'Only the text itself fits. Capital letters and blanks count.', () =>
    cases(askedBy({ input: { word: text }, output: WHO, body: table('first', [{ word: 'Straße' }, told('same')], [{}, told('other')]) }), [['Straße', 'same'], ['STRASSE', 'other'], ['straße', 'other'], ['Straße ', 'other']].map(([word, who]) => [{ word }, told(who!)]))),
  row('TAB-109', 'Boundary', 'P2', 'A table with 500 rows', 'One row for each number from 1 to 500. Cases: 1, 250, 500, and 501, which has no row.', 'The right row decides, and 501 stops the run.', () =>
    cases(askedBy({ input: { number: whole }, output: WHO, body: table('one', ...Array.from({ length: 500 }, (_, at): [Fields, Fields] => [{ number: at + 1 }, told(`n${at + 1}`)])) }), [[{ number: 1 }, told('n1')], [{ number: 250 }, told('n250')], [{ number: 500 }, told('n500')], [{ number: 501 }, /row|fits/i]])),
  row('TAB-110', 'Security', 'P1', 'A value that looks like an expression', 'Case: the text ${input.secret} and the text " or true.', 'The text is a text. Nothing in it is calculated.', () =>
    cases(askedBy({ input: { word: text }, output: { who: text, echo: text }, body: { table: { fits: 'first', rows: [{ id: 'a', when: { word: 'yes' }, then: { who: 'yes', echo: '${input.word}' } }, { id: 'b', when: {}, then: { who: 'other', echo: '${input.word}' } }] } } }),
      ['${input.secret}', '" or true', "' == '"].map((word) => [{ word }, { who: 'other', echo: word }]))),
]

const line = { type: 'object', properties: { invoiceId: text, customerId: text, amount: euro }, required: ['invoiceId', 'customerId', 'amount'] }
const lines = { type: 'array', maxItems: 1000, items: line }
const one = (invoiceId: string, customerId: string, amount: string) => ({ invoiceId, customerId, amount })
const LINES = [one('F-1', 'C-7', '120.10'), one('F-2', 'C-9', '80.00'), one('F-3', 'C-7', '300.20'), one('F-4', 'C-9', '300.20')]
const overLists = (output: Fields, expressions: Record<string, string>) => askedBy({ input: { lines }, output, body: { expressions } })

const lists: Scenario[] = [
  row('TAB-201', 'Function', 'P0', 'Filter a list and add it up', 'sum(where(lines, "customerId", "==", "C-7"), "amount") for four lines, for an empty list, and for lines of others.', '420.30 exactly, and 0 for the two others.', () =>
    cases(overLists({ total: euro }, { total: 'sum(where(${input.lines}, "customerId", "==", "C-7"), "amount")' }), [[{ lines: LINES }, { total: '420.30' }], [{ lines: [one('F-2', 'C-9', '80.00')] }, { total: '0' }]]), 1769),
  row('TAB-202', 'Function', 'P0', 'Sort a list and take the first ones', 'The two largest lines. F-3 and F-4 have the same amount.', 'F-3 and then F-4: those that are equal keep their order.', () =>
    cases(overLists({ ids: text }, { ids: 'join(pick(first(sort(${input.lines}, "amount", "down"), 2), "invoiceId"), ", ")' }), [[{ lines: LINES }, { ids: 'F-3, F-4' }], [{ lines: LINES.slice(0, 1) }, { ids: 'F-1' }], [{ lines: [] }, { ids: '' }]]), 1769),
  row('TAB-203', 'Function', 'P1', 'Each customer once', 'unique(lines, "customerId") of four lines of two customers.', 'C-7, C-9.', () =>
    cases(overLists({ ids: text }, { ids: 'join(pick(unique(${input.lines}, "customerId"), "customerId"), ", ")' }), [[{ lines: LINES }, { ids: 'C-7, C-9' }]]), 1769),
  row('TAB-204', 'Performance', 'P1', 'A list with 1,000 items', 'Filter, sort and add up 1,000 lines of 0.01 each.', 'The sum is 10.00 exactly, within the time of a normal try.', () =>
    cases(overLists({ total: euro }, { total: 'sum(sort(where(${input.lines}, "amount", ">", 0), "amount", "down"), "amount")' }), [[{ lines: Array.from({ length: 1000 }, (_, at) => one(`F-${at}`, 'C-1', '0.01')) }, { total: '10.00' }]]), 1769),
]

/** The rule of a package, as a DMN file and back, in the place of the first. */
function throughDmn(files: TextFile[]): TextFile[] {
  const path = 'ontology/rules/the-rule.yaml'
  const rule = parse(files.find((file) => file.path === path)!.content) as Rule
  const { text } = writeDmn(rule)
  const read = readDmn(text)
  must(read.ok && read.tables.length === 1 && read.left.length === 0, `the file does not come back: ${short(JSON.stringify(read))}`)
  const { draft, notes } = read.tables[0]!
  must(notes.length === 0, `something was not understood: ${short(JSON.stringify(notes))}`)
  const empty: Rule = { ...rule, input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} }, table: { fits: 'one', rows: [] } }
  const { table, mistakes } = readDraft(empty, draft)
  must(table, `the table has mistakes: ${short(JSON.stringify(mistakes))}`)
  return files.map((file) => (file.path === path ? { path, content: stringify({ ...rule, ...sidesOf(empty, draft), table }) } : file))
}
const APPROVAL = askedBy({
  input: { amount: euro, country: { type: 'string', enum: ['DE', 'AT', 'FR'] }, new_customer: { type: 'boolean' } }, output: { who: text, days: whole },
  body: { table: { fits: 'first', rows: [
    { id: 'small', when: { amount: { less: '1000.00' }, new_customer: false }, then: { who: 'team', days: 1 } },
    { id: 'middle', when: { amount: { at_least: '1000.00', less: '5000.00' }, country: ['DE', 'AT'] }, then: { who: 'finance', days: 3 } },
  ], otherwise: { who: 'board', days: 10 } } },
})
const APPROVED: Array<[Fields, Wanted]> = [
  [{ amount: '999.99', country: 'FR', new_customer: false }, { who: 'team', days: 1 }], [{ amount: '999.99', country: 'DE', new_customer: true }, { who: 'board', days: 10 }],
  [{ amount: '1000.00', country: 'AT', new_customer: true }, { who: 'finance', days: 3 }], [{ amount: '4999.99', country: 'FR', new_customer: false }, { who: 'board', days: 10 }], [{ amount: '5000.00', country: 'DE', new_customer: false }, { who: 'board', days: 10 }],
]
const dmn: Scenario[] = [
  row('TAB-301', 'Compatibility', 'P0', 'A table that went into a DMN file and back decides the same', 'Write the table as DMN, read the file, save what came back, and ask it five cases at the edges of its rows.', 'All five decisions are those of the first table.', async () => {
    await cases(APPROVAL, APPROVED)
    return cases(throughDmn(APPROVAL), APPROVED)
  }, 1768),
]

export default [...decided, ...lists, ...dmn]
