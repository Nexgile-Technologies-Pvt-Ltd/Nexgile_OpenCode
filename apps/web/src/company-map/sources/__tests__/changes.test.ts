/** CMP-8 (#2440): what the box about a source that changed says. How it is used: `apps/web/e2e/company-map-changes.e2e.ts`. */
import { afterAll, describe, expect, test } from 'bun:test'
import { COMPANY_MAP_CHANGE_STATES, COMPANY_MAP_FIT_SIGNS, COMPANY_MAP_KINDS, COMPANY_MAP_USE_PARTS, PlatformApiError, type CompanyMapSourceChange, type CompanyMapSourceChanges } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { allAgain, allTheSame, badgeOf, changesProblem, chosenFit, countsOf, dayOf, doneWords, fitText, meansNow, placeText, repairWords, whatHappened, whyFits } from '../changes'

setupI18n()
const t = i18n.getFixedT('en') as unknown as typeof i18n.t
const zone = process.env.TZ
process.env.TZ = 'UTC'
// "undefined" would be no zone, and the next file that changes it could not go back
afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone })

const KNA1 = { schema: 'dbo', name: 'KNA1' }
const fit = (column: string | null, more: Partial<CompanyMapSourceChange['fits'][number]> = {}): CompanyMapSourceChange['fits'][number] => ({ table: KNA1, column, isAtSamePlace: true, isSameType: true, because: null, ...more })
const change = (more: Partial<CompanyMapSourceChange> = {}): CompanyMapSourceChange => ({
  id: 'a', code: 'gone', table: KNA1, column: 'LAND1', was: 'varchar(3)', is: null, fits: [fit('COUNTRY')], isLikely: true, isForbidden: false, isLeft: false, partners: null, state: 'stopped', until: null,
  hits: { total: 1, others: 0, byHand: 0, entries: [{ kind: 'object', id: 'customer', title: 'Customer' }], kinds: [{ kind: 'object', count: 1 }], uses: [] }, answers: ['same'], isForAgent: false, ...more,
})
const says = (more: Partial<CompanyMapSourceChange>): string => { const { key, names, values } = whatHappened(change(more)); return t(key, { ...names, ...values }) }

