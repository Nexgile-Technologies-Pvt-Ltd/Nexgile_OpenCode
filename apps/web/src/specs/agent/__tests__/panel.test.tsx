/**
 * The Agent tab (SAG-01 step 8), rendered with `react-dom/server` and the real English strings: the status line is a
 * polite live region in every state, who started the job, its time, model and cost once final, the words of each
 * error, Cancel only for who may cancel, the instruction box (with the selected passage for Ask agent, its hint linked,
 * the 4,000-character limit), the run's header "Agent run by <name>, <model>" with Accept all and Reject all from this
 * run only for people who may decide, and their confirmation (A19, A21, A22).
 *
 * GRN-6.2: Draft's box (its own words, "Use these sources" first), and a finished job that guessed: both counts in
 * the status line, the sentence on its comments and Open comments.
 */
import { describe, expect, test } from 'bun:test'
import type { AgentJob } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { AgentJobPanelView, type AgentJobPanelViewProps } from '../AgentJobPanel'
import { changesTheText, isWithoutResult, workOf } from '../AgentJobStrip'

const NOW = Date.parse('2026-12-02T10:01:10.000Z')

const job = (o: Partial<AgentJob> = {}): AgentJob => ({
  id: '01a2273d-97a2-7000-9e62-0000000000e1',
  projectId: '01a2273d-97a2-7000-9e62-0000000000a1',
  specId: '01a2273d-97a2-7000-9e62-0000000000c1',
  documentId: '01a2273d-97a2-7000-9e62-0000000000d1',
  kind: 'draft',
  target: 'requirements',
  source: 'person',
  requestedBy: 'u1',
  requestedByName: 'Ann Owner',
  automationId: null,
  status: 'queued',
  instruction: null,
  hasSelection: false,
  model: null,
  inputTokens: null,
  outputTokens: null,
  costUsd: null,
  maxCostUsd: 1,
  suggestionCount: 0,
  guessCount: 0,
  skippedCount: 0,
  errorCode: null,
  errorDetail: null,
  createdAt: '2026-12-02T10:00:00.000Z',
  startedAt: null,
  finishedAt: null,
  ...o,
})

const noop = () => {}

function props(o: Partial<AgentJobPanelViewProps> = {}): AgentJobPanelViewProps {
  return {
    status: 'ready',
    job: null,
    now: NOW,
    locale: 'en',
    composing: null,
    instruction: '',
    busy: false,
    problem: null,
    asked: true,
    canCancel: false,
    canStart: true,
    canDecide: true,
    runPending: 0,
    confirming: null,
    outcome: [],
    decideError: null,
    onInstruction: noop,
    onSubmit: noop,
    onCloseComposer: noop,
    onCancel: noop,
    onConfirm: noop,
    onDecideRun: noop,
    ...o,
  }
}

const view = (o: Partial<AgentJobPanelViewProps> = {}) => render(<AgentJobPanelView {...props(o)} />)

/** The element of `markup` with attribute `attr`: its opening tag and what follows up to the first closing tag. */
function element(markup: string, attr: string): string {
  const at = markup.indexOf(attr)
  expect(at).toBeGreaterThanOrEqual(0)
  const start = markup.lastIndexOf('<', at)
  return markup.slice(start, markup.indexOf('</', at))
}

