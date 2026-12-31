/**
 * The agent's questions to the user (ask_followup_question / ask_questions, as in the Coding Agent):
 * the chat gets `user_question_request`, the answer comes back through `respondToUserQuestion`, a
 * stopped turn withdraws the question, and in a chat nobody watches it is answered "nobody
 * answered" after a wait.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { handleAskFollowupQuestion, handleAskQuestions } from '@nexgile/session-tools-core'
import { answeredBy } from '@nexgile/shared/threads/shared-chat'
import { SessionManager, createManagedSession } from './SessionManager.ts'

describe('questions to the user in a session', () => {
  let workspaceRoot: string
  beforeAll(() => { workspaceRoot = mkdtempSync(join(tmpdir(), 'user-questions-')) })
  afterAll(() => rmSync(workspaceRoot, { recursive: true, force: true }))

  function setUp(fields: Record<string, unknown> = {}) {
    const sm = new SessionManager()
    const events: Array<{ type: string; [key: string]: any }> = []
    sm.setEventSink((_channel: string, _target: unknown, ...payload: unknown[]) => { events.push(payload[0] as never) })
    const workspace = { id: 'ws-q', name: 'Q', rootPath: workspaceRoot, createdAt: 1 }
    const managed = createManagedSession({ id: 's1', ...fields }, workspace as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(managed.id, managed)
    const switched: string[] = []
    const ctx = {
      askUser: (question: any) => sm.askUserQuestion(managed, question),
      switchMode: async (slug: string) => { switched.push(slug); return { ok: true as const, name: slug === 'code' ? 'Code' : slug } },
    } as never
    return { sm, managed, events, ctx, switched }
  }

  const shown = async (events: Array<{ type: string; [key: string]: any }>, n = 1) => {
    for (let i = 0; i < 100 && events.filter(e => e.type === 'user_question_request').length < n; i++) await new Promise(r => setTimeout(r, 5))
    return events.filter(e => e.type === 'user_question_request')[n - 1]!.request
  }

  it('a follow-up question: the picked suggestion comes back as the user\'s words and switches the mode it names', async () => {
    // The chat plans (Architect), so an answer that names Code switches it
    const { sm, events, ctx, switched } = setUp({ modeSlug: 'architect' })
    const result = handleAskFollowupQuestion(ctx, {
      question: 'Implement it now?',
      follow_up: [{ text: 'Yes, implement it now', mode: 'code' }, { text: 'No, just plan it out', mode: null }],
      approval: null,
    })
    const request = await shown(events)
    expect(request).toMatchObject({ sessionId: 's1', kind: 'followup', question: 'Implement it now?' })
    expect(request.suggestions).toEqual([{ answer: 'Yes, implement it now', mode: 'code', modeName: 'Code' }, { answer: 'No, just plan it out' }])
    expect(request.approval).toBeUndefined()
    // An empty answer is refused; the mode comes only from the suggestion picked
    expect(sm.respondToUserQuestion('s1', request.requestId, { action: 'answer', text: ' ' })).toBe(false)
    expect(sm.respondToUserQuestion('s1', request.requestId, { action: 'answer', text: 'Yes, implement it now', mode: 'debug' })).toBe(true)
    const text = (await result).content[0]!.text
    expect(text.startsWith('<user_message>\nYes, implement it now\n</user_message>')).toBe(true)
    expect(text).toContain('switched this chat to Code mode')
    expect(switched).toEqual(['code'])
    expect(events.at(-1)).toMatchObject({ type: 'user_question_closed', requestId: request.requestId, withdrawn: false })
    expect(sm.respondToUserQuestion('s1', request.requestId, { action: 'answer', text: 'again' })).toBe(false)
  })


  it('an answer that names the mode the chat is in switches nothing and does not say so', async () => {
    const { sm, events, ctx, switched } = setUp({ modeSlug: 'code' })
    const result = handleAskFollowupQuestion(ctx, {
      question: 'Shall I turn the source on?',
      follow_up: [{ text: 'Yes, turn it on', mode: 'code' }, { text: 'Plan it first', mode: 'architect' }],
      approval: null,
    })
    const request = await shown(events)
    expect(request.suggestions[0]).toEqual({ answer: 'Yes, turn it on' })
    expect(request.suggestions[1].mode).toBe('architect')
    expect(sm.respondToUserQuestion('s1', request.requestId, { action: 'answer', text: 'Yes, turn it on' })).toBe(true)
    expect((await result).content[0]!.text).not.toContain('switched this chat')
    expect(switched).toEqual([])
  })
  it("what the app adds after an answer (a spec created for the workflow picked) follows the user's words", async () => {
    const ctx = { askUser: async () => ({ action: 'answer' as const, text: 'Design-First', note: '<spec_request type="feature" flow="design-first">' }) } as never
    expect((await handleAskFollowupQuestion(ctx, { question: 'Which workflow?', follow_up: [{ text: 'Design-First', mode: null }], approval: null })).content[0]!.text)
      .toBe('<user_message>\nDesign-First\n</user_message>\n\n<spec_request type="feature" flow="design-first">')
  })

  it('the user\'s own words; an approval question is marked; a follow-up cannot be dismissed', async () => {
    const { sm, events, ctx, switched } = setUp()
    const result = handleAskFollowupQuestion(ctx, {
      question: 'Push branch fix/login and open a pull request?',
      follow_up: [{ text: 'Yes, push and open the pull request', mode: null }, { text: 'No, keep the changes local', mode: null }],
      approval: true,
    })
    const request = await shown(events)
    expect(request.approval).toBe(true)
    expect(sm.respondToUserQuestion('s1', request.requestId, { action: 'dismiss' })).toBe(false)
    sm.respondToUserQuestion('s1', request.requestId, { action: 'answer', text: 'Push, but as a draft PR' })
    expect((await result).content[0]!.text).toBe('<user_message>\nPush, but as a draft PR\n</user_message>')
    expect(switched).toEqual([])
  })

  it('a question set: picks, own words, dismissal; normalized as the Coding Agent does', async () => {
    const { sm, events, ctx } = setUp()
    const questions = [
      { header: 'DB\r\n', question: 'Which database?', options: [{ label: 'SQLite (Recommended)', description: 'A file' }, { label: 'Postgres', description: 'A server' }, { label: 'Postgres', description: 'dup' }], multiple: null, default: 'SQLite (Recommended)' },
      { header: 'Extras', question: 'Which extras?', options: [{ label: 'Auth', description: '' }, { label: 'Billing', description: '' }], multiple: true, default: 'Auth' },
    ]
    let result = handleAskQuestions(ctx, { questions })
    let request = await shown(events)
    expect(request.kind).toBe('questions')
    expect(request.questions[0]).toEqual({ header: 'DB', question: 'Which database?', options: [{ label: 'SQLite (Recommended)', description: 'A file' }, { label: 'Postgres', description: 'A server' }], default: 'SQLite (Recommended)' })
    expect(request.questions[1]).toEqual({ header: 'Extras', question: 'Which extras?', options: [{ label: 'Auth', description: '' }, { label: 'Billing', description: '' }], multiple: true })
    sm.respondToUserQuestion('s1', request.requestId, { action: 'answer', answers: [['Postgres'], ['Auth', 'Billing']] })
    expect((await result).content[0]!.text).toBe('User has answered your questions: "Which database?"="Postgres", "Which extras?"="Auth, Billing". You can now continue with the user\'s answers in mind.')

    result = handleAskQuestions(ctx, { questions })
    request = await shown(events, 2)
    sm.respondToUserQuestion('s1', request.requestId, { action: 'answer', answers: [['SQLite (Recommended)']] })
    expect((await result).content[0]!.text).toContain('"Which extras?"="Unanswered"')

    result = handleAskQuestions(ctx, { questions })
    request = await shown(events, 3)
    sm.respondToUserQuestion('s1', request.requestId, { action: 'answer', text: 'Whatever is simplest' })
    expect((await result).content[0]!.text).toBe('The user answered in their own words rather than picking options. You asked: "Which database?"="Unanswered", "Which extras?"="Unanswered". They replied:\n<user_message>\nWhatever is simplest\n</user_message>')

    result = handleAskQuestions(ctx, { questions })
    request = await shown(events, 4)
    sm.respondToUserQuestion('s1', request.requestId, { action: 'dismiss' })
    expect((await result).content[0]!.text).toBe('User dismissed the questions.')
  })

  it('stopping the turn withdraws the question', async () => {
    const { sm, events, ctx } = setUp()
    const result = handleAskFollowupQuestion(ctx, { question: 'Which file?', follow_up: [{ text: 'a.ts', mode: null }], approval: null })
    const request = await shown(events)
    sm.cancelPendingUserQuestions('s1')
    expect((await result).content[0]!.text).toBe('The user stopped the turn before answering the question.')
    expect(events.at(-1)).toMatchObject({ type: 'user_question_closed', requestId: request.requestId, withdrawn: true })
  })

  it('in a chat nobody watches, nobody answered after the wait; in a watched chat it waits', async () => {
    const unwatched = setUp({ hidden: true })
    unwatched.sm.unwatchedQuestionWaitMs = 30
    const follow = await handleAskFollowupQuestion(unwatched.ctx, { question: 'May I add fast-check?', follow_up: [{ text: 'Yes', mode: null }], approval: null })
    expect(follow.content[0]!.text).toStartWith('Nobody answered: nobody is watching this chat, so nothing was chosen')
    const set = await handleAskQuestions(unwatched.ctx, { questions: [{ header: 'H', question: 'Q?', options: [{ label: 'A', description: '' }, { label: 'B', description: '' }], multiple: null, default: null }] })
    expect(set.content[0]!.text).toStartWith('Nobody answered the questions: no one was there to answer them')
    expect(set.content[0]!.text).toEndWith('You asked: "Q?"="Unanswered".')

    const watched = setUp()
    watched.sm.unwatchedQuestionWaitMs = 30
    let settled = false
    const pending = handleAskFollowupQuestion(watched.ctx, { question: 'Q?', follow_up: [{ text: 'Yes', mode: null }], approval: null }).then(r => { settled = true; return r })
    const request = await shown(watched.events)
    await new Promise(r => setTimeout(r, 80))
    expect(settled).toBe(false)
    watched.sm.respondToUserQuestion('s1', request.requestId, { action: 'answer', text: 'Yes' })
    expect((await pending).content[0]!.text).toBe('<user_message>\nYes\n</user_message>')
  })

  it.each(['code', 'pr-fixer'])('an omitted approval stays ordinary in %s mode when unwatched', async (modeSlug) => {
    const { sm, events, ctx } = setUp({ hidden: true, modeSlug })
    sm.unwatchedQuestionWaitMs = 10
    const result = handleAskFollowupQuestion(ctx, { question: 'Which file?', follow_up: [{ text: 'a.ts' }] })
    const request = await shown(events)
    expect(request.approval).toBeUndefined()
    expect((await result).content[0]!.text).toStartWith('Nobody answered:')
  })

  it.each([{ approval: true }, { _approval: true }])('explicit approval fields keep the watched question pending: %j', async (flags) => {
    const { sm, events, ctx } = setUp({ modeSlug: 'pr-fixer' })
    sm.unwatchedQuestionWaitMs = 10
    let settled = false
    const result = handleAskFollowupQuestion(ctx, { question: 'Proceed?', follow_up: [{ text: 'Wait' }], ...flags })
      .then(r => { settled = true; return r })
    const request = await shown(events)
    expect(request.approval).toBe(true)
    await new Promise(r => setTimeout(r, 35))
    expect(settled).toBe(false)
    sm.respondToUserQuestion('s1', request.requestId, { action: 'answer', text: 'Wait' })
    expect((await result).content[0]!.text).toContain('<user_message>\nWait\n</user_message>')
  })

  it.each([undefined, null, false, true])('Orchestrator enforces approval when the model sends %s', async (approval) => {
    const { sm, events, ctx } = setUp({ modeSlug: 'orchestrator', hidden: true })
    sm.unwatchedQuestionWaitMs = 10
    let settled = false
    const result = handleAskFollowupQuestion(ctx, { question: 'What should improve?', follow_up: [{ text: 'Cancel' }], approval })
      .then(r => { settled = true; return r })
    const request = await shown(events)
    expect(request.approval).toBe(true)
    await new Promise(r => setTimeout(r, 35))
    expect(settled).toBe(false)
    sm.respondToUserQuestion('s1', request.requestId, { action: 'answer', text: 'Cancel' })
    expect((await result).content[0]!.text).toContain('<user_message>\nCancel\n</user_message>')
  })

  it('an enforced Orchestrator approval can still be stopped', async () => {
    const { sm, events, ctx } = setUp({ modeSlug: 'orchestrator' })
    const result = handleAskFollowupQuestion(ctx, { question: 'Proceed?', follow_up: [{ text: 'Yes' }], approval: null })
    await shown(events)
    sm.cancelPendingUserQuestions('s1')
    expect((await result).content[0]!.text).toContain('stopped the turn')
  })

  it('SHW-4: somebody with whom the chat is shared alone answers a set of questions, and the agent hears who it was', async () => {
    const { sm, events, ctx } = setUp()
    sm.waitForSessionsLoaded = async () => {}
    const by = { id: 'user-victor', name: 'Victor', mayChange: false }
    const questions = [{ question: 'Which tax?', header: 'Tax', options: [{ label: 'Nine', description: '9 %' }, { label: 'Ten' }], multiple: false }, { question: 'Which lands?', options: [{ label: 'Here' }, { label: 'There' }], multiple: true }]
    const answers = async (answer: { text: string } | { choices: string[][] }, wrong: Array<{ choices: string[][] }> = []) => {
      const n = events.filter(e => e.type === 'user_question_request').length + 1
      const result = handleAskQuestions(ctx, { questions } as never)
      const { requestId } = await shown(events, n)
      expect((await sm.chatToShare('ws-q', 's1'))!.ask).toMatchObject({ kind: 'question', id: requestId, questions: [{ header: 'Tax', text: 'Which tax?', isMultiple: false, choices: [{ label: 'Nine', description: '9 %' }, { label: 'Ten', description: '' }] }, { isMultiple: true }] })
      for (const one of wrong) expect(sm.answerOfReader('s1', requestId, one, by)).toBe(false)
      expect(sm.answerOfReader('s1', requestId, answer, by)).toBe(true)
      return (await result).content[0]!.text
    }
    const picked = await answers({ choices: [['Nine'], ['Here', 'There']] }, [{ choices: [['Nine']] }, { choices: [['Nine'], []] }, { choices: [['Nine', 'Ten'], ['Here']] }, { choices: [['Nine'], ['Here', 'Here']] }])
    expect(picked).toContain('"Which tax?"="Nine"')
    expect(answeredBy(picked)).toBe('Victor')
    expect(picked).not.toContain('no place in the workspace')
    const own = await answers({ text: 'Ask Mia' })
    expect(own).toContain('Ask Mia')
    expect(answeredBy(own)).toBe('Victor')
    expect(own).toContain('no place in the workspace')
  })

  it('SHW-4: an approval, a mode and a spec are not theirs to answer', async () => {
    const { sm, events, ctx } = setUp({ modeSlug: 'architect' })
    sm.waitForSessionsLoaded = async () => {}
    const by = { id: 'user-victor', name: 'Victor', mayChange: true }
    void handleAskFollowupQuestion(ctx, { question: 'Push it?', follow_up: [{ text: 'Yes' }], approval: true })
    const { requestId } = await shown(events)
    expect((await sm.chatToShare('ws-q', 's1'))!.ask).toEqual({ kind: 'member' })
    expect(sm.answerOfReader('s1', requestId, { text: 'Yes' }, by)).toBe(false)
    sm.cancelPendingUserQuestions('s1')
    void handleAskFollowupQuestion(ctx, { question: 'And now?', follow_up: [{ text: 'Implement it', mode: 'code' }, { text: 'Stop here', mode: null }], approval: null })
    const next = await shown(events, 2)
    // The suggestion that changes the mode is not offered
    expect((await sm.chatToShare('ws-q', 's1'))!.ask).toMatchObject({ kind: 'question', questions: [{ choices: [{ label: 'Stop here' }] }] })
    expect(sm.answerOfReader('s1', next.requestId, { choices: [['Implement it']] }, by)).toBe(false)
    expect(sm.answerOfReader('s1', next.requestId, { choices: [['Stop here']] }, by)).toBe(true)
    expect((await sm.chatToShare('ws-q', 's1'))!.ask).toBeNull()
    expect(await sm.chatToShare('another-workspace', 's1')).toBeNull()
  })

  it('missing parameters get the Coding Agent\'s error', async () => {
    const { ctx } = setUp()
    const result = await handleAskFollowupQuestion(ctx, { question: 'Q?' })
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('Missing value for required parameter \'follow_up\'. Please retry with complete response.')
    expect((await handleAskQuestions(ctx, { questions: [] })).content[0]!.text).toContain('\'questions\'')
  })
})
