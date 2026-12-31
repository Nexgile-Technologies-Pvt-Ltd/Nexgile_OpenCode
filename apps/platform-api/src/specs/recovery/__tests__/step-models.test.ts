/** TIM-3: which model a step takes, what happens while it is away, and that no step is without an entry. Pure, but for the last test, which reads the code. */
import { describe, expect, test } from 'bun:test'
import { LONG_WORK_KIND_OF_STEP, LONG_WORK_STEPS, longWorkKindFor, MODEL_WORDS, type LongWorkStep, type ModelBehindWord } from '@nexgile/platform-client'
import type { OfferedModel } from '../../../modules/ai-settings/model-words.ts'
import { AWAY_AT_MOST_MS, chooseModel, isAwayForGood, isWeaker, modelSaid, WEAKER_AFTER_MS, withAway, withEnded, withStarted, type AwayModel, type ModelFacts, type StepModel, type WorkModel } from '../step-models.ts'

const START = Date.parse('2026-12-30T08:00:00Z')
const at = (minutes: number) => new Date(START + minutes * 60_000)
const of = (model: string, connection = 'main'): ModelBehindWord => ({ connection, model })
const offered = (...models: string[]): OfferedModel[] => models.map((model) => ({ ...of(model), connectionName: 'Main', isDirect: false, hasNoPrice: false }))
const OPUS = 'claude-opus-4-8'
const OTHER_OPUS = 'claude-opus-4-7'
const SONNET = 'claude-sonnet-4-6'
const HAIKU = 'claude-haiku-4-5'
const ALL = offered(OPUS, SONNET, HAIKU)
const facts = (o: Partial<ModelFacts> = {}): ModelFacts => ({ offer: { models: ALL, default: of(SONNET) }, chosen: { strong: of(OPUS), recommended: of(SONNET), quick: of(HAIKU) }, models: null, away: [], mayBeWeaker: false, at: at(0), ...o })
const modelOf = (found: StepModel) => ('model' in found ? found.model : found.away.why)
const silent = (o: Partial<AwayModel> = {}): AwayModel => ({ ...of(OPUS), kind: 'strong', why: 'no_answer', since: at(0).toISOString(), tries: 1, until: at(1).toISOString(), ...o })
const RUN = { models: null, away: [] as AwayModel[] }

describe('the table', () => {
  test('every step has a model for every word: what is understood as a whole or written is strong, what is much and simple is quick', () => {
    const strong = LONG_WORK_STEPS.filter((s) => longWorkKindFor('recommended', s) === 'strong')
    expect(strong).toEqual(['read_documents', 'tree', 'write', 'rewrite', 'last_check', 'change_page', 'second_look'])
    for (const step of LONG_WORK_STEPS) expect([longWorkKindFor('strong', step), longWorkKindFor('quick', step)]).toEqual(['strong', 'quick'])
    expect(Object.keys(LONG_WORK_KIND_OF_STEP).sort()).toEqual([...LONG_WORK_STEPS].sort())
  })

  test('what an admin put behind the words does the work, and Recommended takes none in the middle', () => {
    const models = (word: (typeof MODEL_WORDS)[number], step: LongWorkStep) => (modelOf(chooseModel(step, word, facts())) as WorkModel).model
    expect([models('strong', 'write'), models('strong', 'read_code'), models('quick', 'write'), models('recommended', 'write'), models('recommended', 'match_tickets')]).toEqual([OPUS, OPUS, HAIKU, OPUS, HAIKU])
  })

  test('where nobody chose, it is what the names of the models suggest, and a run keeps those that it began with', () => {
    const suggested = facts({ chosen: null, offer: { models: ALL, default: of(OPUS) } })
    expect(modelOf(chooseModel('write', 'recommended', suggested))).toEqual({ ...of(OPUS), step: 'write', kind: 'strong', word: 'recommended' })
    const newer = facts({ chosen: null, models: { strong: of(OTHER_OPUS) }, offer: { models: [...ALL, ...offered(OTHER_OPUS)], default: of(OPUS) } })
    expect(modelOf(chooseModel('write', 'recommended', newer))).toMatchObject(of(OTHER_OPUS))
    // what an admin chooses counts at once
    expect(modelOf(chooseModel('write', 'recommended', { ...newer, chosen: facts().chosen }))).toMatchObject(of(OPUS))
  })

  test('one model only does everything, and with none on offer it is the default', () => {
    const one = facts({ chosen: null, offer: { models: offered(SONNET), default: of(SONNET) } })
    for (const step of LONG_WORK_STEPS) for (const word of MODEL_WORDS) expect(modelOf(chooseModel(step, word, one))).toMatchObject(of(SONNET))
    expect(chooseModel('write', 'strong', facts({ chosen: null, offer: { models: [], default: null } }))).toEqual({ model: null, wanted: null })
  })
})

