/** What the page says about a branch that goes into another one, and about the way of the organisation (BLD-9), as HTML and as words. In the browser: apps/web/e2e/studio/bring-into.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { PlatformApiError, STUDIO_PROMOTION_CONFLICTS, STUDIO_PROMOTION_PROBLEMS, STUDIO_PROMOTION_YES, StudioPromotionLook, type StudioPromotionStep } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { stepTitles } from '../../changes/comparison'
import { OnePlace } from '../GoThrough'
import { branchWords, needsWords, wayProblem } from '../Way'
import { heldWords, What } from '../What'
import { bringPath, conditionsOf, endedAtHost, isHeld, promotionProblem, refusalOf, REQUEST_PROBLEMS, someOf, standingOf, STANDINGS, whyYes, yesWords } from '../words'
import { bytesOf, conflictsOf, FILES, modelOf, SAMPLES, withSample } from './conflicts'

setupI18n()
const t = i18n.t
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const OLIVIA = { id: id(91), name: 'Olivia Owner' }
const ADAM = { id: id(92), name: 'Adam Admin' }
const refused = (details: Record<string, unknown>) => new PlatformApiError({ status: 409, code: 'conflict', message: 'no', details })
/** A text that is there, and not the name of its key. */
const isText = (key: string) => i18n.exists(key) || i18n.exists(`${key}_other`)

