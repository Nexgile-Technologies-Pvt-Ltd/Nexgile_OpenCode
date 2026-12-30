/**
 * BIG-1 in the web app, rendered with `react-dom/server` and the real English strings: the word before the project is full (with the
 * weeks that are left, when it is full, who may divide), what can go with each reason, and the parts of a product that somebody may
 * choose for a project of their own.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { MAY_GO_REASONS, type MayGo, type MayGoList, type RoomLeft } from '@nexgile/platform-client'
import { project, render, textOf } from '../../__tests__/fixtures'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { BRANCHES_SHOWN, branchesOf, branchesShown, branchFault, idsIn } from '../branches'
import { BranchChoice } from '../DivideProjectDialog'
import { MayGoRows } from '../MayGoDialog'
import { RoomNotice, type RoomOf } from '../RoomNotice'

const EVIL = '<b>Müller</b> 💳 שלום'
const client = {} as SpecsClient
const org = { orgId: 'o', slug: 'acme-dev', personal: false, role: 'member' as const }
const notice = (room: RoomLeft | null, of: RoomOf = 'features', role: 'owner' | 'member' | 'viewer' = 'owner') => render(createElement(RoomNotice, { of, room, org: { ...org, role: role as never }, project: project(), client }))
const room = (used: number, weeksLeft: number | null = null): RoomLeft => ({ used, max: 1_000, weeksLeft })

describe('the word before the project is full', () => {
  test('nothing while there is room enough', () => {
    expect(notice(null)).toBe('')
  })
  test('how much is used, how long the rest lasts, what helps, and both ways out', () => {
    const html = notice(room(912, 5))
    expect(textOf(html)).toContain('912 of 1,000 features. At this speed the room is used up in about 5 weeks.')
    expect(textOf(html)).toContain('Join features that say the same, retire what is gone, or divide the product into two projects.')
    expect(html).toContain('data-room-may-go')
    expect(html).toContain('data-room-divide')
    // the section has the same words for its name, so that a screen reader finds it among the parts of the page
    expect(html).toContain('aria-label="912 of 1,000 features. At this speed the room is used up in about 5 weeks."')
    expect(textOf(notice(room(950, 1)))).toContain('in about 1 week.')
    expect(textOf(notice(room(900)))).toContain('900 of 1,000 features. Nothing stops today.')
  })
  test('a full project says that no more fit, and that what is there can be changed; not how many weeks', () => {
    const text = textOf(notice(room(1_000, 1)))
    expect(text).toContain('1,000 of 1,000 features. No more fit.')
    expect(text).toContain('What is there stays and can be changed.')
    expect(text).not.toContain('week')
    expect(text).not.toContain('Nothing stops today')
  })
  test('designs have words of their own: a design cannot be retired', () => {
    for (const used of [905, 1_000]) {
      const text = textOf(notice(room(used), 'designs'))
      expect(text).toContain(`${used === 905 ? '905' : '1,000'} of 1,000 designs.`)
      expect(text).toMatch(/delete designs that nobody needs/i)
      expect(text.toLowerCase()).not.toContain('retire')
    }
  })
  test('who may make no project gets no button for one, and still sees what can go', () => {
    const html = notice(room(912), 'features', 'viewer')
    expect(html).toContain('data-room-may-go')
    expect(html).not.toContain('data-room-divide')
  })
})

describe('what can go', () => {
  const item = (n: number, reason: MayGo['reason'], o: Partial<MayGo> = {}): MayGo => ({ id: `id-${n}`, name: `feature-${n}`, title: `Feature ${n}`, reason, updatedAt: '2025-10-01T10:00:00.000Z', ...o })
  const rows = (list: MayGoList, of: RoomOf = 'features') => render(createElement(MayGoRows, { of, list, pathOf: (name: string) => `/p/${name}` }))

  test('nothing stands out: it says why, and not that these may go', () => {
    for (const of of ['features', 'designs'] as const) {
      const text = textOf(rows({ items: [], count: 0 }, of))
      expect(text).toContain('Nothing stands out.')
      expect(text).not.toContain('may not be needed')
    }
  })
  test('each reason is a part with its number, the clearest first, whatever the order of the list', () => {
    const html = rows({ items: [...MAY_GO_REASONS].reverse().map((reason, n) => item(n, reason)), count: 5 })
    expect([...html.matchAll(/data-may-go-reason="([^"]+)"/g)].map((m) => m[1])).toEqual([...MAY_GO_REASONS])
    expect(textOf(html)).toContain('Nobody wrote in them (1)')
    expect(html).not.toContain('data-may-go-first')
  })
  test('one with the title of another names both, each with its page; a title is text, never markup', () => {
    const html = rows({ items: [item(1, 'same_title', { title: EVIL, other: { id: 'id-9', name: 'feature-9', title: EVIL } })], count: 1 })
    expect(html).toContain('href="/p/feature-1"')
    expect(html).toContain('href="/p/feature-9"')
    expect(html).toContain('&lt;b&gt;Müller&lt;/b&gt; 💳 שלום')
    expect(html).not.toContain('<b>')
  })
  test('of a longer list it says how many are shown', () => {
    expect(textOf(rows({ items: [item(1, 'quiet'), item(2, 'quiet')], count: 240 }))).toContain('The first 2 of 240.')
  })
})

const node = (id: string, parentId: string | null, title = id) => ({ id, parentId, title })
// Shop > (Basket > Vouchers > Rules; Checkout; Accounts)
const SHOP = [node('basket', null, 'Basket'), node('vouchers', 'basket'), node('rules', 'vouchers'), node('checkout', null, 'Checkout'), node('accounts', null, 'Accounts')]

describe('the parts of a product', () => {
  test('the features at the top, each with all that is below it, those furthest below first', () => {
    expect(branchesOf(SHOP)).toEqual([
      { id: 'basket', title: 'Basket', ids: ['rules', 'vouchers', 'basket'] },
      { id: 'checkout', title: 'Checkout', ids: ['checkout'] },
      { id: 'accounts', title: 'Accounts', ids: ['accounts'] },
    ])
  })
  test('where all of the product stands under one feature, the parts are those below it, however deep that is', () => {
    const under = [node('all', null), node('more', 'all'), ...SHOP.map((n) => ({ ...n, parentId: n.parentId ?? 'more' }))]
    expect(branchesOf(under).map((b) => b.id)).toEqual(['basket', 'checkout', 'accounts'])
  })
  test('no feature at all, one alone, and a chain have at most one part', () => {
    expect(branchesOf([])).toEqual([])
    expect(branchesOf([node('one', null)])).toEqual([{ id: 'one', title: 'one', ids: ['one'] }])
    expect(branchesOf([node('a', null), node('b', 'a'), node('c', 'b')])).toEqual([{ id: 'c', title: 'c', ids: ['c'] }])
  })
  test('nothing goes, or nothing would stay: both are refused before anything is sent', () => {
    const branches = branchesOf(SHOP)
    expect(branchFault(branches, new Set())).toBe('none')
    expect(branchFault(branches, new Set(['basket']))).toBeNull()
    expect(branchFault(branches, new Set(['basket', 'checkout', 'accounts']))).toBe('all')
    expect(branchFault(branchesOf([node('one', null)]), new Set(['one']))).toBe('all')
    expect(idsIn(branches, new Set(['accounts', 'basket']))).toEqual(['rules', 'vouchers', 'basket', 'accounts'])
  })
  test('of 1,000 at the top the first are shown; the search finds the others, and a chosen one stays in sight', () => {
    const many = branchesOf(Array.from({ length: 1_000 }, (_, n) => node(`f${n}`, null, `Feature ${n + 1}`)))
    expect(branchesShown(many, '', new Set(), 'en')).toMatchObject({ shown: { length: BRANCHES_SHOWN }, more: 1_000 - BRANCHES_SHOWN })
    const chosen = branchesShown(many, '', new Set(['f700']), 'en')
    expect(chosen.shown.at(-1)?.id).toBe('f700')
    expect(chosen.more).toBe(1_000 - BRANCHES_SHOWN - 1)
    expect(branchesShown(many, 'feature 99', new Set(['f700']), 'en').shown.map((b) => b.title)).toEqual(['Feature 99', 'Feature 701', ...Array.from({ length: 10 }, (_, n) => `Feature ${990 + n}`)])
    expect(branchesShown(many, 'nothing like it', new Set(), 'en')).toEqual({ shown: [], more: 0 })
  })
})

describe('the choice of parts', () => {
  const choice = (nodes: Parameters<typeof branchesOf>[0], chosen: string[] = [], error: string | null = null, busy = false) =>
    render(createElement(BranchChoice, { branches: branchesOf(nodes), chosen: new Set(chosen), error, busy, onChoose: () => {} }))
  test('each part with how many stand below it, and how many features go in all', () => {
    const html = choice(SHOP, ['basket'])
    expect(textOf(html)).toContain('Basket 2 features below')
    expect(textOf(html)).toContain('3 of 5 features go into the new project.')
    expect(html).toContain('data-divide-going="3"')
    // a short list has no search
    expect(html).not.toContain('data-divide-search')
  })
  test('what is missing is said and read out; while it is sent nothing can be changed', () => {
    expect(choice(SHOP, [], 'Choose at least one part.')).toMatch(/aria-invalid="true".*role="alert"[^>]*>Choose at least one part\./s)
    expect(choice(SHOP, ['basket'], null, true)).toMatch(/<fieldset[^>]* disabled=""/)
  })
  test('a long list has a search, and says how many it does not show; a title is text', () => {
    const html = choice(Array.from({ length: 150 }, (_, n) => node(`f${n}`, null, n === 0 ? EVIL : `Feature ${n}`)))
    expect(html).toContain('data-divide-search')
    expect(html).toContain('data-divide-more="50"')
    expect(html).toContain('&lt;b&gt;Müller')
  })
})
