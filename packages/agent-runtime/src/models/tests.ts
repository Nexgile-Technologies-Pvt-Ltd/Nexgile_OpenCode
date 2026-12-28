/**
 * The test of a model (MDL-2): one small question with a tool, with the values that the model has in its role. A model steps in for another one only
 * when its last test was good. The program asks by itself, before anybody needs the model, and once a day after that. An administrator can ask at once.
 */
import type { Clock, ModelAnswer, ModelFailure, ModelRequest } from '../contracts/index.ts'
import { claimModelTest, deleteOldLevels, deleteOldModelTests, leaveModelTest, listModelTests, modelFacts, type ModelTestRow, type ModelTestState, putModelTest, type Store } from '../store/index.ts'
import { type ModelClientParts, createModelClient } from './client.ts'
import { type ModelChoice, type ModelSettings, modelsOfLevels, type NextModel } from './settings.ts'
import { digestOfTest } from './test-of.ts'
import type { ModelStates } from './states.ts'

const WORD = 'ready'
/** Nothing of a case and nothing of a package stands in it. */
export const TEST_QUESTION: Pick<ModelRequest, 'instructions' | 'messages' | 'tools' | 'maxOutputTokens' | 'releaseDigest'> = {
  releaseDigest: '',
  instructions: 'You help to check a connection. Do exactly what you are asked for.',
  messages: [{ role: 'user', text: `Call the tool "note" with the word "${WORD}".` }],
  tools: [{ name: 'note', description: 'Writes down one word.', input: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'], additionalProperties: false } }],
  // a model that thinks first needs some of it
  maxOutputTokens: 2_000,
}
export const callsTheTool = (answer: Extract<ModelAnswer, { kind: 'answer' }>): boolean => answer.message.toolCalls.some(({ name, input }) => name === 'note' && String((input as { word?: unknown } | null)?.word).toLowerCase().includes(WORD))

const MINUTE = 60_000
/** A test that was good is good for a day, and is done again then. */
const AGAIN_AFTER_GOOD_MS = 24 * 60 * MINUTE
/** What somebody has to repair can be repaired outside of the settings: a key, a right, the name of a deployment. */
const AGAIN_AFTER_PROBLEM_MS = 60 * MINUTE
const AGAIN_AFTER_AWAY_MS = 15 * MINUTE
/** Whether another copy of the program is through with a test. */
const LOOKS_EVERY_MS = 300
/** Whoever tests has given up after so long. The connections of a model give up by themselves before. */
const LONGEST_MS = 10 * MINUTE
/** Tests of models and values that no setting has had for so long are deleted. */
const KEEP_MS = 90 * 24 * 60 * MINUTE
/** What the levels of the models saved is kept for so long. */
const KEEP_LEVELS_MS = 62 * 24 * 60 * MINUTE
/** At the same time, for one area. */
const AT_ONCE = 3

/** These say that the model is away now, or that somebody stopped it, and nothing about whether it can do the work. */
const PASSES: ReadonlySet<ModelFailure> = new Set<ModelFailure>(['no_connection', 'server_error', 'rate_limited', 'broken_answer', 'stopped'])

/** The models of a role in their order, each with the values of the role: as they are asked, and as they are tested. */
export function modelsInOrder({ next = [], slowAfter: _slowAfter, levels: _levels, ...first }: ModelChoice): ModelChoice[] {
  const { thinking, temperature, topP, agentsMaySet } = first
  return [first, ...next.map(({ when: _when, ...one }: NextModel): ModelChoice => ({ ...one, thinking, ...(temperature !== undefined && { temperature }), ...(topP !== undefined && { topP }), ...(agentsMaySet && { agentsMaySet }) }))]
}

/** Those, and the ones for its easy and its hard requests: each model that a call with this role can reach. */
export function everyModel(choice: ModelChoice): ModelChoice[] {
  const { thinking, temperature, topP, agentsMaySet, levels } = choice
  return [...modelsInOrder(choice), ...(levels ? modelsOfLevels(levels).map(([, one]) => ({ ...one, thinking, temperature, topP, agentsMaySet })) : [])]
}

export interface ModelTestsParts {
  store: Store
  clock: Clock
  states: Pick<ModelStates, 'answered'>
  /** One question to one model of the area (`askOne`). */
  ask(areaId: string, chosen: ModelChoice, signal?: AbortSignal): Promise<ModelAnswer>
  settingsOf(areaId: string): { connections: ModelSettings['connections']; roles: Readonly<Record<string, ModelChoice>> }
}

/** Asks one model alone, whatever role it has. */
export function askOne(parts: Omit<ModelClientParts, 'settings' | 'reserveTested' | 'states'> & { connectionsOf(areaId: string): ModelSettings['connections'] }): ModelTestsParts['ask'] {
  const { connectionsOf, ...others } = parts
  let count = 0
  const asked = new Map<string, ModelChoice>()
  const client = createModelClient({
    ...others,
    settings: ({ areaId }) => ({ exchangeRates: {}, connections: connectionsOf(areaId), areas: { [areaId]: Object.fromEntries(asked) } }),
    reserveTested: () => Promise.resolve(false),
  })
  return async (areaId, { next: _next, slowAfter: _slowAfter, ...chosen }, signal) => {
    const role = `test-${++count}`
    asked.set(role, chosen)
    try {
      return await client.call({ ...TEST_QUESTION, areaId, role }, signal)
    } finally {
      asked.delete(role)
    }
  }
}

export class ModelTests {
  constructor(private readonly parts: ModelTestsParts) {}

  digestOf(chosen: ModelChoice, connections: ModelSettings['connections']): string | null {
    return Object.hasOwn(connections, chosen.connection) ? digestOfTest(connections[chosen.connection]!, chosen) : null
  }

  /** What is known of the models of an area, by the digest of what was tested. */
  async known(areaId: string): Promise<ReadonlyMap<string, ModelTestState>> {
    return new Map((await this.parts.store.inArea(areaId, (tx) => listModelTests(tx), 'model_tests.known')).map((one) => [one.what, one]))
  }

  /** Somebody tests it now, here or in another copy of the program. */
  isTesting({ runningUntil }: Pick<ModelTestState, 'runningUntil'>): boolean {
    return runningUntil !== null && runningUntil > this.parts.clock.now()
  }

  /** `running`: somebody tests it in this moment. */
  async test(areaId: string, chosen: ModelChoice, by: string | null, signal?: AbortSignal, ifDue = false): Promise<ModelTestRow | 'running'> {
    const { store, clock, states, ask, settingsOf } = this.parts
    const what = this.digestOf(chosen, settingsOf(areaId).connections)
    if (what === null) throw new Error(`There is no connection "${chosen.connection}"`)
    const { connection, model } = chosen
    const begun = clock.now()
    const isMine = await store.inArea(areaId, (tx) => claimModelTest(tx, { what, connection, model }, { at: begun, until: new Date(begun.getTime() + LONGEST_MS), ifDue }), 'model_tests.claim')
    if (!isMine) return 'running'
    let row: ModelTestRow | null = null
    let nextAt = begun
    try {
      const answer = await ask(areaId, chosen, signal)
      const at = clock.now()
      const problem = problemOf(answer)
      const passes = answer.kind === 'failed' && PASSES.has(answer.code)
      nextAt = new Date(at.getTime() + (problem === null ? AGAIN_AFTER_GOOD_MS : passes ? AGAIN_AFTER_AWAY_MS : AGAIN_AFTER_PROBLEM_MS))
      row = {
        what, connection, model, problem, ms: Math.max(0, at.getTime() - begun.getTime()), version: answer.model?.version ?? null,
        leftOut: answer.kind === 'answer' ? [...(answer.leftOut ?? [])] : [], costUsd: answer.costUsd, byId: by, at, nextAt,
      }
      if (answer.kind === 'answer') await states.answered(areaId, { connection, model })
      const good = passes ? await this.goodBefore(areaId, what) : null
      // it is away and not worse than before: how long it is left alone, the calls of the runs find out (`states.ts`)
      if (good === null) await store.inArea(areaId, (tx) => putModelTest(tx, row!), 'model_tests.put')
      else await store.inArea(areaId, (tx) => leaveModelTest(tx, what, nextAt), 'model_tests.leave')
      return row
    } finally {
      // the program ends, or the database was away: another one may begin at once
      if (row === null) await store.inArea(areaId, (tx) => leaveModelTest(tx, what, nextAt), 'model_tests.leave').catch(() => {})
    }
  }

  /** How a test ends that somebody else has begun, asked again and again for so many milliseconds. Null: it is not over by then. */
  async endOfOther(areaId: string, chosen: ModelChoice, within: number): Promise<ModelTestRow | null> {
    const what = this.digestOf(chosen, this.parts.settingsOf(areaId).connections)
    const until = performance.now() + within
    while (what !== null) {
      const [found] = await this.parts.store.inArea(areaId, (tx) => listModelTests(tx, what), 'model_tests.other')
      if (!found || !this.isTesting(found)) return found?.test ?? null
      if (performance.now() + LOOKS_EVERY_MS > until) return null
      await new Promise((done) => setTimeout(done, LOOKS_EVERY_MS))
    }
    return null
  }

  /** Tests each model of a list that is due. One that was never tested is due at once, and so is one whose values somebody has changed. */
  async round(areaId: string, signal?: AbortSignal): Promise<void> {
    const { store, clock, settingsOf } = this.parts
    const { connections, roles } = settingsOf(areaId)
    await store.inArea(areaId, (tx) => deleteOldLevels(tx, new Date(clock.now().getTime() - KEEP_LEVELS_MS)), 'levels.old')
    const models = new Map<string, ModelChoice>()
    // without a list nobody steps in, so nobody pays for a test
    for (const role of Object.values(roles)) if ((role.next ?? []).length > 0) for (const one of modelsInOrder(role)) {
      const what = this.digestOf(one, connections)
      if (what !== null) models.set(what, one)
    }
    if (models.size === 0) return
    const now = clock.now().getTime()
    const [known, away] = await store.inArea(areaId, async (tx) => [new Map((await listModelTests(tx)).map((one) => [one.what, one])), (await modelFacts(tx)).states] as const, 'model_tests.round')
    const due = [...models].filter(([what, { connection, model }]) => {
      const one = known.get(what)
      if (one && (one.nextAt.getTime() > now || (one.runningUntil !== null && one.runningUntil.getTime() > now))) return false
      // runs ask it already, one call after each pause
      return !away.some((state) => state.connection === connection && state.model === model && now - state.triedAt.getTime() < 60 * MINUTE)
    })
    for (let index = 0; index < due.length && !signal?.aborted; index += AT_ONCE) await Promise.all(due.slice(index, index + AT_ONCE).map(([, one]) => this.test(areaId, one, null, signal, true)))
    if (due.length > 0) await store.inArea(areaId, (tx) => deleteOldModelTests(tx, new Date(now - KEEP_MS)), 'model_tests.old')
  }

  private async goodBefore(areaId: string, what: string): Promise<ModelTestRow | null> {
    const [before] = await this.parts.store.inArea(areaId, (tx) => listModelTests(tx, what), 'model_tests.before')
    return before?.test?.problem === null ? before.test : null
  }
}

function problemOf(answer: ModelAnswer): ModelTestRow['problem'] {
  if (answer.kind === 'failed') return { code: answer.code, message: answer.message }
  if (answer.ended === 'length' && !callsTheTool(answer)) return { code: 'no_tool_call', message: 'It used up the room for its answer before it called the tool.' }
  return callsTheTool(answer) ? null : { code: 'no_tool_call', message: 'It answered, and did not call the tool that it was asked to call. An agent with tools needs a model that does.' }
}
