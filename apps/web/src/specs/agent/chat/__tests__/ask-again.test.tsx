/**
 * An answer that failed says "Start it again": **Ask again** under it puts the question back into the box, with its skill
 * and the items it pointed at, so that nobody writes a long question twice. Only under the newest answer, and never for
 * one that somebody canceled or a card's answers.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChatMessage, AgentChatMessageReference } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AskAgentView, type AskAgentViewProps } from '../AskAgentPanel'
import { askAgain } from '../ask-again'
import { draftToAskAgain, isEmptyAnswer, questionToAskAgain } from '../model'
import { setPartOpen } from '../open-parts'
import { refOfSent, refOfTarget } from '../references'
import { skillOfSent, type ChatSkill } from '../skill-menu'

const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-24T15:16:36.490Z'
const msg = (over: Partial<AgentChatMessage>): AgentChatMessage => ({ id: ID(1), chatId: ID(9), role: 'agent', text: '', status: 'done', errorCode: null, seq: 0, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: AT, finishedAt: AT, ...over })
const asked = msg({ id: ID(2), role: 'person', text: 'Look for oddities in this part of the code' })
const failed = msg({ id: ID(3), status: 'failed', errorCode: 'lost' })

const view = (messages: AgentChatMessage[], over: Partial<AskAgentViewProps> = {}) =>
  render(
    createElement(AskAgentView, {
      state: { chats: [], chatId: ID(9), messages, opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [] },
      place: { orgSlug: 'acme', projectKey: 'AGT' },
      locale: 'en',
      confirmingDelete: null,
      onOpen: () => {},
      onDraft: () => {},
      onSend: () => {},
      onCancel: () => {},
      onAskDelete: () => {},
      onDelete: () => {},
      onApply: () => {},
      onAskAgain: () => {},
      ...over,
    }),
  )

describe('Ask again', () => {
  test('stands under the newest answer when it failed, whatever the reason', () => {
    for (const errorCode of ['lost', 'timeout', 'cost_limit', 'runner_unavailable', null] as const) {
      const html = view([asked, { ...failed, errorCode }])
      expect(html).toContain('data-answer-ask-again=""')
      expect(textOf(html)).toContain(en('specs.agent.chat.askAgain'))
    }
  })

  test('not under an answer that ended well, was canceled, is written, or that a later question followed', () => {
    const later = msg({ id: ID(4), role: 'person', text: 'Something else' })
    for (const messages of [[asked, msg({ text: 'Two oddities.' })], [asked, { ...failed, status: 'canceled' as const, errorCode: null }], [asked, msg({ status: 'streaming' })], [asked, failed, later], [asked, failed, later, msg({ text: 'Yes.' })]])
      expect(view(messages)).not.toContain('data-answer-ask-again')
    // no box to put it in while the agent has no AI connection
    expect(view([asked, failed], { setup: 'Set up the agent' })).not.toContain('data-answer-ask-again')
  })

  test('QAL-1: what the AI connection reported stands under the newest answer that failed, and nowhere else', () => {
    const trouble = (message: AgentChatMessage) => `reported near ${message.id}`
    const broke: AgentChatMessage = { ...failed, errorCode: 'turn_failed' }
    expect(view([asked, broke], { trouble })).toContain(`reported near ${failed.id}`)
    for (const messages of [[asked, broke, msg({ id: ID(4), role: 'person', text: 'Something else' })], [asked, msg({ text: 'Two oddities.' })], [asked, msg({ status: 'streaming' })]])
      expect(view(messages, { trouble })).not.toContain('reported near')
  })

  test('QAL-1: an answer that says it wrote something, and wrote nothing: said under it with how often it tried, the way to its steps, and Ask again', () => {
    const claims = msg({ id: ID(3), text: 'It is on the page. Read it.', stepCount: 7, failedSteps: 6, nothingWritten: 6 })
    const progress = { steps: {}, onRead: () => {}, onGoOn: () => {}, connectingAgain: false }
    const html = view([asked, claims], { progress })
    expect(textOf(html)).toContain('Nothing was written: the agent tried 6 times, and it never worked.')
    expect(html.indexOf('It is on the page')).toBeLessThan(html.indexOf('data-answer-nothing-written="6"'))
    expect(html).toContain('data-answer-nothing-written-steps=""')
    expect(html).toContain('data-answer-ask-again=""')
    expect(textOf(view([asked, { ...claims, nothingWritten: 1 }], { progress }))).toContain('Nothing was written: the agent tried once, and it did not work.')
    // once the steps are open there is nothing more to open; and a page without them does not offer it
    setPartOpen(claims.id, 'answer', true)
    expect(view([asked, claims], { progress })).not.toContain('data-answer-nothing-written-steps')
    setPartOpen(claims.id, 'answer', false)
    expect(view([asked, claims])).not.toContain('data-answer-nothing-written-steps')
    // a later question followed: the answer still says it, and is not asked again
    const later = view([asked, claims, msg({ id: ID(4), role: 'person', text: 'Something else' })], { progress })
    expect(later).toContain('data-answer-nothing-written="6"')
    expect(later).not.toContain('data-answer-ask-again')
    // it wrote something, and its last tries did not work: said with other words, and not asked again as a whole
    const { nothingWritten: _all, ...some } = claims
    const partly = view([asked, { ...some, lastWritesFailed: 4 }], { progress })
    expect(textOf(partly)).toContain("Something may be missing: the agent's last 4 tries to write did not work.")
    expect(partly).toContain('data-answer-nothing-written-steps=""')
    for (const not of ['data-answer-nothing-written="', 'data-answer-ask-again']) expect(partly).not.toContain(not)
    // while it is written, and after one that wrote something, nothing is said
    for (const other of [{ ...claims, status: 'streaming' as const }, msg({ id: ID(3), text: 'It is on the page.', stepCount: 7, failedSteps: 5 })]) expect(view([asked, other], { progress })).not.toContain('data-answer-nothing-written')
  })

  test('QAL: an answer that ended without a word says so, and can be asked again; not one that wrote, proposed or asks something, or is still being written', () => {
    const empty = msg({ id: ID(4), role: 'agent', status: 'done', text: ' \n\n ' })
    const shown = (last: AgentChatMessage) => {
      const html = view([asked, last])
      return [html.includes('data-answer-empty'), html.includes('data-answer-ask-again')]
    }
    expect(shown(empty)).toEqual([true, true])
    expect(textOf(view([asked, empty]))).toContain(en('specs.agent.chat.noAnswer'))
    // a later question is answered: the words stay, and nothing is asked again under an old answer
    const html = view([asked, empty, msg({ id: ID(5), role: 'person', text: 'And now?' }), msg({ id: ID(6), role: 'agent', status: 'done', text: 'Now it is there.' })])
    expect([html.includes('data-answer-empty'), html.includes('data-answer-ask-again')]).toEqual([true, false])
    const more: Array<Partial<AgentChatMessage>> = [
      { text: 'It is there.' }, { status: 'streaming' }, { status: 'canceled' }, { keptFiles: 1 },
      { proposals: [{ id: 'p1', kind: 'work_items', title: 'Two items', items: [] }] as never },
      { questions: [{ text: 'Which one?', options: ['A', 'B'], recommended: null, other: true, multiple: false }] as never },
      { changes: [{ documentId: ID(7), kind: 'requirements', title: 'Basket', specSlug: 'basket', suggestions: { pending: 1, accepted: 0, rejected: 0, outdated: 0 }, comments: 0 }] as never },
    ]
    for (const over of more) expect([over, isEmptyAnswer({ ...empty, ...over } as AgentChatMessage)]).toEqual([over, false])
  })

  test('the question is the one the answer was for: not a steer, and not the answers to a card', () => {
    const steer = msg({ id: ID(5), role: 'person', text: 'Only the crypto folder', delivery: 'steer', steeredInto: failed.id })
    expect(questionToAskAgain([asked, failed], failed.id)).toBe(asked)
    expect(questionToAskAgain([asked, steer, failed], failed.id)).toBe(asked)
    expect(questionToAskAgain([msg({ role: 'person', answers: { skipped: true, answers: [] } as never }), failed], failed.id)).toBeNull()
    expect(questionToAskAgain([failed], failed.id)).toBeNull()
  })

  test('puts the question before what somebody wrote meanwhile, and a second press adds it no second time', () => {
    expect(draftToAskAgain('Get started', ' ')).toBe('Get started')
    expect(draftToAskAgain('Get started', 'Get started')).toBe('Get started')
    const both = draftToAskAgain('Get started', 'In German, please')
    expect(both).toBe('Get started\n\nIn German, please')
    expect(draftToAskAgain('Get started', both)).toBe(both)
    // the box holds no signs for the eyes: a sentence of ours with a name in Arabic is found in it all the same
    const held = draftToAskAgain('What does \u2068سلة\u2069 need?', 'In German, please')
    expect(held).toBe('What does سلة need?\n\nIn German, please')
    expect(draftToAskAgain('What does \u2068سلة\u2069 need?', held)).toBe(held)
  })
})

describe('one press asks again', () => {
  const skill: ChatSkill = { id: ID(6), name: 'find-oddities', title: 'Find oddities', description: 'Looks for …', category: 'knowledge', builtin: true }
  const sent = msg({ role: 'person', text: 'A basket that stays', task: 'new_change', skills: [{ id: skill.id, name: skill.name, title: skill.title, deleted: false }], references: [{ kind: 'workItem', id: ID(7), key: 'TEL-3', title: 'Keep the state' }] })
  /** What the store is told, in this order: a question that is sent before its task is set is another one. */
  const pressed = async (draft: string, question: AgentChatMessage, has: { skills?: ChatSkill[] | null; hasReferences?: boolean } = {}) => {
    const told: unknown[][] = []
    const tell = (name: string) => (...values: unknown[]) => (told.push([name, ...values]), true as never)
    const store = { snapshot: () => ({ draft }) as never, setDraft: tell('draft'), setTask: tell('task'), chooseSkill: tell('skill'), addReferences: tell('items'), send: async (options?: unknown) => tell('send')(options) }
    const isSent = await askAgain(store, question, { skills: [skill], hasReferences: true, options: { context: { kind: 'page', page: 'specs' } } as never, ...has })
    return { told, isSent }
  }
  const task = { task: 'new_change', request: 'A basket that stays' }

  test('QAL-1: an empty box, or the same words in it: sent at once with its task, its skill and its items', async () => {
    for (const draft of ['', '  ', 'A basket that stays']) {
      const { told, isSent } = await pressed(draft, sent)
      expect(told.map(([name]) => name)).toEqual(['draft', 'task', 'skill', 'items', 'send'])
      expect(told.slice(0, 3)).toEqual([['draft', 'A basket that stays'], ['task', task], ['skill', skill]])
      expect(told[3]).toEqual(['items', [expect.objectContaining({ ref: { kind: 'workItem', id: ID(7) } })]])
      expect(told[4]).toEqual(['send', { context: { kind: 'page', page: 'specs' } }])
      expect(isSent).toBe(true)
    }
  })
  test('QAL-1: words of the person\'s own wait in the box behind the question, and nothing is sent', async () => {
    for (const draft of ['In German, please', 'A basket that stays\n\nIn German, please']) {
      const { told, isSent } = await pressed(draft, sent)
      expect(told[0]).toEqual(['draft', 'A basket that stays\n\nIn German, please'])
      expect(told.map(([name]) => name)).toEqual(['draft', 'task', 'skill', 'items'])
      expect(isSent).toBe(false)
    }
  })
  test('QAL-1: a question that no button asked takes back the task of another one, and what is switched off is left out', async () => {
    const { told } = await pressed('', { ...sent, task: undefined } as AgentChatMessage, { skills: null, hasReferences: false })
    expect(told).toEqual([['draft', 'A basket that stays'], ['task', null], ['send', { context: { kind: 'page', page: 'specs' } }]])
  })
})

