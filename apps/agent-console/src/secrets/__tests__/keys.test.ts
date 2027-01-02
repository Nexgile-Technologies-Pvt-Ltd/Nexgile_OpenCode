/** What the pages say about a secret that is a key for steps that encrypt and sign (STP-1, #2169), and what somebody writes to have a new one. */
import { describe, expect, test } from 'bun:test'
import { LANGUAGES, textsOf } from '../../i18n/all.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { type KeyDraft, keyProblems, keyToMake, kindsFor, kindWords, NEW_KEY, purposesOf, stepWords, type Use, useOf, usesIn, usesOf } from '../keys.ts'

const { t } = textsOf('en')
const draft = (more: Partial<KeyDraft>): KeyDraft => ({ ...NEW_KEY, ...more })
const said = (problems: ReadonlyMap<string, string>) => Object.fromEntries(problems)

describe('what a secret is for', () => {
  test('is one choice of the form, and the same list again for the Runtime', () => {
    const uses = usesIn({ features: ['flows', 'files'] } as unknown as AreaOfMe)!
    for (const use of uses) expect(useOf(purposesOf(use))).toBe(use)
    expect(uses.map(purposesOf)).toEqual([null, ['lock'], ['sign'], ['lock', 'sign'], ['files']])
    // the Runtime may name the two in any order, and none at all is a place that signs in with it
    expect(useOf(['sign', 'lock'])).toBe('both')
    expect(useOf([])).toBe('')
  })
  test('is a question only where the area has something for it, and a key never becomes a password', () => {
    const of = (...features: string[]) => usesIn({ features } as unknown as AreaOfMe)
    expect(of()).toBeUndefined()
    expect(of('flows')).toEqual(['', 'lock', 'sign', 'both'])
    expect(of('knowledge')).toEqual(['', 'files'])
    const all = of('flows', 'files')
    const now = (purposes: string[] | null, uses = 0) => usesOf(all, { purposes, uses: Array(uses).fill({}) } as unknown as Parameters<typeof usesOf>[1])
    expect(now(null)).toEqual(all)
    expect(now(null, 1)).toBeUndefined()
    expect(now(['sign'])).toEqual(['lock', 'sign', 'both'])
    expect(now(['files'])).toBeUndefined()
  })
  test('offers only the kinds that can do it: a key of Ed25519 encrypts nothing', () => {
    const kinds = (use: Use) => [...kindsFor(use)].sort()
    expect(kinds('sign')).toEqual(['ed25519', 'openpgp', 'rsa', 'secret'])
    for (const use of ['lock', 'both'] as const) expect(kinds(use)).toEqual(['openpgp', 'rsa', 'secret'])
  })
})

describe('a new key', () => {
  const now = { today: '2027-03-31', isNeeded: true }
  test('that the Runtime makes needs nothing, but a letter of OpenPGP says whose it is', () => {
    expect(said(keyProblems(t, NEW_KEY, '', now))).toEqual({})
    expect(said(keyProblems(t, draft({ kind: 'openpgp', user: '  ' }), '', now))).toEqual({ user: t('secrets.key.user.missing') })
    expect(said(keyProblems(t, draft({ kind: 'openpgp', user: 'Acme' }), '', now))).toEqual({})
  })
  test('counts until a day that is still to come, and nobody asks a kind without such a day for one', () => {
    for (const [until, isWrong] of [['2027-03-30', true], ['2027-03-31', true], ['2027-04-01', false], ['', false]] as const) {
      expect(keyProblems(t, draft({ kind: 'openpgp', user: 'Acme', until }), '', now).has('until')).toBe(isWrong)
      expect(keyProblems(t, draft({ kind: 'rsa', until }), '', now).size).toBe(0)
    }
  })
  test('that somebody gives has to be there, unless the one of now stays', () => {
    expect(said(keyProblems(t, draft({ way: 'give' }), ' \n', now))).toEqual({ value: t('secrets.key.missing') })
    expect(said(keyProblems(t, draft({ way: 'give' }), '', { ...now, isNeeded: false }))).toEqual({})
    // what was written for a key to make does not stand in the way of one that is given
    expect(said(keyProblems(t, draft({ way: 'give', kind: 'openpgp', until: '2020-01-01' }), 'x', now))).toEqual({})
  })
  test('is sent with what its kind has, and with nothing that was written for another kind', () => {
    expect(keyToMake(draft({ kind: 'secret', user: 'Acme', until: '2028-01-01' }))).toEqual({ kind: 'secret' })
    expect(keyToMake(draft({ kind: 'openpgp', user: ' Acme ', until: '' }))).toEqual({ kind: 'openpgp', user: 'Acme' })
    expect(keyToMake(draft({ kind: 'openpgp', user: 'Acme', until: '2028-01-01' }))).toEqual({ kind: 'openpgp', user: 'Acme', until: '2028-01-01' })
  })
})

test('each kind of key and each use of a step has its own words in each language', () => {
  for (const language of LANGUAGES) {
    const texts = textsOf(language)
    const kinds = kindsFor('sign')
    expect(new Set(kinds.map((kind) => kindWords(texts.t, { kind, bits: null }))).size).toBe(kinds.length)
    expect(kindWords(texts.t, { kind: 'rsa', bits: 3072 })).toContain('3072')
    expect(stepWords(texts.t, { purpose: 'lock' })).not.toBe(stepWords(texts.t, { purpose: 'sign' }))
  }
  expect(kindWords(t, { kind: 'rsa', bits: 3072 })).toBe('RSA, 3072 bits')
})
