/** The address of the page "Evidence", and what it says about an exception and a change (GRD-1). */
import { describe, expect, test } from 'bun:test'
import { AREA_FACTS } from '@nexgile/agent-spec/content-rules'
import { LANGUAGES, textsOf } from '../../i18n/all.ts'
import { PAGES } from '../../pages/index.ts'
import { type Asked, askedOf, pathOfKind, pathToEvidence, timeQuery, wrongTime } from '../asked.ts'
import { byWords, changeWords, exceptionWords } from '../words.ts'

const NOTHING: Asked = { from: '', to: '', kind: '', before: '', group: '', changesBefore: '' }
const read = (text: string): Asked => askedOf(new URLSearchParams(text))

describe('the address', () => {
  test('a link of Studio has a time and a kind, and what is asked comes back out of it', () => {
    expect(read('from=2026-12-01&to=2026-12-31&kind=texts')).toEqual({ ...NOTHING, from: '2026-12-01', to: '2026-12-31', kind: 'texts' })
    for (const asked of [{ from: '2026-12-01' }, { from: '2026-12-01', to: '2026-12-31', kind: 'faults', before: '2026-12-25T10:00:00.000Z~faults/3/run-1', group: 'keys', changesBefore: '2026-12-25T10:00:00.000Z~7' }] as const) {
      const path = pathToEvidence('finance', asked)
      expect(read(path.split('?')[1]!)).toEqual({ ...NOTHING, ...asked })
    }
    expect(pathToEvidence('finance', NOTHING)).toBe('areas/finance/evidence')
  })
  test('what nobody knows counts as nothing: a kind that has no exceptions, and a day that is none', () => {
    expect(read('from=2026-02-30&to=x&kind=runs&group=stops')).toEqual(NOTHING)
  })
  test('a time that no list can be made of', () => {
    const wrong = (from: string, to: string) => wrongTime({ from, to })
    expect([wrong('', ''), wrong('2026-12-31', ''), wrong('2026-12-31', '2026-12-31'), wrong('2026-12-31', '2026-12-30')]).toEqual([null, null, null, 'order'])
    // 400 days, both ends with it, also over a night with 23 hours
    expect([wrong('2025-11-27', '2026-12-31'), wrong('2025-11-26', '2026-12-31')]).toEqual([null, 'long'])
    expect(timeQuery({ from: '2026-12-01', to: '' })).toEqual({ from: '2026-12-01' })
  })
  test('where each kind stands one by one: the runs with a filter, or the changes below', () => {
    const time = { from: '2026-12-01', to: '2026-12-31' }
    const path = (kind: Parameters<typeof pathOfKind>[1]) => pathOfKind('finance', kind, time, time)
    expect(path('texts')).toBe('areas/finance/runs?from=2026-12-01&to=2026-12-31&proof=texts')
    expect(path('runs')).toBe('areas/finance/runs?from=2026-12-01&to=2026-12-31')
    expect(path('settings')).toBe('areas/finance/evidence?from=2026-12-01&to=2026-12-31&group=settings')
    expect([path('lists'), path('sign_ins'), path('deleted')]).toEqual([null, null, null])
    // a link of the page itself names no time that the address did not: the page would load again
    expect(pathOfKind('finance', 'roles', { from: '', to: '' }, time)).toBe('areas/finance/evidence?group=roles')
    expect(pathOfKind('finance', 'stops', { from: '', to: '' }, time)).toBe('areas/finance/runs?from=2026-12-01&to=2026-12-31&proof=stops')
  })
})

describe('the words', () => {
  const KINDS = ['setting', 'settings_file', 'rules', 'rules_ended', 'role_given', 'role_taken', 'person_back', 'person_away', 'person_here_again', 'key_made', 'key_ended', 'secret_given', 'secret_removed', 'old_secret_ended', 'encryption_key', 'release'] as const
  const EXCEPTIONS = ['texts', 'approvals', 'faults', 'releases', 'settings', 'lists', 'sign_ins'] as const

  test('each change and each exception has a sentence in each language, with its names in it and no place left open', async () => {
    for (const language of LANGUAGES) {
      const texts = await textsOf(language)
      for (const kind of KINDS) {
        const said = changeWords(texts, { kind, about: 'models.main', more: 'operator' })
        expect([language, kind, /\{\{|undefined|null/.test(said), said.length > 5]).toEqual([language, kind, false, true])
        expect(/undefined|null|\{\{/.test(changeWords(texts, { kind, about: null, more: null }))).toBe(false)
      }
      for (const kind of EXCEPTIONS) for (const about of ['', 'x: y']) expect(/undefined|null|\{\{/.test(exceptionWords(texts, { kind, about }))).toBe(false)
      for (const kind of ['person', 'access_key', 'studio', 'server', 'program'] as const) expect(byWords(texts, { kind, name: null })).not.toBe('')
    }
  })
  test('codes of the record become words, and one that a newer Runtime writes stands there as it is', async () => {
    const texts = await textsOf('en')
    expect(exceptionWords(texts, { kind: 'texts', about: 'picture, new_gap' })).toBe('A text went on, and nobody could check this in it: a picture, new_gap')
    expect(exceptionWords(texts, { kind: 'settings', about: 'session_hours, __proto__' })).toBe('The Runtime started with another settings file. Different since then: the hours of a sign-in, __proto__')
    expect(exceptionWords(texts, { kind: 'releases', about: 'refund 1.4.0: no_report' })).toBe('This version came into use without good tests: refund 1.4.0')
    expect(changeWords(texts, { kind: 'role_given', about: 'Max Bauer', more: 'operator' })).toBe('Max Bauer got the role Operator')
    expect(changeWords(texts, { kind: 'setting', about: 'models.main', more: '7' })).toBe('Setting changed: Model ‘main’')
  })
  test('signs that nobody sees do not turn a line around', async () => {
    const texts = await textsOf('en')
    expect(changeWords(texts, { kind: 'key_ended', about: 'a\u202Eb', more: null })).not.toContain('\u202E')
    expect(byWords(texts, { kind: 'person', name: 'a\u202Eb' })).not.toContain('\u202E')
  })
})

test('each page to which Studio sends somebody who repairs a setting is one of the pages', () => {
  const paths = Object.values(AREA_FACTS).flatMap((at) => ('page' in at ? [at.page] : []))
  expect(paths.length).toBeGreaterThan(5)
  for (const path of paths) expect(PAGES.map((page) => page.path)).toContain(path)
})
