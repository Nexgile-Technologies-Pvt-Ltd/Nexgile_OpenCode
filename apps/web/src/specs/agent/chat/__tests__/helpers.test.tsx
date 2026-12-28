/** LIV-4: the cards of an answer's helpers: their words for each state, their steps and result, one line at the end, the cost. */
import { afterEach, describe, expect, test } from 'bun:test'
import type { AgentChatHelper, AgentChatMessage, AgentChatStep, SharedAgentChatMessage } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { SharedMessage } from '../../../items/ItemSharedChats'
import { AskAgentView } from '../AskAgentPanel'
import { AnswerCost, AnswerProgress, type ChatProgress } from '../AnswerProgress'
import { HelperCards, type HelperActions } from '../HelperCard'
import { helperKey, helperLine, helpersLine, helpersOver, helpersTime, helperStateWords, helperTitle, stepsOfHelper, withHelper, type HelperNote } from '../helpers'
import { setPartOpen, type AnswerPart } from '../open-parts'
import { NO_STEPS, presentStep } from '../progress'
import { answer, ANSWER, at, helper, PLACE, readDocument, searchCode, START, step, todo } from './progress-fixtures'

const words = (html: string) => textOf(html).replace(/\s+/g, ' ').trim()
const steps = (...items: AgentChatStep[]) => ({ ...NO_STEPS, items })
const PARTS: AnswerPart[] = ['answer', 'steps', 'helpers', 'h1', 'h2', 'h3', 'h4']
afterEach(() => {
  for (const part of PARTS) setPartOpen(ANSWER, part, false)
})

const actions = (notes: Record<string, HelperNote> = {}): HelperActions => ({ notes, onRead: () => {}, onStop: () => {} })
const cards = (helpers: AgentChatHelper[], over: { steps?: AgentChatStep[]; message?: Partial<AgentChatMessage>; actions?: HelperActions; now?: number } = {}) =>
  render(
    <HelperCards
      message={answer({ helpers, stepCount: over.steps?.length ?? 0, ...over.message })} helpers={helpers} steps={steps(...(over.steps ?? []))}
      place={PLACE} now={over.now ?? START + 46_000} onRead={() => {}} actions={'actions' in over ? over.actions : actions()}
    />,
  )
const states = (html: string) => [...html.matchAll(/data-helper="(\w+)" data-helper-state="(\w+)"/g)].map((m) => `${m[1]} ${m[2]}`)

describe('the words of a helper', () => {
  test('its state with its time; one that waits has none', () => {
    const now = START + 46_000
    expect(helperStateWords(helper(1, { state: 'waiting' }), now, en)).toBe('waits')
    expect(helperStateWords(helper(1, { state: 'running' }), now, en)).toBe('running, 45 s')
    expect(helperStateWords(helper(1), now, en)).toBe('done, 2 min 00 s')
    expect(helperStateWords(helper(1, { state: 'failed', reason: 'error', endedAt: at(8) }), now, en)).toBe('failed, 7 s')
    expect(helperStateWords(helper(1, { state: 'stopped', reason: 'person', endedAt: at(31) }), now, en)).toBe('stopped, 30 s')
    // stopped before its turn came
    expect(helperStateWords(helper(1, { state: 'stopped', reason: 'person', startedAt: null, endedAt: at(31) }), now, en)).toBe('stopped')
  })

  test('one that ended in half a second, and a clock of the browser that is behind: never a negative time', () => {
    expect(helperStateWords(helper(1, { startedAt: at(1), endedAt: at(1.5) }), START, en)).toBe('done, 0 s')
    expect(helperStateWords(helper(1, { state: 'running', startedAt: at(30) }), START, en)).toBe('running, 0 s')
  })

  test('its title is the agent’s; a copy of a chat has none', () => {
    expect(helperTitle(helper(2), en)).toBe('Part 2 and what belongs to it')
    expect(helperTitle({ id: 'h2' }, en)).toBe('Helper 2')
  })

  test('the line: the step that goes on, else the last one, else that it begins; only its own steps count', () => {
    const running = helper(2, { state: 'running' })
    const line = (...items: AgentChatStep[]) => helperLine(running, steps(...items), en)
    expect(line()).toBe('Begins its work')
    expect(line(step(1, { helper: 'h1', name: 'Of the first' }), step(2))).toBe('Begins its work')
    expect(line(readDocument(1, 1, { helper: 'h2' }), readDocument(2, 2, { helper: 'h1', state: 'running' }))).toBe('Read Document 1')
    expect(line(readDocument(1, 1, { helper: 'h2', state: 'running' }), searchCode(2, { helper: 'h2' }))).toBe('Reading Document 1')
    expect(helperLine(helper(4, { state: 'waiting' }), NO_STEPS, en)).toBe('Begins when another one has ended')
  })

  test('the line of one that did not simply finish says why, in a sentence', () => {
    const line = (over: Partial<AgentChatHelper>) => helperLine(helper(1, over), NO_STEPS, en)
    expect(line({})).toBeNull()
    expect(line({ reason: 'cost' })).toBe('It finished early, because the answer may not cost much more.')
    expect(line({ reason: 'time' })).toBe('It finished early, because its time was nearly over.')
    expect(line({ state: 'stopped', reason: 'person', stoppedBy: { id: 'u1', name: 'Olivia Owner' } })).toBe('Stopped by Olivia Owner')
    expect(line({ state: 'stopped', reason: 'person', stoppedBy: null })).toBe('A person stopped it.')
    expect(line({ state: 'stopped', reason: 'answer' })).toBe('The answer ended before it was done.')
    for (const reason of ['error', 'memory', 'time', 'cost', 'empty'] as const) {
      const said = line({ state: 'failed', reason })
      expect([reason, said]).toEqual([reason, expect.stringMatching(/^[A-Z].*\.$/)])
      expect(said).not.toContain('specs.agent')
    }
  })
})

