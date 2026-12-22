/**
 * DSI-1: the card of an API contract the agent proposes. Each route with the requirements it is for, one without is
 * said, the file's text can be opened before Create, and once it was added the text and the note are gone. What the
 * agent wrote is text, never markup.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChatMessage, AgentChatProposal } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AskAgentView } from '../AskAgentPanel'

type Contract = Extract<AgentChatProposal, { kind: 'contract' }>

const CHAT = '01a2273d-97a2-7000-9e62-0000000000b1'
const SPEC = '01a2273d-97a2-7000-9e62-0000000000b2'
const AT = '2026-12-22T10:00:00.000Z'
const TEXT = 'openapi: 3.1.0\ninfo: { title: "</pre><script>alert(1)</script>", version: "1" }\n'
const proposal = (over: Partial<Contract> = {}): Contract => ({
  id: 'p1',
  kind: 'contract',
  summary: 'The orders API',
  spec: { id: SPEC, slug: 'orders', title: 'Orders' },
  name: 'orders.openapi.yaml',
  format: 'openapi',
  text: TEXT,
  repository: null,
  routes: [{ route: 'GET /orders', requirements: ['1.1', '1.2'] }, { route: 'GET /health', requirements: [] }],
  routeCount: 2,
  applied: null,
  ...over,
})
const view = (proposals: AgentChatProposal[]) =>
  render(
    createElement(AskAgentView, {
      state: {
        chats: [],
        chatId: CHAT,
        messages: [{ id: CHAT, chatId: CHAT, role: 'agent', text: 'A draft.', status: 'done', errorCode: null, seq: 2, citations: [], proposals, toolsUnreachable: false, costUsd: 0.01, model: 'scripted', createdAt: AT, finishedAt: AT } satisfies AgentChatMessage],
        opening: false,
        busy: false,
        draft: '',
        skill: null,
        problem: null,
        references: [],
        files: [],
        notices: [],
      },
      place: null,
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

describe('a proposed API contract (DSI-1)', () => {
  test('names each route with its requirements, says which has none, and shows the text as text', () => {
    const html = view([proposal()])
    expect(html).toContain('data-proposal-route-count="2"')
    expect(html).toContain('data-proposal-route-requirements="1.1 1.2"')
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.contractFor', { ids: '1.1, 1.2' }))
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.contractForNone'))
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.contractUncovered', { count: 1 }))
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.contractNote'))
    expect(html).toContain('data-proposal-text')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })

  test('many routes: the first twelve, the others behind one line, and how many the answer left out', () => {
    const routes = Array.from({ length: 30 }, (_, n) => ({ route: `GET /r${n}`, requirements: ['1.1'] }))
    const html = view([proposal({ routes, routeCount: 140 })])
    expect(html.match(/data-proposal-route=/g)).toHaveLength(30)
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.contractRoutes', { count: 140 }))
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.contractMoreRoutes', { count: 18 }))
    expect(textOf(html)).toContain(en('specs.agent.chat.proposal.contractRoutesCut', { count: 110 }))
    expect(html).not.toContain('{{')
  })

  test('one taken over from a repository says where it is from; once added, its text and note are gone', () => {
    const repository = { repositoryId: SPEC, fullName: 'octo-org/alpha', path: 'services/orders/openapi.yaml' }
    const taken = view([proposal({ text: null, repository })])
    expect(textOf(taken)).toContain(en('specs.agent.chat.proposal.contractNoteRepository'))
    expect(textOf(taken)).toContain('services/orders/openapi.yaml')
    expect(taken).not.toContain('data-proposal-text')
    const added = view([proposal({ applied: { at: AT, contract: { id: SPEC, specSlug: 'orders', name: 'orders.openapi.yaml' } } as unknown as Contract['applied'] })])
    expect(added).toContain('data-proposal-route=')
    expect(added).not.toContain('data-proposal-text')
    expect(added).not.toContain('data-proposal-note')
  })

  test('a file without a route is still a proposal with its text', () => {
    const html = view([proposal({ routes: [], routeCount: 0 })])
    expect(html).not.toContain('data-proposal-routes')
    expect(html).toContain('data-proposal-text')
  })
})
