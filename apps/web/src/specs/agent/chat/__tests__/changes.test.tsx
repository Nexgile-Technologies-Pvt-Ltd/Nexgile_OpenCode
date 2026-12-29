/**
 * EDT-1.2: the Agent changes box of a chat. The store reads the chat's changes, drops an answer older than the one
 * shown, hides the box for a chat that is gone, says so with Retry when the first read fails and keeps what it shows
 * after a later failure; it decides every document or one, once at a time, and says what each document left. The box
 * as drawn: the documents with their counts and links filtered to the chat, the approved chip, the buttons for a role
 * that may decide, the sentence for one that may not, the outcome, and the dialog's numbers. The chat view puts it above
 * the chip and the question box.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChatChangedDocument, AgentChatChanges, AgentChatMessage, DecideAgentChatChangesResult } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AgentChangesView, type AgentChangesViewProps, type Confirming } from '../AgentChangesBox'
import { AskAgentView, lastAnswerKey } from '../AskAgentPanel'
import { askedUntil, CHANGES_EVENT_TYPES, changedDocumentHref, chatGone, createChangesStore, decidable, decisionScope, documentLabel, hidesBox, outcomeOf, type ChangesClient, type ChangesState } from '../changes'

const ORG = '01a2273d-97a2-7000-9e62-0000000000a0'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const REQ = '01a2273d-97a2-7000-9e62-0000000000d1'
const DES = '01a2273d-97a2-7000-9e62-0000000000d2'
const PRODUCT = '01a2273d-97a2-7000-9e62-0000000000d3'
const S1 = '01a2273d-97a2-7000-9e62-0000000000e1'
const S2 = '01a2273d-97a2-7000-9e62-0000000000e2'
const S3 = '01a2273d-97a2-7000-9e62-0000000000e3'
const S4 = '01a2273d-97a2-7000-9e62-0000000000e4'
const S5 = '01a2273d-97a2-7000-9e62-0000000000e5'
const AT = '2026-12-19T10:00:00.000Z'
const place = { orgSlug: 'acme', projectKey: 'AGT' }

const counts = (over: Partial<AgentChatChangedDocument['suggestions']> = {}) => ({ pending: 0, accepted: 0, rejected: 0, withdrawn: 0, outdated: 0, ...over })
const doc = (over: Partial<AgentChatChangedDocument> = {}): AgentChatChangedDocument => ({
  documentId: REQ,
  specId: '01a2273d-97a2-7000-9e62-0000000000c1',
  specSlug: 'sign-in',
  specName: 'Sign-in',
  kind: 'requirements',
  name: null,
  title: 'Requirements',
  locked: false,
  suggestions: counts({ pending: 2 }),
  comments: 0,
  adds: 0,
  takes: 0,
  firstChangeAt: AT,
  lastChangeAt: AT,
  ...over,
})
const three = (canDecide = true): AgentChatChanges => ({
  chatId: CHAT,
  documents: [
    doc({ suggestions: counts({ pending: 2, accepted: 1 }), comments: 1 }),
    doc({ documentId: DES, kind: 'design', title: 'Design', suggestions: counts({ pending: 3, rejected: 1, outdated: 1 }) }),
    doc({ documentId: PRODUCT, specId: null, specSlug: null, specName: null, kind: 'product', name: 'product.md', title: 'Product overview 🚀 (概要)', suggestions: counts({ pending: 1 }) }),
  ],
  truncated: false,
  canDecide,
})

/** A fake client: each route answers from its queue (a function, a value, or an error to throw). */
function fake(routes: Record<string, Array<unknown>>) {
  const calls: Array<{ id: string; args: unknown }> = []
  const client = {
    call: async (id: string, args: unknown) => {
      calls.push({ id, args })
      const queue = routes[id]
      const next = queue && queue.length > 1 ? queue.shift() : queue?.[0]
      const value = typeof next === 'function' ? await (next as () => unknown)() : next
      if (value && typeof value === 'object' && 'status' in value && typeof (value as { status: unknown }).status === 'number') throw value
      return value
    },
  } as unknown as ChangesClient
  return { client, calls }
}

const decided = (over: Partial<DecideAgentChatChangesResult> = {}): DecideAgentChatChangesResult => ({ decision: 'accept', documents: [], ...over })

