/**
 * SAG-09 step 8: the Ask the agent view as drawn. The question box counts characters and refuses a question over
 * the limit; a streaming answer shows Cancel and announces one whole sentence at a time; an ended answer shows its
 * chips, its problem, the note when the tools were not reachable and its proposals' buttons (applied: what happened);
 * Delete chat asks first.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { AGENT_CHAT_LIMITS, type AgentChat, type AgentChatMessage, type AgentChatProposal } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AskAgentView, liveWords, type AskAgentViewProps } from '../AskAgentPanel'
import type { ChatState } from '../store'

const CHAT = '01a2273d-97a2-7000-9e62-0000000000a1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
const AT = '2026-12-04T10:00:00.000Z'
const place = { orgSlug: 'acme', projectKey: 'AGT' }

const chat: AgentChat = { id: CHAT, projectId: DOC, title: 'How does sign-in work?', context: null, automation: null, messageCount: 2, streaming: false, needsInput: false, createdAt: AT, updatedAt: AT }
const answer = (over: Partial<AgentChatMessage> = {}): AgentChatMessage => ({
  id: '01a2273d-97a2-7000-9e62-0000000000b2',
  chatId: CHAT,
  role: 'agent',
  text: 'Two steps.',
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
const question: AgentChatMessage = answer({ id: '01a2273d-97a2-7000-9e62-0000000000b1', role: 'person', text: 'How does sign-in work?', costUsd: null })

const view = (state: Partial<ChatState> = {}, over: Partial<AskAgentViewProps> = {}) =>
  render(
    createElement(AskAgentView, {
      state: { chats: [chat], chatId: CHAT, messages: [question, answer()], opening: false, busy: false, draft: '', problem: null, ...state },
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
      ...over,
    }),
  )

describe('the question box', () => {
  test('Ask is off with no question, on with one, and off past the limit with the reason', () => {
    expect(view()).toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
    const ok = view({ draft: 'Why two steps?' })
    expect(ok).not.toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
    expect(textOf(ok)).toContain(en('specs.agent.chat.hint', { count: '14', max: AGENT_CHAT_LIMITS.messageChars.toLocaleString('en') }))
    const long = view({ draft: 'x'.repeat(AGENT_CHAT_LIMITS.messageChars + 1) })
    expect(long).toContain('aria-invalid="true"')
    expect(long).toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
    expect(textOf(long)).toContain('Shorten the question to send it.')
  })
})

describe('a streaming answer', () => {
  test('shows Cancel, hides its raw markers and announces whole sentences only', () => {
    const streaming = answer({ status: 'streaming', text: `The code is asked [doc:${DOC}#a]. It locks after`, finishedAt: null })
    const html = view({ messages: [question, streaming] })
    expect(html).toContain('data-chat-cancel=""')
    expect(html).toContain('aria-busy="true"')
    expect(html).not.toContain(`[doc:${DOC}`)
    expect(html).toMatch(/aria-live="polite"[^>]*>The code is asked\.<\/p>/)
    // a second question waits for the answer
    expect(view({ messages: [question, streaming], draft: 'And?' })).toMatch(/<button[^>]*disabled=""[^>]*data-chat-send=""/)
  })

  test('the live region says when it ended, or why not', () => {
    const t = (k: string) => en(k)
    expect(liveWords([question, answer()], t)).toBe(en('specs.agent.chat.answered'))
    expect(liveWords([question, answer({ status: 'failed', errorCode: 'timeout' })], t)).toBe(en('specs.agent.chat.errors.timeout'))
    expect(liveWords([question, answer({ status: 'canceled' })], t)).toBe(en('specs.agent.chat.canceled'))
    expect(liveWords([], t)).toBe('')
  })
})

describe('an answer that ended', () => {
  test('its citations are chips, its problem and its tools note show', () => {
    const cited = answer({
      text: `Two steps [doc:${DOC}#two-steps].`,
      citations: [{ kind: 'doc', marker: `[doc:${DOC}#two-steps]`, documentId: DOC, blockId: 'two-steps', specId: null, specName: null, specSlug: null, documentKind: 'product', documentName: 'product', title: 'Product' }],
      toolsUnreachable: true,
    })
    const html = view({ messages: [question, cited] })
    expect(html).toContain('href="/o/acme/specs/AGT/product/product#two-steps"')
    expect(html).toContain('data-answer-tools-note=""')
    const failed = view({ messages: [question, answer({ status: 'failed', errorCode: 'cost_limit', text: '' })] })
    expect(failed).toContain('data-answer-problem="cost_limit"')
    expect(textOf(failed)).toContain(en('specs.agent.chat.errors.costLimit'))
  })

  test('a proposal has its button; an applied one says what happened instead', () => {
    const suggestion: AgentChatProposal = { id: 'p1', kind: 'suggestion', documentId: DOC, documentTitle: 'Requirements', summary: 'Say two steps', changes: [{ find: 'one', replace: 'two' }], applied: null }
    const items: AgentChatProposal = { id: 'p2', kind: 'work_items', summary: 'Track the lockout', specId: null, items: [{ title: 'Lock after five tries' }], applied: null }
    const html = view({ messages: [question, answer({ proposals: [suggestion, items] })] })
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.suggestion', { count: 1, title: 'Requirements' }))
    expect(html).toContain('data-proposal-apply="p1"')
    expect(html).toContain('data-proposal-apply="p2"')
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.suggest'))
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.create'))

    const done = view({
      messages: [
        question,
        answer({
          proposals: [
            { ...suggestion, applied: { at: AT, suggestionIds: [DOC], skipped: 1 } },
            { ...items, applied: { at: AT, workItems: [{ id: DOC, key: 'AGT-12' }] } },
          ],
        }),
      ],
    })
    expect(done).not.toContain('data-proposal-apply')
    expect(textOf(done)).toContain(`${en('specs.agent.chat.proposal.suggested', { count: 1 })} ${en('specs.agent.chat.proposal.skipped', { count: 1 })}`)
    expect(textOf(done)).toContain(en('specs.agent.chat.proposal.created', { keys: 'AGT-12' }))
  })

  test('AGT-2.2: a document shows its text before Create and a link once made; a delete is red; each names its item', () => {
    const doc: AgentChatProposal = {
      id: 'p1',
      kind: 'document',
      summary: 'A design for billing',
      documentType: 'system_design',
      title: 'Billing <service>',
      name: 'billing-service',
      specType: null,
      flow: null,
      scope: 'service',
      markdown: '## Billing\n\n<script>alert(1)</script> Monthly 💳',
      applied: null,
    }
    const item = { type: 'work_item' as const, id: DOC, label: 'AGT-7 Lock after five tries' }
    const del: AgentChatProposal = { id: 'p2', kind: 'delete', summary: 'A duplicate', target: item, applied: null }
    const move: AgentChatProposal = { id: 'p3', kind: 'move', summary: 'Belongs to sign-in', target: item, to: null, applied: null }
    const html = view({ messages: [question, answer({ proposals: [doc, del, move] })] })
    expect(textOf(html)).toContain('New system design document: Billing <service>')
    expect(html).toContain('data-proposal-text=""')
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.documentTextNote'))
    // the agent's text is shown as text, never as markup
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; Monthly 💳')
    expect(html).toContain('data-proposal-kind="delete"')
    expect(html).toMatch(/<button[^>]*data-proposal-apply="p2"[^>]*>Delete…<\/button>/)
    expect(textOf(html)).toContain('Delete the work item AGT-7 Lock after five tries')
    expect(textOf(html)).toContain('Move AGT-7 Lock after five tries to the top level')


    const made = view({
      messages: [
        question,
        answer({ proposals: [{ ...doc, applied: { at: AT, created: { type: 'system_design', id: DOC, specId: null, specSlug: null, name: 'billing-service' }, suggestionIds: [DOC], skipped: 0 } }, { ...del, applied: { at: AT } }] }),
      ],
    })
    expect(made).not.toContain('data-proposal-text')
    expect(made).toContain('href="/o/acme/specs/AGT/design/billing-service"')
    expect(textOf(made)).toContain('Created Billing <service>. Added as 1 suggestion for review.')
    expect(textOf(made)).toContain(en('specs.agent.chat.proposal.deleted'))
  })

  test('a proposal cannot be applied while its answer streams', () => {
    const suggestion: AgentChatProposal = { id: 'p1', kind: 'suggestion', documentId: DOC, documentTitle: null, summary: 'S', changes: [{ find: 'a', replace: 'b' }], applied: null }
    expect(view({ messages: [question, answer({ status: 'streaming', proposals: [suggestion] })] })).toMatch(/<button[^>]*disabled=""[^>]*data-proposal-apply="p1"/)
  })
})

describe('the chat', () => {
  test('Delete chat asks first', () => {
    expect(view()).toContain('data-chat-delete=""')
    const asking = view({}, { confirmingDelete: CHAT })
    expect(asking).toContain('data-chat-delete-yes=""')
    expect(textOf(asking)).toContain(en('specs.agent.chat.deleteConfirm'))
  })

  test('no chats yet, a problem, and a chat being read', () => {
    expect(textOf(view({ chats: [], chatId: null, messages: [] }))).toContain(en('specs.agent.chat.noChats'))
    expect(view({ problem: { key: 'specs.agent.chat.errors.featureDisabled' } })).toContain('data-chat-problem="specs.agent.chat.errors.featureDisabled"')
    expect(textOf(view({ opening: true }))).toContain(en('specs.agent.chat.loading'))
  })
})

describe('AGT-1: the Agent page and the drawer', () => {
  test('the Agent page puts the chat list beside the chat (one column on a phone); the drawer stacks them', () => {
    const page = view({}, { layout: 'split' })
    expect(page).toContain('data-agent-chat-layout="split"')
    // the list comes first, then the chat's column with its messages and question box
    expect(page).toMatch(/data-chat-split=""[\s\S]*data-chat-list=""[\s\S]*data-chat-column=""[\s\S]*data-chat-messages=""[\s\S]*data-chat-question=""/)
    expect(page).toContain('md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]')
    // a long list scrolls in its own column on the page
    expect(page).toContain('md:max-h-[60vh]')
    const drawer = view()
    expect(drawer).toContain('data-agent-chat-layout="stack"')
    expect(drawer).not.toContain('data-chat-split')
    expect(drawer).not.toContain('md:max-h-[60vh]')
  })

  test('the chip shows above the question box, not in place of the setup card', () => {
    const chip = createElement('span', { 'data-test-chip': '' }, 'About AGT-7')
    expect(view({}, { chip })).toMatch(/data-test-chip=""[\s\S]*data-chat-question=""/)
    expect(view({}, { chip, setup: createElement('div', { 'data-agent-setup': 'x' }) })).not.toContain('data-test-chip')
  })
})