describe('what happened', () => {
  test.each([
    [{}, 'Column dbo.KNA1.LAND1 is probably called COUNTRY now'],
    // several could be it: none is said as if it were
    [{ isLikely: false, fits: [fit('COUNTRY'), fit('REGION')] }, 'Column dbo.KNA1.LAND1 is gone'],
    [{ isLikely: false, fits: [] }, 'Column dbo.KNA1.LAND1 is gone'],
    [{ code: 'other_sort', was: 'numeric(12,2)', is: 'text', fits: [], isLikely: false }, 'Column dbo.KNA1.LAND1 is text now and was numeric(12,2)'],
    [{ column: null, fits: [], isLikely: false }, 'Table dbo.KNA1 is gone'],
    [{ column: null, fits: [fit(null, { table: { schema: 'dbo', name: 'CUSTOMER' } })] }, 'Table dbo.KNA1 is probably called dbo.CUSTOMER now'],
    [{ table: { schema: '', name: 'customers' } }, 'Column customers.LAND1 is probably called dbo.KNA1.COUNTRY now'],
    // a name cannot hide where the sentence goes on
    [{ column: 'a\u202Eb', isLikely: false }, 'Column dbo.KNA1.a[U+202E]b is gone'],
  ] as const)('%#', (more, sentence) => {
    expect(says(more as Partial<CompanyMapSourceChange>)).toBe(sentence)
  })
  test('nobody knows the types, the account may not read it, and it is as it was: each has its own words', () => {
    const all = [says({ code: 'type', was: null, is: null }), says({ isForbidden: true }), says({ isForbidden: true, column: null }), says({ state: 'back' }), says({ state: 'back', column: null }), says({ state: 'back', isLeft: true }), says({ state: 'back', isLeft: true, column: null })]
    expect(new Set(all).size).toBe(all.length)
    for (const one of all) { expect(one).toContain('dbo.KNA1'); expect(one).not.toContain('{{') }
  })
  test('a table that nothing needs any more did not come back', () => {
    const back = (more: Partial<CompanyMapSourceChange>): string => says({ state: 'back', answers: ['again'], ...more })
    expect([back({ column: null }), back({ column: null, isLeft: true }), back({ isLeft: true })]).toEqual(['Table dbo.KNA1 is as it was', 'The map names another table now instead of dbo.KNA1', 'The map names another column now instead of dbo.KNA1.LAND1'])
  })
  test('how many keys find a partner, and without the number and the other source for somebody who may not ask it', () => {
    const partners = { source: 'crm', name: 'CRM', is: 0.61, was: 0.989, keys: 1_000 }
    const fell = (more: Partial<CompanyMapSourceChange> = {}) => says({ code: 'partners', column: 'KUNNR', is: null, was: null, fits: [], isLikely: false, partners, ...more })
    expect(fell()).toBe('Only 61% of the keys in dbo.KNA1.KUNNR find a partner in CRM. It was 98.9%')
    expect(fell({ column: null, partners: { ...partners, is: 0 } })).toBe('No key in dbo.KNA1 finds a partner in CRM now. It was 98.9%')
    expect(fell({ partners: null })).toBe('Fewer keys in dbo.KNA1.KUNNR find a partner in another source than before')
    expect([fell({ state: 'back' }), fell({ state: 'back', partners: null })]).toEqual(Array(2).fill('The keys in dbo.KNA1.KUNNR find their partners again'))
  })
  test('a word by which numbers choose their rows, with what it can mean and without a guess at the new one', () => {
    const gone = (more: Partial<CompanyMapSourceChange> = {}) => change({ code: 'word', column: 'STATE', was: 'open', is: null, fits: [], isLikely: false, state: 'asked', answers: ['right'], ...more })
    expect([says(gone()), says(gone({ state: 'back' }))]).toEqual(['No row has open in dbo.KNA1.STATE any more', 'Rows have open in dbo.KNA1.STATE again'])
    expect(t(whyFits(gone())!)).toBe('The source may write it in another way now. Then the numbers need the new word.')
  })
  test('the new name alone while it stays in its table', () => {
    expect([fitText(change(), fit('COUNTRY')), fitText(change(), fit('COUNTRY', { table: { schema: 'dbo', name: 'ADRC' } })), placeText(KNA1, null)]).toEqual(['COUNTRY', 'dbo.ADRC.COUNTRY', 'dbo.KNA1'])
  })
  test('what speaks for it is said only of the one that fits', () => {
    const why = (more: Partial<CompanyMapSourceChange>) => { const key = whyFits(change(more)); return key && t(key) }
    expect(why({})).toBe('At the same place, with the same type')
    expect(new Set([why({}), why({ fits: [fit('X', { isSameType: false })] }), why({ fits: [fit('X', { isAtSamePlace: false })] }), why({ column: null })]).size).toBe(4)
    expect([why({ isLikely: false }), why({ fits: [] }), why({ column: null, fits: [fit(null, { isAtSamePlace: false })] })]).toEqual([null, null, null])
  })
  test('what the agent found says so and why, also beside others; there are words for every reason', () => {
    const why = (more: Partial<CompanyMapSourceChange>) => { const key = whyFits(change(more)); return key && t(key) }
    const all = COMPANY_MAP_FIT_SIGNS.map((because) => why({ isLikely: false, fits: [fit('COUNTRY', { because }), fit('REGION')] }))
    expect(new Set(all).size).toBe(COMPANY_MAP_FIT_SIGNS.length)
    for (const words of all) expect(words).toMatch(/^The agent found it: \w/)
  })
  test('which name is chosen: the one that somebody picked, before that the one of the agent, and a pick that is not there any more is none', () => {
    const two = change({ isLikely: false, fits: [fit('COUNTRY'), fit('REGION')] })
    const found = change({ isLikely: false, fits: [fit('REGION', { because: 'words' }), fit('COUNTRY')] })
    expect([chosenFit(two, null), chosenFit(two, 'REGION'), chosenFit(two, ''), chosenFit(two, 'CITY')]).toEqual([-1, 1, -1, -1])
    // the order is another one since the agent was asked, and the pick is not
    expect([chosenFit(found, null), chosenFit(found, 'COUNTRY'), chosenFit(found, ''), chosenFit(change(), null), chosenFit(change({ fits: [], isLikely: false }), null)]).toEqual([0, 1, -1, 0, -1])
  })
})

