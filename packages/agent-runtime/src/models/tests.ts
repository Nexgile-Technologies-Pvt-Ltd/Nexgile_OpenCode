/**
 * The test of a model (MDL-2): one small question with a tool, with the values that the model has in its role. A model steps in for another one only
 * when its last test was good. The program asks by itself, before anybody needs the model, and once a day after that. A person can ask at once, and
 * hears more: whether it answers in a shape, reads a picture, and sends its words while it writes them (`questions.ts`).
 */
import type { Clock, ModelAnswer, ModelFailure } from '../contracts/index.ts'
import { claimModelTest, deleteOldLevels, deleteOldModelTests, deleteOldModelVersions, leaveModelTest, listModelTests, modelFacts, type ModelTestRow, type ModelTestState, putModelTest, type Store } from '../store/index.ts'
import { createModelClient, IN_LINE_OF_A_TEST_MS, type ModelClientParts } from './client.ts'
import { listedModel } from './price-list.ts'
import { type AskModel, callsTheTool, type ModelLines, type ModelTried, tryModel, whyNoTool } from './questions.ts'
import { type ModelChoice, type ModelSettings, modelsOfLevels, type NextModel } from './settings.ts'
import { digestOfTest, testedAs, type TestedAs } from './test-of.ts'
import type { ModelStates } from './states.ts'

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
/** Longer than the page "Quality" looks back. */
const KEEP_VERSIONS_MS = 400 * 24 * 60 * MINUTE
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

/** What a test of a model has found out. */
export interface ModelFound extends Pick<ModelTestRow, 'problem' | 'ms' | 'version' | 'leftOut' | 'costUsd'> {
  /** The model is away now, or stopped: that says nothing about whether it can do the work. */
  passes: boolean
  lines: ModelLines
}

export interface ModelTestsParts {
  store: Store
  clock: Clock
  states: Pick<ModelStates, 'answered'>
  /** Asks one model of the area alone (`askOne`). */
  ask(areaId: string, chosen: ModelChoice, signal?: AbortSignal): AskModel
  settingsOf(areaId: string): { connections: ModelSettings['connections']; roles: Readonly<Record<string, ModelChoice>> }
}

/** Asks one model alone, whatever role it has. */
export function askOne(parts: Omit<ModelClientParts, 'settings' | 'reserveTested' | 'states'> & { connectionsOf(areaId: string): ModelSettings['connections'] }): ModelTestsParts['ask'] {
  const { connectionsOf, tell, ...others } = parts
  let count = 0
  const asked = new Map<string, ModelChoice>()
  const client = createModelClient({
    ...others,
    inLineMs: IN_LINE_OF_A_TEST_MS,
    settings: ({ areaId }) => ({ exchangeRates: {}, connections: connectionsOf(areaId), areas: { [areaId]: Object.fromEntries(asked) } }),
    reserveTested: () => Promise.resolve(false),
    // the test finds out by itself whether the model takes pictures. No agent lost one
    tell: (notice) => (notice.code === 'no_pictures' ? Promise.resolve() : tell(notice)),
  })
  return (areaId, { next: _next, slowAfter: _slowAfter, ...chosen }, signal) =>
    async (question, { reader, withPictures } = {}) => {
      const role = `test-${++count}`
      asked.set(role, withPictures ? { ...chosen, sees: true } : chosen)
      try {
        return await client.call({ ...question, areaId, role, textsOf: [] }, signal, reader)
      } finally {
        asked.delete(role)
      }
    }
}

/** Tries a model of the area as `questions.ts` says. The page and the command `try-models` both do it here. */
export async function tryOne(ask: ModelTestsParts['ask'], areaId: string, connections: ModelSettings['connections'], chosen: ModelChoice, { signal, onlyFirst = false }: { signal?: AbortSignal | undefined; onlyFirst?: boolean } = {}): Promise<ModelTried> {
  const connection = connections[chosen.connection]
  const listed = onlyFirst || !connection || connection.kind === 'on-this-machine' ? null : await listedModel(connection, chosen.knownAs ?? chosen.model, chosen.model)
  return tryModel(ask(areaId, chosen, signal), { onlyFirst, sees: chosen.sees ?? listed?.sees ?? null })
}

export class ModelTests {
  constructor(private readonly parts: ModelTestsParts) {}

  digestOf(chosen: ModelChoice, connections: ModelSettings['connections'], as: TestedAs = 'writes'): string | null {
    return Object.hasOwn(connections, chosen.connection) ? digestOfTest(connections[chosen.connection]!, chosen, as) : null
  }

  /** What is known of the models of an area, by the digest of what was tested. */
  async known(areaId: string): Promise<ReadonlyMap<string, ModelTestState>> {
    return new Map((await this.parts.store.inArea(areaId, (tx) => listModelTests(tx), 'model_tests.known')).map((one) => [one.what, one]))
  }

