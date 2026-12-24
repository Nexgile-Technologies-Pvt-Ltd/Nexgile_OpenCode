/**
 * AGT-2.4: the list under an answer of what it changed, per document: where each document's link leads (the chat's
 * suggestions there, or the answer's first comment thread when it only commented), the document's words, the counts,
 * and the list as drawn (none while the answer streams or when it changed nothing; the note while it made suggestions).
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChat, AgentChatMessage, AgentChatTurnChange } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { addressOfChat, chatToOpen } from '../AskAgentPage'
import { AskAgentView } from '../AskAgentPanel'
import { announceThreadJump, onSearchJump, type SearchJump } from '../../../search/jump'
import { changeCounts, changeHref, changeLabel, changeThread, plainClick } from '../answer-changes'

const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
const THREAD = '01a2273d-97a2-7000-9e62-0000000000e1'
const AT = '2026-12-19T10:00:00.000Z'
const place = { orgSlug: 'acme', projectKey: 'AGT' }
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

const change = (over: Partial<AgentChatTurnChange> = {}): AgentChatTurnChange => ({
  documentId: DOC,
  specSlug: 'sign-in',
  specName: 'Sign-in',
  kind: 'requirements',
  name: null,
  title: 'Requirements',
  suggestions: 3,
  comments: 1,
  threadId: THREAD,
  ...over,
})

describe('where a document of the list leads', () => {
  test("a spec's document with suggestions: the document with the chat's suggestions alone in its panel", () => {
    expect(changeHref(change(), CHAT, place)).toBe(`/o/acme/specs/AGT/s/sign-in/requirements?chat=${CHAT}`)
    expect(changeHref(change({ kind: 'design' }), CHAT, place)).toBe(`/o/acme/specs/AGT/s/sign-in/design?chat=${CHAT}`)
  })

  test("only comments: the answer's first thread open; neither: the document", () => {
    expect(changeHref(change({ suggestions: 0 }), CHAT, place)).toBe(`/o/acme/specs/AGT/s/sign-in/requirements?thread=${THREAD}`)
    expect(changeHref(change({ suggestions: 0, comments: 0, threadId: null }), CHAT, place)).toBe('/o/acme/specs/AGT/s/sign-in/requirements')
  })

  test('project documents by their name: product and steering, a system design, a skill', () => {
    const project = { specSlug: null, specName: null, name: 'billing service' }
    expect(changeHref(change({ ...project, kind: 'product' }), CHAT, place)).toBe(`/o/acme/specs/AGT/product/billing%20service?chat=${CHAT}`)
    expect(changeHref(change({ ...project, kind: 'steering' }), CHAT, place)).toBe(`/o/acme/specs/AGT/product/billing%20service?chat=${CHAT}`)
    expect(changeHref(change({ ...project, kind: 'system_design' }), CHAT, place)).toBe(`/o/acme/specs/AGT/design/billing%20service?chat=${CHAT}`)
    expect(changeHref(change({ ...project, kind: 'skill' }), CHAT, place)).toBe(`/o/acme/specs/AGT/skills/billing%20service?chat=${CHAT}`)
    // GRN-1.2: a feature document is in the Features tab, not the Product area
    expect(changeHref(change({ ...project, kind: 'feature' }), CHAT, place)).toBe(`/o/acme/specs/AGT/features/billing%20service?chat=${CHAT}`)
  })

  test('a knowledge note by its id', () => {
    expect(changeHref(change({ specSlug: null, specName: null, kind: 'knowledge', name: null, title: 'Notes' }), CHAT, place)).toBe(`/o/acme/specs/knowledge/${DOC}?chat=${CHAT}`)
    expect(changeHref(change({ specSlug: null, specName: null, kind: 'knowledge', name: null, suggestions: 0 }), CHAT, place)).toBe(`/o/acme/specs/knowledge/${DOC}?thread=${THREAD}`)
  })

  test('nothing to lead to: no place, a spec without its slug, a project document without its name', () => {
    expect(changeHref(change(), CHAT, null)).toBeNull()
    expect(changeHref(change({ specSlug: null }), CHAT, place)).toBeNull()
    expect(changeHref(change({ specSlug: null, specName: null, kind: 'product', name: null }), CHAT, place)).toBeNull()
  })

  test("a slug or name with the address's characters is encoded", () => {
    expect(changeHref(change({ specSlug: 'a/b?c' }), CHAT, place)).toBe(`/o/acme/specs/AGT/s/a%2Fb%3Fc/requirements?chat=${CHAT}`)
  })
})

describe('following a link within the app', () => {
  test('the thread a link opens: only where the answer made no suggestion', () => {
    expect(changeThread(change())).toBeNull()
    expect(changeThread(change({ suggestions: 0 }))).toBe(THREAD)
    expect(changeThread(change({ suggestions: 0, threadId: null }))).toBeNull()
  })

  test('only a plain left click is followed by the app; a new tab or window is left to the browser', () => {
    const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }
    expect(plainClick(click)).toBe(true)
    expect(plainClick({ ...click, button: 1 })).toBe(false)
    expect(plainClick({ ...click, metaKey: true })).toBe(false)
    expect(plainClick({ ...click, ctrlKey: true })).toBe(false)
    expect(plainClick({ ...click, shiftKey: true })).toBe(false)
    expect(plainClick({ ...click, altKey: true })).toBe(false)
  })

  test("a thread link tells the open document's comments which thread to open, and nothing else", () => {
    const heard: SearchJump[] = []
    const stop = onSearchJump((jump) => heard.push(jump))
    announceThreadJump(DOC, THREAD)
    stop()
    announceThreadJump(DOC, THREAD)
    expect(heard).toEqual([{ documentId: DOC, block: null, threadId: THREAD, words: [] }])
  })
})

describe("a document's words and counts", () => {
  test('the spec and the title, or the title alone', () => {
    expect(changeLabel(change())).toBe('Sign-in › Requirements')
    expect(changeLabel(change({ specName: null, title: 'Billing service' }))).toBe('Billing service')
  })

  test('each count only when there is one, singular and plural', () => {
    expect(changeCounts(change(), t)).toBe('3 suggestions, 1 comment')
    expect(changeCounts(change({ suggestions: 1, comments: 0 }), t)).toBe('1 suggestion')
    expect(changeCounts(change({ suggestions: 0, comments: 2 }), t)).toBe('2 comments')
    expect(changeCounts(change({ suggestions: 0, comments: 0 }), t)).toBe('')
  })
})

const chat: AgentChat = { id: CHAT, projectId: DOC, title: 'Tighten sign-in', context: null, automation: null, messageCount: 2, streaming: false, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT }
const answer = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({
  id: '01a2273d-97a2-7000-9e62-0000000000b2',
  chatId: CHAT,
  role: 'agent',
  text: 'I suggested three changes.',
  status: 'done',
  errorCode: null,
  seq: 2,
  citations: [],
  proposals: [],
  toolsUnreachable: false,
  costUsd: 0.01,
  model: null,
  createdAt: AT,
  finishedAt: AT,
  ...over,
})

const view = (message: AgentChatMessage) =>
  render(
    createElement(AskAgentView, {
      state: { chats: [chat], chatId: CHAT, messages: [message], opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [] },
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
    }),
  )

describe('the list under an answer', () => {
  test('each document with its counts and link, the first changed first, under a heading, with the note', () => {
    const other = change({ documentId: '01a2273d-97a2-7000-9e62-0000000000d2', specSlug: null, specName: null, kind: 'product', name: 'tech', title: 'Tech <stack> & "tools"', suggestions: 0, comments: 2 })
    const html = view(answer({ changes: [change(), other] }))
    expect(html).toContain('data-answer-changes=""')
    expect(html).toMatch(/<section[^>]*aria-labelledby="([^"]+)"[^>]*data-answer-changes=""[\s\S]*<h3 id="\1"/)
    expect(textOf(html)).toContain(en('specs.agent.chat.answerChanges.title'))
    expect(html).toContain(`href="/o/acme/specs/AGT/s/sign-in/requirements?chat=${CHAT}"`)
    expect(html).toContain(`href="/o/acme/specs/AGT/product/tech?thread=${THREAD}"`)
    // the title is text, never markup
    expect(html).toContain('Tech &lt;stack&gt; &amp; &quot;tools&quot;')
    expect(html.indexOf(DOC)).toBeLessThan(html.indexOf('0000000000d2'))
    expect(textOf(html)).toContain('3 suggestions, 1 comment')
    expect(textOf(html)).toContain('2 comments')
    expect(textOf(html)).toContain(en('specs.agent.chat.answerChanges.note'))
  })

  test('only comments: no note about accepting', () => {
    const html = view(answer({ changes: [change({ suggestions: 0 })] }))
    expect(html).toContain('data-answer-changes=""')
    expect(textOf(html)).not.toContain(en('specs.agent.chat.answerChanges.note'))
  })

  test('none for an answer that changed nothing, one that streams, or a canceled one that changed nothing', () => {
    expect(view(answer())).not.toContain('data-answer-changes')
    expect(view(answer({ changes: [] }))).not.toContain('data-answer-changes')
    expect(view(answer({ status: 'streaming', finishedAt: null, changes: [change()] }))).not.toContain('data-answer-changes')
    expect(view(answer({ status: 'canceled' }))).not.toContain('data-answer-changes')
  })

  test('a canceled or failed answer still lists what its turn wrote before it stopped', () => {
    expect(view(answer({ status: 'canceled', changes: [change()] }))).toContain('data-answer-changes=""')
    expect(view(answer({ status: 'failed', errorCode: 'timeout', changes: [change()] }))).toContain('data-answer-changes=""')
  })

  test('a document it cannot link to is listed as text', () => {
    const html = view(answer({ changes: [change({ specSlug: null })] }))
    expect(html).not.toContain('data-answer-change-link')
    expect(textOf(html)).toContain('Sign-in › Requirements')
  })
})

describe("the Agent page's address", () => {
  test('?chat=<id> names the chat to open; anything else names none', () => {
    expect(chatToOpen(`?chat=${CHAT}`)).toBe(CHAT)
    expect(chatToOpen(`?chat=${CHAT.toUpperCase()}`)).toBe(CHAT)
    expect(chatToOpen('?chat=../../etc')).toBeNull()
    expect(chatToOpen(`?chat=${CHAT}x`)).toBeNull()
    expect(chatToOpen('')).toBeNull()
    expect(chatToOpen('?other=1')).toBeNull()
  })

  test('it names the open chat, so that a reload or Back shows it again; a new chat has none', () => {
    const page = 'https://app.test/o/acme/specs/NEX/ask'
    expect(addressOfChat(page, CHAT)).toBe(`/o/acme/specs/NEX/ask?chat=${CHAT}`)
    expect(addressOfChat(`${page}?other=1&chat=${CHAT}#end`, null)).toBe('/o/acme/specs/NEX/ask?other=1#end')
    expect(addressOfChat(`${page}?chat=nonsense`, CHAT)).toBe(`/o/acme/specs/NEX/ask?chat=${CHAT}`)
    expect(addressOfChat(`${page}?chat=nonsense`, null)).toBe('/o/acme/specs/NEX/ask')
    // nothing to write
    expect(addressOfChat(`${page}?chat=${CHAT}`, CHAT)).toBeNull()
    expect(addressOfChat(page, null)).toBeNull()
  })
})
