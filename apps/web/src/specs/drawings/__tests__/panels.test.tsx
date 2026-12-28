/** KNW-5: what stands beside a drawing (its criteria, its comments, its versions), the list of a project, and who may ask for one. */
import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import { DrawingDetail, type DrawingComment, type DrawingVersion, type SpecsAction } from '@nexgile/platform-client'
import { en, ORG_ID, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { drawingRequest, type DrawingWay } from '../ask-agent'
import { CommentsAreBeside, DrawingAbout, DrawingVersions } from '../DrawingAbout'
import { DrawingComments } from '../DrawingComments'
import { DrawingsList } from '../DrawingsList'
import { mayDraw } from '../make-from-document'
import { numberedComments } from '../model'
import { WhatItShows } from '../WhatItShows'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const AT = '2026-12-01T10:00:00.000Z'
const version = (over: Partial<DrawingVersion> = {}): DrawingVersion => ({ number: 1, isByAgent: true, note: '', madeBy: { id: id(1), name: 'Olivia Owner' }, madeAt: AT, keptAt: AT, marks: ['4.1', '4.2'], reaches: [], slides: null, ...over })
const comment = (n: number, over: Partial<DrawingComment> = {}): DrawingComment => ({ id: id(100 + n), version: 1, body: `Comment ${n}`, place: null, author: { id: id(2), name: 'Mia Member' }, createdAt: AT, doneAt: null, doneBy: null, mayDelete: false, ...over })
const drawing = (over: Partial<DrawingDetail> = {}): DrawingDetail =>
  DrawingDetail.parse({
    id: id(10), projectId: PROJECT_ID, kind: 'clickable', title: 'The cart on a phone', document: { id: id(20), kind: 'requirements', title: 'Cart', specSlug: 'cart', name: null }, requirement: '4',
    version: 1, isDraft: false, openComments: 0, updatedAt: AT, requirementTitle: 'Two carts become one',
    criteria: [{ id: '4.1', text: 'WHEN a customer signs in THEN the shop SHALL add up both carts' }, { id: '4.2', text: 'The higher number wins' }, { id: '4.3', text: 'A failed merge keeps the cart' }],
    versions: [version()], comments: [], may: { comment: true, edit: true }, ...over,
  })
const html = (element: ReactElement) => render(element).replaceAll('<!-- -->', '')
const nothing = () => {}

describe('What it shows', () => {
  const shows = (of: DrawingDetail, over: Partial<Parameters<typeof WhatItShows>[0]> = {}) =>
    html(<WhatItShows drawing={of} version={of.versions[0]!} drawn="Cart 4" marked={null} away={null} onShow={nothing} onAdd={nothing} {...over} />)

  test('each criterion that a part carries in its words, and by name the one that none does', () => {
    const page = shows(drawing())
    expect(page).toContain('data-drawing-shows="2"')
    expect(textOf(page)).toContain('Cart 4.1')
    expect(textOf(page)).toContain('WHEN a customer signs in THEN the shop SHALL add up both carts')
    expect(textOf(page)).toContain(en('specs.drawings.shows.missing_one', { criteria: '4.3' }))
    expect(page).toContain('data-drawing-add')
  })
  test('the marked one is pressed, and says when its part is on another screen', () => {
    const page = shows(drawing(), { marked: '4.2', away: '4.2' })
    expect(page.match(/aria-pressed="true"[^>]*data-drawing-criterion="([^"]+)"/)?.[1]).toBe('4.2')
    expect(page).toContain(en('specs.drawings.shows.hidden'))
    expect(shows(drawing(), { marked: '4.2' })).not.toContain('data-drawing-away')
  })
  test('nobody is offered to add one who may not, nothing stands there without a document, and a text without criteria says so', () => {
    expect(shows(drawing(), { onAdd: null })).not.toContain('data-drawing-add')
    expect(shows(drawing({ document: null, requirement: null, criteria: [] }))).toBe('')
    expect(textOf(shows(drawing({ criteria: [] })))).toContain(en('specs.drawings.shows.noCriteria'))
    expect(textOf(shows(drawing({ versions: [version({ marks: [] })] })))).toContain(en('specs.drawings.shows.none'))
  })
  test('of many that are missing eight are named, and the others are a number', () => {
    const criteria = Array.from({ length: 12 }, (_, i) => ({ id: `4.${i + 1}`, text: `Criterion ${i + 1}` }))
    const words = textOf(shows(drawing({ criteria, versions: [version({ marks: ['4.1'] })] })))
    expect(words).toContain('4.9')
    expect(words).not.toContain('4.10')
    expect(words).toContain(en('specs.drawings.shows.more_other', { count: 3 }))
  })
  test('words of the text that look like markup stay words', () => {
    const page = shows(drawing({ criteria: [{ id: '4.1', text: '<img src=x onerror=alert(1)>' }] }))
    expect(page).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(page).not.toContain('<img')
  })
})

describe('Comments', () => {
  const comments = (of: DrawingDetail, over: Partial<Parameters<typeof DrawingComments>[0]> = {}) =>
    html(<DrawingComments client={{} as SpecsClient} params={{ orgId: ORG_ID, drawingId: of.id }} drawing={of} version={1} comments={numberedComments(of.comments)} chosen={null} writing={null} isSlides={false} onWrite={nothing} onStop={nothing} onAnyPlace={nothing} onShow={nothing} reload={async () => {}} onSay={nothing} {...over} />)

  test('without any it says how to begin; who may not comment sees nothing of it', () => {
    expect(textOf(comments(drawing()))).toContain(en('specs.drawings.comments.none'))
    expect(comments(drawing({ may: { comment: false, edit: false } }))).toBe('')
  })
  test('the open ones first with their number and place, the done ones in a fold', () => {
    const place = { x: 0.5, y: 0.5, words: 'Go to the cart', criterion: '4.1', slide: null }
    const page = comments(drawing({ comments: [comment(1, { doneAt: AT, doneBy: { id: id(1), name: 'Olivia Owner' } }), comment(2, { place }), comment(3)] }))
    const words = textOf(page)
    expect(words.indexOf('Comment 2')).toBeLessThan(words.indexOf('Comment 1'))
    expect(words).toContain(en('specs.drawings.comments.at', { words: 'Go to the cart' }))
    expect(page).toContain('<details')
    expect(words).toContain(en('specs.drawings.comments.done_one', { count: 1 }))
  })
  test('a comment of an earlier version says so in a sentence of its own, after the one that names its place', () => {
    const place = { x: 0.5, y: 0.5, words: 'Go to the cart', criterion: '4.1', slide: null }
    const words = textOf(comments(drawing({ comments: [comment(1, { place }), comment(2, { version: 2 })] }), { version: 2 }))
    expect(words).toContain(`${en('specs.drawings.comments.at', { words: 'Go to the cart' })} ${en('specs.drawings.comments.onVersion', { version: 1 })}`)
    expect(words).not.toContain(en('specs.drawings.comments.onVersion', { version: 2 }))
  })
  test('delete stands only at those that the person may delete, and Mark as done only for who may comment', () => {
    const both = [comment(1, { mayDelete: true }), comment(2)]
    const page = comments(drawing({ comments: both }))
    expect(page.match(new RegExp(en('specs.drawings.comments.deleteOf', { number: 1 }), 'g'))).toHaveLength(1)
    expect(page).not.toContain(en('specs.drawings.comments.deleteOf', { number: 2 }))
    const reader = comments(drawing({ comments: both.map((c) => ({ ...c, mayDelete: false })), may: { comment: false, edit: false } }))
    expect(reader).toContain('Comment 1')
    expect(reader).not.toContain(en('specs.drawings.comments.markDoneOf', { number: 1 }))
  })
})

test('Connections says what it draws and leads there; without the right to open the document the name alone', () => {
  const page = html(<DrawingAbout drawing={drawing()} textHref="/o/acme/specs/SHOP/specs/cart" />)
  expect(page).toContain('href="/o/acme/specs/SHOP/specs/cart"')
  expect(html(<DrawingAbout drawing={drawing()} textHref={null} />)).not.toContain('href=')
})

test('Comments says how many are open, and that they stand beside the drawing', () => {
  expect(textOf(html(<CommentsAreBeside open={2} />))).toContain(en('specs.drawings.comments.beside', { count: 2 }))
  expect(textOf(html(<CommentsAreBeside open={0} />))).toContain(en('specs.drawings.comments.besideNone'))
})

test('History: each version with who made it and what changed; an earlier one can be brought back, a draft and the newest cannot', () => {
  const of = drawing({ version: 3, versions: [version({ number: 3, keptAt: null, note: 'The button says Log in' }), version({ number: 2, isByAgent: false, madeBy: null }), version({ number: 1 })] })
  const page = html(<DrawingVersions drawing={of} version={of.versions[0]!} busy={false} onSee={nothing} onBringBack={nothing} />)
  const words = textOf(page)
  expect(words).toContain('The button says Log in')
  expect(words).toContain(en('specs.drawings.draft.short'))
  expect(words).toContain(en('specs.drawings.nobody'))
  expect([1, 2, 3].map((number) => page.includes(en('specs.drawings.versions.bringBackOf', { version: number })))).toEqual([true, true, false])
  expect(html(<DrawingVersions drawing={of} version={of.versions[0]!} busy={false} onSee={nothing} onBringBack={null} />)).not.toContain(en('specs.drawings.versions.bringBackOf', { version: 1 }))
})

describe('the list of a project', () => {
  const list = (over: { items?: DrawingDetail[]; enabled?: boolean; mayEdit?: boolean } = {}) =>
    html(<DrawingsList client={{} as SpecsClient} orgId={ORG_ID} orgSlug="acme" project={{ id: PROJECT_ID, key: 'SHOP' }} read={{ status: 'ready', value: { items: [], enabled: true, mayEdit: true, ...over } } as never} reload={async () => {}} />)

  test('a row says what it draws, its version and open comments, and leads to its page', () => {
    const page = list({ items: [drawing({ openComments: 2, isDraft: true })] })
    expect(page).toContain(`/o/acme/specs/SHOP/knowledge/drawings/${id(10)}`)
    const words = textOf(page)
    for (const said of ['The cart on a phone', 'Cart 4', en('specs.drawings.list.comments_other', { count: 2 }), en('specs.drawings.draft.short')]) expect(words).toContain(said)
  })
  test('without any, who may edit gets the ways to begin, who reads is told that there is none, and switched off it says so', () => {
    expect(textOf(list())).toContain(en('specs.drawings.empty.title'))
    const reader = textOf(list({ mayEdit: false }))
    expect(reader).toContain(en('specs.drawings.empty.nothing'))
    expect(reader).not.toContain(en('specs.drawings.upload.open'))
    const off = textOf(list({ enabled: false }))
    expect(off).toContain(en('specs.drawings.errors.off'))
    expect(off).not.toContain(en('specs.drawings.upload.open'))
  })
})

describe('asking the agent', () => {
  test('a request names the drawing by its number and version, and never repeats words out of its page', () => {
    const of = drawing()
    const ways: DrawingWay[] = ['change', 'repair', 'take', 'add', 'slides']
    const t = ((key: string, values?: Record<string, unknown>) => en(values?.count === undefined ? key : key === 'specs.drawings.ask.add' ? `${key}_${values.count === 1 ? 'one' : 'other'}` : key, values)) as never
    for (const way of ways) expect(drawingRequest(t, way, of, 3, ['4.3'])).toContain(`${id(10)}, version 3`)
    expect(drawingRequest(t, 'add', of, 1, ['4.3'])).toContain('4.3')
    expect(drawingRequest(t, 'take', of, 1)).toContain('“Cart”, requirement 4')
  })
  test('who may edit the document may ask, also while it is approved; not with a shared one, nor where there is nothing to draw, nor without the agent', () => {
    const ctx = (over: object) => ({ orgId: ORG_ID, kind: 'requirements', allowed: ['document.edit'] as SpecsAction[], shared: false, locked: false, ...over }) as Parameters<typeof mayDraw>[0]
    const on = () => true
    expect(mayDraw(ctx({}), on)).toBe(true)
    expect(mayDraw(ctx({ locked: true, allowed: ['suggestion.decide'] }), on)).toBe(true)
    expect(mayDraw(ctx({ allowed: ['document.read', 'document.comment'] }), on)).toBe(false)
    expect(mayDraw(ctx({ shared: true }), on)).toBe(false)
    expect(mayDraw(ctx({ kind: 'knowledge' }), on)).toBe(false)
    expect(mayDraw(ctx({}), () => false)).toBe(false)
  })
})
