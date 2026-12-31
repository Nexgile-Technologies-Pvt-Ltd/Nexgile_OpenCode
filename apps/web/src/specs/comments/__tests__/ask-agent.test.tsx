/**
 * RVW-6: asking the agent about a comment. Without the page: which words ask it, one request however often somebody presses, what each
 * refusal and each missing answer says, and how far "Look at all comments" is. On the page: the button, the waiting line, the answer with
 * the places that it read and the person who might know, the change that it offers, and the choice `@agent` in the list of people.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { AGENT_JOB_ERRORS, COMMENT_CHECK_PROBLEMS, COMMENT_VERDICTS, PlatformApiError, type CommentCheck, type CommentOffer, type CommentPlace, type SpecCommentThread } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { minutesAgo, REFUSED_PROJECT, refusals, renderRefused } from '../../agent/__tests__/refused'
import { askProblem, asksAgent, createAskDesk, isLookedAt, lastCheck, noAnswerProblem } from '../ask-agent'
import { AllAsked, AskAgentButton, AskedHere, AskedMark, CheckedLine, placeWords, VerdictChip } from '../AskAgent'
import { CommentsPanelView, type CommentsPanelViewProps } from '../CommentsPanel'
import { FindingCards } from '../FindingCards'
import { ALL_FINDINGS } from '../findings-view'
import { countKinds } from '../kinds'
import { CommentComposer } from '../MentionPicker'
import { AGENT, insertMention, isAgentTyped, mentionQuery, writtenComment } from '../model'
import { mainChange } from '../offers'
import { createCommentStore } from '../store'
import { ThreadView, type ThreadViewProps } from '../ThreadView'
import { askDeskFor, mayAskAgent, type AskAgent } from '../useAskAgent'
import type { Offers } from '../useOffers'
import { ANA, BEN, CHEN, comment, DOCUMENT, memoryDrafts, ORG, t, thread } from './fixtures'

const AT = '2026-12-02T11:00:00.000Z'
const FASTER: CommentOffer = { change: 'replace', text: 'within 2 seconds', label: 'Say: within 2 seconds' }
const inDocument = (extra: Partial<Extract<CommentPlace, { readable: true }>> = {}): CommentPlace => ({
  readable: true,
  type: 'document',
  name: 'Saved basket',
  document: { id: BEN, projectKey: 'SC', specSlug: 'saved', kind: 'requirements', docName: null },
  anchor: '2.1',
  fileId: null,
  code: null,
  quote: 'keep the higher number',
  offer: null,
  ...extra,
})
const inCode = (code: NonNullable<Extract<CommentPlace, { readable: true }>['code']>): CommentPlace => inDocument({ type: 'code', name: code.path, document: null, anchor: null, code, quote: null })
const HIDDEN: CommentPlace = { readable: false, type: 'document' }
const check = (extra: Partial<CommentCheck> = {}): CommentCheck => ({ verdict: 'right', read: [inDocument()], mightKnow: null, ...extra })
const answer = (extra: Partial<CommentCheck> = {}, body = 'The saved basket keeps the higher number.') => comment({ authorUserId: BEN, authorName: 'Ben Ortiz', source: 'agent', body, createdAt: AT, check: check(extra) })
const asking = (by: { by: string | null; byName: string | null } = { by: ANA, byName: 'Ana Silva' }): NonNullable<SpecCommentThread['asked']> => ({ state: 'asking', ...by, at: AT, problem: null })
const failed = (code: string, reason: string | null = null): NonNullable<SpecCommentThread['asked']> => ({ ...asking(), state: 'failed', problem: { code, reason } })
const refusal = (status: number, code: string, details: Record<string, unknown> = {}) => new PlatformApiError({ status, code: code as never, message: 'no', details })

describe('which words ask the agent', () => {
  test('"@agent" as a word of its own, in any case, wherever it stands', () => {
    for (const yes of ['@agent', '@agent is this right?', 'Is this right, @Agent?', 'I doubt it (@agent).', 'one\n@agent', '@AGENT, please', 'See it. @agent.', '**@agent**', '请@agent看'.replace('看', ' 看')]) expect([yes, asksAgent(yes)]).toEqual([yes, true])
  })

  test('not an address, not the start of a longer word, not a path, and not without the sign', () => {
    for (const no of ['', 'agent', 'the agent', 'me@agent.test', '@agents', '@agent_2', '@agent-smith', '@agentur', '@agent.test', 'x@agent', '@@agent', 'https://x.test/@agent', '@Agenté', `@[Agent](user:${BEN})`]) expect([no, asksAgent(no)]).toEqual([no, false])
  })

  test('the list offers the agent while its name is being typed, and picking it writes the word, which names no person', () => {
    expect(['', 'a', 'AG', 'agent'].map(isAgentTyped)).toEqual([true, true, true, true])
    expect(['b', 'agents', 'ana', 'agent is'].map(isAgentTyped)).toEqual([false, false, false, false])
    const typed = 'Is it? @ag'
    const { caret, ...shown } = insertMention({ text: typed, named: { Ben: BEN } }, mentionQuery(typed, typed.length)!.start, typed.length, AGENT)
    expect([shown, caret]).toEqual([{ text: 'Is it? @agent ', named: { Ben: BEN } }, 14])
    expect([writtenComment(shown), asksAgent(writtenComment(shown))]).toEqual(['Is it? @agent ', true])
  })
})

describe('why there is no answer', () => {
  test('a refused press: the comment is resolved, full or gone, or the agent cannot be asked', () => {
    const key = (error: unknown) => askProblem(error).key
    expect(key(refusal(409, 'conflict', { reason: 'comment_resolved' }))).toBe('specs.comments.askAgent.problem.resolved')
    expect(key(refusal(409, 'limit_reached', { limit: 'comments_per_thread' }))).toBe('specs.comments.askAgent.problem.full')
    expect(key(refusal(404, 'not_found'))).toBe('specs.comments.askAgent.problem.gone')
    // the sentences of any other question to the agent, with their numbers
    expect(key(refusal(409, 'agent_not_ready', { reason: 'connection_failing' }))).toBe('specs.agent.errors.agentConnectionFailing')
    expect(key(refusal(402, 'quota_exceeded', { limitKey: 'specs.agent_jobs.daily' }))).toBe('specs.agent.errors.jobsDaily')
    expect(askProblem(refusal(429, 'rate_limited', { reason: 'person_day', limit: 50 }))).toEqual({ key: 'specs.agent.errors.personDay', values: { count: 50 } })
    expect(key(new TypeError('Failed to fetch'))).toBe('specs.agent.errors.unexpected')
  })

  test('an answer that did not come: a sentence for every code that the server writes', () => {
    const codes = [...COMMENT_CHECK_PROBLEMS, ...Object.keys(AGENT_JOB_ERRORS), 'no_verdict', 'agent_not_ready', 'something_new']
    const said = codes.map((code) => {
      const { key, values } = noAnswerProblem({ code, reason: null })
      return t(key, { count: 1, minutes: 1, name: 'x', ...values })
    })
    expect(said.filter((words) => words.startsWith('specs.') || words.includes('{{'))).toEqual([])
    expect(new Set(said.slice(0, COMMENT_CHECK_PROBLEMS.length)).size).toBe(COMMENT_CHECK_PROBLEMS.length)
    expect(noAnswerProblem({ code: 'no_verdict', reason: null })).toEqual(noAnswerProblem({ code: 'no_answer', reason: null }))
  })
})

interface Call {
  route: string
  input: { params: unknown; body: { threadIds?: string[] } }
}

/** A desk on a store of `threads`. `answer` says what the server does; the request waits until `release` where `isHeld`. */
function world(threads: SpecCommentThread[], respond: (ids: string[] | undefined) => unknown = (ids) => ({ items: threads.filter((one) => !ids || ids.includes(one.id)).map((one) => ({ ...one, asked: asking() })), left: 0 })) {
  const calls: Call[] = []
  const held = Promise.withResolvers<void>()
  let isHeld = false
  let reads = 0
  let there = threads
  const client = {
    call: async (route: string, input: Call['input']) => {
      if (route === 'specs.comments.listThreads') {
        reads++
        return { items: there, nextCursor: null, reviewedAt: null }
      }
      calls.push({ route, input })
      if (isHeld) await held.promise
      const answer = respond(input.body.threadIds) as { items: SpecCommentThread[] }
      there = there.map((one) => answer.items.find(({ id }) => id === one.id) ?? one)
      return answer
    },
  } as never
  const store = createCommentStore({ client, orgId: ORG, documentId: DOCUMENT })
  store.change(threads)
  const desk = createAskDesk({ client, store })
  return { calls, client, desk, store, hold: () => void (isHeld = true), release: held.resolve, reads: () => reads, of: (id: string) => store.list().find((one) => one.id === id)! }
}