describe('every answer of the service has its words', () => {
  test('each reason why it does not go', () => {
    const said = STUDIO_PROMOTION_CONFLICTS.map((reason) => {
      const error = refused({ reason, missing: ['judge'], words: 'No.' })
      expect(refusalOf(error)?.reason).toBe(reason)
      return promotionProblem(t, error, 'GitHub')
    })
    expect(said.filter(({ key }) => !isText(key))).toEqual([])
    expect(new Set(said.map(({ key }) => key)).size).toBe(STUDIO_PROMOTION_CONFLICTS.length)
    for (const { key, values } of said) expect(t(key, values)).not.toMatch(/\{\{|undefined/)
  })

  test('the tests say something else than the judges, and a host that said nothing is not quoted', () => {
    const keyOf = (details: Record<string, unknown>) => promotionProblem(t, refused(details), 'GitLab').key
    expect(keyOf({ reason: 'step_not_ready', missing: ['tests', 'judge'] })).not.toBe(keyOf({ reason: 'step_not_ready', missing: ['judge'] }))
    expect(keyOf({ reason: 'host' })).not.toBe(keyOf({ reason: 'host', words: 'Two approvals are missing.' }))
    expect(t(keyOf({ reason: 'host', words: 'x' }), promotionProblem(t, refused({ reason: 'host', words: 'Two approvals are missing.' }), 'GitLab').values)).toContain('Two approvals are missing.')
  })

  test('another refusal is that of every page', () => {
    expect(refusalOf(refused({ reason: 'protected', branch: 'main' }))).toBeNull()
    expect(promotionProblem(t, new PlatformApiError({ status: 500, code: 'internal', message: 'x' }), 'GitHub').key).not.toStartWith('studio.promotions')
    // the Git host is away, and not the service of Studio
    const away = promotionProblem(t, new PlatformApiError({ status: 503, code: 'unavailable', message: 'x', details: { reason: 'host_unavailable' } }), 'GitLab')
    expect(t(away.key, away.values)).toStartWith('GitLab does not answer now')
  })

  test('each problem of a pull request, each reason for a yes, each state and each refusal about a way', () => {
    expect(STUDIO_PROMOTION_PROBLEMS.filter((code) => !isText(REQUEST_PROBLEMS[code]))).toEqual([])
    expect(new Set(whyYes(t, { because: [...STUDIO_PROMOTION_YES], title: null, who: [], more: 0 })).size).toBe(STUDIO_PROMOTION_YES.length)
    expect(Object.values(STANDINGS).filter(({ label }) => !isText(label))).toEqual([])
    for (const reason of ['newer_version', 'name_taken', 'named_already', 'no_such_place', 'no_way']) expect([reason, isText(wayProblem(refused({ reason })).key), wayProblem(refused({ reason })).key.startsWith('studio.ways.')]).toEqual([reason, true, true])
  })
})

describe('names', () => {
  test('some of many, and how many more', () => {
    expect(someOf(t, ['a', 'b'])).toBe('a and b')
    expect(someOf(t, ['a', 'b', 'c', 'd', 'e'], 12)).toBe('a, b, c, and 9 more')
  })

  test('who has to say yes, with what they are together', () => {
    const yes = { because: ['people' as const], who: [OLIVIA, ADAM], more: 0, title: null }
    expect(yesWords(t, yes)).toBe('Olivia Owner or Adam Admin')
    expect(yesWords(t, { ...yes, title: 'Head of finance' })).toMatch(/Head of finance.*Olivia Owner or Adam Admin/)
    expect(yesWords(t, { ...yes, more: 4 })).toContain('4 more')
    expect(yesWords(t, { ...yes, who: [] })).not.toContain('undefined')
    expect(yesWords(t, { ...yes, who: [], title: 'Head of finance' })).toContain('Head of finance')
  })

  test('the address holds what is open, and nothing that is not', () => {
    expect(bringPath('acme-dev', id(1), { into: id(2), show: 'words', file: null })).toBe(`/o/acme-dev/studio/projects/${id(1)}/git?into=${id(2)}&show=words`)
    expect(bringPath('acme-dev', id(1))).toBe(`/o/acme-dev/studio/projects/${id(1)}/git`)
  })

  test('one that somebody merged, and that Studio has not taken in yet, says so', () => {
    const request = { number: 4, url: null, at: 'merged' as const, changedThere: false, problem: null }
    expect(standingOf({ state: 'open', undone: null, request })).toBe('merged')
    expect(standingOf({ state: 'open', undone: null, request: { ...request, at: 'open' } })).toBe('open')
    expect(standingOf({ state: 'done', undone: { by: OLIVIA, at: '2026-12-30T10:00:00.000Z', version: 4 }, request: null })).toBe('undone')
  })

  test('a pull request that nobody here ended was merged or closed at its host, and nobody is called gone for it', () => {
    const at = '2026-12-31T20:04:00.000Z'
    expect(endedAtHost({ way: 'pull_request', state: 'done', ended: { by: null, at } })).toBe(true)
    expect(endedAtHost({ way: 'pull_request', state: 'closed', ended: { by: null, at } })).toBe(true)
    // the last yes brought it in, somebody took it back, it still waits, or it never was a pull request
    expect(endedAtHost({ way: 'pull_request', state: 'done', ended: { by: ADAM, at } })).toBe(false)
    expect(endedAtHost({ way: 'pull_request', state: 'withdrawn', ended: { by: null, at } })).toBe(false)
    expect(endedAtHost({ way: 'pull_request', state: 'open', ended: null })).toBe(false)
    expect(endedAtHost({ way: 'direct', state: 'done', ended: { by: null, at } })).toBe(false)
  })
})

const step = (more: Partial<StudioPromotionStep> = {}): StudioPromotionStep => ({
  way: { id: id(50), name: 'Finance' }, from: { id: id(51), name: 'Development' }, to: { id: id(52), name: 'Test' }, kind: 'next', before: { id: id(51), name: 'Development' }, tests: null, judge: null, second: null, people: null, ...more,
})
describe('the way', () => {
  const none = { tests: false, second: false, title: null, judge: null, people: [], gone: 0 }
  test('says between two steps what must be true', () => {
    expect(needsWords(t, none)).toEqual([])
    expect(needsWords(t, { ...none, tests: true, judge: 4.256, second: true })).toEqual(['tests green', 'judges at 4.26 or more', 'second person'])
    expect(needsWords(t, { ...none, people: [OLIVIA, ADAM] })).toEqual(['Olivia Owner or Adam Admin'])
    expect(needsWords(t, { ...none, people: [OLIVIA], title: 'Head of finance' })).toEqual(['Head of finance'])
    // somebody has to choose again
    expect(needsWords(t, { ...none, gone: 1 })).toEqual(['somebody who is not here any more'])
    expect([{ kind: 'others' as const }, { kind: 'main' as const }, { kind: 'named' as const, name: 'release' }].map((branch) => branchWords(t, branch))).toEqual(['every other branch', 'the main branch', 'release'])
  })

  test('no yes helps against red tests or a judge, and one helps against a missing person', () => {
    expect([step(), step({ kind: 'skips' }), step({ tests: { ok: false } }), step({ judge: { ok: false, least: 4, average: null, title: null } }), step({ second: { ok: false }, people: { ok: false, title: null } }), null].map(isHeld)).toEqual([false, true, true, true, false, false])
    expect(conditionsOf(t, step({ tests: { ok: true }, judge: { ok: false, least: 4.2, average: 3.875, title: 'Polite' }, second: { ok: false }, people: { ok: true, title: 'Head of finance' } })).map(({ name, ok }) => [name, ok])).toEqual([['tests', true], ['judge', false], ['second', false], ['people', true]])
    expect(conditionsOf(t, step({ judge: { ok: false, least: 4.2, average: 3.875, title: 'Polite' } }))[0]!.text).toMatch(/4\.2.*3\.88|3\.88.*4\.2/)
  })
})

const look = (more: Partial<StudioPromotionLook> = {}): StudioPromotionLook => StudioPromotionLook.parse({
  source: { id: id(2), name: 'new-form', version: 7 }, target: { id: id(1), name: 'main', version: 9, protected: true },
  files: { total: 3, first: [{ path: 'workflows/refund.yaml', change: 'changed' }, { path: 'agents/letter-reader.yaml', change: 'changed' }, { path: 'tests/new.yaml', change: 'added' }] },
  more: 1, comes: 4, conflicts: [], chosen: [], open: 0, decided: 0, kept: { total: 0, first: [] }, tests: { state: 'passed', cases: 258, notPassed: 0, at: '2026-12-30T10:00:00.000Z' },
  needs: { yes: null, step: null }, waits: null, ways: { direct: null, pull_request: 'no_repository' }, ...more,
})
const model = modelOf(FILES)
const show = (of: StudioPromotionLook) => words(html(<What look={of} compared={{ value: null, error: null, again() {}, reading: true }} titles={stepTitles(model)} orgSlug="acme-dev" projectId={id(2)} lookPath={() => '#'} both={null} yes={null} />))

describe('what would change', () => {
  test('says the files, the tests and what the other branch has, while the sentences are on their way', () => {
    const page = show(look())
    expect(page).toContain('workflows/refund.yaml, agents/letter-reader.yaml, tests/new.yaml')
    expect(page).toContain('258')
    expect(show(look({ files: { total: 200, first: look().files.first } }))).toMatch(/workflows\/refund\.yaml, agents\/letter-reader\.yaml,? 198/)
  })

  test('each state of the tests says something else, and only green ones need no way to the tests', () => {
    const states = (['none', 'passed', 'failed', 'old'] as const).map((state) => html(<What look={look({ tests: { state, cases: 5, notPassed: 2, at: null } })} compared={{ value: null, error: null, again() {}, reading: true }} titles={stepTitles(model)} orgSlug="acme-dev" projectId={id(2)} lookPath={() => '#'} both={null} yes={null} />))
    expect(new Set(states.map((page) => /data-tests="[^"]*">([^<]*)/.exec(page)![1])).size).toBe(4)
    expect(states.map((page) => page.includes('/tests"'))).toEqual([true, false, true, true])
  })

  test('says why it does not go in, and nothing when it may', () => {
    expect(heldWords(t, look())).toBeNull()
    expect(heldWords(t, look({ needs: { yes: null, step: step({ tests: { ok: false } }) } }))).toContain('Test')
    expect(heldWords(t, look({ needs: { yes: null, step: step({ kind: 'skips', before: { id: id(53), name: 'Check' } }) } }))).toContain('Check')
  })
})

describe('going through what both changed', () => {
  const sample = SAMPLES[0]!
  const conflicts = conflictsOf(sample)
  const files = withSample(sample, sample[3])
  const around = { t, model: modelOf(files), titles: stepTitles(modelOf(files)) }
  const open = (mine = 'new-form') => html(<OnePlace conflict={conflicts[0]!} chosen={null} onTake={() => {}} names={{ theirs: 'main', mine }} around={around} files={bytesOf(files)} read={null} />)

  test('a row of a table is shown as the row, once for each branch, with a choice that names the branch', () => {
    const page = open()
    expect(page).toContain('<table')
    expect(page.match(/type="radio"/g)).toHaveLength(2)
    const text = words(page)
    expect(text).toContain('main')
    expect(text).toContain('new-form')
    expect(text).not.toMatch(/status: \[|when:|then:|\{ /)
  })

  test('a long name of a branch is not cut, and is no HTML', () => {
    const long = `<b>${'n'.repeat(196)}`
    const page = open(long)
    expect(page).not.toContain('<b>')
    expect(words(page)).toContain(long)
  })
})
