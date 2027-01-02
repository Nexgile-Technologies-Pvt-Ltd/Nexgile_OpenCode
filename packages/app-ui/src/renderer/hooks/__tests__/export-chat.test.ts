/** A chat to take along, from a server of today and from one that was started before it had a call of its own for it. */
import { afterEach, expect, test } from 'bun:test'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import { chatCopy } from '../export-chat'

const before = (globalThis as { window?: unknown }).window
afterEach(() => { (globalThis as { window?: unknown }).window = before })

test.each([['markdown', 'exportMarkdown'], ['html', 'exportHtml'], ['path', 'copyPath']] as const)('%s', async (as, command) => {
  for (const isNew of [true, false]) {
    const asked: unknown[] = []
    const answer = (name: string) => async (...args: unknown[]) => { asked.push([name, ...args]); return { success: true } }
    ;(globalThis as { window?: unknown }).window = { electronAPI: { isChannelAvailable: (channel: string) => isNew && channel === 'sessions:getCopy', getSessionCopy: answer('copy'), sessionCommand: answer('command') } }
    expect(await chatCopy('s1', as)).toMatchObject({ success: true })
    expect(asked).toEqual([isNew ? ['copy', 's1', as] : ['command', 's1', { type: command }]])
  }
})

test('whoever sees a chat may take it along, and nothing that changes the chat came with it', () => {
  expect(cloudChannel('sessions:getCopy')).toMatchObject({ host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke' })
  expect(cloudChannel('sessions:getMessages')?.minRole).toBe('viewer')
  expect(cloudChannel('sessions:command')?.minRole).toBe('editor')
})
