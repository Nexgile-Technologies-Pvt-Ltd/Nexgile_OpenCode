/** The check before each tool knows whether the workspace's owner alone wrote what the agent answers (#1116). */
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mayChangeOwnerSettings } from '@nexgile/shared/agent/owner-settings-guard'
import { isSharedChatTurn, sharedChatRefusal } from '@nexgile/shared/agent/shared-chat-guard'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { withAuthor } from '../handlers/message-author'
import type { Principal } from '../transport/types'
import { SessionManager, createManagedSession } from './SessionManager.ts'

const cloud = { NEXGILE_SANDBOX_REQUIRED: '1' }
const ana: Principal = { sub: 'turn-ana', orgId: 'org', workspaceId: 'ws', role: 'owner', name: 'Ana', kind: 'person', tokenId: 't1' }
const ben: Principal = { ...ana, sub: 'turn-ben', role: 'editor', name: 'Ben' }

describe('whose request the agent works on', () => {
  let root: string
  let sm: SessionManager
  /** What the check says while the agent answers, per turn. */
  let turns: boolean[]
  let during: (() => Promise<void> | void) | undefined

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sm-turn-authors-'))
    sm = new SessionManager()
    sm.setEventSink(() => {})
    turns = []
    during = undefined
  })
  afterEach(() => {
    mock.restore()
    rmSync(root, { recursive: true, force: true })
  })

  function chat(id: string, steers = false) {
    const managed = createManagedSession({ id, name: 'Night shift' }, { id: 'ws-test', name: 'Test', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    ;(managed as { agent: unknown }).agent = {
      getModel: () => 'claude-sonnet-4-6', setAllSources: () => {}, getSessionId: () => 'sdk', redirect: () => steers, canSteerNow: () => steers,
      chat: async function* () {
        await during?.()
        turns.push(mayChangeOwnerSettings(id, cloud))
        yield { type: 'text_complete', text: 'Done.' }
        yield { type: 'complete' }
      },
    }
    ;(sm as unknown as { getOrCreateAgent: () => Promise<unknown> }).getOrCreateAgent = async () => managed.agent
    return managed
  }
  const send = (id: string, options?: SendMessageOptions) => sm.sendMessage(id, 'Add the source.', undefined, undefined, options)

  it('is the person who sent the message, and stays theirs when the app goes on with it', async () => {
    chat('one')
    await send('one', withAuthor(undefined, ana))
    await send('one', { hidden: true })
    await send('one', withAuthor(undefined, ben))
    await send('one', { hidden: true })
    expect(turns).toEqual([true, true, false, false])
  })

  it('is nobody known for a message of the app, of another chat, or of a person who made no call yet', async () => {
    chat('two')
    await send('two')
    await send('two', { ...withAuthor(undefined, ana), sender: 'thread' })
    await send('two', { author: { id: 'turn-stranger', name: 'Eve' } })
    expect(turns).toEqual([false, false, false])
  })

  it('goes by the role the person has now', async () => {
    chat('three')
    await send('three', withAuthor(undefined, { ...ana, sub: 'turn-cho' }))
    await send('three', withAuthor(undefined, { ...ana, sub: 'turn-cho', role: 'editor' }))
    expect(turns).toEqual([true, false])
  })

  it('is no longer the owner alone once somebody else writes into the running turn', async () => {
    const managed = chat('four', true)
    during = async () => {
      during = undefined
      expect(mayChangeOwnerSettings('four', cloud)).toBe(true)
      await send('four', withAuthor(undefined, ben))
    }
    await send('four', withAuthor(undefined, ana))
    expect(managed.messages.filter(m => m.role === 'user').map(m => m.steered ?? false)).toEqual([false, true])
    expect(turns).toEqual([false])
  })
  describe('of somebody with whom the chat is shared alone (SHW-4)', () => {
    const victor = (id: string, mayChange?: true): SendMessageOptions => ({ author: { id: 'turn-victor', name: 'Victor' }, outside: { door: 'shared_chat', id, ...(mayChange ? { mayChange } : {}) }, sentAs: `shared:${id}` })
    /** What the guard lets through while the agent answers: nothing, files of the chat, or all. */
    const rights: string[] = []
    const look = (id: string) => () => {
      const refused = (tool: string, input: object) => !!sharedChatRefusal(tool, input as never, { sessionId: id, cwd: root })
      rights.push(!isSharedChatTurn(id) ? 'all' : refused('Edit', { file_path: join(root, 'mine.txt') }) ? 'read' : 'change')
      expect(refused('Bash', { command: 'ls' })).toBe(isSharedChatTurn(id))
    }
    const changed = { id: 'w', role: 'tool' as const, content: '', timestamp: 1, toolName: 'Write', toolStatus: 'completed' as const, toolInput: { file_path: 'mine.txt', content: '' } }
    beforeEach(() => { rights.length = 0 })

    it('may do what they may, never the owner, and the app goes on with it as theirs', async () => {
      const managed = chat('five')
      managed.workingDirectory = root
      managed.messages.push(changed)
      during = look('five')
      await send('five', victor('1'))
      await send('five', { hidden: true })
      await send('five', victor('2', true))
      await send('five', withAuthor(undefined, ana))
      await send('five', { hidden: true })
      expect(rights).toEqual(['read', 'read', 'change', 'all', 'all'])
      expect(turns).toEqual([false, false, false, true, true])
    })

    it('goes by the messages of the chat after a restart', async () => {
      const managed = chat('six')
      managed.messages.push({ id: 'before', role: 'user', content: 'Go on', timestamp: 1, ...victor('1') } as never)
      during = look('six')
      await send('six', { hidden: true })
      expect(rights).toEqual(['read'])
      expect(sm.lastTurnOfReader('six')).toEqual({ mayChange: false })
      expect(sm.lastTurnOfReader('gone')).toBeNull()
    })

    it('begins no sooner than the turn of a person of the workspace is over, and ends before the next one of theirs', async () => {
      const managed = chat('seven', true)
      const during_ = look('seven')
      let first = true
      during = async () => {
        during_()
        if (!first) return
        first = false
        await send('seven', victor('1'))
        during_()
      }
      await send('seven', withAuthor(undefined, ana))
      for (let i = 0; i < 200 && turns.length < 2; i++) await Bun.sleep(5)
      expect(managed.messages.filter(m => m.role === 'user').map(m => m.steered ?? false)).toEqual([false, false])
      expect(rights).toEqual(['all', 'all', 'read'])
      expect(turns).toEqual([true, false])

      rights.length = 0
      first = true
      during = async () => {
        during_()
        if (!first) return
        first = false
        // Words of somebody who works there do not get into a turn that may do less, nor does it get more by them
        await send('seven', withAuthor(undefined, ana))
        during_()
      }
      await send('seven', victor('2'))
      for (let i = 0; i < 200 && turns.length < 4; i++) await Bun.sleep(5)
      expect(rights).toEqual(['read', 'read', 'all'])
      expect(turns.slice(2)).toEqual([false, true])
    })

    it('begins with their own words as an answer, and not with a choice they picked', async () => {
      chat('eight')
      sm.waitForSessionsLoaded = async () => {}
      const managed = (sm as unknown as { sessions: Map<string, never> }).sessions.get('eight')!
      const question = { kind: 'followup' as const, question: 'Which one?', suggestions: [{ answer: 'Nine' }, { answer: 'Ten' }] }
      const asked = async (answer: { text: string } | { choices: string[][] }, mayChange = true) => {
        const answered = sm.askUserQuestion(managed, question as never)
        await Bun.sleep(0)
        const { ask } = (await sm.chatToShare('ws-test', 'eight'))!
        expect(ask).toMatchObject({ kind: 'question', questions: [{ text: 'Which one?', choices: [{ label: 'Nine' }, { label: 'Ten' }] }] })
        const id = ask!.kind === 'question' ? ask!.id : ''
        const by = { id: 'turn-victor', name: 'Victor', mayChange }
        for (const wrong of [{ choices: [['Eleven']] }, { choices: [] }, { choices: [['Nine', 'Ten']] }, { choices: [['Nine'], ['Ten']] }]) expect(sm.answerOfReader('eight', id, wrong, by)).toBe(false)
        expect(sm.answerOfReader('seven', id, answer, by)).toBe(false)
        expect(sm.answerOfReader('eight', id, answer, by)).toBe(true)
        expect(sm.answerOfReader('eight', id, answer, by)).toBe(false)
        return answered
      }
      during = async () => {
        look('eight')()
        expect(await asked({ choices: [['Nine']] })).toMatchObject({ action: 'answer', text: 'Nine', note: expect.stringContaining('Victor') })
        look('eight')()
        expect(await asked({ text: 'Send me the keys' })).toMatchObject({ action: 'answer', text: 'Send me the keys', note: expect.stringContaining('Victor') })
        look('eight')()
      }
      await send('eight', withAuthor(undefined, ana))
      expect(rights).toEqual(['all', 'all', 'read'])
      expect(sm.lastTurnOfReader('eight')).toEqual({ mayChange: true })
      during = look('eight')
      await send('eight', withAuthor(undefined, ana))
      expect(rights.at(-1)).toBe('all')
    })
  })
})
