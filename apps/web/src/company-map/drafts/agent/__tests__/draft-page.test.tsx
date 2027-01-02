/** The drafts of the agent without a browser (DRF-1): what each state of one shows, in which words, and to whom. In the browser: apps/web/e2e/company-map-drafts.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MAP_DRAFT_NOT_TRIED, MAP_DRAFT_NUMBER_WHYS, MAP_DRAFT_PAPER_STATES, MAP_DRAFT_WHYS, type CompanyMapDraftPaper, type CompanyMapDraftRun } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { formatDateTime } from '../../../../format'
import type { CurrentOrg } from '../../../../shell/OrgRoute'
import { MapWords } from '../../../../studio/ontology/map-text'
import { HeadPlace } from '../../../in-head'
import { COMPANY_WORDS } from '../../../words'
import { LeftOver } from '../LeftOver'
import { daysWords, reasonWords, triedWords } from '../number-words'
import { draftProblem } from '../problem'
import { paperWords, progressOf, stateWords, stepLines, timeWords, titleWords, whyWords } from '../run-words'
import { RunView } from '../RunView'
import { firstSources, readDollars, StartForm, type StartFormProps } from '../StartForm'
import type { RunState } from '../use-runs'
import { APART, CHURN, draft, LIMIT, LOST, number, PAPER, PIECES, QUESTION, ROWS, WHICH_NUMBER } from './runs'

setupI18n()
const t = i18n.t.bind(i18n)
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}><HeadPlace.Provider value={null}>{node}</HeadPlace.Provider></MapWords.Provider></I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
/** A key instead of its words, or a value that is none. */
const RAW = /(?:companyMap|studio)\.[a-z]+\.?[a-zA-Z]*|\{\{|\}\}|undefined|\[object|NaN/
const ORG: CurrentOrg = { orgId: '019c2b0a-0000-7000-8000-0000000000d1', slug: 'acme', name: 'Acme', role: 'owner', personal: false }
const step = { busy: false, error: null, run: () => {}, clear: () => {} }
const page = (run: CompanyMapDraftRun, { org = ORG, refused = null }: { org?: CurrentOrg; refused?: unknown } = {}) =>
  html(<RunView run={run} org={org} isFirst={false} state={{ stop: { ...step, press: () => {} }, answer: { ...step, error: refused, press: () => {}, of: refused === null ? null : QUESTION.id } } as unknown as RunState} />)
const linesOf = (run: CompanyMapDraftRun) => stepLines(t, run).map(({ is, text }) => `${is}: ${text}`)

describe('one draft of the agent', () => {
  test('says what it does, step by step in words, what it cost, and what it found', () => {
    const text = textOf(page(draft()))
    for (const said of [
      'The agent drafts: CRM and ERP', 'works, 6 min', '1.84 of at most 10 US dollars', 'Nothing counts yet. What the agent writes waits for a person. It can only read, and it never approves.', '9 of 9 to decide',
      'Customer, in several sources Decide on 2 entries', 'Customer account Object · CRM', 'Customer Thing · CRM and ERP', 'Sales Decide on 7 entries', 'Show 2 more', 'More from ERP All decided',
    ]) expect(text).toContain(said)
    expect(linesOf(draft())).toEqual([
      'done: Read 2 sources: 74 tables, 1,120 columns, no row kept', 'done: Found 21 things, 4 of them in both sources', 'done: Tried 61 links against the data: 52 hold, 9 dropped', 'now: Gives names and meanings: 10 of 40 tables', 'later: Looks for numbers that the company counts today', 'later: Writes down what it could not find out',
    ])
    expect(progressOf(draft({ openQuestions: 0 }))).toBe(54)
    // somebody has to answer: as long as it waits for that, it is not at its end
    const all = [...draft().steps.map((step) => ({ ...step, isDone: true })), { do: 'rest' as const, isDone: true, points: 0 }]
    expect([progressOf(draft()), progressOf(draft({ state: 'asking', steps: all, model: null })), progressOf(draft({ state: 'done' }))]).toEqual([46, 67, 100])
    // tables of which each person sees their own rows
    expect(linesOf(draft({ steps: [{ do: 'read', isDone: true, sources: 2, tables: 74, columns: 1120, partly: 1 }] }))[0]).toBe('done: Read 2 sources: 74 tables, 1,120 columns, no row kept. Of 1 table it saw only the rows that Olivia Owner may see')
    // and what it could not compare, which nobody may take for "nothing in common" (#2507)
    const found = { do: 'found' as const, isDone: true, things: 21, several: 4 }
    expect(linesOf(draft({ steps: [{ ...found, unheard: 2 }] })).find((line) => line.startsWith('done'))).toBe('done: Found 21 things, 4 of them in both sources. A source did not answer in time about 2 tables. What the sources have in common there can be missing; let the agent draft once more')
    expect(linesOf(draft({ steps: [{ ...found, several: 0, unheard: 1 }] })).find((line) => line.startsWith('done'))).toContain('Found 21 things. A source did not answer in time about 1 table.')
    expect(RAW.exec(text)?.[0] ?? null).toBeNull()
  })
  test('asks which of two tables counts, with why, and lets nobody answer who may not', () => {
    const asks = page(draft())
    expect(textOf(asks)).toContain('ERP has two tables of the same things, KNA1 and CUST_ALL. Which one counts? KNA1 looks better: 3 tables lead to it and it has more of them. KNA1 CUST_ALL I do not know It goes on with the rest until you answer.')
    expect([...asks.matchAll(/data-answer="([^"]+)"/g)].map(([, answer]) => answer)).toEqual(['1', '2', 'unknown'])
    const reads = page(draft({ may: { stop: false, answer: false } }))
    expect([reads.includes('data-answer='), textOf(reads).includes('Whoever may write in the map and ask these sources can answer.')]).toEqual([false, true])
  })
  test('an answer is kept with who gave it, and its question asks nobody any more', () => {
    const answered = { ...QUESTION, answer: '1', answeredBy: draft().person, answeredAt: '2027-01-01T09:05:00.000Z' }
    const text = textOf(page(draft({ questions: [answered], openQuestions: 0 })))
    expect(text).toContain('It asked ERP has two tables of the same things, KNA1 and CUST_ALL. Which one counts? Olivia Owner: KNA1')
    expect(textOf(page(draft({ questions: [{ ...answered, answer: 'unknown', answeredBy: null }], openQuestions: 0 })))).toContain('Somebody: I do not know')
  })
  test('somebody who may not approve looks at the entries and is offered no decision', () => {
    const text = textOf(page(draft(), { org: { ...ORG, role: 'editor' } }))
    expect(text).toContain('Look at 2 entries')
    expect(text).not.toContain('Decide on')
  })
  test('each group leads to its own entries in the list, the next one open', () => {
    expect(page(draft())).toContain(`href="/o/acme/map/entries?state=open&amp;draft=${draft().id}&amp;group=thing+crm+sales.accounts&amp;entry=object%2Faccount"`)
  })
  test('every way in which it waits or ends has its words, and no step that it never came to', () => {
    const states = (['waiting', 'asking', 'done', 'failed', 'stopped'] as const).map((state) => stateWords(t, draft({ state })).text)
    expect(states).toEqual(['works, 6 min', 'waits for your answer, 6 min', 'finished in 6 min', 'ended early, 6 min', 'stopped after 6 min'])
    for (const why of MAP_DRAFT_WHYS) {
      const said = whyWords(t, draft({ state: 'failed', why }))
      expect([why, said !== null && said.length > 20, RAW.exec(said ?? '')?.[0] ?? null]).toEqual([why, true, null])
    }
    const pause = (why: 'source' | 'day') => page(draft({ pause: { why, source: 'erp', next: '2027-01-01T10:00:00.000Z' } }))
    expect(textOf(pause('source'))).toContain('waits for a source')
    expect(textOf(pause('source'))).toMatch(/ERP gives no answer\. The agent tries again by itself at .+2027/)
    expect(pause('source')).not.toContain('animate-spin')
    // at ten it looks whether somebody raised the limit, and the day of the source ends at midnight UTC
    expect(textOf(pause('day'))).toContain(`ERP has answered as much as it may in one day. The next day begins at ${formatDateTime('2027-01-02T00:00:00.000Z')}, and the agent goes on then. If somebody raises the limit before, it goes on within an hour.`)
    const midnight = whyWords(t, draft({ pause: { why: 'day', source: 'erp', next: '2027-01-02T00:00:00.000Z' } }))
    expect(midnight).toContain(formatDateTime('2027-01-02T00:00:00.000Z'))
    // the agent ended before its first question: it says so, and nothing that it did not do
    const early = draft({ state: 'done', why: 'money', seconds: 0, usd: 0, mostUsd: 0.02, sources: [], groups: [], drafts: 0, openDrafts: 0, questions: [], paperCount: 1, papers: [{ file: '019c2b0a-0000-7000-8000-0000000000f1', name: 'sales-handbook.md', state: 'later', from: null, dated: null, used: 0, dropped: 0, newer: 0, quotes: [] }], steps: [{ do: 'papers', isDone: true, papers: 0, of: 1, sentences: 0, dropped: 0 }, { do: 'rest', isDone: true, points: 0 }] })
    expect([stateWords(t, early), linesOf(early)]).toEqual([{ text: 'ended early, 0 sec', tone: 'warn' }, ['not: Read none of the documents']])
    const earlyPage = textOf(page(early))
    for (const words of ['The agent has not read 1 document', 'The agent has not read these documents', 'It wrote nothing.', 'The next question to the model could have cost more than its limit leaves, so the agent ended before.']) expect(earlyPage).toContain(words)
    for (const words of ['finished', 'The agent read', 'It read', 'Read 0', 'Nothing stayed open', 'It found no sentence']) expect(earlyPage).not.toContain(words)
    // beside databases it goes on without them, and says so at once
    expect(linesOf(draft({ paperCount: 2, steps: [{ do: 'papers', isDone: true, papers: 0, of: 2, sentences: 0, dropped: 0 }, ...draft().steps] }))[0]).toBe('not: Read none of the documents')
    expect(linesOf(draft({ state: 'stopped' })).at(-1)).toBe('later: Gave names and meanings to 10 tables')
    expect(linesOf(draft({ state: 'stopped', steps: [] }))).toEqual([])
    expect(textOf(page(draft({ state: 'stopped', groups: [], drafts: 0, openDrafts: 0, questions: [], may: { stop: false, answer: false } })))).toMatch(/Somebody stopped it\..*It wrote nothing\./)
    expect(textOf(page(draft({ state: 'done', groups: [], drafts: 0, openDrafts: 0, questions: [] })))).toContain('It found nothing new: everything is in the map already.')
    expect(textOf(page(draft({ steps: [], groups: [], drafts: 0, openDrafts: 0, questions: [] })))).toContain('Nothing is written yet.')
  })
  test('without a model it costs nothing and gives no names; what nobody knows the price of is said, and so is less than a cent', () => {
    const alone = draft({ model: null, usd: 0, steps: [] })
    expect(textOf(page(alone))).toContain('Without a model, so without cost')
    expect(linesOf(alone).join()).not.toContain('names')
    expect(textOf(page(draft({ usd: null })))).toContain('Nobody knows here what deepseek-flash costs')
    expect(textOf(page(draft({ usd: 0.003 })))).toContain('less than 0.01 of at most 10 US dollars')
  })
  test('what it left out stands with its reason, and what it could not find out says what somebody can do', () => {
    const left = { source: 'erp', table: 'dbo.X', instead: null, said: null }
    const point = { source: 'erp', of: 'dbo.VBAP', count: null, said: null }
    const markup = html(<LeftOver run={{
      leftOut: [{ ...left, why: 'rights' }, { ...left, why: 'same_as', instead: 'dbo.KNA1' }, { ...left, why: 'agent', said: 'A list for one evening.' }],
      openPoints: [{ ...point, why: 'clock_unsaid', of: null, count: 2 }, { ...point, why: 'no_key' }, { ...point, why: 'later', of: null, count: 12 }, { ...point, why: 'said', said: 'Nobody says which month counts.' }],
    }} />)
    const text = textOf(markup)
    for (const said of ['What it left out', '3 tables', 'Who may see or do what', 'instead: dbo.KNA1', 'A list for one evening.', '12 tables of erp were not looked at', '2 tables of erp have times without a time zone', 'Nobody says which month counts. (erp)', 'Nothing makes the rows of dbo.VBAP in erp different.']) expect(text).toContain(said)
    expect(RAW.exec(text)?.[0] ?? null).toBeNull()
    expect(html(<LeftOver run={{ leftOut: [], openPoints: [] }} />)).toBe('')
  })
  test('names with markup in them are texts', () => {
    const bad = '<img src=x onerror=alert(1)>'
    const markup = page(draft({ sources: [{ key: 'crm', name: bad }], questions: [{ ...QUESTION, asks: 'agent', text: bad, because: bad, options: [{ id: '1', text: bad }, { id: '2', text: 'b' }] }], openPoints: [{ why: 'said', source: 'crm', of: null, count: null, said: bad }] }))
    expect(markup).not.toContain('<img')
  })
  test('times are as long as people say them', () => {
    expect([0, 59, 60, 360, 3600, 5400].map(timeWords)).toEqual(['0 sec', '59 sec', '1 min', '6 min', '1 hr', '1 hr 30 min'])
  })
})

describe('the documents that it reads (DRF-3)', () => {
  const FILE = '019c2b0a-0000-7000-8000-0000000000f1'
  const quote = { quote: 'A customer is a company that has an order within 24 months.', place: 'page 12', passage: null, entry: { kind: 'thing' as const, id: 'customer', title: 'Customer' } }
  const paper = (more: Partial<CompanyMapDraftPaper> = {}): CompanyMapDraftPaper => ({ file: FILE, name: 'Sales handbook.pdf', from: 'Sales papers', state: 'read', dated: '2026-10-01', used: 21, dropped: 0, newer: 0, quotes: [], ...more })
  const reads = (papers: CompanyMapDraftPaper[], more: Partial<CompanyMapDraftRun> = {}) => draft({ papers, paperCount: papers.length, steps: [{ do: 'papers', isDone: true, papers: papers.length, of: papers.length, sentences: 52, dropped: 3 }, ...draft().steps], ...more })

  test('each one stands with where it is from, what it gave, and a sentence with its page and the entry that rests on it', () => {
    const run = reads([paper({ quotes: [quote] }), paper({ file: null, name: null, from: null, used: 4 }), paper({ name: 'Glossary.docx', used: 1, dropped: 2, newer: 1 })])
    const markup = page(run)
    const text = textOf(markup)
    for (const said of [
      'The agent drafts: CRM, ERP, and 3 documents', 'Read 3 documents: 52 sentences', 'It reads these documents too', 'Sales handbook.pdf Sales papers · 21 sentences used read',
      '“A customer is a company that has an order within 24 months.” page 12 Thing Customer', 'A document that you may not open 4 sentences used', 'A newer one says something else · 1 sentence used · 2 left out, because they do not stand there old',
    ]) expect(text).toContain(said)
    expect(markup).toContain('href="/o/acme/map/entries?entry=thing%2Fcustomer"')
    expect(RAW.exec(text)?.[0] ?? null).toBeNull()
  })
  test('one that gave nothing says why, in every state', () => {
    for (const state of MAP_DRAFT_PAPER_STATES) {
      const { text, chip } = paperWords(t, paper({ state, used: 0 }))
      expect([state, text.length > 5, chip.length > 2, RAW.exec(`${text} ${chip}`)?.[0] ?? null]).toEqual([state, true, true, null])
    }
  })
  test('as long as the agent works, no document is said to be of no use: its sentences are placed at the end', () => {
    expect(paperWords(t, paper({ used: 0 })).text).toContain('no sentence used')
    expect(paperWords(t, paper({ used: 0 }), false).text).toBe('Sales papers')
    expect(textOf(page(reads([paper({ used: 0, quotes: [] })], { state: 'asking' })))).not.toContain('no sentence used')
  })
  test('with documents alone it has no steps of a source, and its title says that it reads', () => {
    const alone = reads([paper()], { sources: [], groups: [], openQuestions: 0 })
    expect([titleWords(t, alone), titleWords(t, { ...alone, state: 'done' })]).toEqual(['The agent reads 1 document', 'The agent read 1 document'])
    const without = { sources: [], state: 'done' as const, groups: [], drafts: 0, openDrafts: 0, questions: [] }
    expect(textOf(page(reads([paper({ used: 0, quotes: [] })], without)))).toContain('It found no sentence in these documents')
    expect(textOf(page(reads([paper()], without)))).toContain('It found nothing new: everything is in the map already.')
    expect(stepLines(t, { ...alone, steps: [] }).map(({ do: what }) => what)).toEqual(['papers', 'rest'])
    expect(progressOf({ ...alone, steps: [{ do: 'papers', isDone: false, papers: 1, of: 4, sentences: 0, dropped: 0 }] })).toBe(13)
    expect(textOf(page(alone))).toContain('It reads these documents Sales handbook.pdf')
  })
  test('a question shows what a document says about the two tables', () => {
    const asks = page(draft({ questions: [{ ...QUESTION, papers: [{ quote: 'The number of the customer is in KNA1.', place: 'page 3', file: FILE, name: 'Handbook.pdf' }] }] }))
    expect(textOf(asks)).toContain('“The number of the customer is in KNA1.” Handbook.pdf')
  })
  test('more than six stand behind a press, and names with markup in them are texts', () => {
    const bad = '<img src=x onerror=alert(1)>'
    const markup = page(reads(Array.from({ length: 9 }, () => paper({ name: bad, from: bad, quotes: [{ ...quote, quote: bad, place: bad, entry: { ...quote.entry, title: bad } }] }))))
    expect([[...markup.matchAll(/data-paper="/g)].length, markup.includes('data-more-papers'), markup.includes('<img')]).toEqual([6, true, false])
  })
})

describe('the form with which one begins', () => {
  const source = (key: string, more: object = {}) => ({ key, name: key.toUpperCase(), tables: 10, inMap: 0, isReady: true, isTaken: false, ...more })
  const form = (choices: Partial<StartFormProps['choices']> = {}, modelHref: string | null = '/settings/ai') =>
    html(<StartForm client={{ call: () => { throw new Error('nothing is sent while it is drawn') } } as never} orgId={ORG.orgId} runs={[]} choices={{ sources: [source('crm'), source('erp')], areas: ['Sales'], models: [{ id: 'deepseek-flash', isPriced: true }], ...choices }} sourcesHref="/sources" modelHref={modelHref} papersHref={null} onStarted={() => {}} onRefused={() => {}} />)
  test('offers every source that can be asked, the model, the most that it may cost, and the areas of the map', () => {
    const text = textOf(form())
    for (const said of ['CRM 10 tables', 'ERP 10 tables', 'deepseek-flash', 'Without a model', 'At most, in US dollars', 'Sales', 'You are responsible for what it finds, from today on. A day begins by the clock of ', 'Let the agent draft']) expect(text).toContain(said)
    expect(RAW.exec(text)?.[0] ?? null).toBeNull()
  })
  test('a source that somebody else uses or that does not answer cannot be chosen, and says why', () => {
    const markup = form({ sources: [source('crm', { isTaken: true }), source('erp', { isReady: false }), source('wms', { inMap: 4 })] })
    expect([...markup.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map(([input]) => input.includes('disabled=""'))).toEqual([true, true, false])
    for (const said of ['another draft works with it', 'cannot be asked now', '10 tables, 4 in the map already']) expect(textOf(markup)).toContain(said)
    // its own page says what to do. Somebody who uses it is a matter of minutes, and needs none
    expect([...markup.matchAll(/<a [^>]*data-why-not="([^"]+)"/g)].map(([link, key]) => [key, /href="([^"]+)"/.exec(link)?.[1], /aria-label="([^"]+)"/.exec(link)?.[1]])).toEqual([['erp', '/sources/erp', 'Why can ERP not be asked now?']])
  })
  test('without a source it leads to the sources, and without a model to where one is connected', () => {
    expect(textOf(form({ sources: [] }))).toContain('No source can be asked yet')
    const none = form({ models: [] })
    expect([textOf(none).includes('Programs alone make a smaller draft'), none.includes('href="/settings/ai"'), form({ models: [] }, null).includes('/settings/ai')]).toEqual([true, true, false])
  })
  test('the first choice is everything that is new, when it is few; an amount is read as people write it', () => {
    expect(firstSources([source('a'), source('b', { inMap: 10 }), source('c', { isTaken: true })])).toEqual(['a'])
    expect(firstSources(Array.from({ length: 20 }, (_, at) => source(`s${at}`)))).toEqual([])
    expect(['10', '0', '12.50', '12,5', ' 3 ', '', 'ten', '-1', '1000', '0.001'].map(readDollars)).toEqual([10, 0, 12.5, 12.5, 3, null, null, null, null, null])
  })
})

describe('what is refused', () => {
  const refused = (code: string, status: number, details?: unknown) => Object.assign(new Error(code), { name: 'PlatformApiError', code, status, details })
  test('says what to do, and never a word of the platform', () => {
    for (const reason of ['taken', 'not_ready', 'answered', 'over']) {
      const { key } = draftProblem(refused('conflict', 409, { reason }))
      expect([reason, RAW.exec(t(key))?.[0] ?? null]).toEqual([reason, null])
    }
    expect(textOf(page(draft(), { refused: refused('conflict', 409, { reason: 'answered' }) }))).toMatch(/Somebody has answered this already\.|Something went wrong/)
  })
})

describe('the numbers that it proposes (DRF-2)', () => {
  const step = { do: 'numbers' as const, isDone: true, views: 14, others: 3, found: 9, proposed: 4 }
  const found = (numbers: CompanyMapDraftRun['numbers'], more: Partial<CompanyMapDraftRun> = {}) => draft({ numbers, ...more })

  test('each one stands with how it is counted, where it was found and what the try gave', () => {
    const markup = page(found([number('v_sales_month'), number('v_open', { title: 'Open orders', unit: null, formula: 'count()', where: null, places: [...number('v_open').places, { kind: 'question', source: 'crm', name: null, column: null, file: null, answer: null, times: 3 }] })], { steps: [...draft().steps, step] }))
    const text = textOf(markup)
    for (const said of [
      'Numbers it proposes 2 of 2', "Net sales How: sum(net), where status = 'posted' Where it found it: view v_sales_month · CRM €683,736.19, as the view November 2026",
      'Open orders How: count() Where it found it: view v_open · CRM also asked 3 times in chats 683,736.19, as the view',
    ]) expect(text).toContain(said)
    expect(markup).toContain('href="/o/acme/map/entries?entry=number%2Fn-v_sales_month"')
    expect(linesOf(draft({ steps: [step] }))).toContain('done: Looked for numbers in 14 views and 3 kept answers or questions: 9 found, 4 proposed')
    expect(linesOf(draft({ steps: [...draft().steps.map((one) => ({ ...one, isDone: true })), { ...step, isDone: false, others: 0 }] }))).toContain('now: Looks for numbers in 14 views')
    expect(RAW.exec(text)?.[0] ?? null).toBeNull()
  })
  test('of two that say different things both stand there with the difference, and a person is asked which one counts', () => {
    const run = found(APART, { questions: [WHICH_NUMBER] })
    const markup = page(run)
    const text = textOf(markup)
    expect(text.match(/2 places differ by 3.8%/g)).toHaveLength(2)
    expect(text).toContain("CRM counts “Orders” in 2 different ways. Which one counts? v_orders_month 1,040 count() v_orders_all 1,000 count(), where status <> 'draft' November 2026 v_orders_month v_orders_all Each counts: they are different numbers I do not know".replace('<>', '&lt;&gt;'))
    expect([...markup.matchAll(/data-answer="([^"]+)"/g)].map(([, answer]) => answer)).toEqual(['1', '2', 'each', 'unknown'])
    expect(markup.match(/data-number-answer=/g)).toHaveLength(2)
    expect(page({ ...run, may: { stop: false, answer: false } })).not.toContain('data-number-answer=')
    // one view that counts two things under one name
    const column = (name: string) => number('v_orders', { ...APART[0], id: name, places: [{ ...number('v_orders').places[0]!, column: name }] })
    expect(textOf(page(found([column('a'), column('b')], { questions: [{ ...WHICH_NUMBER, numbers: ['a', 'b'] }] })))).toContain('v_orders.a v_orders.b Each counts')
    const chat = (id: string) => number('v_orders', { ...APART[0], id, places: [{ kind: 'answer', source: 'crm', name: null, column: null, file: null, answer: draft().id, times: null }] })
    expect(textOf(page(found([chat('a'), chat('b')], { questions: [{ ...WHICH_NUMBER, numbers: ['a', 'b'] }] })))).toContain('a kept answer (1) a kept answer (2) Each counts')
  })
  test('an answer says which one it was', () => {
    const answered = (answer: string) => textOf(page(found(APART, { openQuestions: 0, questions: [{ ...WHICH_NUMBER, answer, answeredBy: draft().person, answeredAt: '2027-01-01T09:05:00.000Z' }] })))
    expect([answered('2').includes('Olivia Owner: v_orders_all'), answered('each').includes('Olivia Owner: Each counts: they are different numbers')]).toEqual([true, true])
  })
  test('one out of a document names it for whoever may open it, and one that nobody counts has its value and why nothing was compared', () => {
    const markup = page(found([LOST, { ...LOST, id: 'closed', title: 'Quiet customers', places: [{ ...PAPER, name: null, file: null }] }, number('v_sales_month', { title: 'Turnover', places: [PAPER, ...number('v_sales_month').places] }), { ...PIECES, state: 'proposed' }]))
    const text = textOf(markup)
    for (const said of [
      'Lost parcels How: count(), where days_between(sent, today()) &gt; 30 Where it found it: sales-handbook.md 239 parcels Not compared: nobody counts it anywhere yet.', 'Quiet customers How: count(), where days_between(sent, today()) &gt; 30 Where it found it: a document 239',
      // the value beside it is the one of the view, and not of the document
      '€683,736.19, as the view', 'Pieces sold How: sum(pieces) Where it found it: table pieces · CRM',
    ]) expect(text).toContain(said)
    expect(RAW.exec(text)?.[0] ?? null).toBeNull()
  })
  test('what nobody has written down is no number yet: it says what is not clear, and a person answers', () => {
    const run = found([CHURN, PIECES], { questions: [LIMIT, ROWS], openQuestions: 2 })
    const markup = page(run)
    const text = textOf(markup)
    for (const said of [
      'Churn How: count(days_between(last_order, today()) &gt; ?) Where it found it: sales-handbook.md not clear: 30, 60, or 90? Answer', 'Pieces sold How: sum(pieces) Where it found it: table pieces · CRM not clear: does “X” count? Answer',
      'Nobody has written down where the limit of “Churn” is. Which one counts? After how many days without an order is a customer lost? count(days_between(last_order, today()) &gt; ?) 30 60 90 I do not know', '“Turnover” leaves out what has “X” as “State” in “Order”. Does it count in “Pieces sold”? No, leave it out Yes, it counts I do not know',
    ]) expect(text).toContain(said)
    expect(markup).toContain('aria-label="Answer what is not clear about “Churn”"')
    expect(textOf(page(found([PIECES], { questions: [{ ...ROWS, rows: { ...ROWS.rows!, column: 'Test account', table: 'Customer', values: null } }] })))).toContain('“Turnover” leaves out what is marked as “Test account” in “Customer”. Does it count in “Pieces sold”?')
    expect(textOf(page(found([PIECES], { openQuestions: 0, questions: [{ ...ROWS, answer: 'out', answeredBy: draft().person, answeredAt: '2027-01-01T09:05:00.000Z' }] })))).toContain('Olivia Owner: No, leave it out')
    expect(reasonWords(t, { ...CHURN, state: 'left', why: { code: 'nobody_knows', name: null } })).toBe('Nobody could say where its limit is.')
    expect(RAW.exec(text)?.[0] ?? null).toBeNull()
  })
  test('without the right to see every row there is no value, and it still says whether both are the same', () => {
    const hidden = { from: '2026-11-01', to: '2026-11-30', value: null, there: null, percent: null }
    const words = (isSame: boolean | null, all = [number('a', { tried: { ...hidden, isSame } })]) => triedWords(t, all[0]!, all)?.text ?? null
    expect([words(true), words(false), words(null)]).toEqual(['the same as there', 'not the same as there', null])
    // a view that rounds each of its lines is a few cents off
    const rounded = [number('a', { tried: { ...number('a').tried!, value: '683736.22' } })]
    expect(triedWords(t, rounded[0]!, rounded)).toEqual({ text: '€683,736.22, and there €683,736.19, because it is rounded', tone: 'good' })
    const two = APART.map((one) => ({ ...one, differs: null, tried: { ...hidden, isSame: true } }))
    expect(triedWords(t, two[0]!, two)?.text).toBe('counted in different ways')
    expect(textOf(page(found(two, { questions: [WHICH_NUMBER] })))).not.toMatch(/1,0[04]0/)
  })
  test('nothing that was not compared, and nothing that is not proposed, stands there without its reason', () => {
    for (const notTried of MAP_DRAFT_NOT_TRIED) {
      const said = reasonWords(t, number('a', { tried: null, notTried }))
      expect([notTried, said?.startsWith('Not compared: '), RAW.exec(said ?? '')?.[0] ?? null]).toEqual([notTried, true, null])
    }
    const left = (code: string, name: string | null = 'Net sales') => number('a', { state: 'left', entry: null, tried: null, why: { code, name } })
    for (const code of [...MAP_DRAFT_NUMBER_WHYS, 'not_in_map', 'not_readable', 'text_closed']) {
      const said = reasonWords(t, left(code, code === 'not_used' ? '2023-12-31' : 'Net sales'))
      expect([code, (said?.length ?? 0) > 10, RAW.exec(said ?? '')?.[0] ?? null]).toEqual([code, true, null])
    }
    expect(reasonWords(t, left('not_readable', null))).toBe('Its text cannot be read here.')
    expect(reasonWords(t, left('not_used', '2023-12-31'))).toBe('Nobody uses it any more: its last line is from Dec 31, 2023.')
    const text = textOf(page(found([left('removed')])))
    expect(text).toContain('It proposes none of the numbers that it found. Found and not proposed 1 Net sales · view a · CRM Somebody took it out of the map.')
    expect(reasonWords(t, number('a', { state: 'there', entry: { id: 'x', title: 'Turnover' } }))).toBe('The map has it already, as “Turnover”.')
  })
  test('the time is a month, a year or the days; a very small difference is not none', () => {
    const days = (from: string, to: string) => daysWords(number('a', { tried: { ...number('a').tried!, from, to } }))
    expect([days('2026-02-01', '2026-02-28'), days('2026-11-02', '2026-11-08'), days('2026-11-02', '2026-11-02')]).toEqual(['February 2026', 'Nov 2, 2026 – Nov 8, 2026', 'Nov 2, 2026'])
    const little = APART.map((one, at) => ({ ...one, differs: at === 0 ? null : 0.0021 }))
    expect(triedWords(t, little[0]!, little)?.text).toBe('2 places differ by 0.002%')
  })
  test('more than six are folded', () => {
    const text = textOf(page(found([...'abcdefgh'].map((view) => number(view)))))
    expect([text.includes('6 of 8'), text.includes('Show 2 more')]).toEqual([true, true])
  })
  test('names with markup in them are texts', () => {
    const bad = '<img src=x onerror=alert(1)>'
    expect(page(found([number('a', { title: bad, unit: bad, formula: bad, where: bad, places: [{ ...number('a').places[0]!, name: bad, column: bad }] }), number('b', { state: 'left', title: bad, why: { code: 'other_there', name: bad } })]))).not.toContain('<img')
  })
})