describe('a model that is away', () => {
  const without = (...models: string[]) => ({ models: offered(...models), default: of(SONNET) })

  test('forbidden in the middle: the run waits, and a weaker one does it only where the person allowed that', () => {
    const forbidden = facts({ offer: without(SONNET, HAIKU) })
    expect(chooseModel('write', 'recommended', forbidden)).toEqual({ away: { ...of(OPUS), kind: 'strong', why: 'not_offered', since: at(0).toISOString(), tries: 0, until: null } })
    expect(modelOf(chooseModel('write', 'recommended', { ...forbidden, mayBeWeaker: true }))).toEqual({ ...of(SONNET), step: 'write', kind: 'strong', word: 'recommended', insteadOf: OPUS })
    // what the quick one does goes on
    expect(modelOf(chooseModel('read_code', 'recommended', forbidden))).toMatchObject(of(HAIKU))
  })

  test('one that is as large does it without asking anybody, and one that nobody can compare counts as weaker', () => {
    expect(modelOf(chooseModel('write', 'strong', facts({ offer: without(OTHER_OPUS, SONNET) })))).toMatchObject({ model: OTHER_OPUS, insteadOf: OPUS })
    expect([isWeaker(of(OTHER_OPUS), of(OPUS)), isWeaker(of(OPUS), of(SONNET)), isWeaker(of(SONNET), of(OPUS)), isWeaker(of('house-model'), of(OPUS)), isWeaker(of(OPUS), of('house-model'))]).toEqual([false, false, true, true, true])
  })

  test('no answer for twenty minutes: it asks again after 1, 2, 3 minutes and so on, one piece at a time, and says since when', () => {
    let run = { ...RUN }
    let minute = 0
    const asked: number[] = []
    for (; minute < 20; minute++) {
      const found = chooseModel('write', 'recommended', facts({ away: run.away, at: at(minute) }))
      if (!('model' in found)) continue
      asked.push(minute)
      run = withStarted(run, found, at(minute))
      // a second branch waits while the first one asks
      if (asked.length > 1) expect(chooseModel('write', 'recommended', facts({ away: run.away, at: at(minute) }))).toHaveProperty('away')
      run = withEnded(run, found.model, 'away', at(minute))
    }
    expect(asked).toEqual([0, 1, 3, 6, 10, 15])
    expect(run.away).toEqual([{ ...of(OPUS), kind: 'strong', why: 'no_answer', since: at(0).toISOString(), tries: 6, until: at(21).toISOString() }])
    // it answers again
    const back = chooseModel('write', 'recommended', facts({ away: run.away, at: at(21) })) as Extract<StepModel, { model: WorkModel | null }>
    run = withStarted(run, back, at(21))
    expect(run.away[0]!.isAsked).toBe(true)
    expect(withEnded(run, back.model, 'answered', at(30)).away).toEqual([])
  })

  test('it waits at most ten minutes between two questions, and a person is told after some hours', () => {
    let run = { ...RUN, away: [silent({ tries: 30, until: at(200).toISOString() })] }
    run = withEnded(run, { ...of(OPUS), kind: 'strong' }, 'away', at(200))
    expect(run.away[0]!.until).toBe(at(210).toISOString())
    expect([isAwayForGood(silent(), at(200)), isAwayForGood(silent(), new Date(START + AWAY_AT_MOST_MS)), isAwayForGood(silent({ why: 'not_offered' }), at(0))]).toEqual([false, true, true])
  })

  test('a weaker one that is allowed begins after five minutes, not at the first silence', () => {
    const waits = (minutes: number, mayBeWeaker = true) => chooseModel('write', 'recommended', facts({ away: [silent({ until: at(60).toISOString() })], mayBeWeaker, at: at(minutes) }))
    expect(waits(1)).toHaveProperty('away')
    expect(modelOf(waits(WEAKER_AFTER_MS / 60_000))).toMatchObject({ model: SONNET, insteadOf: OPUS })
    expect(waits(50, false)).toHaveProperty('away')
  })

  test('both are away: nothing does the work of either', () => {
    const away = [silent({ until: at(60).toISOString() }), silent({ ...of(SONNET), until: at(60).toISOString() }), silent({ ...of(HAIKU), kind: 'quick', until: at(60).toISOString() })]
    for (const step of ['write', 'read_code'] as const) expect(chooseModel(step, 'recommended', facts({ away, mayBeWeaker: true, at: at(30) }))).toHaveProperty('away')
  })

  test('what worked beside the piece that said so first asks for no longer wait, and an end that says nothing lets the next one ask', () => {
    const first = withEnded(RUN, { ...of(OPUS), kind: 'strong' }, 'away', at(0))
    expect(withEnded(first, { ...of(OPUS), kind: 'strong' }, 'away', new Date(START + 5_000))).toBe(first)
    const asking = withStarted(first, chooseModel('write', 'strong', facts({ away: first.away, at: at(1) })) as Extract<StepModel, { model: WorkModel | null }>, at(1))
    expect(asking.away[0]!.until).toBe(at(4).toISOString())
    expect(withEnded(asking, { ...of(OPUS), kind: 'strong' }, 'nothing', at(2)).away[0]).toEqual(silent({ until: at(2).toISOString() }))
    expect(withEnded(RUN, null, 'away', at(0))).toBe(RUN)
  })

  test('a run that is asked nothing of its models stays the same object, so nothing is written for it', () => {
    const found = chooseModel('write', 'strong', facts()) as Extract<StepModel, { model: WorkModel | null }>
    const begun = withStarted(RUN, found, at(0))
    expect<unknown>(begun).toEqual({ models: { strong: of(OPUS) }, away: [] })
    expect(withStarted(begun, found, at(1))).toBe(begun)
    expect(withEnded(begun, found.model, 'answered', at(2))).toBe(begun)
  })

  test('one that is offered again is not away any more, and the newest silence stands first', () => {
    const gone = withAway(RUN, silent({ why: 'not_offered', until: null }))
    const back = chooseModel('write', 'strong', facts({ away: gone.away })) as Extract<StepModel, { model: WorkModel | null }>
    expect(withStarted(gone, back, at(9)).away).toEqual([])
    expect(withAway(gone, silent({ ...of(HAIKU) })).away.map((a) => a.model)).toEqual([HAIKU, OPUS])
  })
})

