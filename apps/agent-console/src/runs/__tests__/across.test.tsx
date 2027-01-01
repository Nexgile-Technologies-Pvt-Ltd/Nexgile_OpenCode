/** The card "How the answer was made": what it makes of the events of a run, and what each person sees of it. */
import { expect, test } from 'bun:test'
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { acrossOf, stagesOf } from '../across.ts'
import { hasAcross } from '../has-across.ts'
import { AcrossSources } from '../pages/AcrossSources.tsx'
import type { RunEventView, RunNames, ValueState } from '../types.ts'
import { whyNoAnswer } from '../why-no-answer.ts'
import { finished, NAMES, started, views, wordsFor } from './made-up.ts'

type Asked = Extract<RunEvent, { type: 'database.asked' }>
type Together = Extract<RunEvent, { type: 'database.put_together'; v: 2 }>
type Counted = Extract<RunEvent, { type: 'database.put_together'; v: 3 }>

const DESK: RunNames = { ...NAMES, tools: { 'read:ask-sales': 'Ask about customers' }, agents: { desk: 'Sales desk' }, connections: { support: 'Support', erp: 'ERP' } }
const call = (requestKey = 'ask-1'): RunEvent => ({ type: 'action.asked', v: 1, requestKey, step: 'assess', tool: { kind: 'read', id: 'ask-sales' }, agentId: 'desk', forPerson: 'person-1', input: { question: 'Who owes us money and complained?' }, undoes: null })
const asks = (part: string | undefined, connection: string, more: Partial<Omit<Asked, 'v' | 'part'>> = {}): Asked => ({
  type: 'database.asked', ...(part === undefined ? { v: 1 } : { v: 2, part }), requestKey: 'ask-1', connection, system: 'postgresql', sql: `select "no" from "${connection}" as t0 where t0."city" = $1`, values: ['Ada Example'],
  tables: [connection === 'erp' ? 'invoice' : 'complaint'], links: [], numbers: [], person: 'person-1', today: '2027-01-01', limits: { rows: 1000, bytes: null }, ...more,
})
const COMPLAINTS: Together['sources'][number] = { id: 'p0', connection: 'support', title: 'Open complaint', tables: ['complaint'], rows: 1204, bytes: 40_000, readBytes: 1_100_000, times: 1, keys: null, ms: 210 }
const INVOICES: Together['sources'][number] = { id: 'p1', connection: 'erp', title: 'Open invoice', tables: ['invoice'], rows: 61, bytes: 4_000, readBytes: 4_000_000, times: 1, keys: { count: 200, from: 'p0' }, ms: 480 }
const MAP: Together['map'] = [
  { entry: 'thing/customer', title: 'Customer', from: '2026-12-12T09:41:00.000Z' }, { entry: 'object/invoice', title: 'Open invoice', from: '2026-12-30T08:00:00.000Z' }, { entry: 'number/open-amount', title: 'Open amount', from: null },
]
const together = (more: Partial<Together> = {}): Together => ({ type: 'database.put_together', v: 2, requestKey: 'ask-1', things: ['customer'], sources: [COMPLAINTS, INVOICES], rows: 23, ms: 700, together: { ms: 3, memoryBytes: 41_000_000 }, code: null, map: MAP, partners: null, ...more })
/** As it is written since rows without a partner are counted. */
const counted = (partners: Counted['partners'], more: Partial<Omit<Counted, 'v'>> = {}): Counted => ({ ...together(), ...more, v: 3, partners })
const done = (requestKey = 'ask-1'): RunEvent => ({ type: 'action.done', v: 1, requestKey, receipt: `r-${requestKey}`, output: [], allowedBy: [], saw: null })
const ALL: RunEvent[] = [started, call(), asks('p0', 'support'), asks('p1', 'erp', { partly: ['invoice'] }), together(), done(), finished]

interface Look { language?: Language; names?: RunNames; isGoing?: boolean; isPrint?: boolean }
function html(events: readonly RunEventView[], { language = 'en', names = DESK, isGoing = false, isPrint = false }: Look = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const words = wordsFor(language, events, names)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <AcrossSources area="finance" run="run-1" events={events} isGoing={isGoing} words={words} times={words.times} isPrint={isPrint} />
    </ConsoleProvider>,
  )
}
const textOf = (markup: string): string => markup.replace(/<[^>]+>/g, '|').replace(/\|[|\s]*/g, '|').replaceAll('\u00A0', ' ')
const said = (events: readonly RunEvent[], look?: Look): string => textOf(html(views(events), look))

