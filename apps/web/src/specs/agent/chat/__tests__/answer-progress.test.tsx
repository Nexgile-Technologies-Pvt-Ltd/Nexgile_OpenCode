/** LIV-2: what stands over an answer: its to-do list, the line that sums up its steps, and both folded once it stands. */
import { afterEach, describe, expect, test } from 'bun:test'
import type { AgentChatMessage, AgentChatStep } from '@nexgile/platform-client'
import { render, textOf } from '../../../__tests__/fixtures'
import { AskAgentView } from '../AskAgentPanel'
import { AnswerProgress, type AnswerProgressProps, type ChatProgress } from '../AnswerProgress'
import { setPartOpen } from '../open-parts'
import { NO_STEPS } from '../progress'
import { answer, ANSWER, at, PLACE, readDocument, searchCode, START, step, todo } from './progress-fixtures'

const chatProgress = (over: Partial<ChatProgress> = {}): ChatProgress => ({ steps: {}, onRead: () => {}, onGoOn: () => {}, connectingAgain: false, ...over })
const shown = (message: AgentChatMessage, items = NO_STEPS.items, over: Partial<AnswerProgressProps> = {}) =>
  render(<AnswerProgress message={message} messages={[message]} hasText={false} progress={chatProgress({ steps: { [ANSWER]: { ...NO_STEPS, items } } })} place={PLACE} busy={false} locale="en" now={START + 80_000} {...over} />)
const words = (html: string) => textOf(html).replace(/\s+/g, ' ')
const lines = (html: string) => [...html.matchAll(/data-todo-line="(\w+)" data-todo-state="(\w+)"/g)].map((m) => `${m[1]} ${m[2]}`)

afterEach(() => {
  for (const part of ['answer', 'steps', 'done'] as const) setPartOpen(ANSWER, part, false)
})

const SIX = todo(['done', 'done', 'done', 'done', 'doing', 'open'])
const STEPS = [readDocument(1, 1), readDocument(2, 2), searchCode(3)]

describe('while the answer is written', () => {
  test('the list with what is done, the present line strong, and the line that sums up with the time', () => {
    const html = shown(answer({ todo: SIX, stepCount: 3 }), STEPS)
    expect(words(html)).toContain('To do 4 of 6 done')
    expect(lines(html)).toEqual(['t1 done', 't2 done', 't3 done', 't4 done', 't5 doing', 't6 open'])
    expect(html.match(/aria-current="step"/g)?.length).toBe(1)
    expect(words(html)).toContain('Read 2 documents, searched the code once , 1 min 20 s')
    // folded: the steps themselves are not there yet
    expect(html).not.toContain('data-answer-step=')
  })

  test('each line says its state in words too, not in colour alone', () => {
    const text = words(shown(answer({ todo: todo(['done', 'doing', 'open', 'left_out']) })))
    expect(text).toContain('Done: Line 1')
    expect(text).toContain('Now: Line 2')
    expect(text).toContain('Not started: Line 3')
    expect(text).toContain('Left out: Line 4')
  })

  test('without a list, until the first word: what the agent is at, not "Working on the answer…"', () => {
    const html = shown(answer({ stepCount: 2 }), [readDocument(1, 1), readDocument(2, 2, { state: 'running' })])
    expect(words(html)).toContain('Reading Document 2 , 1 min 20 s')
    expect(html).toContain('data-answer-waiting')
    expect(html).not.toContain('data-answer-todo')
    expect(words(html)).not.toContain('Working on the answer…')
    // between two steps the last one stands, so the line does not jump
    expect(words(shown(answer({ stepCount: 1 }), [readDocument(1, 1)]))).toContain('Read Document 1')
  })

  test('without a list, under words of the answer: the sum', () => {
    const html = shown(answer({ stepCount: 3 }), STEPS, { hasText: true })
    expect(words(html)).toContain('Read 2 documents, searched the code once')
    expect(html).not.toContain('data-answer-waiting')
  })

  test('nothing done yet: "Working on the answer…" as before; with words of the answer nothing at all', () => {
    expect(words(shown(answer()))).toContain('Working on the answer…')
    expect(shown(answer(), [], { hasText: true })).toBe('')
  })

  test('the time shows after five seconds', () => {
    expect(words(shown(answer({ todo: SIX, stepCount: 3 }), STEPS, { now: START + 4_000 }))).not.toContain('4 s')
    expect(words(shown(answer({ todo: SIX, stepCount: 3 }), STEPS, { now: START + 5_000 }))).toContain('5 s')
  })

  test('the steps are not read yet: how many there are', () => {
    expect(words(shown(answer({ todo: SIX, stepCount: 12 })))).toContain('12 steps')
  })
})