describe('all of them', () => {
  test('one by one as they come: the last word on each counts, in their order', () => {
    let m = answer()
    m = withHelper(m, helper(2, { state: 'waiting' }))
    m = withHelper(m, helper(1, { state: 'running' }))
    m = withHelper(m, helper(2, { state: 'running' }))
    expect(m.helpers?.map((h) => `${h.id} ${h.state}`)).toEqual(['h1 running', 'h2 running'])
    expect(withHelper(answer({ helpers: [helper(1)] }), helper(1)).helpers).toHaveLength(1)
  })

  test('the one line says how many, and how many did not finish', () => {
    expect(helpersLine([helper(1)], en)).toBe('1 helper')
    expect(helpersLine([helper(1), helper(2), helper(3)], en)).toBe('3 helpers')
    expect(helpersLine([helper(1), helper(2, { state: 'stopped' }), helper(3, { state: 'failed' }), helper(4, { state: 'failed' })], en)).toBe('4 helpers, 2 failed, 1 stopped')
  })

  test('its time goes from the first that began to the last that ended', () => {
    const now = START + 500_000
    expect(helpersTime([helper(2, { startedAt: at(20), endedAt: at(180) }), helper(1, { startedAt: at(10), endedAt: at(60) })], now, en)).toBe('2 min 50 s')
    expect(helpersTime([helper(1, { startedAt: at(10) }), helper(2, { state: 'running', startedAt: at(20) })], START + 40_000, en)).toBe('30 s')
    expect(helpersTime([helper(1, { state: 'stopped', startedAt: null })], now, en)).toBeNull()
    expect([helpersOver([helper(1), helper(2, { state: 'waiting' })]), helpersOver([helper(1), helper(2, { state: 'failed' })])]).toEqual([false, true])
  })
})