test('a run has such a card only when several sources were asked with one question', () => {
  expect(hasAcross(views(ALL))).toBe(true)
  expect(hasAcross(views([started, call(), asks(undefined, 'erp'), done(), finished]))).toBe(false)
  expect(said([started, call(), asks(undefined, 'erp'), done(), finished])).toBe('')
  expect(hasAcross(views([started, call(), asks('p0', 'support')]))).toBe(true)
})

test('the run of the drawing: what was asked where, rows, bytes, time, whose rows, and the version of each entry', () => {
  const text = said(ALL)
  for (const part of [
    '|How the answer was made|company map of 30 Dec 2026|', 'Ask about customers · Sales desk · Assess the customer · 4 Dec 2026, 10:04 · |Show it in the record|',
    '|1|Support|Open complaint|1,204|rows|1.1 MB|210 ms|Statement|', '|2|ERP|Open invoice, only for 200 keys of Support, only the rows that Mia Member may see|61|rows|4 MB|480 ms|Statement|',
    '|3|Here|put together by “Customer”, then forgotten|23|rows|3 ms|', '|not every row counted|', '|The rows are not in the record, only how many there were.|',
    '|The 3 entries of the map that it rests on|', '|Customer|(thing): |the version that counted from 12 Dec 2026, 10:41 on|', '|Open amount|(number): |only in this package, as its release has it|',
  ]) expect(text).toContain(part)
  for (const wrong of ['before', 'at work', 'no answer', 'Ada Example']) expect(text).not.toContain(wrong)
})

test('the same in German', () => {
  const text = said(ALL, { language: 'de' })
  for (const part of [
    '|So entstand die Antwort|Unternehmenskarte vom 30. Dez. 2026|', '|1|Support|Open complaint|1.204|Zeilen|1,1 MB|210 ms|Anweisung|', 'nur die Zeilen, die Mia Member sehen darf', 'zusammengesetzt über „Customer“, danach vergessen',
    '|Die Zeilen stehen nicht im Protokoll, nur wie viele es waren.|', '|Die 3 Einträge der Karte, auf denen sie beruht|', 'die Fassung, die ab 12. Dez. 2026, 10:41 galt',
  ]) expect(text).toContain(part)
})

test('the picture says in which order the sources were asked', () => {
  const markup = html(views(ALL))
  const picture = textOf(markup.slice(markup.indexOf('data-across-picture')))
  expect(picture).toStartWith('data-across-picture="">|Support|1,204 rows|200 keys|ERP|61 rows|Here|23 rows|'.replace('data-across-picture="">', 'data-across-picture=""&gt;').replace('&gt;', '>'))
  const part = (id: string, from: string | null) => ({ ...acrossOf(views(ALL), false)[0]!.tries[0].parts[0]!, id, keys: from === null ? null : { count: 1, from } })
  expect(stagesOf([part('p0', 'p1'), part('p1', 'p2'), part('p2', null), part('p3', null)]).map((stage) => stage.map(({ id }) => id))).toEqual([['p2', 'p3'], ['p1'], ['p0']])
  // a record that makes no sense still gets a picture
  expect(stagesOf([part('p0', 'p1'), part('p1', 'p0'), part('p2', 'gone')]).flat().length).toBe(3)
})