describe('the Agent tab', () => {
  test('no job: who may start sees what the buttons do; a reader sees only that there is none', () => {
    expect(textOf(view())).toContain(en('specs.agent.panel.empty'))
    expect(textOf(view({ canStart: false }))).toContain('No agent job on this document yet.')
    expect(textOf(view({ canStart: false }))).not.toContain('Draft with agent proposes')
    expect(textOf(view({ status: 'loading' }))).toContain('Loading the agent job…')
  })

  test('queued and running: a polite live status line, who started it and how long it waits or runs, Cancel for who may (A22)', () => {
    const queued = view({ job: job(), canCancel: true })
    const status = element(queued, 'data-agent-status')
    expect(status).toContain('role="status"')
    expect(status).toContain('aria-live="polite"')
    expect(textOf(status)).toBe('Draft: Queued')
    expect(textOf(queued)).toContain('Started by Ann Owner')
    expect(textOf(queued)).toContain('Waiting for 1 min 10 s')
    expect(textOf(queued)).not.toContain('Running for')
    // nobody has to wait on the page
    expect(textOf(element(queued, 'data-agent-wait'))).toStartWith('It starts by itself')
    expect(queued).toContain('data-agent-cancel')
    expect(textOf(element(queued, 'data-agent-cancel'))).toBe('Cancel job')
    const running = view({ job: job({ status: 'running', startedAt: '2026-12-02T10:00:05.000Z', model: 'deepseek-chat' }) })
    expect(textOf(element(running, 'data-agent-status'))).toBe('Draft: Running')
    expect(textOf(running)).toContain('Running for 1 min 05 s')
    expect(textOf(element(running, 'data-agent-wait'))).toContain('You can leave this page')
    expect(textOf(running)).toContain('Model deepseek-chat')
    expect(running).not.toContain('data-agent-cancel')
    // no cost while it runs
    expect(running).not.toContain('data-agent-cost')
  })

  test('a model without a price: what the work cost is not known, and never "$0.00"; a job that ended before it did anything has no line', () => {
    const cost = (over: Partial<AgentJob>) => textOf(view({ job: job({ startedAt: '2026-12-02T10:00:05.000Z', finishedAt: '2026-12-02T10:00:47.000Z', costUsd: 0, ...over }) }))
    expect(cost({ status: 'succeeded' })).toContain('Cost Not known')
    expect(cost({ status: 'failed', errorCode: 'lost' })).not.toContain('Cost')
    expect(cost({ status: 'succeeded', costUsd: 0.0042 })).toContain('Cost $0.0042')
    for (const status of ['succeeded', 'failed', 'canceled'] as const) expect(cost({ status })).not.toContain('$0.00')
  })

  test('succeeded: the count in the status, the time it took, its cost; the run header with its two buttons (A1)', () => {
    const done = job({ status: 'succeeded', model: 'deepseek-chat', costUsd: 0.0123, suggestionCount: 3, startedAt: '2026-12-02T10:00:05.000Z', finishedAt: '2026-12-02T10:00:47.000Z' })
    const html = view({ job: done, runPending: 3 })
    expect(textOf(element(html, 'data-agent-status'))).toBe('Draft: Done, 3 suggestions')
    expect(html).not.toContain('data-agent-wait')
    expect(textOf(html)).toContain('Took 42 s')
    expect(textOf(html)).toContain('Cost $0.01')
    expect(textOf(element(html, 'data-agent-run-header'))).toBe('Agent run by Ann Owner, deepseek-chat')
    expect(textOf(html)).toContain('3 suggestions of this run are waiting for a decision.')
    expect(textOf(element(html, 'data-agent-run-accept'))).toBe('Accept all from this run')
    expect(textOf(element(html, 'data-agent-run-reject'))).toBe('Reject all from this run')
    expect(textOf(element(view({ job: { ...done, suggestionCount: 1 } }), 'data-agent-status'))).toBe('Draft: Done, 1 suggestion')
  })

  test('DOC-1.2: a finished spec\'s update of a feature names its kind; an unknown kind says Agent job', () => {
    const update = job({ kind: 'feature_update', target: null, source: 'automation', status: 'succeeded', model: 'deepseek-chat', suggestionCount: 2, finishedAt: '2026-12-02T10:00:47.000Z' })
    const html = view({ job: update, runPending: 2 })
    expect(textOf(element(html, 'data-agent-status'))).toBe('Feature update: Done, 2 suggestions')
    expect(textOf(element(html, 'data-agent-run-header'))).toBe('Agent run by Ann Owner, deepseek-chat')
    expect(textOf(element(view({ job: { ...update, status: 'queued' } }), 'data-agent-status'))).toBe('Feature update: Queued')
    expect(textOf(element(view({ job: { ...update, kind: 'check_against_code' } }), 'data-agent-status'))).toBe('Agent job: Done, 2 suggestions')
  })

  test('a Commenter sees the run but not its buttons; no pending suggestion, no run group', () => {
    const done = job({ status: 'succeeded', model: 'deepseek-chat', suggestionCount: 2, finishedAt: '2026-12-02T10:00:47.000Z' })
    const commenter = view({ job: done, runPending: 2, canDecide: false })
    expect(commenter).toContain('data-agent-run-header')
    expect(commenter).not.toContain('data-agent-run-accept')
    expect(view({ job: done, runPending: 0 })).not.toContain('data-agent-run=')
  })

  test('the confirmation of a run decision names the count, with the decision and Cancel', () => {
    const done = job({ status: 'succeeded', model: 'deepseek-chat', suggestionCount: 3, finishedAt: '2026-12-02T10:00:47.000Z' })
    const html = view({ job: done, runPending: 3, confirming: 'accept' })
    expect(textOf(element(html, 'id="spec-agent-run-confirm"'))).toBe('Accept these 3 suggestions?')
    expect(textOf(element(html, 'data-agent-run-confirm-yes'))).toBe('Accept')
    expect(textOf(element(html, 'data-agent-run-confirm-no'))).toBe('Cancel')
    const outcome = view({ job: done, outcome: [{ key: 'specs.suggestions.panel.acceptedCount', values: { count: 3 } }] })
    expect(textOf(element(outcome, 'data-agent-run-outcome'))).toBe('Accepted 3 suggestions.')
  })

  test('skipped changes and a run with nothing to change are said (A19)', () => {
    const html = view({ job: job({ status: 'succeeded', suggestionCount: 2, skippedCount: 1, finishedAt: '2026-12-02T10:00:47.000Z' }) })
    expect(textOf(html)).toContain('1 change was not suggested: its text changed while the agent worked, or it was outside the selection.')
    const none = view({ job: job({ status: 'succeeded', finishedAt: '2026-12-02T10:00:47.000Z' }) })
    expect(textOf(none)).toContain('The agent found nothing to change.')
    // it wrote something that could not be put into the text: that is not "nothing to change"
    const lost = textOf(view({ job: job({ status: 'succeeded', skippedCount: 2, finishedAt: '2026-12-02T10:00:47.000Z' }) }))
    expect([lost.includes('2 changes were not suggested'), lost.includes('The agent found nothing to change.')]).toEqual([true, false])
  })

  test("somebody else's run without suggestions is not said to have found nothing: its text may wait for the person who asked (TRC-9)", () => {
    const others = textOf(view({ asked: false, job: job({ status: 'succeeded', finishedAt: '2026-12-02T10:00:47.000Z' }) }))
    expect([others.includes('This run left no suggestions in the document.'), others.includes('nothing to change')]).toEqual([true, false])
  })

  test('the words of each error, with the cost when the runner reported one (A21)', () => {
    const failed = (errorCode: string, extra: Partial<AgentJob> = {}) => view({ job: job({ status: 'failed', errorCode, finishedAt: '2026-12-02T10:00:47.000Z', ...extra }) })
    expect(textOf(failed('no_document'))).toContain(en('specs.agent.errors.noDocument'))
    expect(textOf(failed('runner_unavailable'))).toContain(en('specs.agent.errors.runnerUnavailable'))
    expect(textOf(failed('cost_limit', { costUsd: 1.0213 }))).toContain(en('specs.agent.errors.costLimit'))
    expect(textOf(failed('cost_limit', { costUsd: 1.0213 }))).toContain('Cost $1.02')
    expect(element(failed('lost'), 'data-agent-error')).toContain('data-agent-error="lost"')
    expect(textOf(element(failed('turn_failed'), 'data-agent-status'))).toBe('Draft: Failed')
    const refused = view({ job: job({ status: 'refused', errorCode: 'feature_disabled', finishedAt: '2026-12-02T10:00:01.000Z' }) })
    expect(textOf(refused)).toContain('Draft: Not started')
    expect(textOf(refused)).toContain(en('specs.agent.errors.featureDisabled'))
    const canceled = view({ job: job({ kind: 'refine', status: 'canceled', errorCode: 'canceled', finishedAt: '2026-12-02T10:00:20.000Z' }) })
    expect(textOf(element(canceled, 'data-agent-status'))).toBe('Refine: Cancelled')
  })

  test('a refused request shows its sentence as an alert', () => {
    const html = view({ problem: { key: 'specs.agent.errors.jobRunningBy', values: { name: 'Ben Editor' } } })
    expect(element(html, 'role="alert"')).toBeTruthy()
    expect(textOf(html)).toContain('Ben Editor already started an agent job on this document.')
  })

  test('a refusal while the box is open stands beside its button, not above a box as tall as the window', () => {
    const html = view({ composing: { kind: 'refine', selection: null }, sources: <p>SOURCES</p>, problem: { key: 'specs.agent.errors.jobsDaily', values: {} } })
    const at = (text: string) => html.indexOf(text)
    expect(html.match(/data-agent-problem=/g)).toHaveLength(1)
    expect([at('SOURCES') < at('data-agent-problem='), at('data-agent-problem=') < at('data-agent-submit=')]).toEqual([true, true])
  })

  test('the instruction box: its label, the passage of Ask agent, the hint linked, Ask the agent and Cancel (A22)', () => {
    const refine = view({ composing: { selection: null } })
    expect(textOf(refine)).toContain('What should the agent change in this document?')
    expect(refine).toContain('for="spec-agent-instruction"')
    expect(refine).toContain('aria-describedby="spec-agent-instruction-hint"')
    expect(refine).not.toContain('data-agent-selection')
    expect(textOf(element(refine, 'data-agent-submit'))).toBe('Ask the agent')
    expect(element(refine, 'data-agent-submit')).toContain('type="submit"')
    // the empty-state text gives way to the box
    expect(refine).not.toContain('data-agent-empty')
    const ask = view({ composing: { selection: { exact: 'WHEN a session is idle for 15 minutes', prefix: '1. ' } } })
    expect(textOf(ask)).toContain('What should the agent change in this passage?')
    expect(textOf(element(ask, 'data-agent-selection'))).toBe('WHEN a session is idle for 15 minutes')
  })

  test('an instruction over 4,000 characters: the error is linked and the button is off (A8)', () => {
    const html = view({ composing: { selection: null }, instruction: 'x'.repeat(4001) })
    expect(html).toContain('aria-invalid="true"')
    expect(html).toContain('aria-describedby="spec-agent-instruction-hint spec-agent-instruction-error"')
    expect(textOf(element(html, 'data-agent-instruction-error'))).toBe('Use at most 4,000 characters (4,001 now).')
    expect(element(html, 'data-agent-submit')).toContain('disabled=""')
    expect(element(view({ composing: { selection: null }, instruction: 'x'.repeat(4000) }), 'data-agent-submit')).not.toContain('disabled=""')
  })

  test('the buttons come in reading order: the box, the job, Cancel, then the run (A22)', () => {
    const html = view({
      composing: { selection: null },
      job: job({ status: 'running', startedAt: '2026-12-02T10:00:05.000Z' }),
      canCancel: true,
    })
    const order = ['data-agent-submit', 'data-agent-instruction-cancel', 'data-agent-status', 'data-agent-cancel'].map((a) => html.indexOf(a))
    expect(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1]!))).toBe(true)
  })

  test("text from the job (a person's name, a model) is text, never markup (C17)", () => {
    const html = view({ job: job({ status: 'succeeded', requestedByName: '<img src=x onerror=alert(1)>', model: '<b>m</b>', finishedAt: '2026-12-02T10:00:47.000Z' }), runPending: 1 })
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>m</b>')
    expect(html).toContain('&lt;img')
  })

  test("GRN-6.2: Draft's box has its own words, the instruction first, then the sources, then the buttons; Refine keeps its words", () => {
    const draft = view({ composing: { kind: 'draft', selection: null }, sources: <fieldset data-agent-sources="">picker</fieldset> })
    expect(element(draft, 'data-agent-instruction=')).toContain('data-agent-instruction="draft"')
    expect(textOf(draft)).toContain('What should the draft cover?')
    expect(textOf(draft)).toContain(en('specs.agent.instruction.hintDraft'))
    expect(textOf(element(draft, 'data-agent-submit'))).toBe('Draft')
    // the instruction (which takes the focus) comes first, then the picker, then the buttons: Tab goes down the box
    const order = ['id="spec-agent-instruction-label"', 'data-agent-sources', 'data-agent-submit'].map((a) => draft.indexOf(a))
    expect(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1]!))).toBe(true)
    const refine = view({ composing: { kind: 'refine', selection: null } })
    expect(textOf(element(refine, 'data-agent-submit'))).toBe('Ask the agent')
    expect(textOf(refine)).toContain('What should the agent change in this document?')
    expect(refine).not.toContain('data-agent-sources')
  })

  test('GRN-6.2 AC4: a job that guessed shows both counts, says where its guesses are and opens the Comments tab', () => {
    const done = job({ status: 'succeeded', model: 'deepseek-chat', suggestionCount: 3, guessCount: 2, finishedAt: '2026-12-02T10:00:47.000Z' })
    const html = view({ job: done, onOpenComments: noop })
    expect(textOf(element(html, 'data-agent-status'))).toBe('Draft: Done, 3 suggestions, 2 guesses')
    expect(element(html, 'data-agent-guesses=')).toContain('data-agent-guesses="2"')
    expect(textOf(html)).toContain('The agent had to guess in 2 places. A comment on each passage says what it assumed: confirm or correct them.')
    expect(textOf(element(html, 'data-agent-open-comments'))).toBe('Open comments')
    const one = view({ job: { ...done, kind: 'refine', suggestionCount: 1, guessCount: 1 }, onOpenComments: noop })
    expect(textOf(element(one, 'data-agent-status'))).toBe('Refine: Done, 1 suggestion, 1 guess')
    expect(textOf(one)).toContain('The agent had to guess once.')
    // no guess: the line of before, and no sentence on comments
    const none = view({ job: { ...done, guessCount: 0 }, onOpenComments: noop })
    expect(textOf(element(none, 'data-agent-status'))).toBe('Draft: Done, 3 suggestions')
    expect(none).not.toContain('data-agent-guesses')
    // a job not final yet says nothing of guesses
    expect(view({ job: { ...done, status: 'running', guessCount: 2 } })).not.toContain('data-agent-guesses')
  })

  test('DPH-4: a draft in full depth says how many questions stand at their requirements, and what its text does not have', () => {
    const left = (questions: number, missing: string[]) => ({ kind: 'draft_depth' as const, questions, missing })
    const done = job({ status: 'succeeded', suggestionCount: 3, finishedAt: '2026-12-02T10:00:47.000Z', result: left(4, ['Pay by invoice', 'Give money back']) })
    const html = view({ job: done, onOpenComments: noop })
    expect(textOf(html)).toContain('4 questions are open that no source answers. Each stands as a comment at its requirement: answer them there.')
    expect(textOf(element(html, 'data-agent-open-questions'))).toBe('Open comments')
    expect(element(html, 'data-agent-missing=')).toContain('data-agent-missing="2"')
    expect(textOf(html)).toContain('The agent planned 2 more requirements and did not write them. Ask it to go on with them:')
    expect(textOf(html)).toContain('Pay by invoice')
    expect(textOf(html)).toContain('Give money back')
    // one of each
    const one = view({ job: { ...done, result: left(1, ['Pay by invoice']) } })
    expect(textOf(one)).toContain('One question is open that no source answers.')
    expect(textOf(one)).toContain('The agent planned one more requirement and did not write it.')
    expect(one).not.toContain('data-agent-open-questions')
    // nothing left, a report that was cleared, and a job that still runs
    for (const result of [left(0, []), null, { kind: 'draft_depth', counts: {}, cleared: true as const }]) {
      const none = view({ job: { ...done, result } as typeof done, onOpenComments: noop })
      expect(none).not.toContain('data-agent-questions')
      expect(none).not.toContain('data-agent-missing')
    }
    expect(view({ job: { ...done, status: 'running' } })).not.toContain('data-agent-questions')
  })
})