describe('the cards', () => {
  const four = [helper(1), helper(2, { state: 'running' }), helper(3, { state: 'stopped', reason: 'person', stoppedBy: { id: 'u1', name: 'Olivia Owner' } }), helper(4, { state: 'waiting' })]

  test('one for each, with its state in words and not in colour alone', () => {
    const html = cards(four, { steps: [readDocument(1, 1, { helper: 'h2', state: 'running' })] })
    expect(states(html)).toEqual(['h1 done', 'h2 running', 'h3 stopped', 'h4 waiting'])
    const text = words(html)
    expect(text).toContain('Part 1 and what belongs to it done, 2 min 00 s')
    expect(text).toContain('Part 2 and what belongs to it running, 44 s Reading Document 1')
    expect(text).toContain('stopped, 2 min 00 s Stopped by Olivia Owner')
    expect(text).toContain('waits Begins when another one has ended')
    // of the four only those that have not ended can be stopped, each button named for its helper
    expect([...html.matchAll(/aria-label="(Stop this one: [^"]*)"/g)].map((m) => m[1])).toEqual(['Stop this one: Part 2 and what belongs to it', 'Stop this one: Part 4 and what belongs to it'])
    expect(html).toContain('aria-label="Helpers of this answer"')
  })

  test('none: nothing at all', () => {
    expect(cards([])).toBe('')
  })

  test('one stays a card; when it has ended it is one line, which opens', () => {
    expect(states(cards([helper(1, { state: 'running' })]))).toEqual(['h1 running'])
    const over = cards([helper(1), helper(2), helper(3, { state: 'stopped', reason: 'person' })])
    expect(states(over)).toEqual([])
    expect(words(over)).toBe('3 helpers, 1 stopped , 2 min 02 s')
    setPartOpen(ANSWER, 'helpers', true)
    expect(states(cards([helper(1), helper(2), helper(3, { state: 'stopped', reason: 'person' })]))).toEqual(['h1 done', 'h2 done', 'h3 stopped'])
  })

  test('opened: its own steps, and what it told the agent, under words that say whose words these are', () => {
    setPartOpen(ANSWER, 'h1', true)
    const taken = [readDocument(1, 1, { helper: 'h1' }), readDocument(2, 2, { helper: 'h2' }), searchCode(3)]
    const running = [helper(1), helper(2, { state: 'running' })]
    const html = cards(running, { steps: taken, actions: actions({ [helperKey(ANSWER, 'h1')]: { result: { status: 'ready', told: { result: 'The **prices** differ. <b>x</b>', citations: [] } } } }) })
    expect([...html.matchAll(/data-answer-step="(\d+)"/g)].map((m) => m[1])).toEqual(['1'])
    expect(words(html)).toContain('What the helper told the agent The prices differ.')
    expect(html).toContain('<strong>prices</strong>')
    expect(html).not.toContain('<b>x</b>')
    // asked for: not there yet; refused: it can be tried again; empty: said
    expect(words(cards(running, { steps: taken }))).toContain('Reading what it told the agent…')
    expect(words(cards(running, { steps: taken, actions: actions({ [helperKey(ANSWER, 'h1')]: { result: { status: 'failed' } } }) }))).toContain('It could not be read. Try again')
    expect(words(cards(running, { steps: taken, actions: actions({ [helperKey(ANSWER, 'h1')]: { result: { status: 'ready', told: { result: '', citations: [] } } } }) }))).toContain('It told the agent nothing.')
  })

  test('one that told nothing yet has no such part; without a step it says so', () => {
    setPartOpen(ANSWER, 'h2', true)
    const html = cards([helper(1), helper(2, { state: 'running' })])
    expect(html).not.toContain('data-helper-told')
    expect(words(html)).toContain('It took no step that is shown here.')
  })

  test('pressed to stop: it says so and does not take a second press; refused: said, and it can be pressed again', () => {
    const running = [helper(1, { state: 'running' }), helper(2, { state: 'running' })]
    const asked = cards(running, { actions: actions({ [helperKey(ANSWER, 'h1')]: { stop: 'asked' } }) })
    expect(asked).toMatch(/aria-label="Stopping Part 1 and what belongs to it" aria-disabled="true"/)
    expect(words(asked)).toContain('Stopping…')
    const refused = cards(running, { actions: actions({ [helperKey(ANSWER, 'h1')]: { stop: 'failed' } }) })
    expect(refused).toMatch(/role="alert"[^>]*>It could not be stopped. Try again.</)
    expect(refused).toContain('aria-label="Stop this one: Part 1 and what belongs to it"')
    // it ended on its own meanwhile: nothing is said about the press
    expect(cards([helper(1), helper(2, { state: 'running' })], { actions: actions({ [helperKey(ANSWER, 'h1')]: { stop: 'failed' } }) })).not.toContain('role="alert"')
  })

  test('an answer that is over has nothing to stop, whatever its helpers say', () => {
    expect(cards([helper(1, { state: 'running' })], { message: { status: 'canceled', finishedAt: at(9) } })).not.toContain('data-helper-stop=')
  })

  test('a title is text, never markup', () => {
    expect(cards([helper(1, { state: 'running', title: '<img src=x onerror=alert(1)>' })])).not.toContain('<img')
  })
})

describe('in the answer', () => {
  const chatProgress = (items: AgentChatStep[]): ChatProgress => ({ steps: { [ANSWER]: steps(...items) }, onRead: () => {}, helpers: actions(), onGoOn: () => {}, connectingAgain: false })
  const shown = (message: AgentChatMessage, items: AgentChatStep[] = []) => render(<AnswerProgress message={message} messages={[message]} hasText={false} progress={chatProgress(items)} place={PLACE} busy={false} locale="en" now={START + 46_000} />)

  test('while it is written they stand under the to-do list and the steps; the agent’s own line is not about their steps', () => {
    const items = [readDocument(1, 1), readDocument(2, 2, { helper: 'h1', state: 'running' })]
    const html = shown(answer({ todo: todo(['doing', 'open']), stepCount: 2, helpers: [helper(1, { state: 'running' })] }), items)
    expect(html.indexOf('data-answer-todo')).toBeLessThan(html.indexOf('data-answer-helpers'))
    expect(html.indexOf('data-answer-steps')).toBeLessThan(html.indexOf('data-answer-helpers'))
    expect(presentStep(steps(...items))?.position).toBe(1)
    expect(stepsOfHelper(steps(...items), 'h1').map((s) => s.position)).toEqual([2])
  })

  test('before any step or list they show already', () => {
    expect(states(shown(answer({ helpers: [helper(1, { state: 'running' }), helper(2, { state: 'waiting' })] })))).toEqual(['h1 running', 'h2 waiting'])
  })

  test('a finished answer is a line of its steps and a line of its helpers; opened, each step of a helper says whose it is', () => {
    const done = answer({ status: 'done', finishedAt: at(130), stepCount: 2, helpers: [helper(1), helper(2)] })
    const items = [readDocument(1, 1), readDocument(2, 2, { helper: 'h2' })]
    expect(words(shown(done, items))).toBe('2 steps , 2 min 10 s 2 helpers , 2 min 01 s')
    setPartOpen(ANSWER, 'answer', true)
    const html = shown(done, items)
    expect(words(html)).toContain('Read Document 2 (Part 2 and what belongs to it)')
    expect(html.match(/data-step-helper=/g)).toHaveLength(1)
  })

  test('an answer that was canceled: its helpers stand as they ended', () => {
    const html = shown(answer({ status: 'canceled', finishedAt: at(50), stepCount: 0, helpers: [helper(1), helper(2, { state: 'stopped', reason: 'answer' })] }))
    expect(words(html)).toContain('2 helpers, 1 stopped')
    expect(html).not.toContain('data-helper-stop=')
  })
})

describe('in the copy of a chat on a work item', () => {
  const at0 = { startedAt: at(1), endedAt: at(61) }
  const copy: SharedAgentChatMessage = {
    role: 'agent', text: 'The prices differ.', status: 'done', citations: [], skills: [], createdAt: at(0),
    steps: [readDocument(1, 1), { ...readDocument(2, 2, { helper: 'h1' }), target: null, name: 'Read a document' }],
    helpers: [{ id: 'h1', state: 'done', ...at0 }, { id: 'h2', state: 'stopped', ...at0 }],
  }
  const shown = (message: SharedAgentChatMessage, withHelpers = true) => render(<ol><SharedMessage message={message} place={PLACE} id={ANSWER} withHelpers={withHelpers} /></ol>)

  test('only that there were helpers and how they ended: no title, no result, nothing to stop', () => {
    expect(words(shown(copy))).toContain('2 helpers, 1 stopped , 1 min 00 s')
    for (const part of ['helpers', 'h1', 'h2'] as const) setPartOpen(ANSWER, part, true)
    const html = shown(copy)
    expect(states(html)).toEqual(['h1 done', 'h2 stopped'])
    expect(words(html)).toContain('Helper 1 done, 1 min 00 s')
    expect(words(html)).toContain('Helper 2 stopped, 1 min 00 s')
    expect(words(html)).toContain('Read a document')
    expect(words(html)).not.toContain('Document 2')
    for (const part of ['data-helper-told', 'data-helper-stop=', 'data-answer-cost']) expect(html).not.toContain(part)
  })

  test('the screens of before, and a copy that was made before there were helpers, are as they were', () => {
    expect(shown(copy, false)).not.toMatch(/data-(answer-fold|helper)/)
    expect(shown({ ...copy, helpers: undefined })).not.toMatch(/data-(answer-fold|helper)/)
  })
})

describe('what the answer cost', () => {
  const cost = (over: Partial<AgentChatMessage>) => words(render(<AnswerCost message={answer({ status: 'done', ...over })} locale="en" />))

  test('small under a finished answer, with its helpers', () => {
    expect(cost({ costUsd: 0.42, helpers: [helper(1), helper(2), helper(3)] })).toBe('This answer cost $0.42, 3 helpers included')
    expect(cost({ costUsd: 0.4167, helpers: [helper(1)] })).toBe('This answer cost $0.4167, 1 helper included')
    expect(cost({ costUsd: 1.2 })).toBe('This answer cost $1.20')
  })

  test('nothing while it is written, and nothing for whoever is not told, or when it cost nothing', () => {
    expect(cost({ status: 'streaming', costUsd: 0.1 })).toBe('')
    expect(cost({ costUsd: null })).toBe('')
    expect(cost({ costUsd: 0 })).toBe('')
  })

  test('in the chat only on the new screens', () => {
    const message = answer({ status: 'done', text: 'Done.', finishedAt: at(9), costUsd: 0.42, helpers: [helper(1)] })
    const chat = (progress: ChatProgress | undefined) =>
      render(
        <AskAgentView
          state={{ chats: [], chatId: message.chatId, messages: [message], opening: false, busy: false, draft: '', skill: null, problem: null, references: [], files: [], notices: [] }}
          place={PLACE} locale="en" confirmingDelete={null} progress={progress}
          onOpen={() => {}} onDraft={() => {}} onSend={() => {}} onCancel={() => {}} onAskDelete={() => {}} onDelete={() => {}} onApply={() => {}}
        />,
      )
    expect(words(chat({ steps: {}, onRead: () => {}, connectingAgain: false }))).toContain('This answer cost $0.42, 1 helper included')
    expect(chat(undefined)).not.toContain('data-answer-cost')
  })
})