test('the picture of sources that wait for each other stays a picture: four go from the top to the bottom, and of forty the first eight are there', () => {
  const chain = (count: number): string => {
    const sources = Array.from({ length: count }, (_, at) => ({ ...COMPLAINTS, id: `p${at}`, keys: at === 0 ? null : { count: 5, from: `p${at - 1}` } }))
    const markup = html(views([started, call(), asks('p0', 'support'), together({ sources }), done(), finished]))
    expect(markup.match(/data-source="p/g)).toHaveLength(count)
    return markup.slice(markup.lastIndexOf('<div', markup.indexOf('data-across-picture')))
  }
  const [three, four, forty] = [chain(3), chain(4), chain(40)]
  expect([three, four, forty].map((markup) => markup.slice(0, markup.indexOf('>')).includes('@container/flow'))).toEqual([true, false, false])
  expect([three, four, forty].map((markup) => markup.match(/data-box="p/g)!.length)).toEqual([3, 4, 8])
  expect(textOf(forty)).toContain('|and 32 more|Here|')
  expect(textOf(four)).not.toContain('more|')
})

test('the table has the sources in the order in which they were asked, whatever the order of the question', () => {
  const sources: Together['sources'] = [{ ...INVOICES, id: 'p0', keys: { count: 200, from: 'p1' } }, { ...COMPLAINTS, id: 'p1' }]
  const text = said([started, call(), asks('p1', 'support'), asks('p0', 'erp'), together({ sources }), done(), finished])
  expect(text).toContain('|1|Support|Open complaint|')
  expect(text).toContain('|2|ERP|Open invoice, only for 200 keys of Support|')
  expect(said([started, call(), asks('p1', 'support'), asks('p0', 'erp')], { isGoing: true })).toMatch(/\|1\|Support\|.*\|2\|ERP\|/)
})

test('whoever may not read the values sees everything but them, and why the statements are not there', () => {
  const hidden = (state: ValueState) => views(ALL).map((view) => ({ ...view, values: state, event: { ...view.event, ...(view.event.type === 'database.asked' && { sql: '', values: [] }), ...(view.event.type === 'action.asked' && { input: {} }) } }) as RunEventView)
  for (const [state, why] of [['hidden', 'Your role does not see the values.'], ['other_person', 'this rests on data that was read with the access of another person'], ['conversation', 'in the conversation of another person'], ['deleted', 'were deleted with the personal data of the case']] as const) {
    const markup = html(hidden(state))
    expect(textOf(markup)).toContain(`|The statements are not here. `)
    expect(textOf(markup)).toContain(why)
    expect(markup).not.toContain('data-source-statement')
    for (const part of ['Open complaint', '1,204', '4 MB', '480 ms', '23', 'only the rows that Mia Member may see', '12 Dec 2026', 'company map of']) expect(textOf(markup)).toContain(part)
    expect(textOf(markup)).not.toContain('Ada Example')
  }
  // and the one who may, sees them
  expect(html(views(ALL)).match(/data-source-statement/g)?.length).toBe(2)
  expect(textOf(html(hidden('too_large')))).toContain('|The statements are not here. |Show it in the record|')
})

test('a run that still goes on, and one that was stopped in the middle', () => {
  const going = ALL.slice(0, 4)
  const text = said(going, { isGoing: true })
  for (const part of ['|The sources are still at work.|', '|1|Support|complaint|', '|2|ERP|invoice, only the rows that Mia Member may see|', '|Support|at work|ERP|at work|Here|at work|']) expect(text).toContain(part)
  expect(text).not.toContain('company map of')
  expect(said(going)).toContain('|The run ended before there was an answer.|')
  // the call is over, and the run goes on with something else
  expect(said([...going, { type: 'action.unknown', v: 1, requestKey: 'ask-1', problem: { code: 'connection_lost', message: '' }, saw: null } as unknown as RunEvent], { isGoing: true })).toContain('|The run ended before there was an answer.|')
})

test('a question that was asked three times, and a part that took three', () => {
  const failed = together({ rows: null, together: null, code: 'not_reachable', sources: [{ ...COMPLAINTS }, { ...INVOICES, rows: 0, times: 1 }] })
  const again = [call(), asks('p0', 'support'), asks('p1', 'erp')]
  const text = said([started, ...again, failed, ...again, failed, ...again, asks('p1', 'erp'), asks('p1', 'erp'), together({ sources: [COMPLAINTS, { ...INVOICES, times: 3 }] }), done(), finished])
  expect(text).toContain('|It was asked 2 times before, without an answer:|4 Dec 2026, 10:04: The system could not be reached.|4 Dec 2026, 10:08: The system could not be reached.|')
  expect(text).toContain('|Open invoice, only for 200 keys of Support, asked 3 times|61|')
  expect(text.match(/How the answer was made/g)).toHaveLength(1)
})

test('no answer: why, also when no source was asked, and when a source had nothing to be asked for', () => {
  expect(said([started, call(), asks('p0', 'support'), together({ rows: null, together: null, code: 'too_expensive' })])).toContain('|There is no answer: ')
  const refused = said([started, call(), together({ sources: [], rows: null, together: null, code: 'bad_query' }), finished])
  expect(refused).toContain('|There is no answer, and no source was asked: ')
  for (const wrong of ['|Source|', 'The rows are not in the record', 'Statement']) expect(refused).not.toContain(wrong)
  expect(refused).toContain('|The 3 entries of the map that it rests on|')
  expect(said([started, call(), asks('p0', 'support'), together({ sources: [{ ...COMPLAINTS, rows: 0 }, { ...INVOICES, rows: 0, times: 0, keys: { count: 0, from: 'p0' } }], rows: 0 })])).toContain('|ERP|Open invoice: not asked, because Support gave nothing that belongs to it|')
})

test('what found no partner: how many of how many, what became of them, and when nobody can say it', () => {
  const [of, partner] = [{ connection: 'erp', object: 'invoice', title: 'Open invoice' }, { connection: 'support', object: 'complaint', title: 'Customer' }]
  const found = { kind: 'lost', of, partner, link: 'owes', rows: 2640, without: 61, keys: 61, share: 2.31, level: 'beside', why: null } as const
  const told = (partners: Counted['partners'], look?: Look) => said([started, call(), asks('p0', 'support'), counted(partners), done()], look)
  expect(told([found])).toContain('|stands beside the number|61 of 2,640 rows of “Open invoice” have no partner in “Customer” (2.3%), and are not in the answer.|')
  expect(told([{ ...found, kind: 'empty', without: 1, share: 0.04, level: 'below' }])).toContain('|1 of 2,640 rows of “Open invoice” has no partner in “Customer” (&lt; 0.1%), and what it would say is empty.|')
  expect(told([{ ...found, without: 900, share: 34.1, level: 'no_number' }])).toContain('|too many for a number|900 of 2,640')
  expect(told([{ ...found, without: 2_639, share: 99.96, level: 'no_number' }])).toContain('(&gt; 99%)')
  expect(told([{ ...found, without: 2_640, share: 100, level: 'no_number' }])).toContain('(100%)')
  // several of them ask for the same one
  expect(told([{ ...found, keys: 3 }])).toContain('are not in the answer. They ask for 3 that are not there.|')
  expect(told([{ ...found, keys: 1 }])).toContain('They ask for 1 that is not there.|')
  for (const keys of [0, 61, null]) expect(told([{ ...found, keys }])).not.toContain('They ask for')
  for (const [why, text] of [
    ['rights', 'Nobody can say how many rows of “Open invoice” have no partner in “Customer”: not every row of it may be seen.'], ['too_large', 'Nobody counted how many rows of “Open invoice” have no partner in “Customer”: too much would have been read for that alone.'],
    ['failed', 'a source did not answer in time.'], ['not_possible', 'a row counts here only together with others.'],
  ] as const) expect(told([{ ...found, rows: null, without: null, keys: null, share: null, level: 'not_counted', why }])).toContain(`${text}|`)
  const none = { ...found, without: 0, share: 0, level: 'none' } as const
  expect(told([none, none])).toContain('|everything found its partner|')
  for (const partners of [[none, found], []]) expect(told(partners)).not.toContain('everything found its partner')
  // a run that nobody counted says nothing of it, and does not say that all is well
  expect(said(ALL)).not.toContain('partner')
  expect(told([found], { language: 'de' })).toContain('|steht neben der Zahl|61 von 2.640 Zeilen von „Open invoice“ haben keinen Partner in „Customer“ (2,3 %) und stehen nicht in der Antwort.|')
})

test('a source that was asked only to count them stands last and says so, and is not in the picture', () => {
  const extra = { ...COMPLAINTS, id: 'x2', title: 'Customer', rows: 512 }
  const markup = html(views([started, call(), asks('p0', 'support'), asks('x2', 'support'), asks('p1', 'erp'), counted([], { sources: [COMPLAINTS, extra, INVOICES] }), done(), finished]))
  const text = textOf(markup)
  expect(text).toContain('|3|Support|Customer, only to count the rows without a partner|512|')
  expect(text).toContain('|2|ERP|')
  expect(textOf(markup.slice(markup.indexOf('data-across-picture')))).not.toContain('512')
  // while they work, nobody takes it for a second look at the same rows
  expect(said([started, call(), asks('p0', 'support'), asks('x2', 'support')], { isGoing: true })).toContain('|2|Support|complaint, only to count the rows without a partner|')
})

test('a list that was read for a match stands behind the sources of the answer, with the match among the entries of the map', () => {
  const list = (id: string, connection: string, title: string, rows: number) => ({ ...COMPLAINTS, id, connection, title, rows })
  const map = [{ entry: 'match/client-account', title: 'Clients and accounts', from: null }]
  const markup = html(views([started, call(), asks('p0', 'support'), asks('m2', 'support'), asks('m3', 'erp'), asks('p1', 'erp'), counted([], { map, sources: [COMPLAINTS, INVOICES, list('m2', 'support', 'Clients', 9_841), list('m3', 'erp', 'Accounts', 9_642)] }), done(), finished]))
  const text = textOf(markup)
  expect(text).toContain('|3|Support|Clients, read as a whole only to compare it with another list|9,841|')
  expect(text).toContain('|4|ERP|Accounts, read as a whole only to compare it with another list|9,642|')
  expect(text).toContain('put together by “Clients and accounts”')
  expect(text).toContain('match')
  expect(textOf(markup.slice(markup.indexOf('data-across-picture')))).not.toMatch(/9,841|9,642/)
})

test('no number because too many found no partner: the sources, how many, and why', () => {
  const [of, partner] = [{ connection: 'erp', object: 'invoice', title: 'Open invoice' }, { connection: 'support', object: 'complaint', title: 'Customer' }]
  const text = said([started, call(), asks('p0', 'support'), counted([{ kind: 'lost', of, partner, link: null, rows: 100, without: 40, keys: 40, share: 40, level: 'no_number', why: null }], { rows: null, together: null, code: 'no_partner' })])
  for (const part of ['|There is no answer: Too many rows found no partner in another source, so a number would be wrong.|', '|too many for a number|40 of 100 rows of', '|Support|1,204 rows|']) expect(text).toContain(part)
})

test('a run of an older Runtime, and a connection that the package does not have any more', () => {
  const { map: _map, partners: _partners, ...known } = together()
  const old: RunEvent = { ...known, v: 1 }
  const text = said([started, call(), asks('p0', 'support'), asks('p1', 'erp'), old, done(), finished], { names: { ...NAMES } })
  for (const part of ['|How the answer was made|ask-sales · desk · Assess the customer', '|1|support|Open complaint|', '|put together, then forgotten|', '|The record does not say on which entries of the map it rests: it was written by an older Runtime.|']) expect(text).toContain(part)
})

test('several questions of one run: the first three, and all of them on paper', () => {
  const many = Array.from({ length: 5 }, (_, at): RunEvent[] => [call(`ask-${at}`), { ...asks('p0', 'support'), requestKey: `ask-${at}` }, { ...together(), requestKey: `ask-${at}` }, done(`ask-${at}`)]).flat()
  const text = said([started, ...many, finished])
  expect(text).toContain('|How 5 answers over several sources were made|Ask about customers|')
  expect(text).toContain('|Show all 5|')
  expect(html(views(many)).match(/data-across="/g)).toHaveLength(3)
  const paper = html(views(many), { isPrint: true })
  expect(paper.match(/data-across="/g)).toHaveLength(5)
  expect(paper.match(/<details open/g)).toHaveLength(5)
})

test('names are shown as somebody typed them, and nothing of them becomes a part of the page', () => {
  const name = `<b>${'Ü'.repeat(190)}</b>🧾\u202Eevil`
  const markup = html(views([started, call(), asks('p0', 'support'), together({ sources: [{ ...COMPLAINTS, title: name }], map: [{ entry: 'thing/customer', title: name, from: null }] })]), { names: { ...DESK, connections: { support: name } } })
  expect(markup).not.toContain('<b>')
  expect(markup).not.toContain('\u202E')
  expect(markup).toContain('&lt;b&gt;ÜÜÜ')
})

test('each reason for which there is no answer is said in both languages, and a code that nobody knows stands there as it is', () => {
  for (const language of ['en', 'de'] as const) {
    const words = wordsFor(language, views([started]), DESK)
    for (const code of ['bad_query', 'canceled', 'no_room', 'several_sources', 'too_expensive', 'not_reachable', 'timeout']) expect([code, whyNoAnswer(words, code)]).toEqual([code, expect.stringMatching(/^\p{Lu}[^{}_]+\.$/u)])
    expect(whyNoAnswer(words, 'some_new_code')).toBe('(some_new_code)')
    expect(whyNoAnswer(words, 'constructor')).toBe('(constructor)')
  }
})
