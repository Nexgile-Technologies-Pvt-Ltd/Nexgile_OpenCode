/** What the card of the home of the map shows, without a browser (USE-9). In the browser: apps/web/e2e/company-map-home.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { COMPANY_MAP_HOME_PROBLEMS, type CompanyMapHome, type CompanyMapHomeAnswer } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { StudioClient } from '../../../studio/home-store'
import { MapWords } from '../../../studio/ontology/map-text'
import { COMPANY_WORDS } from '../../words'
import { HomeView } from '../HomeCard'
import { HomeStore, readAgainMs, standingOf, type HomeClient } from '../home-store'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}>{node}</MapWords.Provider></I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
/** A key instead of its words, or a value that is none. */
const RAW = /(?:companyMap|studio|cloud)\.[a-z]+\.?[a-zA-Z]*|\{\{|\}\}|undefined|\[object|NaN/

const AT = '2027-01-01T09:00:00.000Z'
const home = (more: Partial<CompanyMapHome> = {}): CompanyMapHome => ({
  repository: { id: '00000000-0000-4000-8000-000000000001', name: 'acme/company', url: 'https://git.test/acme/company', provider: 'github' }, branch: 'main', folder: 'company-map', chosenBy: { id: '00000000-0000-4000-8000-000000000002', name: 'Olivia Owner' }, chosenAt: AT,
  isLooking: false, lookedAt: AT, commit: { id: 'a'.repeat(40), url: `https://git.test/acme/company/commit/${'a'.repeat(40)}` }, waits: 0, request: null, problem: null, ...more,
})
const request = (more: Partial<NonNullable<CompanyMapHome['request']>> = {}): CompanyMapHome['request'] => ({ number: 7, url: 'https://git.test/acme/company/pull/7', state: 'open', entries: 3, isTakenOver: false, ...more })
const problem = (code: NonNullable<CompanyMapHome['problem']>['code'], more: Partial<NonNullable<CompanyMapHome['problem']>> = {}): CompanyMapHome['problem'] => ({ code, since: AT, said: null, commit: null, total: 0, mistakes: [], ...more })
const nothing = () => Promise.resolve()
const card = (answer: Partial<CompanyMapHomeAnswer> | null, error: unknown = null) =>
  html(<HomeView answer={answer && { home: null, isHidden: false, mayChoose: true, ...answer }} error={error} onRetry={nothing} org={{ orgId: 'org', slug: 'acme' }} client={{} as StudioClient} onChoose={nothing} onLook={nothing} onLeave={nothing} />)
const shown = (answer: Partial<CompanyMapHomeAnswer>) => { const text = textOf(card(answer)); expect(text).not.toMatch(RAW); return text }

describe('without a home', () => {
  test('whoever may choose one has the button, and everybody else is told who may', () => {
    expect([card({}).includes('data-home-choose'), card({ mayChoose: false }).includes('data-home-choose'), card({ mayChoose: false }).includes('data-home-leave')]).toEqual([true, false, false])
    expect(shown({ mayChoose: false })).toContain('Somebody who may approve entries and ask every source can choose one.')
    expect(shown({})).not.toContain('Somebody who may approve entries')
  })
  test('one that this person may not see is there, without its name', () => {
    const text = shown({ isHidden: true, mayChoose: false })
    expect(text).toContain("The map has its home in a repository. You can't see which one")
    expect(text).not.toContain('can choose one')
    expect(card({ isHidden: true, mayChoose: true })).not.toContain('data-home-choose')
  })
})

describe('the home', () => {
  test('says how the two stand, and where it is', () => {
    const text = shown({ home: home() })
    for (const said of ['The repository and the map say the same.', 'acme/company', 'company-map', 'main', 'aaaaaaaa', 'Chosen by Olivia Owner', 'Look now', 'Change', 'Stop']) expect(text).toContain(said)
    expect(shown({ home: home({ folder: '', commit: null, chosenBy: null, lookedAt: null }) })).toMatch(/The whole repository .*None yet .*Chosen on /)
    expect(card({ home: home(), mayChoose: false })).not.toMatch(/data-home-(?:change|leave)/)
    expect(card({ home: home(), mayChoose: false })).toContain('data-home-look')
  })

  test('what waits on which side', () => {
    expect(shown({ home: home({ waits: 1 }) })).toContain('One entry that changed in the repository waits for a decision. Look at what waits')
    expect(shown({ home: home({ waits: 1_204 }) })).toContain('1,204 entries that changed in the repository wait for a decision.')
    expect(card({ home: home({ waits: 2 }) })).toContain('href="/o/acme/map/entries?state=open"')
    expect(shown({ home: home({ request: request() }) })).toContain('A pull request brings 3 entries that were approved here. Somebody has to merge it. Open pull request 7')
    expect(shown({ home: home({ request: request({ entries: 1 }) }) })).toContain('brings one entry that was approved here.')
    expect(shown({ home: home({ request: request({ entries: 0 }) }) })).toContain('A pull request brings areas that changed here.')
    expect(shown({ home: home({ request: request({ isTakenOver: true }) }) })).toContain('Somebody else pushed to the branch of the pull request')
    expect(shown({ home: home({ request: request({ state: 'closed' }) }) })).toContain('Somebody closed the pull request')
    expect(card({ home: home({ request: request({ state: 'merged' }) }) })).not.toContain('data-home-request')
  })

  test('each reason why nothing goes on has its sentence, and the words of the host are beside it', () => {
    for (const code of COMPANY_MAP_HOME_PROBLEMS) expect(shown({ home: home({ problem: problem(code, { total: 3 }) }) })).toContain("can't keep up with each other right now")
    expect(shown({ home: home({ problem: problem('refused', { said: 'No space left' }) }) })).toContain('The host says: No space left')
  })

  test('mistakes stand with their file and line, the first ten of them', () => {
    const mistakes = Array.from({ length: 12 }, (_, at) => ({ file: `ontology/numbers/n${at}.yaml`, line: at + 1, column: 1, field: 'formula', message: `Wrong ${at}` }))
    const text = shown({ home: home({ problem: problem('mistakes', { total: 70, mistakes, commit: { id: 'b'.repeat(40), url: null } }) }) })
    for (const said of ['There are 70 mistakes in the files.', 'bbbbbbbb', 'ontology/numbers/n0.yaml · line 1 · formula', 'Wrong 9']) expect(text).toContain(said)
    expect(text).not.toContain('Wrong 10')
  })
})

test('how the two stand, and how soon the page asks again', () => {
  expect([home({ isLooking: true, problem: problem('refused') }), home({ problem: problem('refused'), waits: 1 }), home({ waits: 1 }), home({ request: request({ state: 'closed' }) }), home({ request: request({ state: 'merged' }) }), home()].map(standingOf)).toEqual(['looking', 'stopped', 'apart', 'apart', 'in_step', 'in_step'])
  expect([null, { home: null, isHidden: false, mayChoose: true }, { home: home(), isHidden: false, mayChoose: true }, { home: home({ isLooking: true }), isHidden: false, mayChoose: true }].map(readAgainMs)).toEqual([null, null, 20_000, 2_000])
})

test('an answer that comes late changes nothing, and a page that could not be read keeps what it shows', async () => {
  const waiting: Array<PromiseWithResolvers<CompanyMapHomeAnswer>> = []
  const store = new HomeStore({ call: () => { const one = Promise.withResolvers<CompanyMapHomeAnswer>(); waiting.push(one); return one.promise } } as unknown as HomeClient, 'org')
  const answer = (folder: string): CompanyMapHomeAnswer => ({ home: home({ folder }), isHidden: false, mayChoose: true })
  const folder = () => store.getSnapshot().answer?.home?.folder
  const read = store.read()
  const chosen = store.choose({ repositoryId: 'x', folder: 'new' })
  waiting[1]!.resolve(answer('new'))
  await chosen
  waiting[0]!.resolve(answer('old'))
  await read
  expect(folder()).toBe('new')
  const lost = store.read()
  waiting[2]!.reject(new Error('gone'))
  await lost
  expect([folder(), (store.getSnapshot().error as Error).message]).toEqual(['new', 'gone'])
  const left = store.leave()
  waiting[3]!.reject(new Error('not now'))
  expect(await left.catch((error: Error) => error.message)).toBe('not now')
  expect(folder()).toBe('new')
})