describe('what it hits', () => {
  test('the first by its name, the others as numbers, and what uses them', () => {
    const hits: CompanyMapSourceChange['hits'] = {
      total: 2, others: 1, byHand: 0, entries: [{ kind: 'object', id: 'customer', title: 'Customer' }, { kind: 'number', id: 'a', title: 'A' }], kinds: [{ kind: 'object', count: 1 }, { kind: 'number', count: 2 }],
      uses: [{ part: 'studio', count: 1 }, { part: 'answer', count: 1_234 }],
    }
    const [numbers, agents, answers] = countsOf({ hits }, 1, t)
    expect([numbers, agents]).toEqual(['2 numbers', '1 agent'])
    expect(answers).toContain('1,234')
    expect(countsOf({ hits }, 2, t)[0]).toBe('1 number')
  })
  test('there are words for every kind, every place and every state, for one and for several', () => {
    const missing = [
      ...COMPANY_MAP_KINDS.flatMap((kind) => [1, 2].map((count) => countsOf({ hits: { total: count, others: 0, byHand: 0, entries: [], kinds: [{ kind, count }], uses: [] } }, 0, t)[0]!)),
      ...COMPANY_MAP_USE_PARTS.flatMap((part) => [1, 2].map((count) => countsOf({ hits: { total: 0, others: 0, byHand: 0, entries: [], kinds: [], uses: [{ part, count }] } }, 0, t)[0]!)),
      ...COMPANY_MAP_CHANGE_STATES.flatMap((state) => [1, 2].map((count) => { const { key, until } = meansNow({ state, until: '2027-01-08T10:00:00.000Z' }); return t(key, { count, ...(until && { until: 'on Friday' }) }) })),
    ].filter((words) => words.startsWith('companyMap.') || words.includes('{{'))
    expect(missing).toEqual([])
  })
})

describe('one press for all', () => {
  const list = [change(), change({ id: 'b', isLikely: false, fits: [fit('A'), fit('B')] }), change({ id: 'c', code: 'type', answers: ['right'], isLikely: false }), change({ id: 'd', state: 'back', answers: ['again'] }), change({ id: 'e', answers: [] })]
  test('says "the same" only where one name fits, and "again" only where the source is as it was', () => {
    expect(allTheSame({ changes: list })).toEqual([{ id: 'a', is: 'same', fit: 0 }])
    expect(allAgain({ changes: list })).toEqual([{ id: 'd', is: 'again' }])
  })
  test('those that the agent found count too, each with its name', () => {
    expect(allTheSame({ changes: [change({ isLikely: false, fits: [fit('A', { because: 'short' }), fit('B')] }), ...list.slice(1, 2)] })).toEqual([{ id: 'a', is: 'same', fit: 0 }])
  })
  test('what came of the question to the agent, and why it could not be asked', () => {
    expect(repairWords({ found: 1 }, 'ERP', t)).toBe('ERP: the agent found 1 name that could be the new one. Nothing changes until somebody says that it is the same.')
    expect([repairWords({ found: 1_200 }, 'ERP', t), repairWords({ found: 0 }, 'ERP', t)]).toEqual([expect.stringContaining('1,200 names'), expect.stringContaining('found no name')])
    const refused = (reason: string) => t(changesProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'no', details: { reason } })).key)
    const words = ['no_model', 'credentials', 'balance', 'busy', 'model', 'answer', 'budget'].map(refused)
    for (const one of words) expect(one).not.toContain('companyMap.')
    expect([words[0], words[6]]).toEqual([expect.stringContaining('No AI model'), expect.stringContaining('budget')])
  })
  test('what came of it: what is right, what waits for somebody else, and what is still open', () => {
    expect(doneWords({ right: 1, waiting: 0, open: 0 }, 'ERP', t)).toBe('ERP: 1 entry is right again.')
    const all = doneWords({ right: 3, waiting: 2, open: 1 }, 'ERP', t)
    for (const part of ['ERP', '3', '2', '1']) expect(all).toContain(part)
    expect(doneWords({ right: 0, waiting: 0, open: 0 }, 'ERP', t)).toContain('ERP')
  })
  test('new tables are no change of the map', () => {
    const of = (source: string, total: number) => ({ source, total }) as CompanyMapSourceChanges
    expect([...badgeOf([of('erp', 2), of('crm', 0)])]).toEqual([['erp', 2]])
  })
})

test('the day has its year when that is another one', () => {
  const now = new Date('2027-01-01T12:00:00.000Z')
  expect([dayOf('2027-01-01T08:00:00.000Z', now), dayOf('2026-12-30T08:00:00.000Z', now)]).toEqual(['January 1', 'December 30, 2026'])
})

test('a page of another moment is read again', () => {
  const refused = (reason: string) => new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason }, requestId: 'r', routeId: 'companyMap.answerChanges' })
  expect(changesProblem(refused('changed'))).toEqual({ key: 'companyMap.changes.refused.changed', isOld: true })
  expect(changesProblem(refused('other')).isOld).not.toBe(true)
})