describe('a press', () => {
  test('is one request however often it is pressed, says that it is under way, and the thread then says that the agent looks', async () => {
    const w = world([thread(), thread()])
    const [one, two] = w.store.list().map(({ id }) => id) as [string, string]
    let told = 0
    const stop = w.desk.subscribe(() => told++)
    w.hold()
    const presses = [w.desk.ask(one), w.desk.ask(one), w.desk.ask(one)]
    expect([w.desk.isAsking(one), w.desk.isAsking(two), told]).toEqual([true, false, 1])
    w.release()
    await Promise.all(presses)
    expect(w.calls).toEqual([{ route: 'specs.commentChecks.ask', input: { params: { orgId: ORG, documentId: DOCUMENT }, body: { threadIds: [one] } } }])
    expect([w.desk.isAsking(one), isLookedAt(w.of(one)), isLookedAt(w.of(two)), told]).toEqual([false, true, false, 2])
    stop()
    await w.desk.ask(two)
    expect(told).toBe(2)
  })

  test('that is refused keeps its reason at the comment until the next one, and reads a comment again that is gone or resolved', async () => {
    let error: Error | null = refusal(404, 'not_found')
    const w = world([thread(), thread()], () => {
      if (error) throw error
      return { items: [], left: 0 }
    })
    const [one, two] = w.store.list().map(({ id }) => id) as [string, string]
    await w.store.refresh()
    const before = w.reads()
    await w.desk.ask(one)
    expect([w.desk.problemOf(one)?.key, w.desk.problemOf(two), w.desk.isAsking(one), w.reads() - before]).toEqual(['specs.comments.askAgent.problem.gone', null, false, 1])
    error = refusal(503, 'unavailable')
    await w.desk.ask(two)
    expect([w.desk.problemOf(one)?.key, w.desk.problemOf(two)?.key, w.reads() - before]).toEqual(['specs.comments.askAgent.problem.gone', 'specs.agent.errors.unavailable', 1])
    error = null
    await w.desk.ask(one)
    expect([w.desk.problemOf(one), w.desk.problemOf(two)?.key]).toEqual([null, 'specs.agent.errors.unavailable'])
  })

  test('on all of them names none, says which the agent got and how many are left, and clears their refusals', async () => {
    const threads = [thread(), thread(), thread()]
    let error: Error | null = refusal(409, 'agent_not_ready')
    const w = world(threads, (ids) => {
      if (error) throw error
      return { items: threads.slice(0, 2).map((one) => ({ ...one, asked: asking() })), left: ids ? 0 : 1 }
    })
    await w.desk.ask(threads[0]!.id)
    await w.desk.askAll()
    expect([w.desk.problemOf(threads[0]!.id)?.key, w.desk.problemOfAll()?.key, w.desk.askedAll()]).toEqual(['specs.agent.errors.agentNotReady', 'specs.agent.errors.agentNotReady', null])
    error = null
    w.hold()
    const presses = [w.desk.askAll(), w.desk.askAll()]
    expect([w.desk.isAskingAll(), w.desk.problemOfAll()]).toEqual([true, null])
    w.release()
    await Promise.all(presses)
    expect(w.calls.slice(2).map(({ input }) => input.body)).toEqual([{}])
    expect([w.desk.isAskingAll(), w.desk.problemOf(threads[0]!.id), w.desk.askedAll()]).toEqual([false, null, { threadIds: [threads[0]!.id, threads[1]!.id], left: 1 }])
    expect(w.store.list().filter(isLookedAt)).toHaveLength(2)
  })

  test('a document has one desk: a refusal is still there when the panel is opened again', () => {
    const w = world([thread()])
    expect(askDeskFor(w.client, w.store)).toBe(askDeskFor(w.client, w.store))
    expect(askDeskFor(w.client, world([]).store)).not.toBe(askDeskFor(w.client, w.store))
  })
})

