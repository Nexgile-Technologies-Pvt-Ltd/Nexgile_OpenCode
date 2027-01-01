/**
 * BIG-3: what the list and the bar of **Take over** show, as one drawing: what goes in with one press and what does not, whom a page was sent to,
 * and what a press did, with Undo as long as it can be taken back.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { PagesToTake, PageTake, PageTakePage, PageToTake } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import type { PagesOf } from '../model'
import { PagesList } from '../PagesList'
import { TakeBar } from '../TakeBar'
import type { ManyPages } from '../use-take'
import { ANSWER, CHAT, page } from './fixtures'

const PLACE = { orgSlug: 'acme', projectKey: 'NEX' }
const [MIA, ADAM] = [{ id: '00000000-0000-4000-8000-00000000000a', name: 'Mia Member' }, { id: '00000000-0000-4000-8000-00000000000b', name: 'Adam Admin' }]
const AT = '2026-12-31T10:00:00.000Z'
const flag = { kind: 'contradicts', reason: 'told', anchor: null, text: 'The handbook says another number' } as const
const nothing = async () => undefined

const many = (over: Partial<ManyPages> = {}): ManyPages => ({ take: null, busy: null, problem: null, begin: nothing, undo: nothing, again: nothing, ...over })
const list = (items: PageToTake[], over: Partial<PagesToTake> = {}): PagesToTake => ({ projectId: MIA.id, title: 'The shop', items, more: 0, mayTake: true, whoMay: [], take: null, ...over })
const drawn = (pages: PagesToTake, of: PagesOf = { chat: CHAT, answer: ANSWER }, next?: string) =>
  render(createElement(PagesList, {
    list: pages, of, place: PLACE, owner: 'views', many: many(),
    pages: { state: { status: 'ready', pages }, reload: () => {}, busy: new Set<string>(), problems: new Map(), said: null, take: async () => null },
    sending: { send: nothing, takeBack: nothing, busy: new Set<string>(), problem: null, said: null },
    onAsk: () => {}, next,
  }))
const at = (html: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(html)?.[1] ?? null
const panel = (html: string, id: string) => new RegExp(`data-take-over-panel="${id}" data-count="(\\d+)"`).exec(html)?.[1] ?? null

describe('the list', () => {
  const own = [page({ proposalId: 'p1' }), page({ proposalId: 'p2', title: 'Pay', flag, flags: 1 }), page({ proposalId: 'p3', title: 'Return' })]

  test('one press takes what has no flag and nobody else has; what this means stands above it', () => {
    const html = drawn(list([...own, page({ proposalId: 'p4', title: 'Voucher', sent: { to: ADAM, by: MIA, at: AT, isToMe: false } }), page({ proposalId: 'p5', title: 'A spec', documentType: 'spec', oneByOne: true })]))
    expect(at(html, 'data-take-over-all-clean')).toBe('2')
    expect(textOf(html)).toContain('Accept all without a flag, 2 pages')
    expect(textOf(html)).toContain('A page has no flag when nothing contradicts it')
    expect([panel(html, 'take-over-flagged'), panel(html, 'take-over-clean'), panel(html, 'take-over-others')]).toEqual(['1', '3', '1'])
    expect(textOf(html)).toContain('It is with Adam Admin, who can accept it. Take it back')
    expect(textOf(html)).toContain('The pages of a spec are accepted one by one here.')
    // whatever waits and is this person's can be sent, also what is with somebody else already
    expect(at(html, 'data-take-over-send')).toBe('5')
  })
  test('those with a flag have a press of their own, which says what becomes of the flags', () => {
    const flagged = (n: number, over: Parameters<typeof page>[0] = {}) => page({ proposalId: `p${n}`, title: `Page ${n}`, flag, flags: 2, ...over })
    // the second agent still looks at one; another one is with Adam, and a third has to be accepted alone
    const html = drawn(list([own[0]!, flagged(2), flagged(3, { isLookedAt: true }), flagged(4, { sent: { to: ADAM, by: MIA, at: AT, isToMe: false } }), flagged(5, { documentType: 'spec', oneByOne: true })]))
    expect([at(html, 'data-take-over-all-clean'), at(html, 'data-take-over-all-flagged'), panel(html, 'take-over-flagged')]).toEqual(['1', '2', '3'])
    expect(textOf(html)).toContain('Accept 2 with their flags')
    expect(textOf(html)).toContain('a flag at a sentence stays open there until somebody decides it')
    expect(html).toContain('aria-describedby="take-over-flags-mean"')
    // for whoever may only read there is none
    expect(at(drawn(list([flagged(2), flagged(3)], { mayTake: false })), 'data-take-over-all-flagged')).toBeNull()
  })
  test('how it goes on stands there once every page is in the project, and not while one waits, is with somebody else, or was never written (WLK-1)', () => {
    const has = (pages: PagesToTake) => textOf(drawn(pages, undefined, 'And now this')).includes('And now this')
    const done = page({ proposalId: 'p1', state: 'taken' })
    expect(has(list([done]))).toBe(true)
    expect(has(list([done, page({ proposalId: 'p2' })]))).toBe(false)
    expect(has(list([done, page({ proposalId: 'p2', flag, flags: 1 })]))).toBe(false)
    expect(has(list([done, page({ proposalId: 'p2', sent: { to: ADAM, by: MIA, at: AT, isToMe: false } })]))).toBe(false)
    expect(has(list([]))).toBe(false)
    expect(textOf(drawn(list([done])))).toContain('All of them are in the project.')
  })
  test('what a run suggested on a page that was there before is named, also when every page of the run is taken over (WLK-2)', () => {
    const RUN = '00000000-0000-4000-8000-0000000000d1'
    const there = [{ documentId: ANSWER, documentType: 'system_design' as const, name: 'system-overview', title: 'System overview', waiting: 3, suggestionId: CHAT }]
    const taken = [page({ state: 'taken', created: { type: 'feature', id: ANSWER, specId: null, specSlug: null, name: 'cancel-an-order' } })]
    const html = drawn(list(taken, { title: null, there }), { run: RUN })
    expect([panel(html, 'take-over-there'), panel(html, 'take-over-clean'), panel(html, 'take-over-taken')]).toEqual(['1', null, '1'])
    expect(textOf(html)).toContain('Changes on 1 page that was there before')
    expect(textOf(html)).toContain('System overview 3 changes wait on the page Review')
    expect(textOf(html)).not.toContain('Nothing waits here any more')
    expect(html).toContain(`href="/o/acme/specs/NEX/design/system-overview?suggestion=${CHAT}"`)
    // a run that wrote no page of its own is no empty list
    const only = drawn(list([], { title: null, there: [{ ...there[0]!, waiting: 1 }] }), { run: RUN })
    expect(only).not.toContain('data-take-over-none')
    expect(textOf(only)).toContain('1 change waits on the page')
    expect(panel(drawn(list(taken, { title: null }), { run: RUN }), 'take-over-clean')).toBe('0')
  })
  test('one alone has a flag, or none waits: there is no press on many', () => {
    const one = drawn(list([own[1]!]))
    expect([at(one, 'data-take-over-all-clean'), at(one, 'data-take-over-all-flagged')]).toEqual([null, null])
    const done = drawn(list([page({ state: 'taken' })]))
    expect([at(done, 'data-take-over-all-clean'), at(done, 'data-take-over-send'), panel(done, 'take-over-taken')]).toEqual([null, null, '1'])
  })
  test('who may only read sees who may, and no button', () => {
    const html = drawn(list(own.map((p) => ({ ...p, of: ADAM, state: 'not_yours' as const, mayRead: true })), { mayTake: false, whoMay: ['Adam Admin'] }))
    expect(html).not.toMatch(/data-page-take=|data-take-over-all-clean|data-take-over-send|data-page-take-back/)
    expect(textOf(html)).toContain('You can read these pages. Adam Admin can accept them.')
  })
  test('a chat with a long name is named with its beginning', () => {
    const html = textOf(drawn(list(own, { title: 'Read the files in Knowledge. Then write this product as 14 pages of features, all in one answer' })))
    expect(html).toContain('Open the chat “Read the files in Knowledge. Then write this product as 14 …”')
  })
  test('what others sent: from whom each came, and nothing about their chat', () => {
    const html = drawn(list([page({ of: ADAM, sent: { to: MIA, by: ADAM, at: AT, isToMe: true } }), page({ proposalId: 'p2', of: ADAM, sent: { to: MIA, by: null, at: AT, isToMe: true } })], { title: null }), { sent: true })
    expect(at(html, 'data-take-over-all-clean')).toBe('2')
    expect(textOf(html)).toContain('Adam Admin sent it to you.')
    expect(textOf(html)).toContain('It was sent to you.')
    expect(textOf(html)).toContain('Others sent them to you.')
    expect(html).not.toContain(`chat=${CHAT}`)
    expect(html).toContain('take-over?sent=1&amp;page=')
    const none = drawn(list([], { title: null }), { sent: true })
    expect(textOf(none)).toContain('Nobody sent you a page that waits.')
  })
})

describe('the bar', () => {
  const one = (over: Partial<PageTakePage> = {}): PageTakePage => ({ messageId: ANSWER, proposalId: 'p1', title: 'Cancel an order', documentType: 'feature', isChange: false, state: 'taken', created: { type: 'feature', id: CHAT, specId: null, specSlug: null, name: 'cancel' }, flag: null, problem: null, stays: [], ...over })
  const take = (pages: PageTakePage[], over: Partial<PageTake> = {}): PageTake => {
    const of = (state: PageTakePage['state']) => pages.filter((p) => p.state === state).length
    return {
      id: CHAT, projectId: MIA.id, state: 'done', startedAt: AT, readAt: AT, doneAt: AT, undoUntil: '2099-01-01T00:00:00.000Z',
      counts: { waiting: of('waiting'), taken: of('taken'), flagged: of('flagged'), failed: of('failed'), back: of('back'), stays: of('stays') },
      holds: { criteria: 12, designs: 1, files: 3 }, pages, ...over,
    }
  }
  const bar = (over: Partial<ManyPages>, mayTake?: boolean) => render(createElement(TakeBar, { many: many(over), place: PLACE, ...(mayTake === undefined ? {} : { mayTake }) }))

  test('says what is there now and what it holds, with Undo; what failed is named with its reason and can be tried again', () => {
    const html = bar({ take: take([one(), one({ proposalId: 'p2', title: 'Pay' }), one({ proposalId: 'p3', title: 'A spec', documentType: 'spec', created: null, state: 'failed', problem: { code: 'forbidden', details: { reason: 'one_by_one' } } }), one({ proposalId: 'p4', title: 'Return', created: null, state: 'flagged', flag: { kind: 'missing', text: 'Who pays?' } })]) })
    const words = textOf(html)
    for (const said of ['2 pages are in the project now, with their text.', '12 criteria, 1 design, linked to 3 files', 'Undo', '1 page could not be taken over:', 'A spec : The pages of a spec are accepted one by one here.', 'Try again', '1 page got a flag in the meantime, and waits for you:', 'Return : Who pays?']) expect(words).toContain(said)
    expect(at(html, 'data-take-bar')).toBe('done')
  })
  test('while it works it says how far, and that one can go on working; there is nothing to undo yet', () => {
    const html = bar({ take: take([one(), one({ proposalId: 'p2', state: 'waiting', created: null }), one({ proposalId: 'p3', state: 'waiting', created: null })], { state: 'working', undoUntil: null, doneAt: null }) })
    expect(textOf(html)).toContain('3 pages are being taken over. 1 of 3 are done. You can go on working meanwhile.')
    expect(html).toContain('role="progressbar"')
    expect(html).not.toContain('data-take-undo')
  })
  test('who may only read by now still reads what was pressed, without a button', () => {
    const html = bar({ take: take([one(), one({ proposalId: 'p2', title: 'Pay', created: null, state: 'failed', problem: { code: 'name_taken', details: {} } })]) }, false)
    expect(textOf(html)).toContain('1 page is in the project now, with its text.')
    expect(textOf(html)).toContain('1 page could not be taken over:')
    expect(html).not.toContain('<button')
  })
  test('after Undo: what is back, and what stays with why', () => {
    const html = bar({ take: take([one({ state: 'back', created: null }), one({ proposalId: 'p2', title: 'Pay', state: 'stays', stays: ['comment', 'text'] })], { state: 'undone', undoUntil: null }) })
    expect(textOf(html)).toContain('1 page is taken back. It waits for you again.')
    expect(textOf(html)).toContain('Pay : Somebody wrote a comment on it. Its text, its name or its place was changed since.')
  })
})
