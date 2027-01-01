/**
 * BRN-4: an answer that did not read some of the project's repositories for the person (the organisation lets the
 * agent read only the repositories the person can open on GitHub) says which under its text, in one sentence for one or
 * many; when linking their GitHub account would help (a `not_linked` reason) it links to Account settings' Git
 * accounts. An answer that read everything, and a person's own message, say nothing.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChatMessage, RepositoryNotRead } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AskAgentView, type AskAgentViewProps } from '../AskAgentPanel'

const CHAT = '01a2273d-97a2-7000-9e62-0000000000b1'
const AT = '2026-12-19T10:00:00.000Z'
const REPO = (n: number) => `01a2273d-97a2-7000-9e62-00000000c00${n}`

const view = (messages: AgentChatMessage[], over: Partial<AskAgentViewProps> = {}) =>
  render(
    createElement(AskAgentView, {
      state: { chats: [], chatId: CHAT, messages, opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [] },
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
      ...over,
    }),
  )
const answer = (over: Partial<AgentChatMessage>): AgentChatMessage => ({ id: CHAT, chatId: CHAT, role: 'agent', text: 'What I could read.', status: 'done', errorCode: null, seq: 2, citations: [], proposals: [], toolsUnreachable: false, costUsd: 0.01, model: 'deepseek-chat', createdAt: AT, finishedAt: AT, ...over })
const notRead = (fullName: string, reason: RepositoryNotRead['reason'], n = 1): RepositoryNotRead => ({ id: REPO(n), fullName, reason })

describe('repositories an answer did not read for the person (BRN-4)', () => {
  test('one repository: named in one sentence, with why; no link when linking would not help', () => {
    const html = view([answer({ repositoriesNotRead: [notRead('octo-org/alpha', 'no_access')] })])
    expect(textOf(html)).toContain(en('specs.agent.chat.notRead', { count: 1, repositories: 'octo-org/alpha' }))
    expect(textOf(html)).toContain('Not read for you: octo-org/alpha. Your organisation lets the agent read only the repositories you can open at their Git host.')
    expect(html).toContain('data-answer-not-read="octo-org/alpha"')
    expect(html).not.toContain('data-answer-not-read-link')
  })

  test('several, other scripts in a name: all named in order; a not_linked reason links to Git accounts', () => {
    const many = [notRead('octo-org/alpha', 'no_access', 1), notRead('octo-org/ドキュメント', 'not_linked', 2), notRead('acme/platform/api', 'not_github', 3)]
    const html = view([answer({ repositoriesNotRead: many })])
    expect(textOf(html)).toContain('Not read for you: octo-org/alpha, octo-org/ドキュメント, and acme/platform/api.')
    expect(html).toContain('href="/account/git-accounts"')
    expect(textOf(html)).toContain(en('specs.agent.chat.notReadLink'))
    // CTL-5: at any Git server
    expect(view([answer({ repositoriesNotRead: [notRead('platform/api', 'account_needed', 1)] })])).toContain('data-answer-not-read-link')
    expect(view([answer({ repositoriesNotRead: [notRead('platform/api', 'account_no_access', 1)] })])).not.toContain('data-answer-not-read-link')
  })

  test('RPO-5.1: of many, three are named and the others counted (the line above the question box lists them all)', () => {
    const many = Array.from({ length: 40 }, (_, i) => notRead(`octo-org/service-${i + 1}`, 'no_access', 1))
    expect(textOf(view([answer({ repositoriesNotRead: many })]))).toContain('Not read for you: octo-org/service-1, octo-org/service-2, octo-org/service-3, and 37 more.')
  })

  test('an answer that read everything, an empty list, and a person\'s message say nothing', () => {
    expect(view([answer({})])).not.toContain('data-answer-not-read')
    expect(view([answer({ repositoriesNotRead: [] })])).not.toContain('data-answer-not-read')
    expect(view([answer({ role: 'person', text: 'Hi', repositoriesNotRead: [notRead('octo-org/alpha', 'no_access')] })])).not.toContain('data-answer-not-read')
  })

  test('a name is text, never markup', () => {
    const html = view([answer({ repositoriesNotRead: [notRead('octo-org/<img src=x onerror=alert(1)>', 'no_access')] })])
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })
})