describe('who may ask', () => {
  test('who may comment and reads the whole project; nobody else', () => {
    const member = { allowed: ['document.read', 'document.comment'], shared: false, guest: false, part: null } as unknown as Parameters<typeof mayAskAgent>[0]
    expect(mayAskAgent(member)).toBe(true)
    for (const no of [{ allowed: ['document.read'] }, { shared: true }, { guest: true }, { part: { id: BEN } }]) expect([no, mayAskAgent({ ...member, ...(no as object) })]).toEqual([no, false])
  })
})

const NO_ALL: AskAgent['all'] = { isBusy: false, asked: null, problem: null }
const agent = (extra: Partial<AskAgent> = {}): AskAgent => ({ projectId: 'p', isBusy: isLookedAt, problemOf: () => null, onAsk: () => {}, all: NO_ALL, onAskAll: () => {}, ...extra })

function view(one: SpecCommentThread, extra: Partial<ThreadViewProps> = {}): string {
  const noop = () => undefined
  return render(
    createElement(ThreadView, {
      thread: one,
      userId: ANA,
      now: Date.parse('2026-12-02T12:00:00.000Z'),
      canComment: true,
      canModerate: false,
      placed: true,
      people: [],
      drafts: memoryDrafts(),
      busy: false,
      error: null,
      copied: false,
      onReply: async () => true,
      onEdit: async () => true,
      onDelete: noop,
      onResolve: noop,
      onReopen: noop,
      onCopyLink: noop,
      onShow: noop,
      onClose: noop,
      onRetry: noop,
      ask: agent(),
      ...extra,
    }),
  )
}
const button = (html: string) => html.match(/<button[^>]*data-ask-agent=""[^>]*>/)?.[0] ?? null

