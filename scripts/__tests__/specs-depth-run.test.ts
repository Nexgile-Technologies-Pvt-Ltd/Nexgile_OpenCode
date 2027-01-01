/** MSR-2: the parts of a run, their order, `--from`, the budget and the export, on a platform that lives in memory. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES } from '@nexgile/platform-client'
import { countByRules } from '../specs-depth/count.ts'
import { answerCard, NO_ANSWER } from '../specs-depth/run/answers.ts'
import { writeExport } from '../specs-depth/run/export.ts'
import { WORDS } from '../specs-depth/run/parts.ts'
import { exitCodeOf, runDepth, sayResult, type Host, type RunOptions, type RunResult } from '../specs-depth/run/run.ts'
import { CannotRun, lockRuns, parseFrom, runsOf, STEPS, type RunState } from '../specs-depth/run/state.ts'
import { patient, wordsOf } from '../specs-depth/run/world.ts'
import { readExport, RUN_PARTS, type RunExport, type RunPart } from '../specs-depth/shape.ts'
import { choice, MadeUpPlatform, refused, type Answer } from './fixtures/depth-run/platform.ts'

let dir: string
let it: MadeUpPlatform
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'specs-depth-run-'))
  it = new MadeUpPlatform()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const run = (parts: readonly RunPart[], more: Partial<RunOptions> = {}, host: Partial<Host> = {}): Promise<RunResult> => runDepth({ parts, budgetUsd: 5, ...more }, it.host(dir, host))
const exportOf = (result: RunResult, part: RunPart): RunExport => readExport(result.exports[part]!)
const count = (id: string): number => it.calls.filter((c) => c === id).length

const REQUIREMENTS = '## Requirements\n\n### Requirement 1: Match\n\n#### Acceptance Criteria\n\n1. WHEN an invoice names an order THEN THE system SHALL show both.'
const KIND = choice('kind', 'Is this a new product, or an existing product with code?', ['An existing product with code', 'A new product'])
const PEOPLE = choice('people', 'Who uses it most?', ['Accountants', 'Approvers'], 1)
const FIRST = choice('first', 'Which features should I write first?', ['One feature first: Inbox', "All of the first release's features"])
const DESIGN = choice('design', 'When the requirements are accepted and approved, shall I go on to the design?', ['Go on to the design', 'Not yet'])
const GET_STARTED: Answer[] = [
  { questions: [KIND], step: 'knowledge', usd: 0.1 },
  { questions: [PEOPLE, choice('goal', 'What counts as success?', ['Fewer days', 'Fewer errors'])], step: 'product', usd: 0.1 },
  { questions: [FIRST], pages: [{ title: 'Product', kind: 'product', markdown: 'It approves invoices.' }], step: 'features', usd: 0.2 },
  { questions: [DESIGN], pages: [{ title: 'Matching', kind: 'feature', markdown: '## Overview\n\nIt compares.' }, { title: 'Matching', kind: 'requirements', spec: 'spec-1', markdown: REQUIREMENTS }], step: 'design', usd: 0.4 },
]
const PAGE: Answer = { pages: [{ title: 'Matching', kind: 'feature', markdown: REQUIREMENTS }], usd: 0.2 }

describe('answers to a card', () => {
  test('questions about the work come from the fixed list, everything else takes the recommended option', () => {
    const { answers, said } = answerCard([KIND, PEOPLE, FIRST, DESIGN])
    expect(answers).toEqual([{ questionId: 'kind', optionId: 'kind-2' }, { questionId: 'people', optionId: 'people-2' }, { questionId: 'first', optionId: 'first-2' }, { questionId: 'design', optionId: 'design-2' }] as never)
    expect(said.map((s) => s.isWork)).toEqual([true, false, true, true])
  })

  test('a question without options, or without a recommendation, is answered in words that add nothing', () => {
    const open = { id: 'q', kind: 'text', text: 'Which areas does the product have?' } as never
    const none = { ...choice('n', 'Euro or dollar?', ['Euro', 'Dollar']), recommended: undefined }
    expect(answerCard([open, none as never]).answers).toEqual([{ questionId: 'q', text: NO_ANSWER }, { questionId: 'n', text: NO_ANSWER }] as never)
    // no box for other words: a person takes one of them
    expect(answerCard([{ ...none, other: false } as never]).answers).toEqual([{ questionId: 'n', optionId: 'n-1' }] as never)
  })

  test('the option of the fixed list is not there: its words go into the box', () => {
    expect(answerCard([choice('first', 'Which features should I write first?', ['Inbox', 'Matching'])]).answers).toEqual([{ questionId: 'first', text: "All of the first release's features" }] as never)
  })
})

describe('--from', () => {
  test.each([
    ['existing:write', RUN_PARTS, { part: 'existing', step: 'write' }],
    ['write', ['existing'], { part: 'existing', step: 'write' }],
    ['change', RUN_PARTS, { part: 'change', step: 'load' }],
  ] as const)('%s', (text, parts, expected) => expect(parseFrom(text, parts)).toEqual(expected))

  test.each([
    ['write', RUN_PARTS, 'names no step'],
    ['existing:write', ['new'], 'does not run'],
    ['existing:ask', RUN_PARTS, 'has no step "ask": it has load, plan, write, take-over, export'],
    ['existing:write:now', RUN_PARTS, 'names no step'],
  ] as const)('%s is refused', (text, parts, words) => expect(() => parseFrom(text, parts)).toThrow(words))

  test('without a run that came so far it says so', async () => {
    await expect(run(['existing'], { from: { part: 'existing', step: 'write' } })).rejects.toThrow('no run on this machine came as far as existing:write')
    await expect(run(['change'])).rejects.toThrow('run `bun run specs:depth new` first')
  })
})

describe('page', () => {
  test('one request, its page created and accepted, everything exported', async () => {
    it.answers.push(PAGE)
    const result = await run(['page'])
    expect(it.said.map((s) => s.body)).toEqual([{ text: WORDS.page }])
    const value = exportOf(result, 'page')
    expect(value.pages.map((p) => [p.name, p.markdown])).toEqual([['Matching', REQUIREMENTS]])
    expect(value.requests).toMatchObject([{ what: WORDS.page, ended: 'written', why: null, usd: 0.2, seconds: 30, steps: [{ name: 'Read brief.md' }] }])
    expect([exitCodeOf(result, ['page']), result.goOnFrom]).toEqual([0, null])
  })

  test('only answered in the chat: it asks once more, and then says that no page was written', async () => {
    it.answers.push({}, PAGE)
    expect(exportOf(await run(['page']), 'page').requests.map((r) => [r.what, r.ended])).toEqual([[WORDS.page, 'answered'], [WORDS.written, 'written']])
    it.answers.push({}, {})
    const result = await run(['page'])
    expect(result.run.parts.page).toMatchObject({ state: 'failed', why: 'No page was written, also after a second request' })
    expect(exitCodeOf(result, ['page'])).toBe(1)
  })

  test('a card before the page is answered, and what was asked is an open question of the export', async () => {
    it.answers.push({ questions: [PEOPLE] }, PAGE)
    const value = exportOf(await run(['page']), 'page')
    expect(value.questions.map((q) => q.text)).toEqual(['Who uses it most? (told: Approvers)'])
    expect(value.material.map((m) => m.name)).toEqual(['brief.md', 'what the person answered'])
    expect(value.material[0]!.text).toBe(it.files[0]!.text)
  })

  test.each([
    ['timeout', null, 'stopped', 'timeout'],
    ['cost_limit', null, 'stopped', 'cost_limit'],
    ['turn_failed', 'billing_error', 'failed', 'billing_error'],
    ['turn_failed', 'rate_limited', 'failed', 'rate_limited'],
    ['turn_failed', 'service_error', 'failed', 'service_error'],
    ['model_away', 'service_error', 'failed', 'service_error'],
    ['model_away', null, 'failed', 'model_away'],
    ['turn_failed', null, 'failed', 'turn_failed'],
  ] as const)('%s with %s of the provider ends it after three times, and the export says which one it was', async (errorCode, provider, state, code) => {
    it.connectionError = provider
    it.answers.push(...Array.from({ length: 3 }, () => ({ status: 'failed' as const, errorCode })))
    const result = await run(['page'])
    expect(result.run.parts.page!.state).toBe(state)
    const { requests } = exportOf(result, 'page')
    expect(requests.map((r) => [r.ended, r.code])).toEqual(Array.from({ length: 3 }, () => [state, code]))
    expect(requests[0]!.why).toBe(result.run.parts.page!.why)
    expect(result.run.parts.page!.why!.length).toBeGreaterThan(20)
    expect(sayResult(result, ['page'])).toContain('--from=page:ask')
  })

  test('what the provider said a quarter of an hour before is not the reason of this answer', async () => {
    it.connectionError = 'billing_error'
    it.connectionErrorAt = it.now - 15 * 60_000
    it.answers.push({ status: 'failed', errorCode: 'turn_failed' }, PAGE)
    expect(exportOf(await run(['page']), 'page').requests.map((r) => r.code)).toEqual(['turn_failed', null])
  })

  const work = (endedWhy: string) => ({ part: 4, startedAt: '2026-12-30T12:00:00Z', until: '2026-12-30T13:00:00Z', costUsd: 1, maxCostUsd: 10, endedWhy, pages: [] }) as never

  test('an answer that broke off: Go on in the same conversation, with what its list says is left', async () => {
    it.answers.push({ status: 'failed', errorCode: 'timeout', todo: { lines: [{ words: 'The normal way', state: 'done' }, { words: 'What goes wrong', state: 'open' }] } as never }, PAGE)
    const result = await run(['page'])
    expect(it.said[1]!.body).toEqual({ text: 'Go on from where you stopped.\n\nStill to do:\n- What goes wrong', task: 'go_on' })
    expect(new Set(it.said.map((s) => s.chatId)).size).toBe(1)
    expect(exportOf(result, 'page').requests.map((r) => [r.ended, r.code])).toEqual([['stopped', 'timeout'], ['written', null]])
  })

  test('a long answer that ended before all was written is told, and goes on until nothing is left', async () => {
    it.answers.push({ ...PAGE, work: work('time') }, { work: work('done') })
    const result = await run(['page'])
    const { requests } = exportOf(result, 'page')
    expect(requests.map((r) => [r.ended, r.code])).toEqual([['written', 'time'], ['answered', null]])
    expect(requests[0]!.why).toBe('It ended before all was written: time')
    expect(it.said[1]!.body).toMatchObject({ task: 'go_on' })
    expect(result.run.parts.page!.state).toBe('finished')
  })

  test('one that is stuck is asked to go on three times and no more', async () => {
    it.answers.push({ ...PAGE, work: work('stuck') }, ...Array.from({ length: 9 }, () => ({ work: work('stuck') })))
    expect((await run(['page'])).run.parts.page!.state).toBe('finished')
    expect(it.said).toHaveLength(4)
  })

  test('the limit in dollars ends the answer that is being written, and what is there is exported', async () => {
    it.page({ title: 'From before', markdown: 'Text.' })
    it.answers.push({ ...PAGE, usd: 0.6, looks: 5 })
    const result = await run(['page'], { budgetUsd: 0.5 })
    expect(count('specs.agentChats.cancel')).toBe(1)
    expect(result.run.parts.page).toMatchObject({ state: 'stopped', why: 'The budget of $0.50 is used up', next: 'ask' })
    expect(exportOf(result, 'page')).toMatchObject({ pages: [{ name: 'From before' }], requests: [{ ended: 'stopped', code: 'canceled' }] })
    expect(exitCodeOf(result, ['page'])).toBe(3)
    expect(sayResult(result, ['page'])).toContain('bun run specs:depth page --from=page:ask --budget=1')
    // the same limit again would end it at once
    await expect(run(['page'], { budgetUsd: 0.5, from: { part: 'page', step: 'ask' } })).rejects.toThrow('go on with a larger --budget')
  })

  test('a limit that has no room for one more request names a larger one, also with money left', async () => {
    it.nextUsd = 0.45
    it.answers.push({ ...PAGE, usd: 0.1, looks: 5 })
    const result = await run(['page'], { budgetUsd: 0.5 })
    expect(result).toMatchObject({ usd: 0.1, isSpent: true })
    expect(sayResult(result, ['page'])).toContain('--from=page:ask --budget=1')
  })

  test('a request that the limit refused is no bill of the provider: it says so, and asks nobody to look at the account', async () => {
    it.connectionError = 'billing_error'
    it.nextUsd = 0.45
    it.answers.push({ status: 'failed', errorCode: 'turn_failed', usd: 0.1 })
    const { requests } = exportOf(await run(['page'], { budgetUsd: 0.5 }), 'page')
    expect(requests).toMatchObject([{ ended: 'stopped', code: 'run_budget' }])
    expect(requests[0]!.why).toEndWith('The budget of $0.50 is used up')
    expect(requests[0]!.why).not.toContain('billing')
  })

  test('Ctrl+C ends the answer, exports, and the same conversation goes on afterwards', async () => {
    it.answers.push({ ...PAGE, looks: 3 })
    let looked = 0
    const stopped = await run(['page'], {}, { isInterrupted: () => ++looked > 3 })
    expect(stopped.run.parts.page).toMatchObject({ state: 'stopped', why: 'Stopped by hand' })
    it.answers.push(PAGE)
    const result = await run(['page'], { from: { part: 'page', step: 'ask' } })
    expect(result.run.id).toBe(stopped.run.id)
    expect(new Set(it.said.map((s) => s.chatId)).size).toBe(1)
    expect(result.run.parts.page).toMatchObject({ state: 'finished', next: null, pages: 1 })
  })
})

describe('new', () => {
  test('Get started from the brief to the requirements, without a word of its own about the product', async () => {
    it.answers.push(...GET_STARTED)
    const result = await run(['new'])
    expect(it.said.map((s) => s.body)).toMatchObject([
      { text: 'Get started', skillId: 'skill-1' },
      { answers: { answers: [{ optionId: 'kind-2' }] } },
      { answers: { answers: [{ optionId: 'people-2' }, { optionId: 'goal-1' }] } },
      { answers: { answers: [{ optionId: 'first-2' }] } },
    ])
    const value = exportOf(result, 'new')
    expect(value.pages.map((p) => `${p.kind}: ${p.name}`)).toEqual(['product: Product', 'feature: Matching', 'requirements: Matching'])
    // a question about the work is no open question about the product
    expect(value.questions.map((q) => q.text)).toEqual(['Who uses it most? (told: Approvers)', 'What counts as success? (told: Fewer days)'])
    expect(value).toMatchObject({ product: 'invoice', part: 'new', model: 'deepseek-flash', commit: 'abc1234', usd: 0.8 })
    expect(value.material.map((m) => m.name)).not.toContain('meeting-10-december.vtt')
  })

  test('requirements that stand in the pages of the features end it too, and a feature without one does not (DPH-7)', async () => {
    const feature = (title: string, markdown: string): Answer['pages'] => [{ title, kind: 'feature', markdown }]
    it.answers.push(...GET_STARTED.slice(0, 3), { questions: [DESIGN], pages: feature('Approving', '## Overview\n\nIt approves.'), step: 'design' }, { pages: feature('Matching', REQUIREMENTS), step: 'design' })
    const result = await run(['new'])
    expect(result.run.parts.new!.state).toBe('finished')
    expect(it.said).toHaveLength(5)
    expect(exportOf(result, 'new').pages.map((p) => `${p.kind}: ${p.name}`)).toEqual(['product: Product', 'feature: Approving', 'feature: Matching'])
  })

  test('all features in one go: the tree is made and approved once, without what only the agent thought of, and every page is taken over (WHL-7)', async () => {
    const whole = choice('first', 'Which features should I write first?', ['All features in one go', 'One feature first: Matching'])
    it.answers.push(...GET_STARTED.slice(0, 2), { ...GET_STARTED[2]!, questions: [whole] }, { step: 'requirements', usd: 0.1 })
    it.tree = ['Matching', 'Reminders']
    it.ofNew = { ideas: ['Reminders'], questions: [{ id: 'q1', text: 'Are invoices paid here?', options: [{ label: 'Yes' }, { label: 'No' }], recommended: 1 }], needs: ['How long invoices are kept'] }
    it.areas = [{ name: 'The product itself', pages: [{ title: 'Limits', markdown: 'At most 500.' }], usd: 0.2 }, { name: 'Matching', pages: [{ title: 'Matching', markdown: REQUIREMENTS }], usd: 0.3 }]
    const result = await run(['new'])
    expect(result.run.parts.new).toMatchObject({ state: 'finished', inOneGo: true })
    expect([it.leftOut, it.approved.length, count('specs.recovery.create')]).toEqual([['Reminders'], 1, 1])
    const value = exportOf(result, 'new')
    expect(value.pages.map((p) => p.name)).toEqual(['Product', 'Limits', 'Matching'])
    expect(value.questions.map((q) => q.text).slice(-2)).toEqual(['Are invoices paid here? (told: No)', 'How long invoices are kept'])
    expect(value.requests.map((r) => [r.what, r.ended]).slice(-2)).toEqual([['Write the pages of The product itself', 'written'], ['Write the pages of Matching', 'written']])
    expect(it.said.at(-1)!.body).toMatchObject({ answers: { answers: [{ optionId: 'first-1' }] } })
  })

  test('killed while the pages are written: the same run goes on, and nobody is asked again (WHL-7)', async () => {
    it.answers.push(...GET_STARTED.slice(0, 2), { ...GET_STARTED[2]!, questions: [choice('first', 'Which features should I write first?', ['All features in one go', 'One feature first: Matching'])] }, { step: 'requirements' })
    it.tree = ['Matching']
    it.ofNew = { ideas: [], questions: [], needs: [] }
    it.areas = [{ name: 'The product itself', pages: [{ title: 'Limits', markdown: 'At most 500.' }] }, { name: 'Matching', pages: [{ title: 'Matching', markdown: REQUIREMENTS }] }]
    it.before = (id) => {
      if (id === 'specs.recovery.areas') throw new Error('the program was killed')
    }
    expect((await run(['new'])).run.parts.new).toMatchObject({ state: 'failed', next: 'write' })
    it.before = () => {}
    const result = await run(['new'], { from: { part: 'new', step: 'write' } })
    expect(result.run.parts.new!.state).toBe('finished')
    expect([it.said.length, count('specs.recovery.create'), it.approved.length]).toEqual([4, 1, 1])
  })

  test('killed after an answer: its cards are pressed and its question is answered when it goes on', async () => {
    it.answers.push(...GET_STARTED.slice(0, 3))
    let sent = 0
    it.before = (id) => {
      if (id === 'specs.agentChats.send' && ++sent === 4) throw new Error('the program was killed')
    }
    const killed = await run(['new'])
    expect(killed.run.parts.new).toMatchObject({ state: 'failed', next: 'write' })
    it.before = () => {}
    it.answers.push(GET_STARTED[3]!)
    const result = await run(['new'], { from: { part: 'new', step: 'write' } })
    expect(result.run.parts.new!.state).toBe('finished')
    expect(it.said).toHaveLength(4)
    expect(it.pages.filter((p) => p.title === 'Product')).toHaveLength(1)
  })

  test('an answer without a card goes on with "continue Get started" in a new conversation', async () => {
    it.answers.push(GET_STARTED[0]!, { pages: [{ title: 'Product', kind: 'product', markdown: 'Text.' }], step: 'features' }, ...GET_STARTED.slice(2))
    await run(['new'])
    expect(it.said.map((s) => s.body.text).filter(Boolean)).toEqual(['Get started', 'continue Get started'])
    expect(new Set(it.said.map((s) => s.chatId)).size).toBe(2)
  })

  test('the same card for the third time ends it', async () => {
    it.answers.push(...Array.from({ length: 3 }, () => ({ questions: [PEOPLE], step: 'product' })))
    expect((await run(['new'])).run.parts.new).toMatchObject({ state: 'failed', why: 'The agent asked the same for the third time: "Who uses it most?"' })
  })

  test('twenty questions on cards are answered one card after another', async () => {
    it.answers.push(...Array.from({ length: 5 }, (_, c) => ({ questions: Array.from({ length: 4 }, (_, i) => choice(`q${i}`, `Question ${c * 4 + i + 1}?`, ['Yes', 'No'])), step: 'product' })), ...GET_STARTED.slice(2))
    expect(exportOf(await run(['new']), 'new').questions).toHaveLength(20)
  })

  test('nothing is written and nothing is asked: it ends after three times', async () => {
    it.answers.push(...Array.from({ length: 3 }, () => ({ step: 'knowledge' })))
    expect((await run(['new'])).run.parts.new!.why).toBe('No requirements were written: Get started stands at the step "knowledge" after 3 answers')
  })

  test('a page whose name is in use is named, and the others are created', async () => {
    it.answers.push(...GET_STARTED.slice(0, 3), { ...GET_STARTED[3]!, pages: [{ title: 'Product', kind: 'feature', markdown: 'Text.', refuse: 'name_taken' }, ...GET_STARTED[3]!.pages!] })
    const value = exportOf(await run(['new']), 'new')
    expect(value.errors).toEqual([{ at: 'Product', code: 'name_taken', what: expect.any(String) }])
    expect(value.pages).toHaveLength(3)
  })
})

describe('existing', () => {
  const AREAS = [
    { name: 'Orders', pages: [{ title: 'Order', markdown: REQUIREMENTS }, { title: 'Cart', markdown: 'Text.', sameAs: 'Basket' }], usd: 0.3 },
    { name: 'Paying', error: 'timeout', usd: 0.1 },
    { name: 'Gifts', pages: [{ title: 'Gift card', markdown: 'Text.' }], usd: 0.2 },
  ]

  test('plans, starts, takes over every area, and tells how each of them ended', async () => {
    it.areas = AREAS
    const value = exportOf(await run(['existing']), 'existing')
    expect(value.requests.map((r) => [r.what, r.ended, r.code, r.usd, r.seconds])).toEqual([
      ['Write the pages of Orders', 'written', null, 0.3, 180],
      ['Write the pages of Paying', 'stopped', 'timeout', 0.1, 180],
      ['Write the pages of Gifts', 'written', null, 0.2, 180],
    ])
    expect(value.pages.map((p) => p.name)).toEqual(['Order', 'Gift card'])
    expect(value.errors).toMatchObject([{ at: 'Cart', code: 'same_as' }])
    expect(value.comments).toMatchObject([{ kind: 'missing', by: 'agent', words: 'paid out in cash' }])
    expect(value.material.map((m) => m.name)).toEqual(expect.arrayContaining(['brief.md', 'SHP-40', 'compose.yaml', 'history of the repository']))
  })

  test('as every customer has it: without the switch nothing says what stands only on paper, and the export names no switch', async () => {
    it.areas = AREAS.slice(0, 1)
    const value = exportOf(await run(['existing'], { switches: [] }), 'existing')
    expect([it.switches, value.switches, value.comments]).toEqual([[], [], []])
    const on = await run(['existing'])
    expect([it.switches, exportOf(on, 'existing').switches]).toEqual([['specs.full_depth'], ['specs.full_depth']])
  })

  test('the overview is there since the map was drawn: suggestions in it are written, no new page and no suggestion is nothing', async () => {
    const ended = async (suggested: number) => {
      it.areas = AREAS.slice(0, 1)
      it.firstArea = [{ state: 'done', tries: 1, lastError: null, documents: 0, page: { kind: 'overview', name: 'system-overview', documentId: null, suggested } }]
      const said: string[] = []
      const { run: value } = await run(['existing'], {}, { say: (line) => void said.push(line) })
      return [value.parts.existing!.requests[0]!.ended, said.find((line) => line.includes('Write the pages of Orders'))]
    }
    expect(await ended(8)).toEqual(['written', expect.stringContaining('written, 0 pages and 8 suggestions, ')])
    expect(await ended(0)).toEqual(['nothing', expect.stringContaining('nothing, 0 pages, ')])
  })

  test('an area that is tried again: each try with its own time, without the wait between them', async () => {
    it.areas = AREAS.slice(0, 1)
    const first = { startedAt: null, finishedAt: null }
    const waits = { ...first, state: 'waiting', tries: 1, lastError: 'turn_failed' }
    it.firstArea = [{ ...first, state: 'running', tries: 0 }, waits, waits, waits, ...Array.from({ length: 2 }, () => ({ ...first, state: 'running', tries: 1, lastError: 'turn_failed' })), { ...first, state: 'done', tries: 2, lastError: null }]
    const { requests } = exportOf(await run(['existing']), 'existing')
    expect(requests.map((r) => [r.what, r.ended])).toEqual([['Write the pages of Orders', 'failed'], ['Write the pages of Orders', 'written']])
    // looked at every five seconds: at work in one look, and in two
    expect(requests.map((r) => r.seconds)).toEqual([5, 10])
  })

  test('while it works it tells every two minutes what the model cost until now, not what the finished areas did', async () => {
    it.areas = [{ ...AREAS[0]!, usd: 0.1 }]
    it.firstArea = Array.from({ length: 60 }, () => ({ startedAt: null, finishedAt: null, state: 'running', tries: 0 }))
    const host = it.host(dir)
    await runDepth({ parts: ['existing'], budgetUsd: 5 }, {
      ...host,
      sleep: async (ms) => {
        await host.sleep(ms)
        it.usd += 0.01
      },
    })
    const told = host.said.filter((l) => l.includes('their rules are read beside the code')).map((l) => Number(l.split('$')[1]))
    expect(told.length).toBeGreaterThanOrEqual(2)
    expect(told[1]! - told[0]!).toBeCloseTo(0.25, 1)
  })

  test('the run pauses at a limit of the day: stopped, with the sentence of its page', async () => {
    it.areas = AREAS.slice(0, 1)
    it.pause = 'daily_limit'
    const result = await run(['existing'])
    expect(result.run.parts.existing).toMatchObject({ state: 'stopped', why: wordsOf('specs.recovery.pause.dailyLimit') })
    // what the area had proposed waits for `take-over`
    expect(result.goOnFrom).toEqual({ part: 'existing', step: 'write' })
  })

  test('a run with a tree reads the product first, and its tree is approved as it stands', async () => {
    it.areas = AREAS
    it.tree = ['Orders', 'Returns']
    it.reads = 3
    const result = await run(['existing'])
    expect(result.run.parts.existing).toMatchObject({ state: 'finished', pages: 2 })
    expect([count('specs.recovery.tree.approve'), count('specs.recovery.start')]).toEqual([1, 0])
    expect(it.approved).toEqual([3])
  })

  test('the money ends while it reads: with more it goes on reading, and then its tree is approved', async () => {
    it.areas = AREAS
    it.tree = ['Orders']
    it.pausesWhileReading = true
    const first = await run(['existing'], { budgetUsd: 0.35 })
    expect(first.run.parts.existing).toMatchObject({ state: 'stopped', next: 'plan', why: wordsOf('specs.recovery.pause.budget') })
    it.reads = 1
    const second = await run(['existing'], { budgetUsd: 5, from: { part: 'existing', step: 'plan' } })
    expect(second.run.parts.existing).toMatchObject({ state: 'finished', pages: 2 })
    expect([count('specs.recovery.create'), count('specs.recovery.continue'), count('specs.recovery.tree.approve')]).toEqual([1, 1, 1])
  })

  test('a tree without a feature: there is nothing to write', async () => {
    it.tree = []
    expect((await run(['existing'])).run.parts.existing).toMatchObject({ state: 'failed', why: 'The tree has no feature: there is no code to write about' })
  })

  test('several areas fail one after another: failed, with what the provider said', async () => {
    it.areas = [{ name: 'Orders', error: 'turn_failed' }]
    it.pause = 'failures'
    it.connectionError = 'billing_error'
    const result = await run(['existing'])
    expect(result.run.parts.existing!.state).toBe('failed')
    expect(result.run.parts.existing!.why).toContain(wordsOf('specs.recovery.pause.failures'))
    expect(exportOf(result, 'existing').requests).toMatchObject([{ ended: 'failed', code: 'billing_error' }])
  })

  test('an area that the limit refused was stopped by it, and did not fail', async () => {
    it.areas = [{ name: 'Orders', error: 'turn_failed', usd: 0.1 }, AREAS[2]!]
    it.connectionError = 'billing_error'
    it.nextUsd = 0.45
    const result = await run(['existing'], { budgetUsd: 0.5 })
    expect(result.run.parts.existing!.state).toBe('stopped')
    expect(exportOf(result, 'existing').requests[0]).toMatchObject({ ended: 'stopped', code: 'run_budget' })
  })

  test('the limit in dollars pauses the long run, and a larger one goes on with it', async () => {
    it.areas = AREAS
    const first = await run(['existing'], { budgetUsd: 0.35 })
    expect(count('specs.recovery.pause')).toBe(1)
    expect(first.run.parts.existing).toMatchObject({ state: 'stopped', next: 'write' })
    const second = await run(['existing'], { budgetUsd: 5, from: { part: 'existing', step: 'write' } })
    expect([count('specs.recovery.create'), count('specs.recovery.setBudget'), count('specs.recovery.continue')]).toEqual([1, 1, 1])
    expect(second.run.parts.existing).toMatchObject({ state: 'finished', pages: 2 })
  })
})

describe('change', () => {
  test('goes on in the product of `new`: reads the meeting, suggests what was decided, accepts it', async () => {
    it.answers.push(...GET_STARTED)
    it.meeting = { stops: 1, points: [{ id: 'm1', text: 'Up to 5,000 euros one approver is enough.', ticked: true, page: 'Matching' }, { id: 'm2', text: 'Perhaps in dollars.', ticked: false, page: 'Matching' }] }
    const result = await run(['new', 'change'])
    const value = exportOf(result, 'change')
    // what was asked and answered in `new` holds on these pages
    const asked = exportOf(result, 'new').questions
    expect(asked.length).toBeGreaterThan(0)
    expect(value.questions).toEqual(expect.arrayContaining(asked))
    expect(value.material.map((m) => m.name)).toContain('what the person answered')
    expect(value.requests.map((r) => r.ended)).toEqual(['failed', 'written'])
    expect(value.pages.find((p) => p.markdown.includes('5,000'))).toBeDefined()
    expect(JSON.stringify(value.pages)).not.toContain('dollars')
    expect(value.material.map((m) => m.name)).toContain('meeting-10-december.vtt')
    // the export of `new` stays what it was before the meeting
    expect(JSON.stringify(exportOf(result, 'new').pages)).not.toContain('5,000')
  })

  test('a value that the meeting changed is changed in every place that means it, and what is not sure stays (SOU-3)', async () => {
    it.answers.push(...GET_STARTED)
    it.meeting = { stops: 0, points: [{ id: 'm1', text: 'Up to 10,000 euros one approver is enough.', ticked: true, page: 'Matching' }] }
    const place = (id: string, means: string, more: object = {}) => ({ id, name: `Page ${id}`, state: 'open', means, way: 'change', reason: null, ...more })
    it.valueChanges = [
      { id: 'c1', was: '5,000 euros', now: '10,000 euros', state: 'open', notBefore: 2, meaning: ['waiting', 'asked', 'said'], asked: [], places: [place('a', 'same'), place('b', 'same', { refuses: 'changed_meanwhile' }), place('c', 'other'), place('d', 'unsure'), place('e', 'same', { way: null })] },
      { id: 'c2', was: 'two days', now: 'three days', state: 'open', notBefore: 0, meaning: ['silent'], asked: [], places: [place('f', 'unsure')] },
    ]
    const result = await run(['new', 'change'])
    expect(it.valueChanges.map((c) => c.asked)).toEqual([['a', 'b'], []])
    expect(count('specs.valueChanges.change')).toBe(1)
    // one suggestion and one place; the other place says why it is as it was
    expect(result.run.parts.change).toMatchObject({ state: 'finished', places: 2, errors: [{ at: 'Page b: 5,000 euros', code: 'changed_meanwhile' }] })
  })

  test('a sentence that tells an old rule gets a suggestion, which is accepted, also when the agent reads for minutes (SOU-4)', async () => {
    it.answers.push(...GET_STARTED)
    it.meeting = { stops: 0, points: [{ id: 'm1', text: 'At once.', ticked: true, page: 'Matching' }] }
    it.reading = 9
    it.valueChanges = [{ id: 'c1', was: 'Each night.', now: 'At once.', state: 'open', notBefore: 10, meaning: ['said'], asked: [], places: [{ id: 'a', name: 'Goals', state: 'open', means: 'same', way: 'suggest', reason: null }] }]
    const result = await run(['new', 'change'])
    expect(it.valueChanges[0]!.asked).toEqual(['a'])
    expect(exportOf(result, 'change').pages.some((p) => p.markdown.includes('At once. (Goals)'))).toBe(true)
    expect(result.run.parts.change).toMatchObject({ state: 'finished', places: 2, errors: [] })
  })

  test('every decision comes with its criteria, and what nobody said stays a question of its page (SOU-4)', async () => {
    it.answers.push(...GET_STARTED)
    const needs = { criteria: ['IF the same person tries to approve twice THEN THE SYSTEM SHALL refuse it.'], questions: ['Who approves while both are away?'] }
    it.meeting = { stops: 0, casesStop: 1, points: [{ id: 'm1', text: 'Two people approve.', ticked: true, page: 'Matching', needs }, { id: 'm2', text: 'Perhaps in dollars.', ticked: false, page: 'Matching' }] }
    const result = await run(['new', 'change'])
    const value = exportOf(result, 'change')
    expect(value.requests.map((r) => [r.what.split(' ')[0], r.ended, r.code])).toEqual([['Read', 'written', null], ['Cases', 'failed', 'turn_failed'], ['Cases', 'written', null]])
    expect(count('specs.meetings.cases')).toBe(1)
    const page = value.pages.find((p) => p.markdown.includes('Two people approve.'))!
    expect(page.markdown).toContain('tries to approve twice')
    expect(value.questions.filter((q) => q.id.startsWith('m1'))).toEqual([{ id: 'm1-q0', page: page.id, text: 'Two people approve.: Who approves while both are away?' }])
    expect(result.run.parts.change).toMatchObject({ state: 'finished', places: 2 })
  })

  test('a place beside a suggestion that waits is open again when that one was accepted: it is asked once more, and counted once', async () => {
    it.answers.push(...GET_STARTED)
    it.meeting = { stops: 0, points: [{ id: 'm1', text: 'At once.', ticked: true, page: 'Matching' }] }
    const place = (id: string, inTheWay?: number) => ({ id, name: `Page ${id}`, state: 'open', means: 'same', way: 'suggest', reason: null, ...(inTheWay === undefined ? {} : { inTheWay }) })
    it.valueChanges = [{ id: 'c1', was: 'Each night.', now: 'At once.', state: 'open', notBefore: 0, meaning: ['said'], asked: [], places: [place('a'), place('b', 1), place('c', 99)] }]
    const result = await run(['new', 'change'])
    // the one that never takes it is left after the third time, and the report says so
    expect(it.valueChanges[0]!.asked).toEqual(['a', 'b', 'c', 'b', 'c', 'c'])
    expect(result.run.parts.change).toMatchObject({ state: 'finished', places: 3, errors: [{ at: 'Page c: Each night.', code: 'not_changed' }] })
  })

  test('with the switch off nobody looks for other places, nor for cases', async () => {
    it.answers.push(...GET_STARTED)
    it.meeting = { stops: 0, points: [{ id: 'm1', text: 'New.', ticked: true, page: 'Matching', needs: { criteria: ['More.'], questions: [] } }] }
    const result = await run(['new', 'change'], { switches: [] })
    expect(count('specs.valueChanges.list')).toBe(1)
    expect(count('specs.meetings.cases')).toBe(0)
    expect(exportOf(result, 'change').requests).toHaveLength(1)
    expect(result.run.parts.change).toMatchObject({ state: 'finished', places: 1 })
  })

  test('is not begun when `new` did not finish, and the others are', async () => {
    it.answers.push(...Array.from({ length: 3 }, () => ({ status: 'failed' as const, errorCode: 'timeout' as const })), PAGE)
    const result = await run(['new', 'change', 'page'])
    expect(RUN_PARTS.map((p) => result.run.parts[p]?.state)).toEqual(['stopped', undefined, 'waiting', 'finished'])
    expect(result.run.parts.change!.why).toContain('that did not finish')
    expect(sayResult(result, ['new', 'change', 'page'])).toMatch(/A meeting changes its limits +not begun/)
  })
})

describe('all four', () => {
  test('one after another, and a limit leaves the later ones alone', async () => {
    it.areas = [{ name: 'Orders', pages: [{ title: 'Order', markdown: REQUIREMENTS }], usd: 0.3 }, { name: 'Gifts' }]
    it.meeting = { stops: 0, points: [{ id: 'm1', text: 'New.', ticked: true, page: 'Matching' }] }
    it.answers.push(...GET_STARTED)
    const first = await run(RUN_PARTS, { budgetUsd: 1 })
    expect(RUN_PARTS.map((p) => first.run.parts[p]?.state)).toEqual(['finished', 'stopped', 'waiting', 'waiting'])
    expect(first.goOnFrom).toEqual({ part: 'existing', step: 'write' })
    it.answers.push(PAGE)
    const second = await run(RUN_PARTS, { budgetUsd: 3, from: first.goOnFrom! })
    expect(RUN_PARTS.map((p) => second.run.parts[p]?.state)).toEqual(['finished', 'finished', 'finished', 'finished'])
    expect([second.usd, second.run.parts.new!.usd]).toEqual([1.3, 0.8].map((n) => expect.closeTo(n, 5)))
    expect(Object.keys(second.exports)).toEqual([...RUN_PARTS])
    expect(count('specs.recovery.create')).toBe(1)
  })

  test('every request is a route of the platform that the web app has', async () => {
    it.answers.push(PAGE)
    await run(['page'])
    expect(it.calls.filter((c) => !Object.hasOwn(ROUTES, c))).toEqual([])
    const program = join(import.meta.dir, '..', 'specs-depth', 'run')
    for (const file of readdirSync(program)) {
      const source = readFileSync(join(program, file), 'utf8')
      expect(source, `${file} goes around the API`).not.toMatch(/\bfetch\(|postgres|\bsql`|from 'pg'|@nexgile\/db/)
      for (const [, id] of source.matchAll(/api\.(?:call|download)\('([^']+)'/g)) expect(Object.keys(ROUTES)).toContain(id!)
    }
  })
})

describe('what the machine must have', () => {
  test('nothing is made before everything is there', async () => {
    const check = async () => {
      throw new CannotRun('DEEPSEEK_API_KEY is missing')
    }
    await expect(run(['page'], {}, { check })).rejects.toThrow('DEEPSEEK_API_KEY is missing')
    expect([it.calls, readdirSync(dir)]).toEqual([[], []])
  })

  test('what the model cost while the program was gone counts for the limit', async () => {
    it.answers.push({ usd: 0.2 })
    const first = await run(['page'])
    // as a killed run leaves it: the last save is older than the last cents
    const file = join(first.folder, 'run.json')
    const left = JSON.parse(readFileSync(file, 'utf8')) as RunState
    writeFileSync(file, JSON.stringify({ ...left, parts: { page: { ...left.parts.page!, state: 'running', next: 'ask' } } }))
    it.usd += 0.15
    it.answers.push({ ...PAGE, usd: 0.1 })
    const second = await run(['page'], { from: { part: 'page', step: 'ask' }, budgetUsd: 1 })
    expect(second.usd).toBeCloseTo(0.45)
    // of a run that ended by itself, what others spent since is not its own
    it.usd += 5
    expect((await run(['page'], { from: { part: 'page', step: 'export' }, budgetUsd: 1 })).usd).toBeCloseTo(0.45)
  })

  test('a second run is refused with the time of the first one, and one that was killed is not in the way', async () => {
    const release = lockRuns(dir)
    expect(() => lockRuns(dir)).toThrow(/another run goes on on this machine since \d\d:\d\d UTC \(process \d+\)/)
    release()
    writeFileSync(join(dir, 'lock.json'), JSON.stringify({ pid: 2 ** 22 + 1, at: '2026-12-30T10:00:00Z' }))
    lockRuns(dir)()
    writeFileSync(join(dir, 'lock.json'), '')
    lockRuns(dir)()
    expect(existsSync(join(dir, 'lock.json'))).toBe(false)
  })

  test('a file that a full disk cut is no run, and the others are found', async () => {
    it.answers.push(PAGE)
    const { run: made } = await run(['page'])
    writeFileSync(join(dir, 'note.txt'), 'x')
    expect(runsOf(dir).map((r) => r.id)).toEqual([made.id])
  })

  test('other switches than those a run began with are refused', async () => {
    it.answers.push(PAGE)
    await run(['page'], { switches: [] })
    await expect(run(['page'], { from: { part: 'page', step: 'ask' }, switches: ['specs.full_depth'] })).rejects.toThrow('was begun with no switch on')
  })

  test('another model than the one a run began with is refused', async () => {
    it.answers.push(PAGE)
    await run(['page'])
    await expect(run(['page'], { from: { part: 'page', step: 'ask' }, model: 'deepseek-v4-pro' })).rejects.toThrow('was begun with deepseek-flash')
  })
})

describe('waiting for the platform', () => {
  const twice = (error: Error) => {
    let n = 0
    const waited: number[] = []
    const api = patient({ call: (async () => (++n < 3 ? Promise.reject(error) : 'there')) as never, download: undefined as never }, async (ms) => void waited.push(ms))
    return { api, waited, tries: () => n }
  }
  const params = { orgId: 'o', chatId: 'c' } as never

  test('too many requests: it waits for as long as it is told', async () => {
    const { api, waited } = twice(refused(429, 'rate_limited', 'Slow down.', { retryAfterSeconds: 7 }))
    expect(await api.call('specs.agentChats.get', { params })).toBe('there' as never)
    expect(waited).toEqual([7_000, 7_000])
  })

  test('a platform that starts anew: what can be asked twice is asked again, and a question to the agent is not', async () => {
    const { api } = twice(refused(503, 'unavailable', 'Starting.'))
    expect(await api.call('specs.agentChats.get', { params })).toBe('there' as never)
    const once = twice(refused(504, 'timeout', 'Too late.'))
    const cancel = once.api.call('specs.agentChats.cancel', { params })
    await expect(cancel).rejects.toThrow('Too late.')
    await cancel.catch(() => {})
    expect(once.tries()).toBe(1)
  })
})

describe('the second agent that looks whether a page is complete (DPH-5)', () => {
  const MORE = '\n2. IF no order fits THEN THE system SHALL ask an accountant.'
  const looks = (result: RunResult) => exportOf(result, 'page').requests.filter((r) => r.id.startsWith('check:'))

  test('is waited for before the page is taken over, and what it cost and took is a request of its own', async () => {
    it.answers.push({ ...PAGE, look: { adds: MORE, usd: 0.05, seconds: 70 } })
    const result = await run(['page'])
    expect(exportOf(result, 'page').pages.map((p) => p.markdown)).toEqual([REQUIREMENTS + MORE])
    expect(looks(result)).toMatchObject([{ what: 'Look whether 1 requirements are complete', ended: 'written', why: null, code: null, usd: 0.05, seconds: 70 }])
    expect(it.calls.lastIndexOf('specs.depthCheck.get')).toBeLessThan(it.calls.indexOf('specs.agentChats.apply'))
    expect(countByRules([exportOf(result, 'page')]).numbers).toMatchObject({ criteria: { value: 2 }, requestsWithoutResult: { value: 0 }, cost: { value: 0.25 } })
  })

  test('finds nothing: the page is as it was, and that is no request without a result', async () => {
    it.answers.push({ ...PAGE, look: { usd: 0.02 } })
    const result = await run(['page'])
    expect(looks(result)).toMatchObject([{ ended: 'answered', usd: 0.02 }])
    expect(countByRules([exportOf(result, 'page')]).numbers.requestsWithoutResult.value).toBe(0)
  })

  test.each([
    ['cost_limit', 'stopped', wordsOf('specs.depthCheck.ended.cost_limit')],
    ['not_answered', 'failed', wordsOf('specs.depthCheck.ended.not_answered')],
  ] as const)('ends early with %s: the page is taken over all the same, and the run says why', async (reason, ended, why) => {
    it.answers.push({ ...PAGE, look: { ends: 'failed', reason, notLooked: 4 } })
    const result = await run(['page'])
    expect(result.run.parts.page!.state).toBe('finished')
    expect(looks(result)).toMatchObject([{ ended, code: reason, why }])
    expect(exportOf(result, 'page').pages.map((p) => p.markdown)).toEqual([REQUIREMENTS])
  })

  test('is stopped when the money is gone, and the part says so', async () => {
    it.before = (id) => {
      if (id === 'specs.depthCheck.get') it.usd += 1
    }
    it.answers.push({ ...PAGE, look: { looks: 50 } })
    const result = await run(['page'], { budgetUsd: 2 })
    expect(count('specs.depthCheck.stop')).toBe(1)
    expect(result.run.parts.page).toMatchObject({ state: 'stopped', why: 'The budget of $2.00 is used up' })
    expect(looks(result)).toMatchObject([{ ended: 'stopped', code: 'canceled' }])
  })

  test('looks at what a meeting changed before it is accepted, once', async () => {
    it.answers.push(...GET_STARTED)
    it.meeting = { stops: 0, points: [{ id: 'm1', text: '1. WHEN an invoice is above 5,000 THEN THE system SHALL ask two people.', ticked: true, page: 'Matching' }] }
    await run(['new'])
    it.pages.find((p) => p.title === 'Matching')!.look = { adds: MORE, usd: 0.03 }
    const result = await run(['change'])
    const { pages, requests } = exportOf(result, 'change')
    expect(pages.find((p) => p.name === 'Matching')!.markdown).toContain(MORE.trim())
    expect(requests.filter((r) => r.id.startsWith('check:'))).toMatchObject([{ ended: 'written', usd: 0.03 }])
  })

  test('with the switch off nobody looks, and nobody waits for it', async () => {
    it.answers.push(PAGE)
    await run(['page'], { switches: [] })
    expect(it.calls.filter((c) => c.startsWith('specs.depthCheck.'))).toEqual([])
    expect(it.now - Date.parse('2026-12-30T12:00:00Z')).toBeLessThan(30_000)
  })

  test('what it asks is a question of its page, a difference stays a comment, and what is not needed has its reason', async () => {
    it.page({
      title: 'Matching', kind: 'requirements', spec: 'spec-1', markdown: REQUIREMENTS,
      threads: [
        { id: 't-1', kind: 'missing', body: 'Who may match by hand?', quote: null, byAgent: true, asks: { says: 'No source says it.', answers: ['Accountants', 'Everybody'] } },
        { id: 't-2', kind: 'missing', body: 'How long is it kept?', quote: null, byAgent: true, asks: { says: '', answers: [] } },
        { id: 't-3', kind: 'missing', body: 'The handbook names a second step.', quote: null, byAgent: true, asks: { says: 'handbook.md', answers: [] } },
        { id: 't-4', kind: 'contradicts', body: 'Is it 5,000 or 1,000?', quote: null, byAgent: true, asks: { says: 'brief.md: 1,000', answers: ['5,000', '1,000'] } },
        { id: 't-5', kind: 'missing', body: 'Is this right?', quote: null, byAgent: false },
      ],
      cases: [{ title: 'Match', cases: [
        { caseId: 'empty', state: 'not_needed', reason: 'An invoice always names something.' },
        { caseId: 'limits', state: 'answered', reason: null },
        { caseId: 'done_twice', state: 'not_needed', reason: 'It was so before the text changed.', isOutdated: true },
      ] }],
    })
    it.answers.push({ pages: [{ title: 'Limits', kind: 'design', markdown: '# Limits' }] })
    const { questions, comments, pages } = exportOf(await run(['page']), 'page')
    const page = pages.find((p) => p.name === 'Matching')!
    expect(questions).toEqual([{ id: 't-1', page: page.id, text: 'Who may match by hand?\nNo source says it.\nAccountants\nEverybody' }, { id: 't-2', page: page.id, text: 'How long is it kept?' }])
    expect(comments.map((c) => c.id)).toEqual(['t-3', 't-4', 't-5'])
    expect(page.leftOut).toEqual([{ requirement: 'Match', case: 'empty', why: 'An invoice always names something.' }])
  })
})

describe('the export', () => {
  test('of a project equals the fixed file', async () => {
    it.boxes = [{ id: 'web', name: 'Web app', kind: 'app', parent: null, line: 'What people see', state: 'described' }, { id: 'api', name: 'API', kind: 'service', parent: null, line: null, state: 'described' }]
    it.points = [{ id: 'op-1', title: 'Who pays the tax?', note: 'Two files differ.', assumed: null, howToCheck: null, ifWrong: null, sides: [{ name: 'brief.md', kind: 'file', says: 'The customer pays.' }], links: [{ document: { id: 'page-2' } }], rule: null }]
    it.page({ title: 'Product', kind: 'product', markdown: '_What the product does, and the problem it solves._', revision: 1, folder: 'Foundations' })
    const inbox = it.page({ title: 'Inbox', markdown: '## Overview\n\nInvoices come in.', sources: [{ anchor: '#overview', kind: 'knowledge', name: 'brief.md', quote: 'Only an approver approves.' }] })
    it.page({ title: 'Matching', parent: inbox.id, markdown: '## Rules\n\nThe order decides.', threads: [{ id: 't-1', kind: 'contradicts', body: 'The brief says two people.', quote: 'The order decides.', byAgent: true }, { id: 't-2', kind: null, body: 'Please check.', quote: null, byAgent: false }] })
    it.page({ title: 'Matching', kind: 'requirements', spec: 'spec-1', folder: 'Invoices', markdown: REQUIREMENTS })
    it.answers.push({ usd: 0.2, pages: [{ title: 'Limits', kind: 'requirements', spec: 'spec-2', markdown: '# Limits' }] })
    const result = await run(['page'])
    const files = Object.fromEntries((readdirSync(result.exports.page!, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => [join(e.parentPath, e.name).slice(result.exports.page!.length + 1), readFileSync(join(e.parentPath, e.name), 'utf8')]).toSorted(([a], [b]) => (a! < b! ? -1 : 1)))
    const fixed = join(import.meta.dir, 'fixtures', 'depth-run', 'export.json')
    const now = { ...files, 'export.json': JSON.parse(files['export.json']!) as unknown }
    if (process.env.WRITE_FIXED === '1') writeFileSync(fixed, `${JSON.stringify(now, null, 2)}\n`)
    expect(now).toEqual(JSON.parse(readFileSync(fixed, 'utf8')))
    // guidance that nobody wrote in is exported, and not counted
    expect(countByRules([exportOf(result, 'page')]).numbers.pages.value).toBe(4)
  })

  test('has the pages that came with their text, and tells them from the guidance of a new project', async () => {
    it.page({ title: 'Product', kind: 'product', markdown: '_What the product does, and the problem it solves._', revision: 1 })
    it.answers.push({ usd: 0.2, withText: true, pages: [{ title: 'Limits', kind: 'requirements', spec: 'spec-2', markdown: REQUIREMENTS }, { title: 'Limits', kind: 'design', spec: 'spec-2', markdown: '# Design Document: Limits\n\n## Overview\n\n<!-- What it is -->' }] })
    it.before = (id) => {
      if (id === 'specs.agentChats.send') it.now += 30_000
    }
    const made = exportOf(await run(['page']), 'page')
    expect(made.pages.map((p) => [p.name, p.starter])).toEqual([['Product', true], ['Limits', false], ['Limits', true]])
    expect(countByRules([made]).numbers.pages.value).toBe(1)
    expect(countByRules([made]).numbers.criteria.value).toBeGreaterThan(0)
  })

  const EMPTY = { format: 1, commit: 'abc1234', at: '', product: 'invoice', part: 'page', model: '', switches: [], questions: [], comments: [], requests: [], errors: [], material: [], seconds: 0, usd: 0 } satisfies Omit<RunExport, 'pages'>
  const pageOf = (id: string, name: string, markdown: string) => ({ id, name, kind: 'feature', path: [], markdown, sources: [], leftOut: [], starter: false })

  test('a page with 200 criteria and a page without any come back as they were, also under the same name', () => {
    const many = `### Requirement 1: All\n\n${Array.from({ length: 200 }, (_, i) => `${i + 1}. WHEN case ${i + 1} happens THEN THE system SHALL say ${i + 1}.`).join('\n')}`
    writeExport(join(dir, 'out'), { ...EMPTY, pages: [pageOf('a', 'Rules', many), pageOf('b', 'Rules', ''), pageOf('c', '承認 / ../x', 'Text.')] })
    const back = readExport(join(dir, 'out'))
    expect(back.pages.map((p) => p.markdown)).toEqual([many, '', 'Text.'])
    expect(countByRules([back]).numbers.criteria.value).toBe(200)
    expect(readdirSync(join(dir, 'out', 'pages')).toSorted()).toEqual(['rules-2.md', 'rules.md', 'x.md'])
  })

  test('the disk is full: one sentence, no half of a folder, and the export of before is still there', () => {
    const out = join(dir, 'out')
    writeExport(out, { ...EMPTY, pages: [pageOf('a', 'Before', 'Text.')] })
    let files = 0
    const full = (file: string, text: string) => {
      if (++files > 1) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
      writeFileSync(file, text)
    }
    expect(() => writeExport(out, { ...EMPTY, pages: [pageOf('a', 'After', 'Text.'), pageOf('b', 'More', 'Text.')] }, full)).toThrow('The disk is full, so nothing was exported')
    expect(readExport(out).pages.map((p) => p.name)).toEqual(['Before'])
    expect(readdirSync(dir)).toEqual(['out'])
  })
})

test('the steps of each part end with the export', () => {
  for (const part of RUN_PARTS) expect(STEPS[part].at(-1)).toBe('export')
})
