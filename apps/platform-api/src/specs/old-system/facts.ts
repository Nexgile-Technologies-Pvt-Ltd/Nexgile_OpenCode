/**
 * OLD-1: how far an old system is, asked of the services that its steps are of: every number is the one that the page of its
 * step shows, and nothing is counted in another way. A step whose numbers cannot be read is `unavailable`, and the others
 * stand all the same (a savepoint for each).
 */
import type { OrgTx } from '@nexgile/db'
import { OLD_SYSTEM_LIMITS, type FlagKey, type OldSystem, type OldSystemNumbers, type OldSystemStep, type OldSystemStepName, type OldSystemStepOf } from '@nexgile/platform-client'
import type { Logger } from '../../observability/logger.ts'
import { CODE_SORTS_FLAG } from '../code-sorts/events.ts'
import { numbersOf } from '../code-sorts/service.ts'
import { countPieces, readSort, repositoriesOf as sortedRepositories, type SortRow } from '../code-sorts/store.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { OLD_SPECS_FLAG } from '../old-specs/events.ts'
import { OLD_SPECS_FROM_CODE_FLAG } from '../old-specs/rules-kind.ts'
import { comparisonNumbers, lookedRules, type Rules } from '../old-specs/service.ts'
import { readPlan, type PlanRow } from '../old-specs/store.ts'
import { OLD_SYSTEM_FILES_FLAG } from '../old-system-files/events.ts'
import { publishedOf } from '../old-system-files/store.ts'
import { peopleOf } from '../parity/reads.ts'
import { RECOVERY_FLAG, runList } from '../recovery/service.ts'
import { readActiveRun, readRepositories, readRun, type RunRow } from '../recovery/store.ts'
import { sumDocuments } from '../recovery/work-store.ts'
import { askedAbout } from '../rule-checks/read.ts'
import { RULE_CHECKS_FLAG } from '../rule-checks/service.ts'
import { RULE_SAMPLES_FLAG } from '../rule-samples/events.ts'
import { sampleHeads } from '../rule-samples/read.ts'
import { samplesOf } from '../rule-samples/store.ts'
import { rulesWithCode } from '../rule-verdicts/evidence.ts'
import { countChecked } from '../rule-verdicts/marks.ts'
import { openVerdicts } from '../rule-verdicts/store.ts'
import { RULE_VERDICTS_FLAG } from '../rule-verdicts/work.ts'
import { SECOND_LOOK_FLAG } from '../second-look/store.ts'
import { checkStep, compareStep, expertsStep, nextOf, nextOfWriting, publishStep, readStep, sortStep, unavailable, writeStep, type ByHand, type Next, type Steps } from './steps.ts'
import { countRulesOf, featuresOf, filesByLanguage, freeRepositories, hasEarlierRun, listSystems, namesOf, newestRunId, placesOf, repositoriesOf, rulesWaiting, secondLooks, sortsWith, spentOn, textsToAccept, type SystemRepository, type SystemRow } from './store.ts'

export interface FactsEnv {
  now: () => number
  logger: Pick<Logger, 'warn'>
  /** A switch for the person who looks, or who allowed the steps to go on by themselves. */
  flagEnabled: (key: FlagKey) => boolean
  /** Tests only: throws for the step that should not answer. */
  beforeStep?: (step: OldSystemStepName) => void
}

export interface SystemFacts {
  repositories: SystemRepository[]
  steps: Steps
  next: Next | null
  /** What there is to go on with. */
  sorts: SortRow[]
  run: RunRow | null
  checkRun: RunRow | null
  plan: PlanRow | null
  /** How far the comparison is with the rules of the code. Read once: with thousands of rules this is the most of what the page costs. */
  looked: () => Promise<Rules>
  /** What the steps that cost money by themselves cost until now, and the second looks. */
  paidUsd: number
  looksUsd: number
}

/** A person as the page of the old system names them; null for one whose account is gone. */
export function personOf(people: Awaited<ReturnType<typeof peopleOf>>, id: string | null): OldSystem['createdBy'] {
  const p = people(id)
  return p ? { id: p.id, name: p.name?.slice(0, 200) ?? null } : null
}

export const stepsOf = (s: Steps): OldSystemStep[] => [s.read, s.sort, s.write, s.check, s.compare, s.experts, s.publish]

/** Of each run the first feature in which its words wait, in the order of the review bar. */
async function firstOfEach(tx: OrgTx, runs: ReadonlyArray<{ runId: string; rules: number; documentIds: readonly string[] }>): Promise<NonNullable<OldSystemNumbers<'check'>['rules']>['toAcceptIn']> {
  const names = await namesOf(tx, runs.flatMap((r) => r.documentIds))
  return runs.flatMap(({ runId, rules, documentIds }) => {
    const [feature] = documentIds.flatMap((id) => names.get(id)?.name ?? []).toSorted((a, b) => (a < b ? -1 : 1))
    return feature === undefined ? [] : [{ runId, rules, feature }]
  })
}