describe('the open comment', () => {
  test('"Ask agent" stands beside Reply; not on a resolved comment, for a reader, or where there is no agent', () => {
    const html = view(thread())
    expect(html.indexOf('data-comment-send=""')).toBeLessThan(html.indexOf('data-ask-agent=""'))
    expect(textOf(html)).toContain('Reply Ask agent')
    expect(button(html)).not.toMatch(/disabled=|aria-busy/)
    expect(button(view(thread({ status: 'resolved', resolvedAt: AT })))).toBeNull()
    expect(button(view(thread(), { canComment: false }))).toBeNull()
    expect(button(view(thread(), { ask: undefined }))).toBeNull()
  })

  test('while the agent looks, the button waits, and the line says for whom it looks, also to somebody without the button', () => {
    const own = view(thread({ asked: asking() }))
    expect(button(own)).toContain('aria-busy="true"')
    expect(textOf(own)).toContain('The agent looks into it. Its answer comes here.')
    const others = thread({ asked: asking({ by: BEN, byName: 'Ben Ortiz' }) })
    expect(textOf(view(others))).toContain('The agent looks into it for Ben Ortiz.')
    expect(textOf(view(others, { ask: undefined, canComment: false }))).toContain('The agent looks into it for Ben Ortiz.')
    // somebody whose account is gone
    expect(textOf(view(thread({ asked: asking({ by: null, byName: null }) })))).toContain('The agent looks into it. Its answer')
    // on the way to the server, and never of a resolved comment
    expect(view(thread(), { ask: agent({ isBusy: () => true }) })).toContain('data-ask-waiting=""')
    expect(view(thread({ status: 'resolved', asked: asking() }))).not.toContain('data-ask-waiting=""')
  })

  test('without an answer it says why, in one place: the newer refusal of a press, or what became of the question', () => {
    const lost = thread({ asked: failed('no_answer') })
    expect(textOf(view(lost))).toContain(t('specs.comments.askAgent.problem.noAnswer'))
    const both = view(lost, { ask: agent({ problemOf: () => ({ key: 'specs.agent.errors.agentNotReady' }) }) })
    expect(both).toContain('data-ask-problem="specs.agent.errors.agentNotReady"')
    expect(both).not.toContain('data-ask-failed')
    // a session that ended has its own notice
    expect(view(thread(), { ask: agent({ problemOf: () => ({ key: 'specs.agent.errors.unexpected', silent: true }) }) })).not.toContain('data-ask-problem')
    expect(textOf(render(createElement(AskedHere, { thread: lost, ask: undefined, userId: BEN })))).toBe(t('specs.comments.askAgent.problem.noAnswer'))
  })

  test('the answer says what it found, names what it read as links, and is not to edit, only to delete', () => {
    const mine = answer({ read: [inDocument(), inCode({ repository: 'web/shop', path: 'src/basket.ts', line: 14, endLine: 20 }), inCode({ repository: null, path: 'src/a.ts', line: 3, endLine: 3 }), HIDDEN] })
    const html = view(thread({ comments: [comment({ authorUserId: BEN, authorName: 'Ben Ortiz' }), mine] }), { userId: BEN })
    expect([...html.matchAll(/data-verdict="(\w+)"/g)].map(([, verdict]) => verdict)).toEqual(['right'])
    expect(textOf(html)).toContain('Read: Saved basket, 2.1 web/shop: src/basket.ts, lines 14 to 20 src/a.ts, line 3 1 place that you may not open')
    // the person's own comment has both; the agent's answer in the same name only Delete
    expect([html.match(/data-comment-edit=/g)?.length, html.match(/data-comment-delete=/g)?.length]).toEqual([1, 2])
  })

  test('a deleted answer says nothing of what it found', () => {
    const html = view(thread({ comments: [comment(), { ...answer({ verdict: 'not_right' }), body: '', deletedAt: AT }] }))
    expect(html).not.toContain('data-verdict')
    expect(html).not.toContain('data-check=""')
  })

  test('who might know: a button that asks the person, not for oneself, a person without a name, a reader, or a resolved comment', () => {
    const cannot = (mightKnow: CommentCheck['mightKnow'], extra: Partial<SpecCommentThread> = {}) => thread({ comments: [comment(), answer({ verdict: 'cannot_tell', read: [], mightKnow })], ...extra })
    const chen = { userId: CHEN, name: 'Chen Wei' }
    const html = view(cannot(chen))
    expect(textOf(html)).toContain('Chen Wei might know. Ask Chen Wei')
    expect(html).toContain('data-verdict="cannot_tell"')
    const own = view(cannot({ userId: ANA, name: 'Ana Silva' }))
    expect(textOf(own)).toContain('You might know.')
    for (const none of [own, view(cannot({ userId: CHEN, name: null })), view(cannot(chen), { canComment: false }), view(cannot(chen, { status: 'resolved' }))]) expect(none).not.toContain('data-check-ask-person')
    expect(textOf(view(cannot(null)))).not.toContain('might know')
  })

  test('the change that it offers can be taken, although the comment has no kind; a wrong comment has none', () => {
    const noop = () => undefined
    const offers: Offers = {
      userId: ANA,
      maySuggest: true,
      right: 'yes',
      isApproved: false,
      atOnce: false,
      onAtOnce: noop,
      isNotSaved: false,
      step: null,
      isUndoing: false,
      isBusy: () => false,
      isOld: () => false,
      onTake: async () => [],
      onAccept: async () => [],
      onDecide: async () => [],
      onTakeBack: noop,
      onUndo: noop,
      onPutAway: noop,
      mayWriteAgain: () => false,
      onWriteAgain: noop,
      shownAt: () => null,
    }
    const right = thread({ offer: FASTER, comments: [comment(), answer()] })
    expect(mainChange(right)).toMatchObject({ side: 'here', offer: FASTER })
    // an offer on a normal comment is the agent's answer's, and goes with it
    expect(mainChange(thread({ offer: FASTER }))).toBeNull()
    expect(mainChange({ ...right, comments: [comment(), { ...answer(), deletedAt: AT }] })).toBeNull()
    expect(mainChange({ ...right, status: 'resolved' })).toBeNull()
    const finding = { name: null, hasSheet: true, offers, onKind: noop, onNotAProblem: async () => null }
    const html = view(right, { finding })
    expect(html).toContain('data-thread-offer=""')
    expect(textOf(html)).toContain('Say: within 2 seconds')
    expect(view(thread({ comments: [comment(), answer({ verdict: 'not_right' })] }), { finding })).not.toContain('data-thread-offer')
    // words that were changed since: no button that writes over them, but the way to ask again
    const old = view(right, { finding: { ...finding, offers: { ...offers, isOld: () => true } } })
    expect(textOf(old)).toContain(t('specs.comments.askAgent.oldChange'))
    expect(old).not.toContain('data-offer-main')
  })
})

