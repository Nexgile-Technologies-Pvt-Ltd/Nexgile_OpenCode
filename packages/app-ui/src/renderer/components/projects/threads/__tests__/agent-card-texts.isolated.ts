/** What the agent wrote, on the cards it asks with: a suggested skill and a workstream's setup. Its own process: it replaces a module. */
import { expect, mock, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { SetupCard } from '@nexgile/shared/threads/cards'
import type { Message } from '../../../../../shared/types'

// The themes are files that only the build finds
mock.module('@/context/ThemeContext', () => ({ ThemeProvider: () => null, useTheme: () => ({ isDark: false }) }))
const { SkillProposalCard } = await import('../../../app-shell/chat-display/SkillProposalCard')
const { SetupCardView } = await import('../ProjectChatCards')

setupI18n()
const draw = (card: ReactElement) => renderToStaticMarkup(createElement(I18nextProvider, { i18n }, card))

test('code marks in the description of a suggested skill are drawn as code, not shown as signs', () => {
  const message: Message = {
    id: 'm1',
    role: 'info',
    content: '',
    timestamp: 0,
    skillProposal: { id: 'p1', kind: 'new', name: 'run-ring-tests', description: 'Run the tests of `pkg/ring` alone.', draft: '', saveTo: ['workspace'], createdAt: 0, status: 'pending' },
  }
  const html = draw(createElement(SkillProposalCard, { message, sessionId: 's1' }))
  expect(html).toMatch(/run-ring-tests.*Run the tests of <code[^>]*>pkg\/ring<\/code> alone\./)
  expect(html).not.toContain('`')
})

test('a sentence of the setup card breaks between words; a command and the lines of a file break anywhere', () => {
  const items: SetupCard['items'] = [
    { key: 'd', kind: 'schedule', label: 'A daily check', detail: 'Say which tests ran.' },
    { key: 'c', kind: 'setup_command', label: 'Setup command', command: 'bun install' },
    { key: 'w', kind: 'worktree_include', label: 'Files', lines: ['.env.test', 'certs/'] },
  ]
  const card: SetupCard = { kind: 'setup_card', id: 'card_1', at: '2026-12-25T04:00:00.000Z', items }
  const html = draw(createElement(SetupCardView, { card, decisions: [], threads: new Map(), onAction: async () => true }))
  const breaksOf = (text: string) => new RegExp(`<div class="([^"]*)">${text}</div>`).exec(html)?.[1]?.split(' ').filter((name) => name.startsWith('break-'))
  expect(breaksOf('Say which tests ran\\.')).toEqual(['break-words'])
  expect(breaksOf('bun install')).toEqual(['break-all'])
  expect(breaksOf('\\.env\\.test, certs/')).toEqual(['break-all'])
})
