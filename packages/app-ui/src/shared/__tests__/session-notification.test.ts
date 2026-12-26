import { describe, expect, it } from 'bun:test'
import type { SessionEvent } from '../types'
import { classifyTurnEnd, needsInputBody, sessionNotificationText, turnEndPreview } from '../session-notification'

describe('classifyTurnEnd', () => {
  it('is a success when the turn ends on an answer', () => {
    expect(classifyTurnEnd([
      { role: 'user' },
      { role: 'assistant', isIntermediate: true },
      { role: 'tool' },
      { role: 'assistant' },
    ])).toBe('success')
  })

  it('is a failure when the turn ends on an error, even after tool output', () => {
    expect(classifyTurnEnd([
      { role: 'user' },
      { role: 'tool' },
      { role: 'error' },
      { role: 'status' },
    ])).toBe('failure')
  })

  it('needs input when the turn ends on a plan or a sign-in request', () => {
    expect(classifyTurnEnd([{ role: 'user' }, { role: 'plan' }])).toBe('needsInput')
    expect(classifyTurnEnd([{ role: 'user' }, { role: 'auth-request' }, { role: 'info' }])).toBe('needsInput')
  })

  it('only looks at the end of the chat: an earlier error does not make a later answer a failure', () => {
    expect(classifyTurnEnd([
      { role: 'user' },
      { role: 'error' },
      { role: 'user' },
      { role: 'assistant' },
    ])).toBe('success')
  })

  it('treats an empty chat as a success', () => {
    expect(classifyTurnEnd([])).toBe('success')
  })
})

/** The key with its values, so that a test sees both. */
const t = (key: string, values?: Record<string, unknown>) => `${key.replace('notifications.', '')}${values ? ` ${Object.values(values).join()}` : ''}`

describe('what a notification says', () => {
  it('names the tool, the app, the source or the server that waits', () => {
    const body = (event: unknown) => needsInputBody(event as SessionEvent, t)
    expect(body({ type: 'permission_request', request: { toolName: 'Bash' } })).toBe('permissionRequired Bash')
    expect(body({ type: 'permission_request', request: { type: 'admin_approval', toolName: 'Bash', appName: 'Docker' } })).toBe('adminApprovalRequired Docker')
    expect(body({ type: 'credential_request', request: { sourceSlug: 'jira' } })).toBe('credentialRequired jira')
    expect(body({ type: 'elicitation_request', request: { serverName: 'Telescopes' } })).toBe('mcpInputRequired Telescopes')
    expect(body({ type: 'user_question_request', request: {} })).toBe('agentQuestion')
    expect(body({ type: 'complete' })).toBeNull()
  })

  it('shows the error of a failure, else the last answer, cut to a hundred characters', () => {
    const messages = [{ role: 'assistant', content: 'a'.repeat(300) }, { role: 'assistant', content: 'Thinking', isIntermediate: true }, { role: 'error', content: 'No credit' }]
    const same = (text: string) => text
    expect(turnEndPreview(messages, 'failure', same)).toBe('No credit')
    expect(turnEndPreview(messages, 'success', same)).toBe('a'.repeat(100))
    expect(turnEndPreview([{ role: 'user', content: 'Hi' }], 'success', same)).toBeUndefined()
  })

  it('falls back to general words for a chat without a name and a turn without text', () => {
    expect(sessionNotificationText({}, undefined, 'failure', t)).toEqual({ title: 'titleFailure session.defaultTitle', body: 'bodyFailure' })
    expect(sessionNotificationText({ name: 'Stars' }, 'b'.repeat(120), 'success', t)).toEqual({ title: 'titleSuccess Stars', body: `${'b'.repeat(97)}...` })
  })
})
