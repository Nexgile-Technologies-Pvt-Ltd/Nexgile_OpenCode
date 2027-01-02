/** What stands on a wiki's page for whom (WIS-3): text of a repository, which is never read as HTML, the lines of each sentence, and the card beside it. The rest runs in the browser (`e2e/cowork-wiki.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { WIKI_DEFAULTS, WIKI_PROBLEMS, type Wiki, type WikiBlock, type WikiLines, type WikiSection } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { PROBLEM_KEYS, wikiRefusal } from '../problems'
import { isDue, WikiSide } from '../WikiSide'
import { WikiPart } from '../WikiText'
import { amount } from '../../amount'
import { dayBefore, holds, WIKI_LANGUAGES } from '../words'

setupI18n()
const ID = '01890000-0000-7000-8000-000000000001'
const AT = '2026-12-01T10:00:00.000Z'
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (page: string) => page.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')

const PAY: WikiLines = { path: 'src/pay.ts', from: 18, to: 44, url: 'https://git.example.test/pay#L18-L44', isChanged: false }
const OLD: WikiLines = { path: 'src/expire.ts', from: 12, to: 12, url: null, isChanged: true }
const section = (blocks: WikiBlock[], over: Partial<WikiSection> = {}): WikiSection => ({ id: ID, anchor: 'when-it-fails', heading: 'When it fails', blocks, lines: [PAY, OLD], byHand: null, toLookAt: null, ...over })
const part = (blocks: WikiBlock[], over: Partial<WikiSection> = {}) => html(<WikiPart section={section(blocks, over)} language="de" hrefOf={(anchor) => `/x#${anchor}`} />)

describe('a part of a page', () => {
  test('names the lines before the end of the sentence, and says which changed', () => {
    const page = part([{ type: 'text', claims: [{ spans: [{ text: 'It is never without an order.' }], lines: [0, 1] }, { spans: [{ text: 'Nobody pays twice.' }], lines: [] }] }])
    expect(words(page)).toContain('It is never without an order pay.ts:18–44, expire.ts:12 (changed since). Nobody pays twice.')
    expect(page).toContain('<a href="https://git.example.test/pay#L18-L44" target="_blank" rel="noreferrer" title="src/pay.ts:18–44"')
    expect(page).not.toContain('href="null"')
  })
  test('is text only, whatever the repository says', () => {
    const evil = '<img src=x onerror=alert(1)>\u202Etxt'
    const page = part([
      { type: 'heading', text: evil }, { type: 'text', claims: [{ spans: [{ text: evil }, { text: evil, style: 'code' }, { text: evil, style: 'strong' }, { text: evil, style: 'em' }], lines: [] }] },
      { type: 'list', isOrdered: true, items: [{ spans: [{ text: evil }], lines: [] }] }, { type: 'table', head: [[{ text: evil }]], rows: [{ cells: [[{ text: evil }]], lines: [0] }] },
      { type: 'code', language: 'html', text: evil, lines: [] }, { type: 'picture', boxes: [{ name: evil, lines: [] }, { name: 'B', lines: [0] }], arrows: [{ from: 0, to: 1, label: evil, lines: [1] }] },
    ], { heading: evil, lines: [{ ...PAY, path: evil }, OLD] })
    expect(page).not.toMatch(/<img|\u202E/)
    expect(page.match(/&lt;img src=x/g)!.length).toBeGreaterThan(9)
  })
  test('is said to be in its language, and what the app says around it is not', () => {
    const page = part([{ type: 'text', claims: [{ spans: [{ text: 'Geld' }], lines: [] }] }], { byHand: { by: { id: ID, name: 'Eddie Editor' }, at: AT } })
    expect(page.match(/lang="de"/g)).toHaveLength(2)
    expect(page).toMatch(/<\/svg>Written by Eddie Editor, /)
    expect(part([], { byHand: { by: { id: null, name: null }, at: AT } })).toContain('Written by Somebody, ')
  })
  test('short entries with one place are rows, others are a list', () => {
    const item = (text: string, lines: number[]) => ({ spans: [{ text }], lines })
    expect(part([{ type: 'list', isOrdered: false, items: [item('A new way to pay', [0]), item('Another limit', [1])] }])).not.toContain('list-disc')
    expect(part([{ type: 'list', isOrdered: false, items: [item('A new way to pay', [0]), item('Another limit', [])] }])).toContain('list-disc')
  })
  test('a chain is a row of boxes that lead to their lines, with the arrows in words', () => {
    const page = part([{ type: 'picture', boxes: [{ name: 'Mail', lines: [] }, { name: 'Basket', lines: [0] }], arrows: [{ from: 1, to: 0, label: 'sends', lines: [1] }] }])
    expect(page).toMatch(/data-picture="row".*Basket.*sends.*Mail/s)
    expect(page).toContain('Basket → Mail: sends')
    expect(part([{ type: 'picture', boxes: [], arrows: [] }])).not.toContain('<figure')
  })
})

const wiki = (over: Partial<Wiki> = {}): Wiki => ({
  repository: { id: ID, fullName: 'northwind/shop-demo', provider: 'github', htmlUrl: 'https://github.com/northwind/shop-demo', defaultBranch: 'main' }, settings: { ...WIKI_DEFAULTS, audience: 'New colleagues', leftOut: ['legacy/'] }, file: null, version: 1,
  commit: '9f3ab21c0d', checkedAt: AT, pages: [{ slug: 'start', title: 'Start here', kind: 'overview', parent: null, toLookAt: 0 }], run: null, lastUpdate: { pages: 3, of: 24, at: AT }, nextAt: null, month: { usd: 4.1, limitUsd: 20, resetsAt: '2027-01-01T00:00:00.000Z' },
  unread: null, pullRequest: null, problem: null, models: [], may: { manage: true, edit: true }, ...over,
})
const side = (over: Partial<Wiki> = {}) => html(<WikiSide wiki={wiki(over)} orgSlug="acme" busy={false} onStep={() => {}} />)
const buttons = (page: string) => [...page.matchAll(/data-(wiki-settings|into-repository|write-again|write|stop)=""/g)].map(([, name]) => name).join(' ')
const run = (over: Partial<NonNullable<Wiki['run']>>): NonNullable<Wiki['run']> => ({ kind: 'update', state: 'done', problem: null, pages: 3, written: 3, commit: null, costUsd: 0.42, startedAt: AT, endedAt: AT, ...over })

describe('the card beside a page', () => {
  test('says what the picture of the issue says', () => {
    const says = words(side())
    for (const one of ['Keeps itself up to date', 'After a push3 of 24 pages', 'This month4.10 of 20 US dollars', 'Written forNew colleagues', 'Left outlegacy/', 'Who reads it']) expect(says).toContain(one)
  })
  test('nobody presses what they may not', () => {
    expect(buttons(side())).toBe('wiki-settings into-repository write-again')
    expect(buttons(side({ may: { manage: false, edit: true } }))).toBe('into-repository')
    expect(buttons(side({ may: { manage: false, edit: false } }))).toBe('')
    expect(buttons(side({ may: { manage: false, edit: false }, run: run({ state: 'running', endedAt: null }) }))).toBe('')
  })
  test('while the agent writes it says how far it is, and it can be stopped', () => {
    const page = side({ run: run({ state: 'running', written: 1, endedAt: null }) })
    expect(buttons(page)).toBe('stop wiki-settings into-repository')
    expect(words(page)).toContain('1 of 3 pages are written.')
    expect(page).toMatch(/<progress[^>]*max="3" value="1"/)
    expect(side({ run: run({ state: 'running', pages: null, written: 0, endedAt: null }) })).not.toMatch(/<progress[^>]*value/)
  })
  test('what stopped it can be tried again, except what trying cannot change', () => {
    expect(buttons(side({ run: run({ state: 'partly', problem: 'host' }) }))).toContain('write ')
    expect(words(side({ run: run({ state: 'stopped', problem: 'stopped' }) }))).toContain('Go on')
    expect(buttons(side({ problem: 'no_model' }))).toBe('wiki-settings into-repository')
    expect(side({ problem: 'no_model' })).toContain('/o/acme/settings/ai')
    expect(side({ problem: 'no_model', may: { manage: false, edit: true } })).not.toContain('/settings/ai')
  })
  test('the file in the repository wins, and its mistakes are said', () => {
    const says = words(side({ file: { says: ['audience', 'leftOut'], audience: 'Auditors', leftOut: ['a/', 'b/', 'c/', 'd/', 'e/'], mistakes: ['line 3: "pagse" is not known'] } }))
    for (const one of ['Written forAuditors', 'Left outa/, b/, c/ and 2 more', '.nexgile/wiki.yaml has mistakes', 'line 3: "pagse" is not known']) expect(says).toContain(one)
    expect(holds({ ...WIKI_DEFAULTS, audience: 'x', language: 'de' }, { says: ['audience'], mistakes: [] })).toEqual({ audience: '', language: 'de', leftOut: [] })
  })
  test('off says so, and a wiki without a push says none', () => {
    expect(words(side({ settings: { ...WIKI_DEFAULTS, isOn: false } }))).toContain('Does not keep itself up to date')
    expect(words(side({ settings: { ...WIKI_DEFAULTS, isOn: false } }))).not.toContain('After a push')
    expect(words(side({ lastUpdate: null }))).toContain('After a pushNone yet')
  })
  test('what is written at any moment is looked at often, not what waits for its day or cannot be written', () => {
    const now = Date.parse(AT)
    const at = (ms: number, over: Partial<Wiki> = {}) => isDue(wiki({ nextAt: new Date(now + ms).toISOString(), ...over }), now)
    expect([isDue(wiki(), now), at(60_000), at(0), at(-60_000), at(-60_000, { problem: WIKI_PROBLEMS[0]! })]).toEqual([false, false, true, true, false])
  })
  test('files that were not read are named', () => {
    expect(words(side({ unread: { files: 1204, folders: ['generated/api'] } }))).toContain('1,204 files were not read')
  })
})

describe('words', () => {
  test('every reason has a sentence of its own', () => {
    const says = WIKI_PROBLEMS.map((problem) => i18n.t(PROBLEM_KEYS[problem]))
    expect(new Set(says).size).toBe(WIKI_PROBLEMS.length)
    for (const one of says) expect(one).toMatch(/\.$/)
  })
  test('an amount that is not nothing never reads as nothing', () => {
    expect([amount(0), amount(0.0004), amount(4.1), amount(20, true), amount(4.5, true)]).toEqual(['0.00', '0.01', '4.10', '20', '4.50'])
  })
  test('a day is said as a day, also a minute after midnight and with a clock that is ahead', () => {
    const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute)
    const says = (then: Date, now: Date) => dayBefore(then.toISOString(), now.getTime())
    expect([says(at(10, 9), at(10, 18)), says(at(9, 23, 59), at(10, 0, 1)), says(at(7, 1), at(10, 23)), says(at(10, 12), at(10, 11)), says(at(11, 1), at(10, 23))]).toEqual(['today', 'yesterday', '3 days ago', 'today', 'today'])
  })
  test('each language to choose is one that the platform takes', async () => {
    const { WikiSettings } = await import('@nexgile/platform-client')
    for (const language of WIKI_LANGUAGES) expect(WikiSettings.shape.language.safeParse(language).success).toBe(true)
  })
  test('what the platform refuses is said in words, with its lines and numbers', () => {
    const refused = (code: string, details?: unknown, status = 400) => wikiRefusal(Object.assign(new Error('x'), { code, status, details }))
    const missing = refused('validation_failed', { errors: [{ path: 'body.text', message: 'x' }], reason: 'lines_missing', lines: ['a.ts:3', 'b.ts:9-12'], more: 0 })
    expect(i18n.t(missing.key, missing.values)).toBe('These lines are not in the repository: a.ts:3, b.ts:9-12')
    const many = refused('validation_failed', { errors: [], reason: 'lines_missing', lines: ['a.ts:3'], more: 1200 })
    expect(i18n.t(many.key, many.values)).toBe('These lines are not in the repository: a.ts:3, and 1,200 more')
    expect(refused('validation_failed', { errors: [], reason: 'too_many_files', max: 60 })).toEqual({ key: 'web.wiki.refused.tooManyFiles', values: { max: '60' } })
    expect(refused('validation_failed', [{ path: 'body.leftOut.2', message: 'x' }]).key).toBe('web.wiki.refused.leftOut')
    expect(refused('validation_failed', [{ path: 'body.monthlyUsd', message: 'x' }]).key).toBe('web.wiki.refused.money')
    expect(refused('conflict', { reason: 'version_conflict', currentVersion: 3 }, 409)).toEqual({ key: 'web.wiki.refused.changed', isOld: true })
    expect(refused('conflict', { reason: 'host_access' }, 409).key).toBe('web.wiki.problem.hostAccess')
    expect(refused('conflict', { reason: 'being_brought' }, 409).key).toBe('web.wiki.refused.beingBrought')
    expect(refused('conflict', { reason: 'constructor' }, 409).key).toBe('web.common.unexpected')
    expect(refused('feature_disabled', undefined, 403).isOff).toBe(true)
    expect(refused('not_found', undefined, 404)).toEqual({ key: 'web.wiki.refused.gone', isOld: true })
    expect(refused('unauthenticated', undefined, 401).silent).toBe(true)
  })
})