describe('what goes back into the box', () => {
  const skill: ChatSkill = { id: ID(6), name: 'find-oddities', title: 'Find oddities', description: 'Looks for …', category: 'knowledge', builtin: true }
  test('the skill as the menu has it, or by its name before the menu read its list; never a deleted one', () => {
    const sent = { id: skill.id, name: skill.name, title: skill.title, deleted: false }
    expect(skillOfSent(sent, [skill])).toBe(skill)
    expect(skillOfSent(sent, [])).toMatchObject({ id: skill.id, title: 'Find oddities' })
    expect(skillOfSent({ ...sent, deleted: true }, [skill])).toBeNull()
    expect(skillOfSent(undefined, [skill])).toBeNull()
  })

  test('the items: a heading stays a heading, and for a passage, of which only the start was kept, the document', () => {
    const doc: Extract<AgentChatMessageReference, { kind: 'document' }> = { kind: 'document', id: ID(7), headingId: 'requirement-2', heading: 'Requirement 2', title: 'Resync', documentKind: 'requirements', specId: ID(8), specSlug: 'resync', documentName: null, passage: null }
    expect(refOfSent(doc)).toMatchObject({ kind: 'heading', label: 'Resync › Requirement 2', ref: { kind: 'document', id: ID(7), headingId: 'requirement-2' } })
    expect(refOfSent({ ...doc, headingId: null, heading: null, passage: { quote: 'THE SYSTEM SHALL', chars: 900 } })).toMatchObject({ kind: 'document', label: 'Resync', ref: { kind: 'document', id: ID(7) } })
    const item = refOfSent({ kind: 'workItem', id: ID(7), key: 'TEL-3', title: 'Keep the state' })
    // the same key as the picker gives it: the box takes it once
    expect(item).toEqual(refOfTarget({ kind: 'work_item', itemId: ID(7), ref: 'TEL-3', title: 'Keep the state' } as never)!)
  })
})
