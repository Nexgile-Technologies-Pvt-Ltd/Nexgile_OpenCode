import { describe, expect, it } from 'bun:test'
import { classifyTurn, type TurnToClassify } from '../turn-classifier.ts'

const classify = (message: string, extra: Omit<TurnToClassify, 'message'> = {}) => classifyTurn({ message, ...extra })

describe('classifyTurn', () => {
  it('rates small talk as trivial chat', () => {
    for (const message of ['hi', 'Thanks!', 'thank you so much', 'ok cool', 'Good morning :)']) {
      expect(classify(message)).toMatchObject({ intent: 'chat', demand: 0, agentic: false })
    }
  })

  it('rates short factual questions as trivial questions', () => {
    expect(classify('What is the capital of France?')).toMatchObject({ intent: 'question', demand: 0, agentic: false })
    expect(classify('who wrote Hamlet')).toMatchObject({ intent: 'question', demand: 0 })
    expect(classify('How many days are in a leap year?').demand).toBe(0)
  })

  it('rates explanations and code questions as routine questions', () => {
    expect(classify('Why does the sky look blue?')).toMatchObject({ intent: 'question', demand: 1 })
    expect(classify('What does this function return?')).toMatchObject({ intent: 'question', demand: 1, signals: ['code-question'] })
  })

  it('rates requests to change code as substantial agentic actions', () => {
    expect(classify('Fix the failing login test')).toMatchObject({ intent: 'action', demand: 2, agentic: true })
    expect(classify('Can you please refactor src/auth/session.ts to use the new token store?')).toMatchObject({ intent: 'action', agentic: true })
    expect(classify('please implement pagination for the users endpoint').demand).toBeGreaterThanOrEqual(2)
  })

  it('tells polite requests to act from questions', () => {
    expect(classify('Could you add a dark mode toggle?').intent).toBe('action')
    expect(classify('Can a function return two values in Go?').intent).toBe('question')
  })

  it('rates hard problems as hard', () => {
    expect(classify('Debug the race condition in the job scheduler').demand).toBe(3)
    expect(classify('Design the architecture for a multi-tenant billing service').demand).toBe(3)
  })

  it('rates requests for information (smart intent detection reads them as questions) as routine', () => {
    expect(classify('Summarize this paragraph for me')).toMatchObject({ intent: 'question', demand: 1, agentic: false })
    expect(classify('find the config file for eslint')).toMatchObject({ intent: 'question', demand: 1 })
    expect(classify('Draft a short reply to this email')).toMatchObject({ demand: 1, agentic: false })
  })

  it('raises the rating for code, error output, long and multi-step messages', () => {
    expect(classify('what is wrong here?\n```\nconst x: number = "a"\n```').demand).toBeGreaterThanOrEqual(2)
    expect(classify('why?\nTypeError: Cannot read properties of undefined\n    at run (src/app.ts:12:5)').signals).toContain('error-output')
    expect(classify(`Please look at this: ${'word '.repeat(200)}`).demand).toBeGreaterThanOrEqual(2)
    expect(classify('Do this:\n1. add a table\n2. migrate the data\n3. update the API').demand).toBeGreaterThanOrEqual(2)
    expect(classify('x'.repeat(3_000)).demand).toBe(3)
  })

  it('reads a short confirmation in light of the previous reply', () => {
    expect(classify('yes', { previousReply: 'I can refactor the module. Shall I go ahead?' })).toMatchObject({ intent: 'action', demand: 2, agentic: true, signals: ['confirms-proposal'] })
    expect(classify('ok', { previousReply: 'Done: the tests pass now.' })).toMatchObject({ intent: 'chat', demand: 0 })
    expect(classify('continue')).toMatchObject({ intent: 'action', demand: 2 })
  })

  it('treats pushback on the previous reply as demanding', () => {
    expect(classify("that's wrong, the total should be 42", { previousReply: 'The total is 40.' })).toMatchObject({ demand: 2, signals: ['correction'] })
  })

  it('uses the intent detection the host already ran', () => {
    // A confident question leans to the fast model even when the wording alone would not say so.
    expect(classify('the capital of France', { intent: { intent: 'question', confidence: 0.9, signal: 'host' } }))
      .toMatchObject({ intent: 'question', demand: 1 })
    // An action read anywhere in the message is tool work.
    expect(classify('The build is broken. Fix it.')).toMatchObject({ intent: 'action', demand: 2, agentic: true })
    expect(classify('Some context first', { intent: { intent: 'action', confidence: 0.85, signal: 'host' } }))
      .toMatchObject({ intent: 'action', demand: 2, agentic: true })
  })

  it('never rates a message with attachments as trivial', () => {
    expect(classify('hi', { attachmentCount: 1 }).demand).toBeGreaterThanOrEqual(1)
  })

  it('assumes work to do for messages it cannot read', () => {
    expect(classify('Bitte die Tabelle aktualisieren')).toMatchObject({ intent: 'unclear', demand: 1, signals: ['unclassified'] })
  })
})