describe('a long list', () => {
  const nine = todo([...Array(5).fill('done'), 'doing', 'open', 'open', 'open'])

  test('the finished lines are one line, which opens', () => {
    const html = shown(answer({ todo: nine }))
    expect(lines(html)).toEqual(['t6 doing', 't7 open', 't8 open', 't9 open'])
    expect(html).toContain('data-todo-fold="5"')
    expect(words(html)).toContain('5 of 9 done')
    setPartOpen(ANSWER, 'done', true)
    expect(lines(shown(answer({ todo: nine }))).length).toBe(9)
  })

  test('thirty lines, and more than are shown', () => {
    expect(lines(shown(answer({ todo: todo(Array(30).fill('open')) }))).length).toBe(30)
    expect(words(shown(answer({ todo: todo(Array(30).fill('open'), 4) })))).toContain('and 4 more lines')
  })

  test('with lines that were left out among the finished ones it says so', () => {
    expect(words(shown(answer({ todo: todo([...Array(3).fill('done'), 'left_out', ...Array(5).fill('open')]) })))).toContain('4 done or left out')
  })
})

describe('once the answer stands', () => {
  const done = answer({ status: 'done', finishedAt: at(130), todo: SIX, stepCount: 3 })

  test('one line with how many steps and how long; opened, all of it', () => {
    const html = shown(done, [], { hasText: true })
    expect(words(html).trim()).toBe('3 steps , 2 min 10 s')
    expect(html).toContain('aria-expanded="false"')
    setPartOpen(ANSWER, 'answer', true)
    const open = shown(done, STEPS, { hasText: true })
    expect(open).toContain('aria-expanded="true"')
    expect(words(open)).toContain('Read 2 documents, searched the code once')
    expect([...open.matchAll(/data-answer-step="(\d+)"/g)].map((m) => m[1])).toEqual(['1', '2', '3'])
    expect(words(open)).toContain('Read Document 1 0:01 after 1 s')
    expect(open).toContain('data-answer-todo')
    // nothing goes on any more: what the agent did not tick is open, not in work
    expect(lines(open)[4]).toBe('t5 open')
    expect(open).not.toContain('data-goes-on')
  })

  test('a short answer without steps and without a list shows nothing', () => {
    expect(shown(answer({ status: 'done', finishedAt: at(3) }), [], { hasText: true })).toBe('')
    expect(shown(answer({ status: 'done', finishedAt: at(3), stepCount: 0 }), [], { hasText: true })).toBe('')
  })

  test('one step; a list without steps', () => {
    expect(words(shown(answer({ status: 'done', finishedAt: at(12), stepCount: 1 }))).trim()).toBe('1 step , 12 s')
    expect(words(shown(answer({ status: 'done', finishedAt: at(12), todo: SIX }))).trim()).toBe('4 of 6 done , 12 s')
  })

  test('QAL-1: steps that did not work are said on the line itself, before anybody opened it', () => {
    const line = (stepCount: number, failedSteps?: number, items: AgentChatStep[] = []) =>
      words(shown(answer({ status: 'done', finishedAt: at(17), stepCount, ...(failedSteps ? { failedSteps } : {}) }), items, { hasText: true })).trim()
    expect(line(7)).toBe('7 steps , 17 s')
    expect(line(7, 1)).toBe('7 steps, 1 of them did not work , 17 s')
    expect(line(7, 3)).toBe('7 steps, 3 of them did not work , 17 s')
    expect(line(7, 7)).toBe('7 steps, and none of them worked , 17 s')
    expect(line(1, 1)).toBe('1 step, and it did not work , 17 s')
    // the steps came while the answer was written, and the server did not say it yet
    expect(line(2, undefined, [step(1, { state: 'failed' }), step(2)])).toBe('2 steps, 1 of them did not work , 17 s')
    // one that was stopped did not fail
    expect(line(2, undefined, [step(1), step(2, { state: 'stopped' })])).toBe('2 steps , 17 s')
  })

  test('steps that are missing here are read when it is opened, and say so when they cannot be', () => {
    setPartOpen(ANSWER, 'answer', true)
    expect(words(shown(done))).toContain('Reading the list…')
    const failed = render(<AnswerProgress message={done} messages={[done]} hasText progress={chatProgress({ steps: { [ANSWER]: { items: [], reading: false, failed: true } } })} place={PLACE} busy={false} locale="en" />)
    expect(words(failed)).toContain('The list could not be read. Try again')
  })

  test('more steps than are kept', () => {
    setPartOpen(ANSWER, 'answer', true)
    const many = Array.from({ length: 400 }, (_, i) => step(i + 1))
    expect(words(shown(answer({ status: 'done', finishedAt: at(900), stepCount: 812 }), many))).toContain('and 412 more steps')
  })
})