describe('the documents, their links and what may be decided', () => {
  test('a spec document links to itself with ?chat=; a project document to its page; none without a place or a known kind', () => {
    expect(documentLabel(doc())).toBe('Sign-in › Requirements')
    expect(documentLabel(doc({ specName: null, title: 'Product overview' }))).toBe('Product overview')
    expect(changedDocumentHref(doc(), place, CHAT)).toBe(`/o/acme/specs/AGT/s/sign-in/requirements?chat=${CHAT}`)
    expect(changedDocumentHref(doc({ specSlug: null, kind: 'product', name: 'product.md' }), place, CHAT)).toBe(`/o/acme/specs/AGT/product/product.md?chat=${CHAT}`)
    expect(changedDocumentHref(doc(), null, CHAT)).toBeNull()
    expect(changedDocumentHref(doc({ specSlug: null, name: null }), place, CHAT)).toBeNull()
  })

  test('a system design opens under /design/ and a skill under /skills/, not /product/ (no page there)', () => {
    expect(changedDocumentHref(doc({ specSlug: null, kind: 'system_design', name: 'audit-service' }), place, CHAT)).toBe(`/o/acme/specs/AGT/design/audit-service?chat=${CHAT}`)
    expect(changedDocumentHref(doc({ specSlug: null, kind: 'skill', name: 'review-rules' }), place, CHAT)).toBe(`/o/acme/specs/AGT/skills/review-rules?chat=${CHAT}`)
    expect(changedDocumentHref(doc({ specSlug: null, kind: 'steering', name: 'tech.md' }), place, CHAT)).toBe(`/o/acme/specs/AGT/product/tech.md?chat=${CHAT}`)
  })

  test('Accept and Reject need a role that decides, something pending, and a document not approved', () => {
    const c = three()
    expect(decidable(c, doc())).toBe(true)
    expect(decidable(c, doc({ locked: true }))).toBe(false)
    expect(decidable(c, doc({ suggestions: counts({ accepted: 2 }) }))).toBe(false)
    expect(decidable(three(false), doc())).toBe(false)
    expect(decisionScope(c, null)).toEqual({ documents: 3, suggestions: 6 })
    expect(decisionScope(c, DES)).toEqual({ documents: 1, suggestions: 3 })
    expect(decisionScope({ ...c, documents: c.documents.map((d) => (d.documentId === DES ? { ...d, locked: true } : d)) }, null)).toEqual({ documents: 2, suggestions: 3 })
    expect(decisionScope(three(false), null)).toEqual({ documents: 0, suggestions: 0 })
  })

  test('the events that read the counts again: suggestions, comments, approvals and specs, not every edit', () => {
    for (const type of ['suggestion.changed', 'comment.changed', 'approval.changed', 'spec.changed']) expect(CHANGES_EVENT_TYPES.has(type)).toBe(true)
    expect(CHANGES_EVENT_TYPES.has('document.changed')).toBe(false)
  })
})

