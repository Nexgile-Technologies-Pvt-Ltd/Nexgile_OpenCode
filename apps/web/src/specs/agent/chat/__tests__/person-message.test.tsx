/** What was asked, as it stands in the chat: a long request is folded with all its words in the page, and an automation's is not said to be the reader's. */
import { describe, expect, test } from 'bun:test'
import type { AgentChatMessage } from '@nexgile/platform-client'
import { render, textOf } from '../../../__tests__/fixtures'
import { FOLDED_FROM, isLongMessage, PersonMessage } from '../PersonMessage'
import type { ChatState } from '../store'

const message = (id: string, text: string): AgentChatMessage => ({
  id, chatId: 'chat', role: 'person', text, status: 'done', errorCode: null, seq: 0, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: '2026-12-29T07:00:00.000Z', finishedAt: null,
})
const show = (m: AgentChatMessage, automation: { id: string; name: string; runId: null } | null = null, messages = [m]) =>
  render(<PersonMessage message={m} props={{ state: { messages, current: { id: 'chat', automation } } as unknown as ChatState, place: null, locale: 'en' }} />)

describe('what was asked', () => {
  test('a long request is folded after its first lines, and all of it is one press away', () => {
    const long = `Compare the pages with the code. ${'Read each rule beside its lines. '.repeat(30)}The end.`
    const html = show(message('a', long))
    expect(html).toContain('data-chat-asked="folded"')
    expect(html).toContain('line-clamp-4')
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*data-chat-asked-all=""[^>]*>Show all that was asked</)
    // nothing is left out of the page: it can be searched, copied and read out
    expect(textOf(html)).toContain('The end.')
  })
  test('a short one has no button', () => {
    const html = show(message('a', 'Which pages need a sign-in?'))
    expect(html).not.toContain('data-chat-asked')
    expect(html).not.toContain('line-clamp')
    expect([isLongMessage('x'.repeat(FOLDED_FROM.chars)), isLongMessage('x'.repeat(FOLDED_FROM.chars + 1))]).toEqual([false, true])
    expect([isLongMessage('x\n'.repeat(FOLDED_FROM.lines - 1)), isLongMessage('x\n'.repeat(FOLDED_FROM.lines))]).toEqual([false, true])
  })
  test('the first message of an automation\'s chat is the automation\'s; what the person writes after it is theirs', () => {
    const [first, second] = [message('a', 'Check the pages.'), message('b', 'And the design?')]
    const automation = { id: 'x', name: 'Every night', runId: null }
    expect(textOf(show(first, automation, [first, second]))).toStartWith('The automation asks')
    expect(textOf(show(second, automation, [first, second]))).toStartWith('You')
    expect(textOf(show(first))).toStartWith('You')
  })
})
