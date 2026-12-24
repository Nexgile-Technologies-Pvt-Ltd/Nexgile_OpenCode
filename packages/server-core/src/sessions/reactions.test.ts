/**
 * Emoji reactions, session side: the person's toggle, the agent's model-picked reaction to the
 * person's message, and the person's reactions passed to the agent with their next message.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { rmSync } from 'fs'
import { join } from 'path'
import type { Message } from '@nexgile/core/types'
import { resolveConfigDir } from '@nexgile/shared/config/paths'
import { loadStoredConfig, saveConfig, setAgentReactionsEnabled } from '@nexgile/shared/config/storage'
import { personReactionsTurnNote, reactToPersonMessage, toggleMessageReaction } from './session-manager/reactions.ts'

let hadConfig: boolean

beforeEach(() => {
  hadConfig = !!loadStoredConfig()
  if (!hadConfig) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  setAgentReactionsEnabled(true)
})

afterEach(() => {
  setAgentReactionsEnabled(true)
  if (!hadConfig) rmSync(join(resolveConfigDir(), 'config.json'), { force: true })
})

let seq = 0
const msg = (role: Message['role'], content: string, extra: Partial<Message> = {}): Message => ({ id: `m${++seq}`, role, content, timestamp: ++seq * 1000, ...extra })

function setup(answer: string | null | (() => Promise<string | null>) = '👍', extra: Record<string, unknown> = {}) {
  const reply = msg('assistant', 'Here is the fix for the login bug. Want a test too?')
  const person = msg('user', 'Thanks, that worked! Yes please add a test.')
  const prompts: string[] = []
  const managed = {
    id: 's1',
    workspace: { id: 'ws1', rootPath: '/tmp/ws' },
    messages: [msg('user', 'fix the login bug'), msg('assistant', 'Looking.', { isIntermediate: true }), reply, person],
    agent: {
      runMiniCompletion: async (prompt: string) => { prompts.push(prompt); return typeof answer === 'function' ? answer() : answer },
    },
    ...extra,
  }
  const events: Array<Record<string, unknown>> = []
  let persisted = 0
  const manager = {
    sessions: new Map([['s1', managed]]),
    sendEvent: (event: Record<string, unknown>) => events.push(event),
    persistSession: () => { persisted++ },
    ensureMessagesLoaded: async () => {},
  }
  return { managed, manager, reply, person, prompts, events, persisted: () => persisted }
}

describe('the person\'s reactions', () => {
  it('adds an emoji to any message, then takes it back, saving and telling the app each time', async () => {
    const { manager, reply, events, persisted } = setup()
    await toggleMessageReaction.call(manager as never, 's1', reply.id, '🎉')
    expect(reply.reactions).toEqual([{ emoji: '🎉', by: 'person', at: expect.any(Number) }])
    expect(events.at(-1)).toEqual({ type: 'message_reactions_updated', sessionId: 's1', messageId: reply.id, reactions: reply.reactions })
    await toggleMessageReaction.call(manager as never, 's1', reply.id, '🎉')
    expect(reply.reactions).toBeUndefined()
    expect(events.at(-1)).toMatchObject({ reactions: [] })
    expect(persisted()).toBe(2)
  })

  it('keeps each person\'s own where several share the chat: one taking theirs back leaves the other\'s (#1261)', async () => {
    const { manager, reply } = setup()
    const dora = { id: 'user_dora', name: 'Dora Decker' }
    const emil = { id: 'user_emil', name: 'Emil Ek' }
    for (const person of [dora, emil, emil]) await toggleMessageReaction.call(manager as never, 's1', reply.id, '🚀', person)
    expect(reply.reactions).toEqual([{ emoji: '🚀', by: 'person', person: dora, at: expect.any(Number) }])
  })

  it('refuses, and saves nothing, when the chat is deleted while its messages load', async () => {
    const { manager, reply, events, persisted } = setup()
    manager.ensureMessagesLoaded = async () => { manager.sessions.delete('s1') }
    await expect(toggleMessageReaction.call(manager as never, 's1', reply.id, '🎉')).rejects.toThrow('no longer exists')
    expect(reply.reactions).toBeUndefined()
    expect(persisted()).toBe(0)
    expect(events).toEqual([])
  })

  it('refuses an unknown session or message, a non-emoji and one emoji too many, saying why', async () => {
    const { manager, reply, events, persisted } = setup()
    const toggle = (session: string, id: string, emoji: string) => toggleMessageReaction.call(manager as never, session, id, emoji)
    await expect(toggle('nope', reply.id, '🎉')).rejects.toThrow('no longer exists')
    await expect(toggle('s1', 'nope', '🎉')).rejects.toThrow('no longer in the chat')
    for (const bad of ['party', '', '🏽', '👍👍', 'a👍']) await expect(toggle('s1', reply.id, bad)).rejects.toThrow('exactly one emoji')
    expect(events).toEqual([])
    expect(reply.reactions).toBeUndefined()
    const many = ['😀', '😁', '😂', '🤣', '😃', '😄', '😅', '😆', '😉', '😊', '😋', '😎', '😍', '😘', '🥰', '😗', '😙', '🥲', '😚', '🙂']
    for (const emoji of many) await toggle('s1', reply.id, emoji)
    await expect(toggle('s1', reply.id, '🎉')).rejects.toThrow('at most 20 different emoji')
    expect(reply.reactions).toHaveLength(20)
    await toggle('s1', reply.id, '🙂')
    expect(reply.reactions).toHaveLength(19)
    expect(persisted()).toBe(21)
  })
})

describe('the agent\'s reaction to the person\'s message', () => {
  it('asks the utility model with the message and the reply before it, and puts its emoji under the message', async () => {
    const { managed, manager, person, reply, prompts, events } = setup('🎉')
    await reactToPersonMessage.call(manager as never, managed as never, person, 'optimistic-1')
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain(person.content)
    expect(prompts[0]).toContain(reply.content)
    expect(prompts[0]).not.toContain('Looking.')
    expect(person.reactions).toEqual([{ emoji: '🎉', by: 'agent', at: expect.any(Number) }])
    expect(events).toEqual([{ type: 'message_reactions_updated', sessionId: 's1', messageId: person.id, optimisticMessageId: 'optimistic-1', reactions: person.reactions }])
  })

  it('reacts with nothing when the model says NONE or anything but one emoji', async () => {
    for (const answer of ['NONE', 'I would use 👍', '', null]) {
      const { managed, manager, person, events } = setup(answer)
      await reactToPersonMessage.call(manager as never, managed as never, person)
      expect(person.reactions).toBeUndefined()
      expect(events).toEqual([])
    }
  })

  it('survives the model failing', async () => {
    const { managed, manager, person, events } = setup(async () => { throw new Error('rate limited') })
    await reactToPersonMessage.call(manager as never, managed as never, person)
    expect(person.reactions).toBeUndefined()
    expect(events).toEqual([])
  })

  it('does not ask for a command, a hidden message, a message from someone else, or with the setting off', async () => {
    const cases: Array<[Partial<Message>, boolean]> = [[{ content: '/compact' }, true], [{ hidden: true }, true], [{ sender: 'github' } as Partial<Message>, true], [{}, false]]
    for (const [change, settingOn] of cases) {
      setAgentReactionsEnabled(settingOn)
      const { managed, manager, person, prompts } = setup('👍')
      Object.assign(person, change)
      await reactToPersonMessage.call(manager as never, managed as never, person)
      expect(prompts).toEqual([])
    }
  })

  it('does not ask in an automation, task or hidden chat', async () => {
    for (const extra of [{ triggeredBy: 'schedule' }, { taskRunId: 't1' }, { hidden: true }, { unattended: true }]) {
      const { managed, manager, person, prompts } = setup('👍', extra)
      await reactToPersonMessage.call(manager as never, managed as never, person)
      expect(prompts).toEqual([])
    }
  })

  it('drops the reaction when the message went meanwhile, or the setting was turned off', async () => {
    const gone = setup(async () => { gone.managed.messages = gone.managed.messages.filter(m => m !== gone.person); return '👍' })
    await reactToPersonMessage.call(gone.manager as never, gone.managed as never, gone.person)
    expect(gone.events).toEqual([])
    const off = setup(async () => { setAgentReactionsEnabled(false); return '👍' })
    await reactToPersonMessage.call(off.manager as never, off.managed as never, off.person)
    expect(off.events).toEqual([])
  })

  it('does not save or announce a chat that was deleted while the model answered', async () => {
    // deleteSession takes the chat out of the manager and cancels its pending save; a save now
    // would write the deleted chat back to disk
    const deleted = setup(async () => { deleted.manager.sessions.delete('s1'); return '👍' })
    await reactToPersonMessage.call(deleted.manager as never, deleted.managed as never, deleted.person)
    expect(deleted.persisted()).toBe(0)
    expect(deleted.events).toEqual([])
  })

  it('keeps the person\'s own reactions when it adds its own', async () => {
    const { managed, manager, person } = setup('👀')
    person.reactions = [{ emoji: '🙏', by: 'person', at: 1 }]
    await reactToPersonMessage.call(manager as never, managed as never, person)
    expect(person.reactions).toEqual([{ emoji: '🙏', by: 'person', at: 1 }, { emoji: '👀', by: 'agent', at: expect.any(Number) }])
  })
})

describe('the person\'s reactions, told to the agent', () => {
  it('names the reactions given since their previous message, not older ones nor the agent\'s', () => {
    const first = msg('user', 'fix the login bug')
    const oldReply = msg('assistant', 'Old reply', { reactions: [{ emoji: '👎', by: 'person', at: first.timestamp - 1 }] })
    const reply = msg('assistant', 'Here is the fix for the login bug.')
    const next = msg('user', 'now the signup page')
    reply.reactions = [{ emoji: '🎉', by: 'person', at: first.timestamp + 5 }, { emoji: '👀', by: 'agent', at: first.timestamp + 6 }]
    const managed = { messages: [oldReply, first, reply, next] }
    const note = personReactionsTurnNote(managed as never, next)!
    expect(note).toContain('🎉 on your message "Here is the fix for the login bug."')
    expect(note).not.toContain('👎')
    expect(note).not.toContain('👀')
  })

  it('counts a steered message as part of the turn it went into', () => {
    const first = msg('user', 'fix the login bug')
    const steered = msg('user', 'also the logout', { steered: true })
    const reply = msg('assistant', 'Fixed both.', { reactions: [{ emoji: '👍', by: 'person', at: first.timestamp + 1 }] })
    const next = msg('user', 'thanks')
    expect(personReactionsTurnNote({ messages: [first, steered, reply, next] } as never, next)).toContain('👍')
  })

  it('quotes a thread\'s first message as its bubble shows it (the person\'s words), not the hidden brief', () => {
    const brief = msg('user', 'You are a thread of the project "ws-react". Your task: …', {
      hidden: true,
      shownAs: 'Please start a thread now that reads README.md and tells me its first line.',
      reactions: [{ emoji: '⭐', by: 'person', at: Date.now() }],
    })
    const reply = msg('assistant', 'Its first line is "# Shop".')
    const next = msg('user', 'thanks, what next?')
    const note = personReactionsTurnNote({ messages: [brief, reply, next] } as never, next)!
    expect(note).toContain('⭐ on their own message "Please start a thread now that reads README.md and tells me its first line."')
    expect(note).not.toContain('You are a thread')
  })

  it('is null with no new reactions, and for a hidden message', () => {
    const first = msg('user', 'hi')
    const next = msg('user', 'hello again')
    expect(personReactionsTurnNote({ messages: [first, next] } as never, next)).toBeNull()
    const hidden = msg('user', 'nudge', { hidden: true })
    const reply = msg('assistant', 'r', { reactions: [{ emoji: '👍', by: 'person', at: Date.now() }] })
    expect(personReactionsTurnNote({ messages: [first, reply, hidden] } as never, hidden)).toBeNull()
  })
})