describe('a decision\'s outcome', () => {
  const docs = three().documents
  test('what was decided, then per document what was left: changed after proposed, already decided', () => {
    const out = outcomeOf(
      decided({
        documents: [
          { documentId: REQ, outcome: 'decided', code: null, decided: [S1], skipped: [{ id: S2, reason: 'changed_after_proposal' }] },
          { documentId: DES, outcome: 'decided', code: null, decided: [S3, S1, S2], skipped: [{ id: S1, reason: 'already_decided' }] },
          { documentId: PRODUCT, outcome: 'decided', code: null, decided: [], skipped: [] },
        ],
      }),
      docs,
    )
    expect(out.summary).toEqual({ key: 'specs.agent.chat.changes.outcome.accepted', values: { suggestions: 4, documents: 2 } })
    expect(out.lines.map((l) => [l.key, l.documentId, l.values])).toEqual([
      ['specs.agent.chat.changes.outcome.changed', REQ, { title: 'Sign-in › Requirements', count: 1 }],
      ['specs.agent.chat.changes.outcome.skipped', DES, { title: 'Sign-in › Design', count: 1 }],
    ])
  })

  test('a role refused in each document names it with the decision; approved, gone and failed documents each say why', () => {
    const forbidden = docs.map((d) => ({ documentId: d.documentId, outcome: 'refused' as const, code: 'forbidden' as const, decided: [], skipped: [] }))
    const accept = outcomeOf(decided({ documents: forbidden }), docs)
    expect(accept.summary.key).toBe('specs.agent.chat.changes.outcome.noneAccepted')
    expect(accept.lines.map((l) => en(l.key, l.values))).toEqual([
      'Your role cannot accept suggestions in Sign-in › Requirements.',
      'Your role cannot accept suggestions in Sign-in › Design.',
      'Your role cannot accept suggestions in Product overview 🚀 (概要).',
    ])
    const reject = outcomeOf(decided({ decision: 'reject', documents: forbidden.slice(0, 1) }), docs)
    expect(reject.summary.key).toBe('specs.agent.chat.changes.outcome.noneRejected')
    expect(en(reject.lines[0]!.key, reject.lines[0]!.values)).toBe('Your role cannot reject suggestions in Sign-in › Requirements.')
    const mixed = outcomeOf(
      decided({
        documents: [
          { documentId: REQ, outcome: 'refused', code: 'document_locked', decided: [], skipped: [] },
          { documentId: DES, outcome: 'refused', code: 'not_found', decided: [], skipped: [] },
          { documentId: PRODUCT, outcome: 'failed', code: 'unavailable', decided: [], skipped: [] },
        ],
      }),
      docs,
    )
    expect(mixed.lines.map((l) => l.key)).toEqual(['specs.agent.chat.changes.outcome.locked', 'specs.agent.chat.changes.outcome.gone', 'specs.agent.chat.changes.outcome.failed'])
    // a document the list did not have (decided meanwhile in another tab) still gets its line
    expect(outcomeOf(decided({ documents: [{ documentId: S3, outcome: 'refused', code: 'not_found', decided: [], skipped: [] }] }), docs).lines).toHaveLength(1)
  })
})

