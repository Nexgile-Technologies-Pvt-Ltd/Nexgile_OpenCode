/** The card of a chat that waits for somebody's account at a Git server (PRQ-6): who may do what about it, and how it is settled. */
import { afterEach, describe, expect, test } from 'bun:test'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import type { GitAccountCard as Card } from '@nexgile/core/types'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { installAppHost, resetAppHostForTests } from '../../../../host'
import { createTestHost } from '../../../../host/test'
import { processEvent } from '../../../../event-processor/processor'
import type { AgentEvent, SessionState } from '../../../../event-processor/types'
import { GitAccountCard } from '../GitAccountCard'

setupI18n()
const waiting: Card = { provider: 'github', server: 'github.com', needs: 'not_linked', person: { id: 'olivia', name: 'Olivia Owner' }, url: 'https://app.nexgile.test/account/git-accounts', status: 'waiting' }
const shown = (card: Partial<Card>, memberId: string | undefined = 'olivia') => {
  resetAppHostForTests()
  installAppHost(Object.assign(createTestHost({}), { memberId }))
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><GitAccountCard card={{ ...waiting, ...card }} /></I18nextProvider>)
}
afterEach(() => resetAppHostForTests())
const BUTTON = 'git-account-card-link'

describe('GitAccountCard', () => {
  test('the person whose account it is gets the button, in the words of what is missing', () => {
    expect(shown({})).toContain('Link your GitHub account')
    expect(shown({ provider: 'bitbucket', needs: 'ended' })).toContain('Link your Bitbucket account again')
    expect(shown({ needs: 'sso' })).toContain('sign in through its own provider first')
    for (const needs of ['not_linked', 'ended', 'sso'] as const) expect(shown({ needs })).toContain(BUTTON)
  })
  test('anybody else reads for whom it waits', () => {
    const html = shown({}, 'eddie')
    expect(html).toContain('Olivia Owner')
    expect(html).not.toContain(BUTTON)
    expect(shown({ person: { id: 'olivia', name: '' } }, 'eddie')).toContain('the person who asked')
  })
  test('a settled one has nothing to press', () => {
    const html = shown({ status: 'linked' })
    expect(html).not.toContain(BUTTON)
    expect(html).toContain('data-status="linked"')
  })
  test('the chat adds it once and settles it in place', () => {
    const message = (status: Card['status']) => ({ type: 'git_account', sessionId: 's1', message: { id: 'git-1', role: 'info', content: 'x', timestamp: 5, gitAccount: { ...waiting, status } } }) as unknown as AgentEvent
    let state = { session: { id: 's1', messages: [], lastMessageAt: 1, isProcessing: true }, streaming: null } as unknown as SessionState
    for (const status of ['waiting', 'waiting', 'linked'] as const) state = processEvent(state, message(status)).state
    expect(state.session.messages.map((m) => m.gitAccount?.status)).toEqual(['linked'])
  })
})
