/** SHW-2: what Settings, Previews says of each address, and which rules end some. The page with a server behind it is in apps/web/e2e/previews-share.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import { en } from '../../specs/__tests__/fixtures'
import { isSameRules, isStricter, nameOfPreview, openToWords, reachesFor, rulesWithTheirs, visitorWords } from '../pages/previews-model'

const t = en as unknown as TFunction
const person = (displayName: string | null, userId = String(displayName)) => ({ userId, displayName })

describe('one address', () => {
  test('is called as its chat, else by its port and name', () => {
    expect(nameOfPreview({ title: 'Voucher <b>', name: 'brave-otter-41', port: 5173 }, t)).toBe('Voucher <b>')
    for (const title of [null, '  ']) expect(nameOfPreview({ title, name: 'brave-otter-41', port: 5173 }, t)).toBe('Port 5173, brave-otter-41')
  })
  test('says to whom it is open', () => {
    const words = (audience: 'workspace' | 'people' | 'org' | 'public', people = 0) => openToWords({ audience, people: Array.from({ length: people }, (_, i) => person(`P${i}`)) }, 'Acme Dev', t)
    expect([words('workspace'), words('people', 1), words('people', 2), words('org'), words('public')]).toEqual(['People of the workspace', '1 named person', '2 named people', 'Everybody in Acme Dev', 'Everybody who has the password'])
  })
  test('says who came, and how many more', () => {
    const words = (visitors: Array<string | null>, visitorCount: number, guestVisits = 0) => visitorWords({ visitors: visitors.map((name) => person(name)), visitorCount, guestVisits }, 'en', t)
    expect(words([], 0)).toBe('Nobody yet')
    expect(words(['Olivia', 'Victor'], 2)).toBe('Olivia and Victor')
    expect(words(['Olivia', null, 'Mia'], 9)).toBe('Olivia, Unnamed member, Mia, and 6 more')
    expect(words([], 0, 1)).toBe('1 time with the password')
    expect(words(['Olivia'], 1, 3)).toBe('Olivia · 3 times with the password')
  })
})

describe('the rules', () => {
  const usual = { owners: 'org', editors: 'org', days: 7 } as const
  test('ask before something ends with them', () => {
    expect(isStricter(usual, { ...usual, owners: 'public' })).toBe(false)
    expect(isStricter(usual, usual)).toBe(false)
    for (const next of [{ owners: 'people' }, { editors: 'nobody' }, { days: 6 }] as const) expect(isStricter(usual, { ...usual, ...next })).toBe(true)
    // one goes further, the other ends some
    expect(isStricter(usual, { owners: 'public', editors: 'workspace', days: 7 })).toBe(true)
  })
  test('that somebody else saved meanwhile stay, but for what was chosen here', () => {
    const theirs = { owners: 'public', editors: 'org', days: 5 } as const
    expect(rulesWithTheirs(usual, { ...usual, editors: 'people' }, theirs)).toEqual({ owners: 'public', editors: 'people', days: 5 })
    expect(rulesWithTheirs(usual, { ...usual, days: 2 }, theirs)).toEqual({ ...theirs, days: 2 })
    expect(isSameRules(rulesWithTheirs(usual, { ...usual, days: 5 }, theirs), theirs)).toBe(true)
    expect(isSameRules(rulesWithTheirs(usual, { ...usual, days: 4 }, theirs), theirs)).toBe(false)
  })
  test('of a personal space name nobody else, and show what was chosen', () => {
    expect(reachesFor(false, 'org')).toEqual(['nobody', 'workspace', 'people', 'org', 'public'])
    expect(reachesFor(true, 'workspace')).toEqual(['nobody', 'workspace', 'public'])
    expect(reachesFor(true, 'org')).toEqual(['nobody', 'workspace', 'org', 'public'])
  })
})
