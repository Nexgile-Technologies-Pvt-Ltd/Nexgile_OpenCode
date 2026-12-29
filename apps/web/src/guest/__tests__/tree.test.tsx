/**
 * QAL-2: what a guest of a part of a project finds: the features with what is under them, a spec once, a search by name, and what they may
 * do said once. The order is the server's (`apps/platform-api/src/specs/guests/__tests__/places.test.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { GuestDocument } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { GuestTree } from '../GuestTree'
import { mayDo } from '../model'
import { documentsIn, guestTree, sameAccess, withWords, type GuestGroup } from '../tree'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const doc = (n: number, title: string, extra: Partial<GuestDocument> = {}): GuestDocument =>
  GuestDocument.parse({ documentId: id(n), title, kind: 'feature', name: null, specId: null, specTitle: null, role: 'viewer', endsOn: '2027-03-23', updatedAt: '2026-12-23T10:00:00.000Z', approval: null, underId: null, written: true, ...extra })
const inSpec = (n: number, spec: number, specTitle: string, title: string, underId: number | null, extra: Partial<GuestDocument> = {}) =>
  doc(n, title, { kind: 'requirements', specId: id(spec), specTitle, underId: underId === null ? null : id(underId), ...extra })

/** Payments (1) with the spec Refunds and the feature Cards (2), which the spec Tokens changes; a note that stands alone. */
const PART = [
  doc(1, 'Payments'),
  inSpec(11, 90, 'Refunds', 'Requirements', 1),
  inSpec(12, 90, 'Refunds', 'Design', 1),
  doc(2, 'Cards', { underId: id(1) }),
  inSpec(13, 91, 'Tokens', 'Requirements', 2, { written: false }),
  doc(3, 'Glossary for auditors', { kind: 'steering' }),
]
const shape = (groups: readonly GuestGroup[]): unknown => groups.map((g) => [g.title, g.documents.length, ...(g.below.length > 0 ? [shape(g.below)] : [])])

describe('the tree', () => {
  test('a feature has the specs that change it and the features under it; a spec stands once with its documents', () => {
    expect(shape(guestTree(PART))).toEqual([['Payments', 1, [['Refunds', 2], ['Cards', 1, [['Tokens', 1]]]]], ['Glossary for auditors', 1]])
    expect(guestTree(PART).map((g) => g.kind)).toEqual(['feature', 'document'])
    expect(guestTree([])).toEqual([])
  })

  test('nothing is lost: a document whose feature waits above in "Waiting for you", or is not theirs, stands by itself', () => {
    const without = PART.filter((d) => d.documentId !== id(1))
    expect(shape(guestTree(without))).toEqual([['Refunds', 2], ['Cards', 1, [['Tokens', 1]]], ['Glossary for auditors', 1]])
    expect(guestTree(without).flatMap(documentsIn)).toHaveLength(without.length)
  })

  test('found by a word of a name, in any case and without accents; with what is above it, and a feature with all that is under it', () => {
    const tree = guestTree([...PART, doc(4, 'Größe und Gewähr'), doc(5, 'Café')])
    expect(shape(withWords(tree, 'tokens'))).toEqual([['Payments', 1, [['Cards', 1, [['Tokens', 1]]]]]])
    expect(shape(withWords(tree, 'PAYMENTS'))).toEqual([['Payments', 1, [['Refunds', 2], ['Cards', 1, [['Tokens', 1]]]]]])
    expect(shape(withWords(tree, '  refunds  design '))).toEqual([['Payments', 1, [['Refunds', 2]]]])
    expect([withWords(tree, 'gewahr'), withWords(tree, 'cafe'), withWords(tree, 'CAFÉ')].map((g) => g.map((x) => x.title))).toEqual([['Größe und Gewähr'], ['Café'], ['Café']])
    expect(withWords(tree, 'nothing of it')).toEqual([])
    expect(withWords(tree, '   ')).toHaveLength(tree.length)
  })

  test('what they may do and until when is one sentence only when it is the same for all', () => {
    expect(sameAccess(PART)).toEqual({ role: 'viewer', endsOn: '2027-03-23' })
    expect(sameAccess([PART[0]!, { ...PART[1]!, role: 'commenter' }])).toBeNull()
    expect(sameAccess([PART[0]!, { ...PART[1]!, endsOn: '2027-03-24' }])).toBeNull()
    expect(sameAccess([])).toBeNull()
  })

  test('an Approver of a page that nobody approves is told that they read it and comment on it', () => {
    const [requirements, page, contract] = [{ ...doc(6, 'Requirements'), kind: 'requirements', role: 'approver' }, { ...doc(7, 'One-page summary'), kind: 'product', role: 'approver' }, { ...doc(8, 'shop-api.yaml'), kind: 'contract', role: 'approver' }] as const
    expect([requirements, page, contract, { ...page, role: 'viewer' as const }].map(mayDo)).toEqual(['approver', 'commenter', 'commenter', 'viewer'])
    expect(sameAccess([page, contract])?.role).toBe('commenter')
    // with a spec comes what nobody approves by itself: the sentence about all of it still says that there is something to approve
    expect(sameAccess([contract, requirements])?.role).toBe('approver')
  })
})

describe('as it is shown', () => {
  const show = (items: readonly GuestDocument[]) => render(<GuestTree id="guest-others" title="Your documents" items={items} org={{ slug: 'acme' }} />)

  test('each document is a link of the guest, named with its spec; what is not finished says so; the access is said once', () => {
    const html = show(PART)
    for (const d of PART) expect(html).toContain(`href="/shared/acme/${d.documentId}"`)
    expect(html).toContain('aria-label="Design: Refunds"')
    // the name that is read aloud begins with the word that is seen
    expect(html).not.toContain('aria-label="Payments')
    expect(textOf(html).split(en('web.guest.home.may.viewer', { date: 'March 23, 2027' })).length).toBe(2)
    expect(html.match(/data-guest-not-finished/g)).toHaveLength(1)
    expect(html).not.toContain('data-guest-find=')
  })

  test('accesses that differ are said at each group, or at each document of a group whose own differ', () => {
    const html = show([PART[0]!, PART[1]!, { ...PART[2]!, role: 'commenter' }, { ...PART[5]!, endsOn: '2027-04-01' }])
    expect(html).not.toContain('data-guest-may')
    expect(textOf(html)).toContain('until April 1, 2027')
    // Payments itself, and the two documents of Refunds
    expect(textOf(html).split('until March 23, 2027').length - 1).toBe(3)
  })

  test('the line of a page that nobody approves does not call its reader an Approver', () => {
    const line = (kind: GuestDocument['kind']) => textOf(show([{ ...doc(7, 'One-page summary'), kind, role: 'approver' }]))
    expect([line('product'), line('design')].map(said => [said.includes(en('specs.guests.role.approver')), said.includes(en('specs.guests.role.commenter'))])).toEqual([[false, true], [true, false]])
  })

  test('one document alone: its own line, no sentence about "everything"', () => {
    const text = textOf(show([PART[0]!]))
    expect(text).toContain(en('specs.guests.role.viewer'))
    expect(text).not.toContain('everything')
  })

  test('from a dozen on there is a field to find one; a name is text, never markup', () => {
    const html = show(Array.from({ length: 12 }, (_, n) => doc(n + 1, `<img src=x onerror=alert(${n})>`)))
    expect(html).toContain('data-guest-find=')
    expect(textOf(html)).toContain(en('web.guest.home.find'))
    expect(html).not.toContain('<img')
  })
})
