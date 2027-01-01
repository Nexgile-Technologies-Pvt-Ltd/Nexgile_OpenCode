/** MCH-2 (#2327): what the machine of a thread tells when it starts, with a made-up engine and workspace. */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Message } from '@nexgile/core/types'
import { ThreadGuest, type GuestHost } from './guest'
import type { HomeMessage } from './protocol'
import { GuestState } from './state'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

const until = async (isSo: () => boolean) => {
  for (let i = 0; i < 400 && !isSo(); i++) await Bun.sleep(5)
  expect(isSo()).toBe(true)
}

describe('a machine that starts again', () => {
  it('tells what its last run could not tell any more, also when its chats are read from the disk later than it starts', async () => {
    const root = mkdtempSync(join(tmpdir(), 'guest-'))
    dirs.push(root)
    const onDisk = [{ id: 'm1', role: 'user', content: 'Go on.' }, { id: 'm2', role: 'assistant', content: 'I am back.' }] as unknown as Message[]
    let isListed = false
    let isRead = false
    let isHere = false
    let listed = () => {}
    const gate = new Promise<void>(resolve => { listed = () => { isListed = true; resolve() } })
    const told: Array<Extract<HomeMessage, { kind: 'told' }>> = []
    const chats = {
      waitForSessionsLoaded: () => gate,
      sessionIdsOf: () => (isListed ? ['chat'] : []),
      // A chat that came from the workspace is one of the machine before anything is sent to it
      keepFarSession: async () => { isHere = true },
      getSession: async () => { isRead = true; return null },
      sessionPicture: () => (isRead ? { picture: { id: 'chat', fields: {}, isProcessing: false }, messages: onDisk } : undefined),
    }
    const guest = new ThreadGuest({
      line: { home: async (message: HomeMessage) => {
        if (message.kind === 'told') told.push(message)
        return { kind: 'ok', home: 'home-1' }
      } },
      run: 'run-2', chats, runner: () => ({ schedule: async () => {}, appStatuses: async () => [] }), dataFolder: root, browserFolder: join(root, 'browser'), scratch: root, timing: { gatherMs: 1 },
    } as unknown as GuestHost, GuestState.begin(join(root, 'state.json'), {
      version: 1, threadId: 'thr_1', projectId: 'p1', slug: 'shop', workspaceId: 'ws', workspaceRoot: root, homeFolder: root, notes: [], happenings: [], entries: [], memory: [], usageAt: 0, files: {}, work: {}, done: 0,
    } as never))
    try {
      const started = guest.start({ kind: 'ok', home: 'home-1' } as never)
      await Bun.sleep(30)
      expect(told).toEqual([])
      listed()
      await started
      await until(() => told.length > 0)
      expect(isHere).toBe(true)
      expect(told[0]!.chats?.map(chat => [chat.picture.id, chat.from, chat.messages.map(message => message.content)])).toEqual([['chat', 0, ['Go on.', 'I am back.']]])
    } finally {
      await guest.close(200)
    }
  })
})
