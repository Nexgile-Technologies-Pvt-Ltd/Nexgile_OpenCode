/** The card of a chat that waits for somebody's own sign-in at a source (CTL-7): who may do what about it, and how it is settled. */
import { afterEach, describe, expect, test } from 'bun:test'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Message, SourceSignInCard as Card } from '@nexgile/core/types'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { groupMessagesByTurn } from '@nexgile/ui'
import { installAppHost, resetAppHostForTests } from '../../../../host'
import { createTestHost } from '../../../../host/test'
import type { AppHost, HostSourceSignIns } from '../../../../host/types'
import { processEvent } from '../../../../event-processor/processor'
import type { AgentEvent, SessionState } from '../../../../event-processor/types'
import { SourceSignInCard } from '../SourceSignInCard'

setupI18n()
const waiting: Card = { source: { id: 'n1', slug: 'notion', name: 'Notion' }, isAgain: false, isKey: false, person: { id: 'mia', name: 'Mia Member' }, url: 'https://app.nexgile.test/account/connected-apps?source=n1', status: 'waiting' }
const shown = (card: Partial<Card>, reader = 'mia', more: Partial<AppHost> = {}) => {
  resetAppHostForTests()
  installAppHost(Object.assign(createTestHost({}), { memberId: reader }, more))
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><SourceSignInCard messageId="m1" sessionId="s1" card={{ ...waiting, ...card }} /></I18nextProvider>)
}
const text = (html: string) => html.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
afterEach(() => resetAppHostForTests())

describe('SourceSignInCard', () => {
  test('asks the person whom it waits for, in the words of what is missing', () => {
    expect(text(shown({}))).toBe('Mia Member, sign in to Notion to go on. The agent uses your rights there. This chat waits. Sign in Go on without')
    expect(text(shown({ isAgain: true }))).toBe('Mia Member, sign in to Notion again to go on. The agent uses your rights there. This chat waits. Sign in again Go on without')
    expect(text(shown({ isUnattended: true }))).toContain('This work began by itself, and the agent uses your rights there. It waits.')
    const person = { id: 'mia', name: '' }
    expect([text(shown({ person })), text(shown({ person, isAgain: true }))]).toEqual([expect.stringMatching(/^Sign in to Notion to go on\. /), expect.stringMatching(/^Sign in to Notion again to go on\. /)])
  })

  test('its buttons say for which source they are to whoever hears them', () => {
    const html = shown({})
    expect(html).toContain('aria-label="Sign in to Notion"')
    expect(html).toContain('aria-label="Go on without Notion"')
  })

  test('anybody else reads for whom it waits, and can answer nothing', () => {
    const html = shown({}, 'eddie')
    expect(text(html)).toStartWith('This waits for Mia Member to sign in to Notion.')
    expect(html).not.toContain('<button')
    expect(text(shown({ person: { id: 'mia', name: '' } }, 'eddie'))).toStartWith('This waits for the person who asked to sign in to Notion.')
  })

  test('whoever may only read here by now has no buttons either', () => {
    expect(shown({}, 'mia', { workspaceAccess: 'viewer', minRoleOf: () => 'editor' })).not.toContain('<button')
  })

  test('the host that signs people in draws the first button, beside the second', () => {
    const SignIn: HostSourceSignIns['SignIn'] = ({ card, children }) => <div>window for {card.source.id} {children}</div>
    expect(text(shown({}, 'mia', { sourceSignIns: { SignIn, OfSource: () => null } }))).toEndWith('This chat waits. window for n1 Go on without')
  })

  test('a settled one is one line, with nothing to press', () => {
    const lines = { signed_in: 'You are signed in to Notion. The work goes on.', without: 'The work goes on without Notion.', over: 'Nobody signs in to Notion with an account of their own any more. The work goes on.' }
    for (const [status, line] of Object.entries(lines) as Array<[Card['status'], string]>) {
      expect(text(shown({ status }))).toBe(line)
      expect(shown({ status })).not.toContain('<button')
    }
    expect(text(shown({ status: 'signed_in' }, 'eddie'))).toBe('Mia Member signed in to Notion. The work goes on.')
  })

  test('a name is shown as it was typed', () => {
    const name = '<b>Büro 🗂️ عربي</b>'
    expect(shown({ source: { ...waiting.source, name } })).toContain('sign in to &lt;b&gt;Büro 🗂️ عربي&lt;/b&gt; to go on.')
  })

  test('the chat adds it once, settles it in place, and puts it below what the agent said when its turn has ended', () => {
    const card = (status: Card['status'], timestamp = 5): Message => ({ id: 'c1', role: 'info', content: 'Waits', timestamp, sourceSignIn: { ...waiting, status } })
    let state = { session: { id: 's1', messages: [], lastMessageAt: 1, isProcessing: true }, streaming: null } as unknown as SessionState
    const hear = (message: Message) => { state = processEvent(state, { type: 'source_sign_in', sessionId: 's1', message } as unknown as AgentEvent).state }
    const order = () => state.session.messages.map(message => message.sourceSignIn?.status ?? message.content)
    hear(card('waiting'))
    hear(card('waiting'))
    state = { ...state, session: { ...state.session, messages: [...state.session.messages, { id: 'a1', role: 'assistant', content: 'I need Notion.', timestamp: 6 }] } } as SessionState
    expect(order()).toEqual(['waiting', 'I need Notion.'])
    hear(card('waiting', 7))
    expect(order()).toEqual(['I need Notion.', 'waiting'])
    hear(card('without', 7))
    expect(order()).toEqual(['I need Notion.', 'without'])
  })

  test('the call that waits for it is not shown as one that was broken off', () => {
    const call = { id: 't1', role: 'tool', content: '', timestamp: 4, turnId: 't', toolName: 'mcp__notion__search', toolUseId: 'u1', toolStatus: 'executing' } as Message
    const statuses = (message: Message) => groupMessagesByTurn([call, message]).flatMap(turn => (turn.type === 'assistant' ? turn.activities.map(({ status }) => status) : [turn.type]))
    expect(statuses({ id: 'c1', role: 'info', content: 'Waits', timestamp: 5, sourceSignIn: waiting })).toEqual(['running', 'system'])
    expect(statuses({ id: 'c1', role: 'info', content: 'Stopped', timestamp: 5 })).toEqual(['error', 'system'])
  })
})
