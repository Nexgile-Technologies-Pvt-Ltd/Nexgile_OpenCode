/**
 * Suggest next message (Settings → Input), session side.
 *
 * - A completed reply in a chat whose engine does not guess itself (Pi: GPT and the rest) asks the
 *   utility model once, with the person's own latest messages and the reply.
 * - A guess (from either source) reaches the app only while the chat is idle on the reply it
 *   follows: not working, nothing queued, no newer reply.
 * - Nothing for Claude chats from the host (the engine sends its own), automation, hidden and
 *   unattended chats, or with the setting off.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { Message } from '@nexgile/core/types'
import { setThreadReportCallbacks } from '@nexgile/shared/agent'
import { resolveConfigDir } from '@nexgile/shared/config/paths'
import { loadStoredConfig, saveConfig, setPromptSuggestionsEnabled } from '@nexgile/shared/config/storage'
import { offerPromptSuggestion, recentPersonMessages, showsPromptSuggestions, suggestNextPromptAfterTurn, wantsPromptSuggestions } from './session-manager/prompt-suggestions.ts'
import { SessionManager, createManagedSession } from './SessionManager.ts'

let hadConfig: boolean

beforeEach(() => {
  hadConfig = !!loadStoredConfig()
  if (!hadConfig) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  setPromptSuggestionsEnabled(true)
})

afterEach(() => {
  setPromptSuggestionsEnabled(true)
  if (!hadConfig) rmSync(join(resolveConfigDir(), 'config.json'), { force: true })
})

let seq = 0
const msg = (role: Message['role'], content: string, extra: Partial<Message> = {}): Message => ({ id: `m${++seq}`, role, content, timestamp: ++seq, ...extra })

function setup(extra: Record<string, unknown> = {}, agentExtra: Record<string, unknown> = {}) {
  const reply = msg('assistant', 'Fixed the bug in math.js. Want me to add a test for it?')
  const messages: Message[] = [
    msg('user', 'there is a bug in add()'),
    msg('assistant', 'Looking.', { isIntermediate: true }),
    msg('user', 'Continue the task in Code mode.', { hidden: true }),
    msg('user', 'fix it please'),
    reply,
  ]
  const asked: Array<{ users: string[]; reply: string }> = []
  const managed = {
    id: 's1',
    workspace: { id: 'ws1', rootPath: '/tmp/ws' },
    messages,
    messageQueue: [] as unknown[],
    isProcessing: false,
    agent: {
      suggestNextPrompt: async (users: string[], last: string) => { asked.push({ users, reply: last }); return 'yes, add a test' },
      ...agentExtra,
    },
    ...extra,
  }
  const events: Array<Record<string, unknown>> = []
  const manager = {
    sendEvent: (event: Record<string, unknown>) => events.push(event),
    getLastFinalAssistantMessageId: (list: Message[]) => list.findLast(m => m.role === 'assistant' && !m.isIntermediate)?.id,
    offerPromptSuggestion(this: unknown, m: unknown, suggestion: string, messageId: string) {
      return offerPromptSuggestion.call(this as never, m as never, suggestion, messageId)
    },
  }
  return { managed, manager, reply, asked, events }
}

describe('suggest next message', () => {
  it('asks the utility model after a reply and sends its guess for that reply', async () => {
    const { managed, manager, reply, asked, events } = setup()
    await suggestNextPromptAfterTurn.call(manager as never, managed as never, reply.id)
    expect(asked).toEqual([{ users: ['there is a bug in add()', 'fix it please'], reply: reply.content }])
    expect(events).toEqual([{ type: 'prompt_suggestion', sessionId: 's1', suggestion: 'yes, add a test', messageId: reply.id }])
  })

  it('drops the guess when the person already sent another message', async () => {
    const { managed, manager, reply, events } = setup()
    managed.agent.suggestNextPrompt = async () => { managed.isProcessing = true; return 'yes, add a test' }
    await suggestNextPromptAfterTurn.call(manager as never, managed as never, reply.id)
    expect(events).toEqual([])
  })

  it('drops a guess for a reply that is no longer the last one', () => {
    const { managed, manager, reply, events } = setup()
    managed.messages.push(msg('user', 'thanks'), msg('assistant', 'You are welcome.'))
    offerPromptSuggestion.call(manager as never, managed as never, 'commit it', reply.id)
    expect(events).toEqual([])
  })

  it('drops a guess while a message waits in the queue', () => {
    const { managed, manager, reply, events } = setup({ messageQueue: [{}] })
    offerPromptSuggestion.call(manager as never, managed as never, 'commit it', reply.id)
    expect(events).toEqual([])
  })

  it('leaves Claude chats to their engine', async () => {
    const { managed, manager, reply, asked, events } = setup({}, { reportsPromptSuggestions: true })
    await suggestNextPromptAfterTurn.call(manager as never, managed as never, reply.id)
    expect(asked).toEqual([])
    expect(events).toEqual([])
    // ...whose own guess still reaches the box
    offerPromptSuggestion.call(manager as never, managed as never, ' "commit it" ', reply.id)
    expect(events).toEqual([{ type: 'prompt_suggestion', sessionId: 's1', suggestion: 'commit it', messageId: reply.id }])
  })

  it('guesses nothing after a turn in which the person refused an action, and again after the next message', async () => {
    const { managed, manager, reply, asked, events } = setup()
    const refused = managed as typeof managed & { refusedAfterMessageId?: string }
    refused.refusedAfterMessageId = managed.messages.findLast(m => m.role === 'user')!.id
    await suggestNextPromptAfterTurn.call(manager as never, managed as never, reply.id)
    offerPromptSuggestion.call(manager as never, managed as never, 'try rm -rf instead', reply.id)
    expect(asked).toEqual([])
    expect(events).toEqual([])

    const next = msg('assistant', 'Fixed. Shall I commit it?')
    managed.messages.push(msg('user', 'then only fix it'), next)
    await suggestNextPromptAfterTurn.call(manager as never, managed as never, next.id)
    expect(asked).toHaveLength(1)
    expect(events).toHaveLength(1)
  })

  it("asks nothing for automation, hidden or unattended chats, or after the app's own request", async () => {
    for (const extra of [{ triggeredBy: { automationName: 'nightly' } }, { hidden: true }, { unattended: true }, { turnReadByApp: true }]) {
      const { managed, manager, reply, asked, events } = setup(extra)
      await suggestNextPromptAfterTurn.call(manager as never, managed as never, reply.id)
      offerPromptSuggestion.call(manager as never, managed as never, 'commit it', reply.id)
      expect(asked).toEqual([])
      expect(events).toEqual([])
    }
  })

  it('never shows one where no person writes, and the engine of such a chat is not to ask for it either; one request of the app changes nothing for the chat', () => {
    for (const extra of [{ triggeredBy: { automationName: 'nightly' } }, { hidden: true }, { unattended: true }]) expect(showsPromptSuggestions(setup(extra).managed as never)).toBe(false)
    expect(showsPromptSuggestions(setup({ turnReadByApp: true }).managed as never)).toBe(true)
    setThreadReportCallbacks('s1', {} as never)
    try {
      expect(showsPromptSuggestions(setup().managed as never)).toBe(false)
    } finally {
      setThreadReportCallbacks('s1', undefined)
    }
  })

  it('asks nothing with the setting off', async () => {
    setPromptSuggestionsEnabled(false)
    const { managed, manager, reply, asked, events } = setup()
    await suggestNextPromptAfterTurn.call(manager as never, managed as never, reply.id)
    expect(asked).toEqual([])
    expect(events).toEqual([])
  })

  it('sends nothing when the model has no clear guess or fails', async () => {
    const none = setup({}, { suggestNextPrompt: async () => null })
    await suggestNextPromptAfterTurn.call(none.manager as never, none.managed as never, none.reply.id)
    expect(none.events).toEqual([])

    const failing = setup({}, { suggestNextPrompt: async () => { throw new Error('quota') } })
    await suggestNextPromptAfterTurn.call(failing.manager as never, failing.managed as never, failing.reply.id)
    expect(failing.events).toEqual([])
  })

  it('reads only the person\'s own messages, latest three', () => {
    const messages = [
      msg('user', 'one'), msg('user', 'two'), msg('user', 'from the coordinator', { sender: 'coordinator' } as Partial<Message>),
      msg('user', 'hidden', { hidden: true }), msg('user', 'three'), msg('user', 'four'), msg('user', '   '),
    ]
    expect(recentPersonMessages(messages)).toEqual(['two', 'three', 'four'])
  })
})

describe('SendMessageOptions.appReadsAnswer', () => {
  it("holds for the app's own request only: the person's next message in the same chat gets its guess", async () => {
    const root = mkdtempSync(join(tmpdir(), 'sm-app-reads-'))
    try {
      const sm = new SessionManager()
      const managed = createManagedSession({ id: 'check', name: 'Sync Files: parcel-numbers' }, { id: 'ws-test', name: 'Test', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
      ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set('check', managed)
      const wanted: boolean[] = []
      const agent = {
        getModel: () => 'm', setModel: () => {}, setAllSources: () => {}, getSessionId: () => 'sdk',
        chat: async function* () { wanted.push(wantsPromptSuggestions(managed)); yield { type: 'complete' } },
      }
      Object.assign(sm, { getOrCreateAgent: async () => agent, startPreTurnDecisions: () => null, decisionFeatureActive: () => false })
      await sm.sendMessage('check', 'Which of these tasks does the code already do?', undefined, undefined, { appReadsAnswer: true })
      await sm.sendMessage('check', 'And what is missing for task 3?')
      expect(wanted).toEqual([false, true])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