describe('the pieces', () => {
  test('each of the three words has its own, alone and in a list; the newest answer counts', () => {
    const words = (isInList: boolean) => COMMENT_VERDICTS.map((verdict) => textOf(render(createElement(VerdictChip, { verdict, isInList }))))
    expect([words(false), words(true)]).toEqual([['Right', 'Not right', 'Cannot tell'], ['Agent: right', 'Agent: not right', 'Agent: cannot tell']])
    const twice = thread({ comments: [comment(), answer({ verdict: 'cannot_tell' }), comment(), answer({ verdict: 'not_right' }), comment()] })
    expect(lastCheck(twice)?.verdict).toBe('not_right')
    expect(lastCheck(thread())).toBeNull()
    expect(textOf(render(createElement(AskedMark, { thread: twice })))).toBe('Agent: not right')
    expect(textOf(render(createElement(AskedMark, { thread: { ...twice, asked: asking() } })))).toBe('The agent looks into it')
    expect(textOf(render(createElement(AskedMark, { thread: { ...twice, status: 'resolved', asked: asking() } })))).toBe('Agent: not right')
    expect(render(createElement(AskedMark, { thread: thread() }))).toBe('')
  })

  test('the name of a place: its criterion, the lines, or only itself', () => {
    const words = (place: CommentPlace) => placeWords(place as Extract<CommentPlace, { readable: true }>, t)
    expect([inDocument(), inDocument({ anchor: null }), inDocument({ type: 'file', name: 'prices.pdf', document: null, anchor: null, fileId: ANA }), inCode({ repository: null, path: 'a.ts', line: 1, endLine: 2 })].map(words)).toEqual(['Saved basket, 2.1', 'Saved basket', 'prices.pdf', 'a.ts, lines 1 to 2'])
  })

  test('an answer that rests only on places that the reader may not open says how many', () => {
    const line = (read: CommentPlace[]) => textOf(render(createElement(CheckedLine, { check: check({ read }), userId: ANA, onAsk: null })))
    expect([line([HIDDEN, HIDDEN]), line([])]).toEqual(['Read: 2 places that you may not open', ''])
  })

  test('the button names the comment for who hears several of them', () => {
    expect(render(createElement(AskAgentButton, { thread: thread(), ask: agent(), name: 'Contradicts, 1.2' }))).toMatch(/aria-label="[^"]*Ask agent[^"]*Contradicts, 1\.2/)
  })
})

describe('all comments at once', () => {
  const said = (threads: SpecCommentThread[], all: Partial<AskAgent['all']> = {}) => textOf(render(createElement(AllAsked, { threads, ask: agent({ all: { ...NO_ALL, ...all } }) })))
  const looked = () => thread({ asked: asking() })

  test('how many it looks at, how many are left, and that it is done or has nothing to do', () => {
    const [one, two] = [looked(), looked()]
    const asked = { threadIds: [one.id, two.id], left: 0 }
    expect(said([thread()])).toBe('')
    // one comment says it for itself, unless all were asked for
    expect(said([one, thread()])).toBe('')
    expect(said([one, two, thread()])).toBe(t('specs.comments.askAgent.all.looking', { count: 2 }))
    expect(said([one], { asked })).toBe(t('specs.comments.askAgent.all.looking', { count: 1 }))
    expect(said([one, two], { asked: { ...asked, left: 3 } })).toBe(`${t('specs.comments.askAgent.all.looking', { count: 2 })} ${t('specs.comments.askAgent.all.left', { count: 3 })}`)
    expect(said([thread(), thread()], { asked })).toBe(t('specs.comments.askAgent.all.done', { count: 2 }))
    expect(said([thread()], { asked: { threadIds: [], left: 0 } })).toBe(t('specs.comments.askAgent.all.nothing'))
    expect(said([one], { isBusy: true, asked: null })).toBe(t('specs.comments.askAgent.all.sending'))
    expect(said([thread()], { problem: { key: 'specs.agent.errors.agentNotReady' } })).toBe(t('specs.agent.errors.agentNotReady'))
  })

  const panel = (threads: SpecCommentThread[], askAll: CommentsPanelViewProps['askAll']) =>
    render(
      createElement(CommentsPanelView, {
        status: 'ready',
        shown: threads,
        filter: 'open',
        counts: { open: threads.length, resolved: 0, mine: 0, mentions: 0 },
        placed: new Set(threads.map(({ id }) => id)),
        canComment: true,
        notice: null,
        thread: null,
        newComment: null,
        onFilter: () => {},
        onOpen: () => {},
        onRetry: () => {},
        askAll,
      }),
    )

  test('the menu of the list is there while a comment is open, and for whom there is an agent; each row says how it stands', () => {
    const threads = [looked(), thread({ comments: [comment(), answer({ verdict: 'cannot_tell' })] })]
    const html = panel(threads, { ask: agent(), open: threads })
    expect(html).toContain('data-comments-menu=""')
    expect(textOf(html)).toContain('The agent looks into it')
    expect(textOf(html)).toContain('Agent: cannot tell')
    expect(panel([], { ask: agent(), open: [] })).not.toContain('data-comments-menu')
    const without = panel(threads, undefined)
    expect(without).not.toContain('data-comments-menu')
    // who may not ask still reads what the agent said
    expect(textOf(without)).toContain('Agent: cannot tell')
  })
})

describe('the cards of the findings', () => {
  const cards = (one: SpecCommentThread, ask: AskAgent | undefined, extra: { active?: string } = {}) =>
    render(
      createElement(FindingCards, {
        threads: [one],
        counts: countKinds([one]),
        view: ALL_FINDINGS,
        positions: new Map([[one.id, 1]]),
        reviewedAt: null,
        active: extra.active ?? null,
        placeAt: () => null,
        mayReply: true,
        mayDecide: () => true,
        offers: null,
        hasSheet: true,
        onView: () => {},
        onOpen: () => {},
        onReply: () => {},
        onNotAProblem: async () => null,
        ask,
        onAsk: () => {},
      }),
    )

  test('"Ask agent" beside Reply, and what the agent found; neither on the card whose thread is open above', () => {
    const one = thread({ kind: 'missing', byAgent: true, comments: [comment(), answer({ verdict: 'not_right' })] })
    const html = cards(one, agent())
    expect(textOf(html)).toContain('Reply Ask agent')
    expect(textOf(html)).toContain('Agent: not right')
    const open = cards(one, agent(), { active: one.id })
    expect([button(open), open.includes('data-verdict')]).toEqual([null, false])
    expect(button(cards(one, undefined))).toBeNull()
  })
})

describe('writing a comment', () => {
  test('the button beside the box stands in the composer', () => {
    const html = render(createElement(CommentComposer, { label: 'Reply', sendLabel: 'Reply', people: [], busy: false, onSend: async () => true, drafts: memoryDrafts(), draftKey: 'k', hasAgent: true, beside: 'BESIDE' }))
    expect(textOf(html)).toContain('Reply BESIDE')
  })
})

describe('the AI provider refuses', () => {
  const shown = (asked: SpecCommentThread['asked'], extra: Partial<AskAgent> = {}) => renderRefused(createElement(AskedHere, { thread: thread({ asked }), ask: agent({ projectId: REFUSED_PROJECT, ...extra }), userId: BEN }))
  test('below a question that got no answer an owner reads why, unless the end says it, or the agent looks again', async () => {
    expect(refusals(await shown({ ...failed('turn_failed'), at: minutesAgo(2) }))).toBe(1)
    expect(refusals(await shown({ ...failed('no_answer'), at: minutesAgo(2) }))).toBe(0)
    expect(refusals(await shown({ ...failed('turn_failed'), at: minutesAgo(2) }, { isBusy: () => true }))).toBe(0)
    expect(refusals(await shown(undefined))).toBe(0)
  })
})
