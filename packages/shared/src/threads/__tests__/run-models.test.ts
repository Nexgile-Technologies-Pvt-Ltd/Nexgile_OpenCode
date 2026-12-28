/**
 * CWK-7: which model each agent of a cloud run works with: what is read from a request, what happens when a model is not here or does not
 * answer, and on which step of the run what each used is counted.
 */
import { describe, expect, it } from 'bun:test'
import { addStepModel, isModelFailure, modelsHere, nextRunModel, parseRunModels, RUN_STEP_MODELS_MAX, usedSince, type GivenRunModel, type RunModelUse, type RunStepModel } from '../run-models.ts'
import { beginRunRound, beginRunStep, endRunStep, runStepOf, spendOnRunStep, useModelOnRunStep, useModelsOnRunStep, workItemThreadSteps, type RunStepName, type ThreadRunSteps } from '../run-steps.ts'

const strong: GivenRunModel = { connection: 'org-main', model: 'big', kind: 'strong', next: { connection: 'org-other', model: 'mid' } }
const middle: GivenRunModel = { connection: 'org-main', model: 'mid', kind: 'middle' }

describe('what a request names', () => {
  it('is read as it was sent, and anything else is nothing', () => {
    expect(parseRunModels({ builder: strong, readers: middle })).toEqual({ builder: strong, readers: middle })
    expect(parseRunModels({})).toEqual({})
    for (const wrong of [null, 'big', { builder: 'big' }, { builder: { ...strong, kind: 'huge' } }, { builder: { ...strong, model: '' } }, { builder: { ...strong, model: 'x'.repeat(201) } }]) expect(parseRunModels(wrong)).toBeUndefined()
  })

  it('a model whose connection is not here gives way to the next one, and one without either to what the agent always took', () => {
    const has = (...slugs: string[]) => (slug: string) => slugs.includes(slug)
    expect(modelsHere({ builder: strong, readers: middle }, has('org-main', 'org-other'))).toEqual({ builder: strong, readers: middle })
    expect(modelsHere({ builder: strong }, has('org-main'))).toEqual({ builder: { connection: 'org-main', model: 'big', kind: 'strong' } })
    expect(modelsHere({ builder: strong, readers: middle }, has('org-other'))).toEqual({
      builder: { connection: 'org-other', model: 'mid', kind: 'strong', insteadOf: { model: 'big', why: 'not_offered' } },
    })
    // the platform had said already which one it stands in for
    expect(modelsHere({ builder: { ...strong, insteadOf: { model: 'old', why: 'not_offered' } } }, has('org-other')).builder?.insteadOf).toEqual({ model: 'old', why: 'not_offered' })
    expect(modelsHere({ builder: strong }, has())).toEqual({})
  })
})

describe('a model that does not answer', () => {
  it('is followed by the next one, once, which names the first', () => {
    const next = nextRunModel(strong)
    expect(next).toEqual({ connection: 'org-other', model: 'mid', kind: 'strong', insteadOf: { model: 'big', why: 'no_answer' } })
    expect(nextRunModel(next)).toBeUndefined()
    expect(nextRunModel(undefined)).toBeUndefined()
    // the chosen one was gone, the one in its place does not answer: the chosen one is named
    expect(nextRunModel({ ...strong, insteadOf: { model: 'old', why: 'not_offered' } })?.insteadOf).toEqual({ model: 'old', why: 'no_answer' })
  })

  it('is told from a connection that no model of would answer', () => {
    for (const text of [
      'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', '503 Service Unavailable', 'The model `gpt-x` does not exist or you do not have access to it.',
      'model_not_found', 'The model claude-old is deprecated and no longer available', 'invalid model name', 'The model refused to answer this request', 'Engine is at capacity', '404 model: big not found',
    ]) expect([text, isModelFailure({ text })]).toEqual([text, true])
    for (const text of [
      undefined, '', '401 Unauthorized', 'invalid x-api-key: model not available', 'Your credit balance is too low', '402 insufficient_quota', 'fetch failed: ECONNRESET', '429 rate limit reached', 'The turn was cut off',
    ]) expect([text, isModelFailure({ text })]).toEqual([text, false])
    // the chat has a name for it, whatever its words say
    const named = (code: string) => isModelFailure({ code, text: 'The AI service is temporarily unavailable. This usually resolves on its own.' })
    expect(['service_error', 'provider_error', 'invalid_model', 'model_refusal'].map(named)).toEqual([true, true, true, true])
    expect(['rate_limited', 'network_error', 'billing_error', 'invalid_api_key', 'context_full'].map(named)).toEqual([false, false, false, false, false])
    expect(isModelFailure({ code: 'unknown_error', text: 'Overloaded' })).toBe(true)
  })
})