describe('an answer that broke off', () => {
  const broke = answer({ status: 'failed', errorCode: 'timeout', finishedAt: at(60), todo: SIX, stepCount: 3 })

  test('the list stays open and says where it stopped, with the way on', () => {
    const html = shown(broke, STEPS)
    expect(lines(html)[4]).toBe('t5 stopped')
    expect(words(html)).toContain('Line 5 (stopped here)')
    expect(words(html)).toContain('Read 2 documents, searched the code once , 1 min 00 s')
    expect(words(html)).toContain('Go on from here')
    expect(html).not.toContain('data-goes-on')
  })

  test('while a press is on its way the button waits; where nobody can ask now it is not there', () => {
    expect(shown(broke, STEPS, { busy: true })).toContain('disabled=""')
    expect(shown(broke, STEPS, { progress: chatProgress({ onGoOn: undefined }) })).not.toContain('data-answer-go-on')
  })

  test('once the chat went on it is folded like the others', () => {
    const html = shown(broke, STEPS, { messages: [broke, answer({ id: '01a2273d-97a2-7000-9e62-0000000000b3', role: 'person', status: 'done' })] })
    expect(words(html).trim()).toBe('3 steps , 1 min 00 s')
  })
})

test('the words of the agent and the names of the steps are text, never markup', () => {
  setPartOpen(ANSWER, 'steps', true)
  const html = shown(answer({ todo: { lines: [{ id: 't1', words: '<img src=x onerror=alert(1)>', state: 'doing' }], more: 0 }, stepCount: 1 }), [step(1, { name: 'Read <b>x</b>' })])
  expect(html).not.toContain('<img')
  expect(html).not.toContain('<b>')
})

test('in the chat: while the code is awaited only that is said, but what the agent did already stays in sight', () => {
  const waiting = { main: 1, onDemand: 0, opened: [], wait: { state: 'getting' as const, at: at(5) } }
  const chat = (message: AgentChatMessage) =>
    render(
      <AskAgentView
        state={{ chats: [], chatId: message.chatId, messages: [message], opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [] }}
        place={PLACE} locale="en" confirmingDelete={null} progress={chatProgress()}
        onOpen={() => {}} onDraft={() => {}} onSend={() => {}} onCancel={() => {}} onAskDelete={() => {}} onDelete={() => {}} onApply={() => {}}
      />,
    )
  expect(chat(answer({ codeRead: waiting }))).not.toContain('data-answer-progress')
  expect(chat(answer({ codeRead: waiting }))).toContain('data-answer-code')
  expect(lines(chat(answer({ codeRead: waiting, todo: SIX })))).toHaveLength(6)
  expect(chat(answer({ codeRead: waiting, stepCount: 2 }))).toContain('data-answer-progress="running"')
})
