/** What the card and the list say of a check of new code against public code (SCN-7): the picture of the issue, what must never sound like "nothing found", and words from outside. The rest runs in the browser (`e2e/cowork-public-code.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { LICENCE_KINDS, PlatformApiError, PUBLIC_CODE_ACTIONS, PUBLIC_CODE_LIMITS, type PublicCodeCheck, type PublicCodeHit, type PublicCodeOverview } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { askedOf, checksPath, filterOf, isFiltered, isPublicCode } from '../asked'
import { HitView, NotRead, OutcomeMark, Refused } from '../parts'
import { publicCodeProblem } from '../problems'
import { CardOf } from '../PublicCodeCard'
import { areNamesWrong, namesIn } from '../PublicCodeSettings'
import { ACTION_KEYS, againstWords, byWeight, KIND_KEYS, OUTCOME_KEYS, STATE_KEYS, WHY_KEYS } from '../words'

setupI18n()
const t = i18n.t.bind(i18n)
const id = (n: number) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const wordsOf = (page: string) => page.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1')

const hit = (over: Partial<PublicCodeHit> = {}): PublicCodeHit => ({
  path: 'src/lib/throttle.ts', from: 12, to: 57, alike: 97, lines: ['function throttle(fn, wait, opts) {', '  let last = 0, timer = null'], project: { name: 'waiting-line', version: '2.1.0', licence: 'GPL-3.0', url: 'https://waiting-line.example.test' },
  theirPath: 'lib/throttle.js', theirFrom: 3, theirTo: 48, also: [], kind: 'strong', action: 'rewrite', isAllowed: false, foundBy: 'set', ...over,
} as PublicCodeHit)
const check = (over: Partial<PublicCodeCheck> = {}): PublicCodeCheck => ({
  id: id(1), repository: { id: id(900), fullName: 'acme/shop' }, workspaceId: id(5), threadId: null, branch: 'feature/line', commit: null, pullRequest: { number: 219, url: 'https://github.com/acme/shop/pull/219' }, state: 'checked', whys: [], outcome: 'rewrite',
  comparedWith: { set: '2026-12-01', service: null }, lines: 60, files: 1, hits: [hit()], hitsCut: false, createdAt: '2026-12-31T10:00:00.000Z', ...over,
} as PublicCodeCheck)
const overview = (over: Partial<PublicCodeOverview> = {}): PublicCodeOverview => ({
  settings: { isOn: true, rules: { permissive: 'note', weak: 'note', strong: 'rewrite', unknown: 'note' }, waitsForCheck: false, allowed: [], version: 1, changedAt: null, service: null },
  set: { made: '2026-12-01', projects: 177, files: 25_406 }, setProblem: null, latest: check(), counts: { checks: 12, withHits: 1, notChecked: 0 }, mayManage: true, ...over,
} as PublicCodeOverview)
const card = (over: Partial<PublicCodeOverview> = {}) => html(<CardOf overview={overview(over)} href="/all" />)
const newest = (over: Partial<PublicCodeCheck>) => card({ latest: check(over) })

describe('the card on Searches', () => {
  test('says what the picture of the issue says', () => {
    const says = wordsOf(card())
    for (const one of ['Copied from public code?', '#219 · 46 lines of throttle.ts are like a project under GPL-3.0.', '12 + function throttle(fn, wait, opts) {', '13 + let last = 0, timer = null', 'Your rule for this licence: Write it anew', 'Checked against our own set. Nothing was sent away.', 'In 30 days: 12 checks, 1 found something']) expect(says).toContain(one)
    expect(card()).toContain('href="https://github.com/acme/shop/pull/219"')
  })
  test('what nobody could compare is never called free, and neither is a part of it', () => {
    const none = wordsOf(newest({ state: 'not_checked', whys: ['no_set'], outcome: 'noted', hits: [], comparedWith: { set: null, service: null } }))
    expect(none).toContain('#219 · Not checked. This server has no set of public code. Nothing was sent away.')
    expect(none).not.toContain('none is like public code')
    const part = wordsOf(newest({ state: 'partly', whys: ['too_large', 'service_away'], outcome: 'noted', hits: [], comparedWith: { set: '2026-12-01', service: 'codes.fabrikam.test' } }))
    for (const one of ['60 new lines, and none is like public code.', 'Only a part was checked. There are more new lines than one check compares. The outside service gave no answer.', 'Checked against our own set only: codes.fabrikam.test was asked and gave no answer.']) expect(part).toContain(one)
    const free = wordsOf(newest({ outcome: 'free', hits: [] }))
    expect([free.includes('60 new lines, and none is like public code.'), free.includes('Not checked'), free.includes('part')]).toEqual([true, false, false])
    expect([html(<OutcomeMark check={{ outcome: 'noted', state: 'not_checked' }} />), html(<OutcomeMark check={{ outcome: 'free', state: 'not_checked' }} />), html(<OutcomeMark check={{ outcome: 'held', state: 'not_checked' }} />)].map(wordsOf)).toEqual([' Not checked ', ' Not checked ', ' Not checked, waits '])
  })
  test('off, never used, and nobody who compares: each says so, and who may do something about it', () => {
    const off = { settings: { ...overview().settings, isOn: false }, latest: null, counts: { checks: 0, withHits: 0, notChecked: 0 } }
    expect(wordsOf(card(off))).toMatch(/This is turned off.*Set it up/)
    expect(wordsOf(card({ ...off, mayManage: false }))).toMatch(/An owner or an admin can turn it on\. All checks and the rules/)
    expect(wordsOf(card({ latest: null }))).toContain('No pull request was checked yet.')
    expect(wordsOf(card({ latest: null, set: null, setProblem: 'no_set' }))).toContain('Nothing can be compared: this server has no set of public code')
    expect(card({ set: null, settings: { ...overview().settings, service: { address: 'https://codes.fabrikam.test', hasKey: false, agreedAt: '2026-12-31T10:00:00.000Z', agreedBy: null, problem: null } } as PublicCodeOverview['settings'] })).not.toContain('data-nobody-compares')
  })
  test('of several places the one that has to be written anew is shown, and a project that may be used is called so', () => {
    const [mild, long, strong] = [hit({ path: 'a.ts', action: 'note', from: 1, to: 20 }), hit({ path: 'b.ts', action: 'note', from: 1, to: 400 }), hit({ path: 'c.ts', from: 1, to: 9 })]
    expect(byWeight([mild, long, strong]).map((h) => h.path)).toEqual(['c.ts', 'b.ts', 'a.ts'])
    expect(wordsOf(newest({ hits: [mild, long, strong] }))).toMatch(/9 lines of c\.ts .* 2 more places are like public code\./)
    expect(wordsOf(newest({ hits: [hit({ isAllowed: true, action: 'nothing' })], outcome: 'free' }))).toContain('This project may be used.')
    expect(wordsOf(newest({ hits: [hit({ to: 12 })] }))).toContain('1 line of throttle.ts is like')
  })
  test('a branch without a pull request is named by its name, and an address that is none is no link', () => {
    expect(wordsOf(newest({ pullRequest: null }))).toContain('feature/line · 46 lines')
    expect(newest({ pullRequest: { number: 4, url: 'javascript:alert(1)' } })).not.toContain('javascript:')
  })
})

describe('words from outside', () => {
  const evil = '<img src=x onerror=alert(1)>\u202Etxt'
  test('are text only: names, licences, paths, lines of code and branches', () => {
    const bad = hit({ path: `src/${evil}`, lines: [evil], project: { name: evil, version: evil, licence: evil, url: `javascript:${evil}` }, theirPath: evil, also: [{ name: evil, version: '', licence: evil }] as PublicCodeHit['also'] })
    for (const page of [html(<HitView hit={bad} />), newest({ hits: [bad], pullRequest: null, branch: evil, repository: { id: id(1), fullName: evil }, comparedWith: { set: null, service: evil } })]) expect(page).not.toMatch(/<img|\u202E|javascript:/)
  })
  test('a passage says where, how much, whose, and what the rule is', () => {
    const says = wordsOf(html(<HitView hit={hit({ also: [{ name: 'wait-a-bit', version: '1.0.0', licence: 'AGPL-3.0-only' }] as PublicCodeHit['also'] })} />))
    for (const one of ['src/lib/throttle.ts, lines 12 to 57: 97% alike', 'waiting-line 2.1.0', 'GPL-3.0', 'lib/throttle.js, lines 3 to 48', 'wait-a-bit 1.0.0 (AGPL-3.0-only)', 'Write it anew']) expect(says).toContain(one)
    // a service that does not say where it stands there
    expect(wordsOf(html(<HitView hit={hit({ theirFrom: 0, theirTo: 0, lines: [] })} />))).not.toMatch(/lines 0|\+/)
  })
})

test('every end, state, reason, rule and licence has its words', () => {
  for (const key of [...Object.values(OUTCOME_KEYS), ...Object.values(STATE_KEYS), ...Object.values(WHY_KEYS), ...PUBLIC_CODE_ACTIONS.map((a) => ACTION_KEYS[a]), ...LICENCE_KINDS.flatMap((k) => Object.values(KIND_KEYS[k]))]) expect([key, i18n.exists(key)]).toEqual([key, true])
  const against = (over: Partial<PublicCodeCheck>) => againstWords(t, check(over))
  expect(against({ comparedWith: { set: null, service: 'a.test' } })).toBe('Checked by a.test. Fingerprints went there, no code.')
  expect(against({ comparedWith: { set: '2026-12-01', service: 'a.test' } })).toBe('Checked against our own set and by a.test. Fingerprints went there, no code.')
  expect(against({ state: 'not_checked', whys: ['service_away'], comparedWith: { set: null, service: 'a.test' } })).toBe('a.test was asked and gave no answer.')
})

test('the projects that may be used: one on a line or with commas, the same one once', () => {
  expect(namesIn(' lodash\n\nLodash, org.hibernate:hibernate-core ,\r\n@scope/tools')).toEqual(['Lodash', 'org.hibernate:hibernate-core', '@scope/tools'])
  expect([areNamesWrong([]), areNamesWrong(['a']), areNamesWrong(['two words']), areNamesWrong(['x'.repeat(PUBLIC_CODE_LIMITS.allowedChars + 1)]), areNamesWrong(Array.from({ length: PUBLIC_CODE_LIMITS.allowed + 1 }, (_, i) => `p${i}`))]).toEqual([false, false, true, true, true])
})

describe('the address', () => {
  test('holds what is shown, and leaves out what nobody could have chosen', () => {
    const asked = { show: 'hits', repository: id(900), words: 'GPL & more' } as const
    const path = checksPath('acme', asked)
    expect(path).toBe(`/o/acme/agents/searches/public-code?show=hits&repository=${id(900)}&words=GPL+%26+more`)
    expect(askedOf(path.slice(path.indexOf('?')))).toEqual(asked)
    expect(checksPath('acme')).toBe('/o/acme/agents/searches/public-code')
    expect(askedOf('?show=evil&repository=../x&words=%20%20')).toEqual({ show: 'all', repository: null, words: '' })
    expect(askedOf(`?words=${'x'.repeat(900)}`).words).toHaveLength(200)
    expect([isFiltered(asked), isFiltered(askedOf(''))]).toEqual([true, false])
    expect([filterOf(asked), filterOf(askedOf(''))]).toEqual([{ show: 'hits', repositoryId: id(900), q: 'GPL & more' }, { show: 'all' }] as never)
  })
  test('is told from a search and from anything else', () => {
    expect(['public-code', 'public-code/', 'public-codex', 'public-code/x', '', id(1)].map(isPublicCode)).toEqual([true, true, false, false, false, false])
  })
})

describe('why something was refused', () => {
  const refused = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code, message: code, requestId: 'r1', ...(details !== undefined && { details }) } as never)
  test('has words of its own for what the person can change', () => {
    expect(publicCodeProblem(refused(403, 'feature_disabled'))).toMatchObject({ isOff: true })
    expect(publicCodeProblem(refused(400, 'validation_failed', [{ path: 'body.allowed.3', message: 'x' }])).field).toBe('allowed')
    expect(publicCodeProblem(refused(409, 'conflict', { reason: 'changed_meanwhile', version: 2 })).isOld).toBe(true)
    for (const error of [refused(500, 'internal'), refused(403, 'forbidden'), refused(429, 'rate_limited'), new Error('gone')]) expect(wordsOf(html(<Refused error={error} />))).not.toMatch(/web\.|undefined/)
    expect(html(<NotRead error={refused(503, 'unavailable')} reading={false} onRetry={() => {}} />)).toContain('data-try-again')
    expect(html(<Refused error={null} />)).toBe('')
  })
})