  /** Somebody tests it now, here or in another copy of the program. */
  isTesting({ runningUntil }: Pick<ModelTestState, 'runningUntil'>): boolean {
    return runningUntil !== null && runningUntil > this.parts.clock.now()
  }

  /** `running`: somebody tests it in this moment. `by` null: the program by itself, which asks only whether the model can work at all. */
  test(areaId: string, chosen: ModelChoice, by: string | null, signal?: AbortSignal, ifDue = false): Promise<ModelTestRow | 'running'> {
    const { states, ask, settingsOf } = this.parts
    return this.testWith(areaId, chosen, { by, ifDue }, async () => {
      const { first, firstMs, lines, costUsd } = await tryOne(ask, areaId, settingsOf(areaId).connections, chosen, { signal, onlyFirst: by === null })
      if (first.kind === 'answer') await states.answered(areaId, { connection: chosen.connection, model: chosen.model })
      return {
        problem: problemOf(first), passes: first.kind === 'failed' && PASSES.has(first.code), ms: firstMs, version: first.model?.version ?? null,
        leftOut: first.kind === 'answer' ? [...(first.leftOut ?? [])] : [], costUsd, lines,
      }
    })
  }

  /** Keeps what `work` finds out about a model, which one caller at a time does. For a model of a search, whoever has it asks it (`search/try.ts`). */
  async testWith(areaId: string, chosen: ModelChoice, { by, as = 'writes', ifDue = false }: { by: string | null; as?: TestedAs; ifDue?: boolean }, work: () => Promise<ModelFound>): Promise<ModelTestRow | 'running'> {
    const { store, clock, settingsOf } = this.parts
    const what = this.digestOf(chosen, settingsOf(areaId).connections, as)
    if (what === null) throw new Error(`There is no connection "${chosen.connection}"`)
    const { connection, model } = chosen
    const begun = clock.now()
    const isMine = await store.inArea(areaId, (tx) => claimModelTest(tx, { what, connection, model }, { at: begun, until: new Date(begun.getTime() + LONGEST_MS), ifDue }), 'model_tests.claim')
    if (!isMine) return 'running'
    let row: ModelTestRow | null = null
    let nextAt = begun
    try {
      const { passes, lines, ...found } = await work()
      const at = clock.now()
      nextAt = new Date(at.getTime() + (found.problem === null ? AGAIN_AFTER_GOOD_MS : passes ? AGAIN_AFTER_AWAY_MS : AGAIN_AFTER_PROBLEM_MS))
      row = { what, connection, model, ...found, byId: by, at, nextAt, lines: Object.fromEntries(Object.entries(lines).map(([question, line]) => [question, { ...line, at: at.toISOString() }])) }
      const good = passes ? await this.goodBefore(areaId, what) : null
      // it is away and not worse than before: how long it is left alone, the calls of the runs find out (`states.ts`)
      if (good === null) return await store.inArea(areaId, (tx) => putModelTest(tx, row!), 'model_tests.put')
      await store.inArea(areaId, (tx) => leaveModelTest(tx, what, nextAt), 'model_tests.leave')
      return row
    } finally {
      // the program ends, or the database was away: another one may begin at once
      if (row === null) await store.inArea(areaId, (tx) => leaveModelTest(tx, what, nextAt), 'model_tests.leave').catch(() => {})
    }
  }

  /** How a test ends that somebody else has begun, asked again and again for so many milliseconds. Null: it is not over by then. */
  async endOfOther(areaId: string, chosen: ModelChoice, within: number, as?: TestedAs): Promise<ModelTestRow | null> {
    const what = this.digestOf(chosen, this.parts.settingsOf(areaId).connections, as)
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
  }

  /** What was written down about models that no setting has any more. One that has no list is tested by hand alone, and its test stays. */
  async clean(areaId: string): Promise<void> {
    const { store, clock, settingsOf } = this.parts
    const before = (ms: number): Date => new Date(clock.now().getTime() - ms)
    const { connections, roles } = settingsOf(areaId)
    const used = Object.entries(roles).flatMap(([role, choice]) => everyModel(choice).flatMap((one) => this.digestOf(one, connections, testedAs(role, one)) ?? []))
    await store.inArea(areaId, async (tx) => {
      await deleteOldLevels(tx, before(KEEP_LEVELS_MS))
      await deleteOldModelTests(tx, before(KEEP_MS), used)
      await deleteOldModelVersions(tx, before(KEEP_VERSIONS_MS), Object.values(roles).flatMap(everyModel))
    }, 'model_tests.old')
  }

  private async goodBefore(areaId: string, what: string): Promise<ModelTestRow | null> {
    const [before] = await this.parts.store.inArea(areaId, (tx) => listModelTests(tx, what), 'model_tests.before')
    return before?.test?.problem === null ? before.test : null
  }
}

function problemOf(answer: ModelAnswer): ModelTestRow['problem'] {
  if (answer.kind === 'failed') return { code: answer.code, message: answer.message }
  return callsTheTool(answer) ? null : { code: 'no_tool_call', message: whyNoTool(answer) }
}