describe('the store', () => {
  const target = { orgId: ORG, chatId: CHAT }

  test('reads the changes; an older answer than the one shown is dropped', async () => {
    let releaseFirst: (v: AgentChatChanges) => void = () => {}
    const first = new Promise<AgentChatChanges>((r) => (releaseFirst = r))
    const later = three()
    const { client, calls } = fake({ 'specs.agentChats.changes': [() => first, later] })
    const store = createChangesStore(client, target)
    const a = store.reload()
    await Promise.resolve()
    await store.reload()
    expect(store.snapshot().changes).toBe(later)
    releaseFirst({ ...later, documents: [] })
    await a
    expect(store.snapshot().changes).toBe(later)
    expect(calls[0]).toEqual({ id: 'specs.agentChats.changes', args: { params: { orgId: ORG, chatId: CHAT } } })
  })

  test('asked for twice in the same moment it is read once; asked for again later it is read again', async () => {
    const { client, calls } = fake({ 'specs.agentChats.changes': [three(), { ...three(), documents: [] }] })
    const store = createChangesStore(client, target)
    await Promise.all([store.reload(), store.reload()])
    expect(calls).toHaveLength(1)
    await store.reload()
    expect(calls).toHaveLength(2)
    expect(store.snapshot().changes?.documents).toEqual([])
  })

  test('a chat gone (404) or a project no longer readable (403) shows nothing; a failed first read says so; a later failure keeps what is shown', async () => {
    expect(chatGone({ status: 404, code: 'not_found' })).toBe(true)
    expect(hidesBox({ status: 403, code: 'forbidden' })).toBe(true)
    expect(hidesBox({ status: 500, code: 'internal' })).toBe(false)
    const shown = three()
    const gone = fake({ 'specs.agentChats.changes': [shown, { status: 404, code: 'not_found' }] })
    const s1 = createChangesStore(gone.client, target)
    await s1.reload()
    await s1.reload()
    expect(s1.snapshot()).toMatchObject({ changes: null, problem: null })

    const broken = fake({ 'specs.agentChats.changes': [{ status: 503, code: 'unavailable' }, shown, { status: 0, code: 'network' }] })
    const s2 = createChangesStore(broken.client, target)
    await s2.reload()
    expect(s2.snapshot().problem).toBe('specs.agent.chat.changes.loadFailed')
    await s2.reload()
    expect(s2.snapshot()).toMatchObject({ changes: shown, problem: null })
    await s2.reload()
    expect(s2.snapshot()).toMatchObject({ changes: shown, problem: null })
  })

  test('decides every document or one, then reads again; a second press while one runs does nothing', async () => {
    let release: (v: DecideAgentChatChangesResult) => void = () => {}
    const answer = new Promise<DecideAgentChatChangesResult>((r) => (release = r))
    const after = { ...three(), documents: three().documents.map((d) => ({ ...d, suggestions: counts({ accepted: d.suggestions.pending }) })) }
    const { client, calls } = fake({ 'specs.agentChats.changes': [three(), after], 'specs.agentChats.decideChanges': [() => answer] })
    const store = createChangesStore(client, target)
    await store.reload()
    const first = store.decide('accept', null)
    expect(store.snapshot().deciding).toEqual({ decision: 'accept', documentId: null })
    await store.decide('reject', null)
    release(decided({ documents: [{ documentId: REQ, outcome: 'decided', code: null, decided: [S1, S2], skipped: [] }] }))
    await first
    const decides = calls.filter((c) => c.id === 'specs.agentChats.decideChanges')
    // the documents the confirmation counted, by id: one the chat changes later is not decided unseen
    expect(decides).toEqual([{ id: 'specs.agentChats.decideChanges', args: { params: { orgId: ORG, chatId: CHAT }, body: { decision: 'accept', documentIds: [REQ, DES, PRODUCT] } } }])
    expect(store.snapshot()).toMatchObject({ deciding: null, changes: after })
    expect(store.snapshot().outcome?.summary).toEqual({ key: 'specs.agent.chat.changes.outcome.accepted', values: { suggestions: 2, documents: 1 } })

    const one = fake({ 'specs.agentChats.changes': [three()], 'specs.agentChats.decideChanges': [decided({ decision: 'reject' })] })
    const s2 = createChangesStore(one.client, target)
    await s2.reload()
    await s2.decide('reject', DES)
    expect(one.calls.find((c) => c.id === 'specs.agentChats.decideChanges')?.args).toEqual({ params: { orgId: ORG, chatId: CHAT }, body: { decision: 'reject', documentIds: [DES] } })
    s2.dismissOutcome()
    expect(s2.snapshot().outcome).toBeNull()
  })

  test('what the agent suggests while the question stands is not decided: the time of the question goes along', async () => {
    const { client, calls } = fake({ 'specs.agentChats.changes': [three()], 'specs.agentChats.decideChanges': [decided({})] })
    const store = createChangesStore(client, target)
    await store.reload()
    const newest = Math.max(...three().documents.map((d) => Date.parse(d.lastChangeAt)))
    const until = askedUntil(store.snapshot().changes!, newest + 60_000)
    expect(until).toBe(new Date(newest + 60_000).toISOString())
    // a clock that is behind leaves out nothing that the list shows
    expect(askedUntil(store.snapshot().changes!, newest - 3000)).toBe(new Date(newest).toISOString())
    await store.decide('accept', null, until)
    expect(calls.find((c) => c.id === 'specs.agentChats.decideChanges')?.args).toEqual({ params: { orgId: ORG, chatId: CHAT }, body: { decision: 'accept', documentIds: [REQ, DES, PRODUCT], until } })
  })

  test('Accept all with nothing the role may decide (approved, or nothing pending) sends nothing', async () => {
    const locked = { ...three(), documents: three().documents.map((d) => ({ ...d, locked: true })) }
    const { client, calls } = fake({ 'specs.agentChats.changes': [locked] })
    const store = createChangesStore(client, target)
    await store.decide('accept', null)
    await store.reload()
    await store.decide('accept', null)
    expect(calls.map((c) => c.id)).toEqual(['specs.agentChats.changes'])
    expect(store.snapshot()).toMatchObject({ deciding: null, outcome: null })
  })

  test('a decision that fails says so (the chat gone, or try again), and the counts are read again', async () => {
    const gone = fake({ 'specs.agentChats.changes': [three()], 'specs.agentChats.decideChanges': [{ status: 404, code: 'not_found' }] })
    const s1 = createChangesStore(gone.client, target)
    await s1.reload()
    await s1.decide('accept', null)
    expect(s1.snapshot().outcome?.summary.key).toBe('specs.agent.chat.changes.outcome.chatGone')
    const failed = fake({ 'specs.agentChats.changes': [three()], 'specs.agentChats.decideChanges': [{ status: 0, code: 'network' }] })
    const s2 = createChangesStore(failed.client, target)
    await s2.reload()
    await s2.decide('accept', null)
    expect(s2.snapshot().outcome?.summary.key).toBe('specs.agent.chat.changes.outcome.requestFailed')
    expect(s2.snapshot().changes).not.toBeNull()
    expect(failed.calls.map((c) => c.id)).toEqual(['specs.agentChats.changes', 'specs.agentChats.decideChanges', 'specs.agentChats.changes'])
  })
})

