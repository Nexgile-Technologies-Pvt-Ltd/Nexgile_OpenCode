import { describe, expect, it } from 'bun:test'
import type { NotificationKind } from '@nexgile/shared/config/notification-types'
import { RPC_CHANNELS, type Session, type SessionEvent } from '@nexgile/app-ui/shared/types'
import { withWindowlessNotifications } from '../windowless-notifications'

const WORDS: Record<string, string> = {
  'notifications.titleSuccess': 'Finished: {{title}}',
  'notifications.titleFailure': 'Failed: {{title}}',
  'notifications.titleNeedsInput': 'Needs your input: {{title}}',
  'notifications.permissionRequired': 'Permission required: {{tool}}',
  'notifications.agentQuestion': 'The agent asks you a question',
  'notifications.bodySuccess': 'A new message for you.',
}
const translate = (key: string, values?: Record<string, unknown>) =>
  (WORDS[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name]))

function setUp(messages: { role: string; content?: string; isIntermediate?: boolean }[], options: { open?: string[]; hidden?: boolean } = {}) {
  const shown: { title: string; body: string; workspaceId: string; sessionId: string; kind: NotificationKind }[] = []
  const sent: unknown[] = []
  const sink = withWindowlessNotifications((_channel, _target, event) => { sent.push(event) }, {
    hasWindow: workspaceId => (options.open ?? []).includes(workspaceId),
    getSession: async id => ({ id, name: 'Count the stars', messages, hidden: options.hidden }) as unknown as Session,
    plainText: markdown => markdown.replaceAll('**', ''),
    translate,
    show: (title, body, workspaceId, sessionId, kind) => { shown.push({ title, body, workspaceId, sessionId, kind }) },
    onError: error => { throw error },
  })
  const send = async (event: unknown, channel: string = RPC_CHANNELS.sessions.EVENT) => {
    sink(channel, { to: 'workspace', workspaceId: 'ws-1' }, event as SessionEvent)
    await Bun.sleep(0)
  }
  return { send, sent, shown }
}

const complete = { type: 'complete', sessionId: 's-1' }
const answered = [{ role: 'user', content: 'How many?' }, { role: 'assistant', content: 'There are **88**.' }]

describe('notifications of a chat that no window shows', () => {
  it('says that the chat finished, with the answer as plain text', async () => {
    const { send, sent, shown } = setUp(answered)
    await send(complete)
    expect(sent).toEqual([complete])
    expect(shown).toEqual([{ title: 'Finished: Count the stars', body: 'There are 88.', workspaceId: 'ws-1', sessionId: 's-1', kind: 'success' }])
  })

  it('says that the chat failed, with the error', async () => {
    const { send, shown } = setUp([{ role: 'user' }, { role: 'assistant', content: 'I start.' }, { role: 'error', content: 'No credit left' }])
    await send(complete)
    expect(shown).toMatchObject([{ title: 'Failed: Count the stars', body: 'No credit left', kind: 'failure' }])
  })

  it('says that the agent waits for a permission or an answer', async () => {
    const { send, shown } = setUp(answered)
    await send({ type: 'permission_request', sessionId: 's-1', request: { toolName: 'Bash' } })
    await send({ type: 'user_question_request', sessionId: 's-1', request: {} })
    expect(shown.map(n => [n.title, n.body, n.kind])).toEqual([
      ['Needs your input: Count the stars', 'Permission required: Bash', 'needsInput'],
      ['Needs your input: Count the stars', 'The agent asks you a question', 'needsInput'],
    ])
  })

  it('leaves the notification to the window that shows the workspace', async () => {
    const { send, sent, shown } = setUp(answered, { open: ['ws-1'] })
    await send(complete)
    expect(sent).toHaveLength(1)
    expect(shown).toEqual([])
  })

  it('is silent for a helper chat of the app, and for events that end nothing', async () => {
    const helper = setUp(answered, { hidden: true })
    await helper.send(complete)
    expect(helper.shown).toEqual([])
    const { send, shown } = setUp(answered)
    await send({ type: 'text_delta', sessionId: 's-1', delta: 'x' })
    await send({ type: 'interrupted', sessionId: 's-1' })
    await send(complete, 'files:changed')
    expect(shown).toEqual([])
  })
})