describe('when the work on the document stands over the chats (PGE-3)', () => {
  const at = (o: Partial<Parameters<typeof workOf>[0]> = {}) => workOf({ job: null, composing: null, problem: null, ...o })

  test('while somebody writes what the agent shall do, while it works, and while its text waits for an answer', () => {
    expect(at({ composing: { kind: 'draft' } as never })).toBe('composing')
    for (const status of ['queued', 'running'] as const) expect(at({ job: job({ status }) }), status).toBe(job().id)
    expect(at({ job: job({ status: 'succeeded', textWaits: true }) })).toBe(job().id)
  })

  test('not for a job that is over, nor before the first answer; what went wrong is shown', () => {
    for (const status of ['succeeded', 'failed', 'canceled', 'refused'] as const) expect(at({ job: job({ status }) }), status).toBeNull()
    expect([at(), at({ job: undefined })]).toEqual([null, null])
    expect(at({ problem: { key: 'specs.agent.errors.turnFailed' } as never })).toBe('problem')
  })

  test('QAL-1: what ended and left nothing on the page is of interest only until the page goes on without it', () => {
    for (const status of ['failed', 'canceled', 'refused'] as const) expect(isWithoutResult(job({ status })), status).toBe(true)
    for (const status of ['queued', 'dispatched', 'running', 'succeeded'] as const) expect(isWithoutResult(job({ status })), status).toBe(false)
    // its text waits to be added to the page: still something to answer
    expect(isWithoutResult(job({ status: 'failed', textWaits: true }))).toBe(false)
    expect([isWithoutResult(null), isWithoutResult(undefined)]).toEqual([false, false])
  })

  test('the text that arrives while the page opens is no change of it: what a link leads to stays open', () => {
    const change = (textContent: string, docChanged = true) => changesTheText({ docChanged, before: { textContent } })
    expect([change(''), change(' '), change('Buyers keep their basket.', false)]).toEqual([false, false, false])
    expect(change('Buyers keep their basket.')).toBe(true)
  })
})
