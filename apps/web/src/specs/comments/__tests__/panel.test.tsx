/**
 * SPC-05: the Comments panel: its filters (Open, Resolved, Mine, Mentions me) and counts, document order, unread dots,
 * orphaned and whole-document threads, empty, loading and failed states; the store the panel and the highlights share
 * (all pages read, `comment.changed` of this document only, settled); thread links; failures in words; drafts.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError, type SpecCommentThread } from '@nexgile/platform-client'
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { render, textOf } from '../../__tests__/fixtures'
import { useSpecSidePanelRequest } from '../../editor/registries'
import { COMMENTS_PANEL_ID, openThread, startComment } from '../attach'
import { CommentsPanelView, type CommentsPanelViewProps } from '../CommentsPanel'
import { plainSnippet } from '../read-markdown'
import { commentErrorKey, COMMENT_FILTERS, draftKey, inDocumentOrder, inFilter, sessionDrafts, threadLink, threadOfSearch, unsentIn, type CommentFilter } from '../model'
import { createCommentStore } from '../store'
import { ANA, BEN, CHEN, comment, DOCUMENT, thread } from './fixtures'

const noop = () => undefined

function view(threads: SpecCommentThread[], extra: Partial<CommentsPanelViewProps> = {}, userId = ANA): string {
  const filter = extra.filter ?? 'open'
  const counts = Object.fromEntries(COMMENT_FILTERS.map((f) => [f, threads.filter((x) => inFilter(x, f, userId)).length])) as Record<CommentFilter, number>
  return render(
    createElement(CommentsPanelView, {
      status: 'ready',
      shown: threads.filter((x) => inFilter(x, filter, userId)),
      filter,
      counts,
      placed: new Set(threads.map((x) => x.id)),
      canComment: true,
      notice: null,
      thread: null,
      newComment: null,
      onFilter: noop,
      onOpen: noop,
      onRetry: noop,
      ...extra,
    }),
  )
}

describe('filters and order', () => {
  const mine = thread({ createdBy: ANA })
  const replied = thread({ createdBy: BEN, comments: [comment({ authorUserId: BEN }), comment({ authorUserId: ANA })] })
  const mentioning = thread({ createdBy: BEN, comments: [comment({ authorUserId: BEN, mentions: [ANA] })] })
  const others = thread({ createdBy: CHEN, comments: [comment({ authorUserId: CHEN })] })
  const resolved = thread({ createdBy: ANA, status: 'resolved' })

  test('Open and Resolved by status; Mine holds open threads Ana started or wrote in; Mentions me, open ones naming her', () => {
    const all = [mine, replied, mentioning, others, resolved]
    expect(all.filter((x) => inFilter(x, 'open', ANA))).toEqual([mine, replied, mentioning, others])
    expect(all.filter((x) => inFilter(x, 'resolved', ANA))).toEqual([resolved])
    expect(all.filter((x) => inFilter(x, 'mine', ANA))).toEqual([mine, replied])
    expect(all.filter((x) => inFilter(x, 'mentions', ANA))).toEqual([mentioning])
  })

  test('a change made on a published page is not Mine for the person who stands behind it, until they answer (#1117)', () => {
    const page = { authorUserId: ANA, source: 'automation', sourceRef: { automationName: 'Confluence', publishedPage: true } } as const
    const changed = thread({ createdBy: ANA, comments: [comment(page)] })
    const answered = thread({ createdBy: ANA, comments: [comment(page), comment({ authorUserId: ANA })] })
    expect([changed, answered].map((x) => inFilter(x, 'open', ANA))).toEqual([true, true])
    expect([changed, answered].map((x) => inFilter(x, 'mine', ANA))).toEqual([false, true])
  })

  test('placed threads by where their text starts, then the rest by when they were started', () => {
    const a = { id: 'a', createdAt: '2026-12-02T10:00:03Z' }
    const b = { id: 'b', createdAt: '2026-12-02T10:00:01Z' }
    const c = { id: 'c', createdAt: '2026-12-02T10:00:02Z' }
    const d = { id: 'd', createdAt: '2026-12-02T10:00:00Z' }
    expect(inDocumentOrder([a, b, c, d], new Map([['a', 5], ['c', 40]])).map((x) => x.id)).toEqual(['a', 'c', 'd', 'b'])
  })

  test('a thread for members only is marked in the list', () => {
    expect(view([mine])).not.toContain('data-comment-members-only')
    expect(textOf(view([thread({ membersOnly: true })]))).toContain('Members only')
  })

  test('From a Word file is there where it is offered', () => {
    expect(view([mine])).not.toContain('data-comments-from-word')
    expect(textOf(view([mine], { onFromWord: noop }))).toContain('From a Word file…')
  })

  test('the panel: filters as toggle buttons with counts, the open count in the heading, threads in the order given', () => {
    const markup = view([mine, replied, mentioning, others, resolved])
    expect(markup).toMatch(/aria-pressed="true"[^>]*data-comments-filter="open"/)
    expect(markup).toMatch(/aria-pressed="false"[^>]*data-comments-filter="resolved"/)
    expect(textOf(markup)).toContain('Comments (4 open)')
    expect(textOf(markup)).toContain('Open 4')
    expect(textOf(markup)).toContain('Resolved 1')
    expect(textOf(markup)).toContain('Mine 2')
    expect(textOf(markup)).toContain('Mentions me 1')
    const ids = [...markup.matchAll(/data-comment-thread-item="([^"]+)"/g)].map((m) => m[1])
    expect(ids).toEqual([mine.id, replied.id, mentioning.id, others.id])
  })
})

describe('a thread in the list', () => {
  test('an unread dot (not colour alone: it is named), replies, the quote and a plain one-line snippet', () => {
    const th = thread({ unread: true, comments: [comment({ body: `**Ask** @[Ben Ortiz](user:${BEN})\nabout [this](https://x.test)` }), comment(), comment()] })
    const markup = view([th])
    expect(markup).toContain('data-comment-unread=""')
    expect(markup).toContain('data-comment-unread-dot=""')
    expect(markup).toContain('aria-label="Unread"')
    expect(textOf(markup)).toContain('2 replies')
    expect(textOf(markup)).toContain('lock the account')
    expect(textOf(markup)).toContain('Ask @Ben Ortiz about this')
    // the button is named by what it shows, so that a screen reader reads the comment too
    expect(markup).not.toMatch(/<button[^>]*aria-label="[^"]*Ana Silva/)
    expect(view([thread()])).not.toContain('data-comment-unread-dot')
    expect(plainSnippet('x'.repeat(200), 10)).toBe(`${'x'.repeat(9)}…`)
  })

  test('orphaned, whole-document, not-yet-placed and deleted first comments say so', () => {
    expect(textOf(view([thread({ orphanedAt: '2026-12-02T11:00:00Z' })], { placed: new Set() }))).toContain('Text removed')
    // its text is back in the document
    expect(textOf(view([thread({ orphanedAt: '2026-12-02T11:00:00Z' })]))).not.toContain('Text removed')
    const answered = thread()
    expect(textOf(view([answered]))).not.toContain('Text changed')
    expect(textOf(view([answered], { changed: new Set([answered.id]) }))).toContain('Text changed')
    expect(textOf(view([thread({ anchor: { type: 'document' } })]))).toContain('On the whole document')
    expect(textOf(view([thread()], { placed: new Set() }))).toContain('Finding the text…')
    expect(textOf(view([thread({ comments: [comment({ body: '', deletedAt: '2026-12-02T11:00:00Z' })] })]))).toContain('Comment deleted')
  })

  test('empty, loading and failed states; a notice', () => {
    expect(textOf(view([]))).toContain('No open comments. Select some text and choose Comment to start one.')
    expect(textOf(view([], { canComment: false }))).toContain('No comments here.')
    expect(textOf(view([], { filter: 'resolved' }))).toContain('No comments here.')
    const loading = view([], { status: 'loading' })
    expect(loading).toContain('aria-busy="true"')
    expect(textOf(loading)).toContain('Loading comments…')
    const failed = view([], { status: 'error' })
    expect(failed).toContain('data-comments-retry=""')
    expect(textOf(failed)).toContain('Comments couldn’t be loaded.'.replace('’', "'"))
    expect(textOf(view([], { notice: 'specs.comments.new.tooLong' }))).toContain('The selected text is too long to comment on.')
  })

  test('500 threads draw in well under the 300 ms the panel has', () => {
    const many = Array.from({ length: 500 }, (_, i) => thread({ comments: [comment({ body: `Comment ${i} with **some** text` }), comment()] }))
    view(many)
    const started = performance.now()
    const markup = view(many)
    const took = performance.now() - started
    expect((markup.match(/data-comment-thread-item=/g) ?? []).length).toBe(500)
    expect(took).toBeLessThan(300)
  })
})

describe('the store the panel and the highlights share', () => {
  test('reads every page of the document (open and resolved), and reads again once for a burst of its own events', async () => {
    const calls: unknown[] = []
    const pages = [{ items: [thread({ id: 't1' })], nextCursor: 'c2' }, { items: [thread({ id: 't2', status: 'resolved' })], nextCursor: null }]
    let index = 0
    const client = {
      call: async (_route: string, input: unknown) => {
        calls.push(input)
        return pages[index++ % 2]
      },
    }
    let onEvent: ((e: ProjectEvent) => void) | null = null
    let closed = false
    const subscribe = ((_org: string, _project: string, fn: (e: ProjectEvent) => void) => {
      onEvent = fn
      return { close: () => void (closed = true) }
    }) as never
    const store = createCommentStore({ client: client as never, orgId: 'o', documentId: DOCUMENT, subscribe })
    await store.refresh()
    expect(store.loaded()).toBe(true)
    expect(store.list().map((x) => x.id)).toEqual(['t1', 't2'])
    expect(calls).toEqual([
      { params: { orgId: 'o', documentId: DOCUMENT }, query: { status: 'all', limit: 500 } },
      { params: { orgId: 'o', documentId: DOCUMENT }, query: { status: 'all', limit: 500, cursor: 'c2' } },
    ])
    const stop = store.watch('p')
    onEvent!({ type: 'comment.changed', documentId: 'another' } as ProjectEvent)
    onEvent!({ type: 'suggestion.changed', documentId: DOCUMENT } as unknown as ProjectEvent)
    onEvent!({ type: 'comment.changed', documentId: DOCUMENT } as ProjectEvent)
    onEvent!({ type: 'comment.changed', documentId: DOCUMENT } as ProjectEvent)
    await new Promise((r) => setTimeout(r, 250))
    expect(calls).toHaveLength(4)
    stop()
    expect(closed).toBe(true)
  })

  test('the threads or the open one change the revision the highlights redraw on; where they are placed does not', () => {
    const store = createCommentStore({ client: { call: async () => ({ items: [], nextCursor: null }) } as never, orgId: 'o', documentId: DOCUMENT, subscribe: (() => ({ close: noop })) as never })
    const r0 = store.revision()
    store.setPlaced(new Map([['t', { from: 1, to: 3 }]]))
    expect(store.revision()).toBe(r0)
    store.upsert(thread({ id: 't' }))
    store.select('t')
    expect(store.revision()).toBe(r0 + 2)
    expect(store.selected()).toBe('t')
  })

  test('RVW-4: a suggestion is news only where an open finding offers a change: in this document, or in the other one it contradicts; RVW-6: the work of an agent is, where it is about this document', async () => {
    const OTHER = '01a2273d-97a2-7000-9e62-0000000000d2'
    const offer = { change: 'replace' as const, text: 'x', label: 'y' }
    const place = { readable: true as const, type: 'document' as const, name: 'Saved', document: { id: OTHER, projectKey: 'SC', specSlug: 'saved', kind: 'requirements' as const, docName: null }, anchor: null, fileId: null, code: null, quote: 'q', offer }
    const readsAfter = async (threads: ReturnType<typeof thread>[], changed: string | undefined, type = 'suggestion.changed'): Promise<number> => {
      let reads = 0
      let tell: ((e: ProjectEvent) => void) | null = null
      const client = { call: async () => (reads++, { items: threads, nextCursor: null }) }
      const store = createCommentStore({ client: client as never, orgId: 'o', documentId: DOCUMENT, subscribe: ((_org: string, _project: string, fn: typeof tell) => ((tell = fn), { close: noop })) as never })
      await store.refresh()
      const stop = store.watch('p')
      tell!({ type, documentId: changed } as unknown as ProjectEvent)
      await Bun.sleep(200)
      stop()
      return reads - 1
    }
    const here = thread({ kind: 'missing', offer })
    const there = thread({ kind: 'contradicts', other: place })
    const answers = await Promise.all([
      readsAfter([here], DOCUMENT),
      readsAfter([there], OTHER),
      readsAfter([here], OTHER),
      readsAfter([there], DOCUMENT),
      readsAfter([thread({ kind: 'missing' })], DOCUMENT),
      readsAfter([{ ...here, status: 'resolved' }], DOCUMENT),
    ])
    expect(answers).toEqual([1, 1, 0, 0, 0, 0])
    // SOU-2: the answers of a flag change the text too, here or there, and the flag itself offers nothing
    const flag = { says: 'x', wrote: '', question: null, kept: false, alsoOn: [] }
    const flagged = thread({ kind: 'contradicts', flag, other: { ...place, offer: null } })
    expect(await Promise.all([DOCUMENT, OTHER].map((changed) => readsAfter([flagged], changed)))).toEqual([1, 1])
    expect(await readsAfter([{ ...flagged, status: 'resolved' }], DOCUMENT)).toBe(0)
    expect(await Promise.all([DOCUMENT, OTHER, undefined].map((changed) => readsAfter([thread()], changed, 'agent_job.changed')))).toEqual([1, 0, 0])
    // QAL-2: what somebody decided about a difference is news where an open one stands
    const differs = thread({ kind: 'differs', difference: { projectKey: 'SC', number: 1, state: 'open' } })
    expect(await Promise.all([[differs], [thread()], [{ ...differs, status: 'resolved' as const }]].map((threads) => readsAfter(threads, undefined, 'drift_difference.changed')))).toEqual([1, 0, 0])
  })

  test('RVW-4: what this page changed is not drawn over by an answer that was on its way, and it is read again', async () => {
    const answers: ((threads: ReturnType<typeof thread>[]) => void)[] = []
    const client = { call: () => new Promise((answer) => answers.push((items) => answer({ items, nextCursor: null }))) }
    const store = createCommentStore({ client: client as never, orgId: 'o', documentId: DOCUMENT, subscribe: (() => ({ close: noop })) as never })
    const [open, other] = [thread({ id: 't', kind: 'missing' }), thread({ id: 'u' })]
    const read = store.refresh()
    answers[0]!([open, other])
    await read
    const again = store.refresh()
    const revision = store.revision()
    store.change([{ ...open, status: 'resolved' }])
    expect([store.get('t')?.status, store.get('u')?.status, store.revision() > revision]).toEqual(['resolved', 'open', true])
    // this one was asked before the change
    answers[1]!([open, other])
    await Bun.sleep(0)
    expect(store.get('t')?.status).toBe('resolved')
    expect(answers).toHaveLength(3)
    answers[2]!([{ ...open, status: 'resolved', resolvedByName: 'Ana Silva' }, other])
    await again
    expect(store.get('t')).toMatchObject({ status: 'resolved', resolvedByName: 'Ana Silva' })
  })

  test('a thread that was opened has no dot again from an answer the server gave before it knew; a new comment brings it back', async () => {
    let items = [thread({ id: 't', unread: true, comments: [comment({ id: 'c1' })] }), thread({ id: 'u', unread: true })]
    const store = createCommentStore({ client: { call: async () => ({ items, nextCursor: null }) } as never, orgId: 'o', documentId: DOCUMENT, subscribe: (() => ({ close: noop })) as never })
    const dots = () => store.list().map((one) => [one.id, one.unread])
    store.opened('t', Promise.resolve())
    await store.refresh()
    expect(dots()).toEqual([['t', true], ['u', true]])
    store.opened('t', Promise.resolve())
    expect(dots()).toEqual([['t', false], ['u', true]])
    await store.refresh()
    expect(dots()).toEqual([['t', false], ['u', true]])
    items = [{ ...items[0]!, comments: [comment({ id: 'c1' }), comment({ id: 'c2' })], newFrom: 'c2' }, items[1]!]
    await store.refresh()
    expect(dots()).toEqual([['t', true], ['u', true]])
    expect(store.get('t')?.newFrom).toBe('c2')
    // the server could not be told
    store.opened('t', Promise.reject(new Error('offline')))
    expect(dots()[0]).toEqual(['t', false])
    await store.refresh()
    expect(dots()[0]).toEqual(['t', true])
  })

  test('a failed read is kept for Retry; the next good read clears it', async () => {
    let fail = true
    const store = createCommentStore({
      client: { call: async () => (fail ? Promise.reject(new PlatformApiError({ status: 503, code: 'unavailable', message: 'x' } as never)) : { items: [], nextCursor: null }) } as never,
      orgId: 'o',
      documentId: DOCUMENT,
      subscribe: (() => ({ close: noop })) as never,
    })
    await store.refresh()
    expect(store.loaded()).toBe(false)
    expect(store.failed()).not.toBeNull()
    fail = false
    await store.refresh()
    expect(store.loaded()).toBe(true)
    expect(store.failed()).toBeNull()
  })
})

describe('opening, links, failures and drafts', () => {
  test('a marker or link opens the Comments tab on its thread; a selection too long says why', () => {
    const store = createCommentStore({ client: { call: async () => ({ items: [], nextCursor: null }) } as never, orgId: 'o', documentId: DOCUMENT, subscribe: (() => ({ close: noop })) as never })
    let last: { id: string; seq: number } | null = null
    const Probe = () => {
      last = useSpecSidePanelRequest()
      return null
    }
    openThread(store, 't1')
    render(createElement(Probe))
    expect(last!.id).toBe(COMMENTS_PANEL_ID)
    expect(store.selected()).toBe('t1')
    const seq = last!.seq
    startComment(store, 'tooLong')
    render(createElement(Probe))
    expect(last!.seq).toBe(seq + 1)
    expect(store.notice()).toBe('specs.comments.new.tooLong')
    startComment(store, { anchor: { type: 'document' }, quote: '' })
    expect(store.selected()).toBeNull()
    expect(store.newThread()).toEqual({ anchor: { type: 'document' }, quote: '' })
    expect(store.notice()).toBeNull()
  })

  test('Copy link gives the document address with ?thread=, which the page reads back (an id only)', () => {
    const at = { origin: 'https://app.test', pathname: '/o/acme-dev/specs/NEX/s/demo' }
    expect(threadLink(at, 'requirements', 't_1')).toBe('https://app.test/o/acme-dev/specs/NEX/s/demo/requirements?thread=t_1')
    expect(threadLink({ ...at, pathname: '/o/acme-dev/specs/NEX/s/demo/design/' }, 'requirements', 't_1')).toBe('https://app.test/o/acme-dev/specs/NEX/s/demo/requirements?thread=t_1')
    expect(threadOfSearch(new URL(threadLink(at, 'design', 'c0ffee-1')).search)).toBe('c0ffee-1')
  })

  test('failures in words: each refusal its sentence, 429 slow down, anything else kept with Retry', () => {
    const err = (status: number, code: string) => new PlatformApiError({ status, code: code as never, message: 'x' })
    expect(commentErrorKey(err(422, 'secret_in_comment'))).toBe('specs.comments.errors.secretInComment')
    expect(commentErrorKey(err(422, 'mention_not_member'))).toBe('specs.comments.errors.mentionNotMember')
    // in a comment for members only it is a guest who cannot see it
    expect(commentErrorKey(err(422, 'mention_not_member'), true)).toBe('specs.comments.errors.guestMentioned')
    expect(commentErrorKey(new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason: 'guest_in_thread' } }))).toBe('specs.comments.errors.guestInThread')
    expect(commentErrorKey(err(403, 'edit_window_closed'))).toBe('specs.comments.errors.editWindowClosed')
    expect(commentErrorKey(err(429, 'rate_limited'))).toBe('specs.comments.errors.rateLimited')
    expect(commentErrorKey(err(500, 'internal'))).toBe('specs.comments.errors.notSent')
    expect(commentErrorKey(new Error('offline'))).toBe('specs.comments.errors.notSent')
  })

  test('drafts are kept per document and thread in sessionStorage, and in memory when it refuses', () => {
    const items = new Map<string, string>()
    const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) }
    const drafts = sessionDrafts(storage)
    drafts.set(draftKey(DOCUMENT, null), 'new one')
    drafts.set(draftKey(DOCUMENT, 't1'), 'reply')
    expect(items.get(`nexgile.specs.comment.draft.${DOCUMENT}.new`)).toBe('new one')
    expect(sessionDrafts(storage).get(draftKey(DOCUMENT, 't1'))).toBe('reply')
    drafts.set(draftKey(DOCUMENT, 't1'), '')
    expect(items.has(draftKey(DOCUMENT, 't1'))).toBe(false)
    const refusing = sessionDrafts({ getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') }, removeItem: noop })
    refusing.set('k', 'kept')
    expect(refusing.get('k')).toBe('kept')
  })
})

describe('words that were typed and not sent (PGE-3)', () => {
  const kept = (entries: Array<[string | null, string]>) => {
    const drafts = new Map(entries.map(([threadId, text]) => [draftKey(DOCUMENT, threadId), text]))
    return { get: (key: string) => drafts.get(key) ?? '' }
  }
  const [first, second] = [thread(), thread()]

  test('are found in the new comment, then in the answer to a comment that is still there', () => {
    expect(unsentIn(kept([[null, 'Is this'], [second.id, 'Yes']]), DOCUMENT, [first, second], true)).toBe('new')
    expect(unsentIn(kept([[null, 'Is this'], [second.id, 'Yes']]), DOCUMENT, [first, second], false)).toBe(second.id)
    expect(unsentIn(kept([['gone', 'Yes']]), DOCUMENT, [first, second], true)).toBeNull()
  })

  test('spaces are no words, and those of another document are not here', () => {
    expect(unsentIn(kept([[null, ' \n '], [first.id, '  ']]), DOCUMENT, [first], true)).toBeNull()
    expect(unsentIn(kept([[first.id, 'Yes']]), 'another', [first], true)).toBeNull()
  })
})