describe('what each model used', () => {
  const use = (over: Partial<RunModelUse> = {}): RunModelUse => ({ key: 's1', role: 'builder', model: 'big', usd: 1, tokens: 100, ...over })

  it('is counted from the last look on, also for a model without a price', () => {
    expect(usedSince([use()], {})).toEqual([use()])
    expect(usedSince([use({ usd: 1.5, tokens: 150 })], { s1: { usd: 1, tokens: 100 } })).toEqual([use({ usd: 0.5, tokens: 50 })])
    expect(usedSince([use()], { s1: { usd: 1, tokens: 100 } })).toEqual([])
    expect(usedSince([use({ usd: 0, tokens: 7 })], {})).toEqual([use({ usd: 0, tokens: 7 })])
    expect(usedSince([use({ usd: 0, tokens: 0 })], {})).toEqual([])
  })

  it('is one line for each agent and model, with the word it was named by, and never more lines than the platform takes', () => {
    let models: RunStepModel[] = []
    models = addStepModel(models, use(), strong)
    models = addStepModel(models, use({ usd: 0.25 }), strong)
    models = addStepModel(models, use({ role: 'readers', model: 'mid', usd: 0.1 }), middle)
    models = addStepModel(models, use({ model: 'mid', usd: 0.2 }), nextRunModel(strong))
    // the workspace's own choice has no word
    models = addStepModel(models, use({ model: 'else', usd: 0.3 }), strong)
    expect(models).toEqual([
      { role: 'builder', kind: 'strong', model: 'big', costUsd: 1.25 },
      { role: 'readers', kind: 'middle', model: 'mid', costUsd: 0.1 },
      { role: 'builder', kind: 'strong', model: 'mid', costUsd: 0.2, insteadOf: { model: 'big', why: 'no_answer' } },
      { role: 'builder', model: 'else', costUsd: 0.3 },
    ])
    for (let i = 0; i < 20; i++) models = addStepModel(models, use({ model: `m${i}` }), undefined)
    expect(models).toHaveLength(RUN_STEP_MODELS_MAX)
  })

  const AT = '2026-12-28T10:00:00.000Z', LATER = '2026-12-28T10:05:00.000Z'
  const round = (over: Partial<Parameters<typeof beginRunRound>[0]> = {}) => beginRunRound({ round: 1, at: AT, opensPullRequest: true, checks: true, triesOut: true, lines: ['It is there'], ...over })
  const cost = (record: ThreadRunSteps) => Object.fromEntries(record.steps.filter(row => row.models?.length || row.costUsd).map(row => [row.step, [row.costUsd, ...(row.models ?? []).map(m => `${m.role} ${m.model} ${m.costUsd}`)]]))
  const go = (record: ThreadRunSteps, from: RunStepName, to: RunStepName) => {
    endRunStep(record, from, { state: 'done' }, LATER)
    beginRunStep(record, to, LATER)
  }
  const given = { builder: strong, readers: middle }

  it('goes to the step that its agent works for, however late it is counted', () => {
    const record = round()
    useModelsOnRunStep(record, [use({ usd: 0.2 })], given)
    go(record, 'plan', 'build')
    // those that read were still being counted when the build began; one that is sent during the build reads for the build
    useModelsOnRunStep(record, [
      use({ usd: 1.2, tokens: 900 }),
      use({ key: 'r1', role: 'readers', model: 'mid', usd: 0.1, since: AT }),
      use({ key: 'r2', role: 'readers', model: 'mid', usd: 0.05, since: '2026-12-28T10:06:00.000Z' }),
    ], given)
    expect(cost(record)).toEqual({ plan: [0.3, 'builder big 0.2', 'readers mid 0.1'], build: [1.05, 'builder big 1', 'readers mid 0.05'] })
    expect(record.spentUsd).toBeCloseTo(1.35, 6)
    // what the thread says it spent holds nothing more: no cost is counted twice
    expect(spendOnRunStep(record, 1.35)).toBe(false)

    go(record, 'build', 'check')
    useModelOnRunStep(record, { role: 'checker', model: 'big', usd: 0.4, aside: true }, strong)
    go(record, 'check', 'tests')
    go(record, 'tests', 'try')
    useModelsOnRunStep(record, [use({ key: 't1', role: 'tester', model: 'mid', usd: 0.3 })], given)
    go(record, 'try', 'pull_request')
    useModelOnRunStep(record, { role: 'summary', model: 'small', usd: 0.01, aside: true }, undefined)
    expect(cost(record)).toMatchObject({ check: [0.4, 'checker big 0.4'], try: [0.3, 'tester mid 0.3'], pull_request: [0.01, 'summary small 0.01'] })
    expect([record.checkSpentUsd, record.asideSpentUsd]).toEqual([0.4, 0.01])
    expect(record.steps.reduce((sum, row) => sum + row.costUsd, 0)).toBeCloseTo(record.spentUsd, 6)
  })

  it('goes on in the next round where it stopped, and what the round before cost stays there', () => {
    const first = round()
    useModelsOnRunStep(first, [use({ usd: 2 })], given)
    useModelOnRunStep(first, { role: 'summary', model: 'small', usd: 0.01, aside: true }, undefined)
    const second = beginRunRound({ round: 2, at: LATER, opensPullRequest: true, checks: true, spentUsd: first.spentUsd, before: first })
    expect(useModelsOnRunStep(second, [use({ usd: 2 })], given)).toBe(false)
    useModelsOnRunStep(second, [use({ usd: 2.5, tokens: 200 })], given)
    expect(cost(second)).toEqual({ build: [0.5, 'builder big 0.5'] })
    expect(second.asideSpentUsd).toBe(0.01)
  })

  it('a run that began before models were counted keeps what its steps cost', () => {
    const record = round()
    delete record.seen
    spendOnRunStep(record, 3)
    expect(useModelsOnRunStep(record, [use({ usd: 3 })], given)).toBe(true)
    expect(cost(record)).toEqual({ plan: [3] })
    useModelsOnRunStep(record, [use({ usd: 3.5, tokens: 200 })], given)
    expect(cost(record)).toEqual({ plan: [3.5, 'builder big 0.5'] })
  })

  it('is told to a platform that asks for it, and to no other', () => {
    const record = round()
    useModelsOnRunStep(record, [use({ usd: 0.2 })], given)
    const thread = { id: 't1', workItem: { runId: 'run_1' }, runSteps: record }
    expect(workItemThreadSteps({ ...thread, runModels: given }, new Date(LATER))!.steps[0]).toMatchObject({ models: [{ role: 'builder', kind: 'strong', model: 'big', costUsd: 0.2 }] })
    expect(workItemThreadSteps({ ...thread, runModels: {} }, new Date(LATER))!.steps[0]!.models).toHaveLength(1)
    for (const row of workItemThreadSteps(thread, new Date(LATER))!.steps) expect(row).not.toHaveProperty('models')
  })
})