test('what the end of a piece of work says of its model', () => {
  expect([null, 'cost_limit', 'context_full', 'model_away', 'runner_unavailable', 'turn_failed', 'canceled'].map(modelSaid)).toEqual(['answered', 'answered', 'answered', 'away', 'nothing', 'nothing', 'nothing'])
})

test('no step of long work is without an entry: whoever starts one names it from the table', async () => {
  const glob = new Bun.Glob('{recovery,rule-verdicts,second-look,code-sorts,rule-reasons,depth}/*.ts')
  const named = new Set<string>()
  for await (const file of glob.scan(`${import.meta.dir}/../..`)) {
    const code = await Bun.file(`${import.meta.dir}/../../${file}`).text()
    for (const step of LONG_WORK_STEPS) if (new RegExp(`'${step}'`).test(code)) named.add(step)
    // a kind of agent job of these folders has a model by its step, or says why it has none
    if (/\n {4}automatable: false,\n/.test(code) && !file.includes('__tests__')) expect([file, /\bmodelOf: |modelOf\(|async modelOf/.test(code)]).toEqual([file, true])
  }
  const later: LongWorkStep[] = ['match_tickets']
  expect(LONG_WORK_STEPS.filter((s) => !named.has(s) && !later.includes(s))).toEqual([])
})