/** The first answer again; what fails is asked anew. */
function readOnce<T>(read: () => Promise<T>): () => Promise<T> {
  let answer: { value: T } | null = null
  return async () => (answer ??= { value: await read() }).value
}

export const factsOf = async (env: FactsEnv, tx: OrgTx, system: SystemRow): Promise<SystemFacts> => (await read(env, tx, system, false)) as SystemFacts

/**
 * The same for who asks only which step is next. When it is the sorting or the writing, the steps after them are not read: they go
 * through every rule with its lines of code, half a second for 8,000 rules, and nothing in them changes the answer.
 */
export const nextOrFacts = (env: FactsEnv, tx: OrgTx, system: SystemRow): Promise<SystemFacts | { next: Next; steps: null }> => read(env, tx, system, true)

async function read(env: FactsEnv, tx: OrgTx, system: SystemRow, isNextEnough: boolean): Promise<SystemFacts | { next: Next; steps: null }> {
  const { projectId } = system
  const repositories = await repositoriesOf(tx, system.id)
  const ids = repositories.map((r) => r.id)
  const isOn = env.flagEnabled
  const one = async <N extends OldSystemStepName>(step: N, read: () => Promise<OldSystemStepOf<N>>): Promise<OldSystemStepOf<N>> => {
    await tx.named('specs.old_system.step_begin')`savepoint old_system_step`
    try {
      env.beforeStep?.(step)
      const value = await read()
      await tx.named('specs.old_system.step_end')`release savepoint old_system_step`
      return value
    } catch (err) {
      await tx.named('specs.old_system.step_undo')`rollback to savepoint old_system_step`
      env.logger.warn('A step of an old system could not be read', { event: 'specs.old_system.step_failed', step, system_id: system.id, err })
      return unavailable(step)
    }
  }

  const sorts: SortRow[] = []
  for (const id of await sortsWith(tx, ids)) sorts.push((await readSort(tx, id))!)
  const runId = await newestRunId(tx, projectId, ids)
  const run = runId === null ? null : await readRun(tx, runId)
  const checkRunId = await newestRunId(tx, projectId, ids, 'check')
  const checkRun = checkRunId === null ? null : await readRun(tx, checkRunId)
  const byHand: ByHand = {
    write: (run?.state === 'planned' || run?.state === 'paused') && (await hasEarlierRun(tx, projectId, ids, run)),
    // the steps say what a check may cost in the moment that they start it
    check: checkRun?.state === 'planned' && checkRun.budgetUsd !== null,
  }
  const plan = system.handbookId === null ? null : await readPlan(tx, system.handbookId, { projectId })

  const readCode = await one('read', async () => {
    const mine = new Set(ids)
    const sorted = (await sortedRepositories(tx, sorts.map((s) => s.id))).filter((r) => mine.has(r.repositoryId))
    const others = new Set(ids.filter((id) => !sorted.some((r) => r.repositoryId === id)))
    const planned = run && others.size > 0 ? (await readRepositories(tx, run.id)).filter((r) => others.has(r.id) && r.error === null) : []
    return readStep({
      isOn: isOn(CODE_SORTS_FLAG),
      repositories: ids.length,
      sorted,
      languages: await filesByLanguage(tx, ids),
      planned: planned.length === 0 ? null : { files: planned.reduce((n, r) => n + (r.files ?? 0), 0), repositories: planned.length, truncated: planned.some((r) => r.truncated) },
    })
  })
  const sort = await one('sort', async () => {
    const counted = Map.groupBy(await countPieces(tx, sorts.map((s) => s.id), ids), (c) => c.sortId)
    return sortStep({
      isOn: isOn(CODE_SORTS_FLAG),
      sorts: sorts.map(({ id, state, pause }) => {
        const n = numbersOf(counted.get(id) ?? [])
        const { business, technical, mixed } = n.kinds
        return {
          id,
          state,
          pause,
          pieces: n.all.pieces,
          waiting: n.waiting.pieces,
          person: n.person.pieces,
          sorted: business.pieces + technical.pieces + mixed.pieces,
          lines: { sorted: business.lines + technical.lines + mixed.lines, business: business.lines + mixed.lines },
        }
      }),
    })
  })

  // its features and their rules: three steps count them, and what one of them read counts for the next
  const features = readOnce(async () => featuresOf(tx, projectId, ids, (await listSystems(tx, projectId)).length === 1 && (await freeRepositories(tx, projectId)).length === 0))
  const rulesOfNow = readOnce(async () => {
    await syncProjectRules(tx, projectId, new Date(env.now()))
    return countRulesOf(tx, await features())
  })
  const write = await one('write', async () => {
    const { rules, withRules } = await rulesOfNow()
    const isOver = run !== null && (run.state === 'done' || run.state === 'stopped' || run.state === 'failed')
    const areas = run && (await runList(tx, [run]))[0]!.areas
    return writeStep({
      isOn: isOn(RECOVERY_FLAG),
      rules,
      features: withRules.length,
      run: run && { id: run.id, state: run.state, pause: run.pause, hasTree: run.treeVersion > 0, areas: { all: areas!.waiting + areas!.running + areas!.done + areas!.failed, done: areas!.done, failed: areas!.failed }, toReview: (await sumDocuments(tx, run.id, isOver)).toReview.documents, startedBy: personOf(await peopleOf(tx, [run.startedBy]), run.startedBy) },
      toAccept: { ...(await textsToAccept(tx, run?.id ?? null)), rulesWaiting: await rulesWaiting(tx, run?.id ?? null) },
    })
  })
  const on = { sort: isOn(CODE_SORTS_FLAG), write: isOn(RECOVERY_FLAG) }
  if (isNextEnough && ids.length > 0) {
    const next = nextOfWriting({ read: readCode, sort, write }, on, byHand)
    if (next !== null && next !== 'later') return { next, steps: null }
  }

  // the comparison asks for all rules of the project with their code, and the check then for some of the same
  const isCompared = plan !== null && isOn(OLD_SPECS_FROM_CODE_FLAG)
  const withCode = readOnce(async () => {
    await syncProjectRules(tx, projectId, new Date(env.now()))
    return rulesWithCode(tx, projectId)
  })
  const looked = readOnce(async () => plan && (await lookedRules(tx, plan, { rulesOn: isOn(OLD_SPECS_FROM_CODE_FLAG) }, new Date(env.now()), withCode)))
  let looksUsd = 0
  const check = await one('check', async () => {
    const { withRules } = await rulesOfNow()
    const { costUsd, ...looks } = await secondLooks(tx, withRules)
    looksUsd = costUsd
    const rules = isOn(RULE_VERDICTS_FLAG) ? await countChecked(tx, projectId, withRules, isCompared ? await withCode() : undefined) : null
    return checkStep({
      isOn: isOn(SECOND_LOOK_FLAG),
      rules: rules && { ...rules, personIn: rules.personIn.slice(0, OLD_SYSTEM_LIMITS.runsNamed), toAcceptIn: await firstOfEach(tx, rules.toAcceptIn.slice(0, OLD_SYSTEM_LIMITS.runsNamed)), rewordedFirst: await placesOf(tx, rules.rewordedFirst) },
      run: checkRun && { id: checkRun.id, state: checkRun.state, pause: checkRun.pause },
      isWriting: run?.state === 'running' && (await openVerdicts(tx, run.id)).open > 0,
      features: withRules.length,
      looks,
    })
  })
  const compare = await one('compare', async () => compareStep({ isOn: isOn(OLD_SPECS_FLAG) && isOn('specs.agent_drafting'), plan: plan && { id: plan.id, name: plan.name, state: plan.state, pause: plan.pause, ...(await comparisonNumbers(tx, plan, new Date(env.now()), looked)) } }))
  const experts = await one('experts', async () => {
    const samples = isOn(RULE_SAMPLES_FLAG) ? await sampleHeads(tx, await samplesOf(tx, projectId, ids, 1)) : []
    return expertsStep({ isOn: isOn(RULE_CHECKS_FLAG), ...(await askedAbout(tx, projectId, new Set(await features()))), sample: samples[0] ?? null })
  })
  const publish = await one('publish', async () => publishStep({ isOn: isOn(OLD_SYSTEM_FILES_FLAG), ...(await publishedOf(tx, system.id, new Date(env.now()))) }))
  const steps: Steps = { read: readCode, sort, write, check, compare, experts, publish }
  // a project has one run at a time: while one is at work for another system, no check can be planned
  const active = await readActiveRun(tx, projectId)
  const isFree = active === null || active.id === checkRun?.id

  return {
    repositories,
    steps,
    next: ids.length === 0 ? null : nextOf(steps, { ...on, check: isFree && isOn(RECOVERY_FLAG) && isOn(RULE_VERDICTS_FLAG), compare: isOn(OLD_SPECS_FLAG) && isOn('specs.agent_drafting') }, byHand),
    sorts,
    run,
    checkRun,
    plan,
    looked,
    paidUsd: await spentOn(tx, projectId, ids, system.handbookId),
    looksUsd,
  }
}