describe('the box as drawn', () => {
  const state = (over: Partial<ChangesState> = {}): ChangesState => ({ changes: three(), problem: null, deciding: null, outcome: null, ...over })
  const view = (over: Partial<AgentChangesViewProps> = {}) =>
    render(createElement(AgentChangesView, { state: state(), chatId: CHAT, place, confirming: null, onAsk: () => {}, onRetry: () => {}, onCloseConfirm: () => {}, onConfirm: async () => {}, ...over }))

  test('the three documents with their counts, links to the document filtered to the chat, and the buttons', () => {
    const html = view()
    const text = textOf(html)
    expect(text).toContain(en('specs.agent.chat.changes.title'))
    expect(text).toContain("This chat's agent suggested or commented in 3 documents.")
    // the document first, its spec under it; the link's name is both
    expect(text).toContain('Requirements Sign-in 2 pending · 1 accepted · 0 rejected · 1 comment')
    expect(text).toContain('Design Sign-in 3 pending · 0 accepted · 1 rejected · 1 outdated')
    expect(html).toContain('title="Sign-in › Design" data-agent-changes-link=""')
    expect(text).toContain('Product overview 🚀 (概要) 1 pending · 0 accepted · 0 rejected')
    expect(html).toContain(`href="/o/acme/specs/AGT/s/sign-in/design?chat=${CHAT}"`)
    expect(html).toContain(`href="/o/acme/specs/AGT/product/product.md?chat=${CHAT}"`)
    expect(html).toContain('data-agent-changes-accept-all=""')
    expect(html).toContain('data-agent-changes-reject-all=""')
    expect(html).toContain(`data-agent-changes-accept="${DES}"`)
    expect(html).toContain('aria-label="Accept the 3 pending suggestions in Sign-in › Design"')
    expect(html).toContain('aria-label="Reject the pending suggestion in Product overview 🚀 (概要)"')
    expect(html).toContain('aria-live="polite"')
  })

  test('an approved document has its chip and no buttons; a role that may not decide gets the sentence and no buttons', () => {
    const locked = view({ state: state({ changes: { ...three(), documents: [doc({ locked: true })] } }) })
    expect(textOf(locked)).toContain(en('specs.agent.chat.changes.approved'))
    expect(locked).not.toContain('data-agent-changes-accept=')
    expect(locked).not.toContain('data-agent-changes-accept-all')
    const commenter = view({ state: state({ changes: three(false) }) })
    expect(textOf(commenter)).toContain(en('specs.agent.chat.changes.cannotDecide'))
    expect(commenter).not.toMatch(/data-agent-changes-(accept|reject)/)
  })

  test('a chat or documents gone while a decision ran: the box keeps what the decision said', () => {
    const gone = view({ state: state({ changes: null, outcome: { decision: 'accept', summary: { key: 'specs.agent.chat.changes.outcome.chatGone', values: {} }, lines: [] } }) })
    expect(textOf(gone)).toBe(`${en('specs.agent.chat.changes.title')} ${en('specs.agent.chat.changes.outcome.chatGone')}`)
    expect(gone).not.toMatch(/data-agent-changes-(accept|reject|list)/)
  })

  test('nothing before the chat changed something; a failed first read says so with Retry', () => {
    expect(view({ state: state({ changes: null }) })).toBe('')
    expect(view({ state: state({ changes: { ...three(), documents: [] } }) })).toBe('')
    const failed = view({ state: state({ changes: null, problem: 'specs.agent.chat.changes.loadFailed' }) })
    expect(textOf(failed)).toContain(`${en('specs.agent.chat.changes.loadFailed')} ${en('specs.agent.chat.changes.retry')}`)
  })

  test('while a decision runs the buttons are off and Accept all says so; the outcome names numbers and documents', () => {
    const busy = view({ state: state({ deciding: { decision: 'accept', documentId: null } }) })
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*data-agent-changes-accept-all=""/)
    expect(textOf(busy)).toContain(en('specs.agent.chat.changes.accepting'))
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*data-agent-changes-accept="/)
    const done = view({
      state: state({
        outcome: outcomeOf(
          decided({
            documents: [
              { documentId: REQ, outcome: 'decided', code: null, decided: [S1], skipped: [{ id: S2, reason: 'changed_after_proposal' }] },
              { documentId: DES, outcome: 'decided', code: null, decided: [S1, S2, S3], skipped: [{ id: S4, reason: 'same_text' }, { id: S5, reason: 'same_text' }] },
            ],
          }),
          three().documents,
        ),
      }),
    })
    expect(textOf(done)).toContain('Accepted 4 suggestions in 2 documents.')
    expect(textOf(done)).toContain('1 suggestion in Sign-in › Requirements was changed after the agent proposed it and is still pending.')
    expect(textOf(done)).toContain('2 suggestions in Sign-in › Design write different words for the same text and are still pending.')
    const single = view({ state: state({ outcome: outcomeOf(decided({ decision: 'reject', documents: [{ documentId: DES, outcome: 'decided', code: null, decided: [S1], skipped: [] }] }), three().documents) }) })
    expect(textOf(single)).toContain('Rejected 1 suggestion in 1 document.')
  })

  test('the confirmation names the suggestions and the documents (all, or the one with its name)', () => {
    const all: Confirming = { decision: 'accept', documentId: null, documents: 3, suggestions: 6, title: null, until: '2026-12-29T07:00:00.000Z' }
    const one: Confirming = { decision: 'reject', documentId: DES, documents: 1, suggestions: 3, title: 'Sign-in › Design', until: '2026-12-29T07:00:00.000Z' }
    expect(en('specs.agent.chat.changes.confirm.acceptAllTitle', { suggestions: en('specs.agent.chat.changes.suggestionCount', { count: all.suggestions, n: '6' }), documents: en('specs.agent.chat.changes.documentCount', { count: all.documents, n: '3' }) })).toBe('Accept 6 suggestions in 3 documents?')
    expect(en('specs.agent.chat.changes.confirm.rejectOneTitle', { suggestions: en('specs.agent.chat.changes.suggestionCount', { count: one.suggestions, n: '3' }), title: one.title })).toBe('Reject 3 suggestions in Sign-in › Design?')
  })
})

describe('in the chat', () => {
  const message = (over: Partial<AgentChatMessage>): AgentChatMessage => ({ id: S1, chatId: CHAT, role: 'agent', text: 'Done.', status: 'done', errorCode: null, seq: 2, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: AT, finishedAt: AT, ...over })

  test('the box stands above the chip and the question box; the last answer\'s id and status read the counts again', () => {
    const html = render(
      createElement(AskAgentView, {
        state: { chats: [], chatId: CHAT, messages: [], opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [] },
        place,
        locale: 'en',
        confirmingDelete: null,
        onOpen: () => {},
        onDraft: () => {},
        onSend: () => {},
        onCancel: () => {},
        onAskDelete: () => {},
        onDelete: () => {},
        onApply: () => {},
        chip: createElement('div', { 'data-test-chip': '' }),
        changes: createElement('section', { 'data-test-box': '' }),
      }),
    )
    expect(html.indexOf('data-test-box')).toBeGreaterThan(html.indexOf('data-chat-messages'))
    expect(html.indexOf('data-test-box')).toBeLessThan(html.indexOf('data-test-chip'))
    expect(html.indexOf('data-test-chip')).toBeLessThan(html.indexOf('data-chat-form'))
    expect(lastAnswerKey([])).toBe('')
    expect(lastAnswerKey([message({ role: 'person', id: S2 }), message({ status: 'streaming' })])).toBe(`${S1}:streaming`)
    expect(lastAnswerKey([message({}), message({ role: 'person', id: S2 })])).toBe(`${S1}:done`)
  })
})
