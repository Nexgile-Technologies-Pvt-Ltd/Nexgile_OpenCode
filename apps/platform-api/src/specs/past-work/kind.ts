/**
 * PAS-1: the agent job `read_past_work`: a quick model says what pieces of merged work were and puts items together, and the
 * project's own model names the phases of a product (`@nexgile/spec-model/past-work`, docs/specs/work-items.md#the-work-that-is-already-done).
 *
 * - Only the work of a reading creates it (work.ts); SAG-01's create route does not list the kind.
 * - The agent reads its prompt and nothing else (`noFiles`): what a title of the history asks for is not done.
 * - What it says is a proposal with its sources and becomes no work item here. An answer counts only for what still waits for one;
 *   an unknown key, a second mention, or a title that names nothing counts not at all.
 */
import type { OrgTx } from '@nexgile/db'
import { PAST_WORK_LIMITS } from '@nexgile/platform-client'
import { EARS_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import {
  buildGatherPastWorkPrompt,
  buildPastWorkPhasesPrompt,
  buildReadPastWorkPrompt,
  PAST_WORK_PROMPT_LIMITS,
  parseGatherPastWork,
  parsePastWorkPhases,
  parseReadPastWork,
} from '@nexgile/spec-model/past-work'
import { quickModelOf } from '../agent-chat/models.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { liveFeatures } from '../feature-tree.ts'
import { projectWritingStandard } from '../templates.ts'
import type { PastWorkEnv } from './env.ts'
import { CAREFUL_JOBS } from './estimate.ts'
import { phasesFrom, toldSections } from './phases.ts'
import { placed, type PhaseTask } from './phasing.ts'
import { agreedFeatures, Features, low, worksToRead } from './reading.ts'
import {
  insertItems,
  insertPhases,
  itemsById,
  itemsWithoutPhase,
  jobOf,
  moveSources,
  newFeatureNames,
  phasesOf,
  putIntoPhases,
  readJobs,
  readPastWork,
  renameFeatures,
  setAnswered,
  setGathered,
  settleBundles,
  sourcesOfBundles,
  type ItemRow,
  type JobRow,
  type PastWorkRow,
  type PastWorkStep,
} from './store.ts'
import { gatheredTo, phaseTaskOf } from './work.ts'

export const READ_PAST_WORK_KIND = 'read_past_work'
/** Names of features that were given before, in a prompt that reads more work. */
const NAMES = 60

interface PastWorkReport extends Record<string, unknown> {
  kind: typeof READ_PAST_WORK_KIND
  pastWorkId: string
  step: PastWorkStep
  counts: { works: number; answered?: number }
}

/** What `onResult` needs from the time the prompt was made. */
type Asked =
  | { step: 'read'; bundles: Map<string, string>; features: Map<string, { id: string; name: string }> }
  | { step: 'gather'; items: Map<string, string> }
  | { step: 'phases'; task: PhaseTask; names: string[]; features: Map<string, string | null> }

const day = (at: Date) => at.toISOString().slice(0, 10)

/** The features of the project by their titles, for a name that is one of them. */
const featuresByTitle = async (tx: OrgTx, projectId: string) => new Map((await liveFeatures(tx, projectId)).map((f) => [low(f.title), f]))

async function ask(tx: OrgTx, past: PastWorkRow, mine: JobRow, language: string): Promise<{ prompt: string; asked: Asked }> {
  if (mine.step === 'read') {
    const sources = await sourcesOfBundles(tx, mine.subjectIds)
    if (sources.length === 0) throw new AgentJobTargetGone('nothing_to_read')
    const features = await Features.of(tx, past.projectId)
    const { works, bundles } = worksToRead(sources, features)
    return {
      prompt: buildReadPastWorkPrompt({ works, features: features.list, names: await newFeatureNames(tx, past.id, NAMES), language }),
      asked: { step: 'read', bundles, features: new Map(features.list.slice(0, PAST_WORK_PROMPT_LIMITS.features).map((f) => [f.key, f])) },
    }
  }
  if (mine.step === 'gather') {
    const items = (await itemsById(tx, mine.subjectIds)).filter((i) => !i.gathered)
    if (items.length === 0 || past.gatherShare === null) throw new AgentJobTargetGone('nothing_to_gather')
    const keys = new Map(items.map((i, n) => [`I${n + 1}`, i]))
    return {
      prompt: buildGatherPastWorkPrompt({ feature: items[0]!.featureName, items: [...keys].map(([key, i]) => ({ key, day: day(i.from), title: i.title })), about: gatheredTo(items.length, past.gatherShare), language }),
      asked: { step: 'gather', items: new Map([...keys].map(([key, i]) => [key, i.id])) },
    }
  }
  const task = await phaseTaskOf(tx, past, await itemsWithoutPhase(tx, past.id))
  if (task.sections.length === 0) throw new AgentJobTargetGone('nothing_to_phase')
  const live = await featuresByTitle(tx, past.projectId)
  const agreed = await agreedFeatures(tx, past.projectId, new Set(live.keys()))
  const features = [...[...live.values()].map((f) => ({ id: f.id, title: f.title })), ...agreed.map((f) => ({ id: null, title: f.title }))]
  const known = new Set(features.map((f) => low(f.title)))
  const given = (await newFeatureNames(tx, past.id, PAST_WORK_PROMPT_LIMITS.names)).filter((name) => !known.has(low(name)))
  // names that were made up beside the project's own, which one of them may mean
  const names = given.length === 0 ? [] : [...given, ...features.map((f) => f.title)].slice(0, PAST_WORK_PROMPT_LIMITS.names)
  return {
    prompt: buildPastWorkPhasesPrompt({ sections: toldSections(task.sections), before: task.before?.name ?? null, most: task.most, names, language }),
    asked: { step: 'phases', task, names, features: new Map(features.map((f) => [f.title, f.id])) },
  }
}

const featureOf = (i: ItemRow) => ({ featureId: i.featureId, featureName: i.featureName })
const span = (days: readonly Date[]) => ({ from: new Date(Math.min(...days.map((d) => d.getTime()))), to: new Date(Math.max(...days.map((d) => d.getTime()))) })

/** Keeps what an answer holds; how much that is, or null when there is no usable answer. */
async function keep(tx: OrgTx, past: PastWorkRow, asked: Asked, reply: string, at: Date): Promise<number | null> {
  if (asked.step === 'read') {
    const answer = parseReadPastWork(reply, [...asked.bundles.keys()], [...asked.features.keys()])
    if (!answer || answer.items.length + answer.notTold.size === 0) return null
    const byTitle = await featuresByTitle(tx, past.projectId)
    const live = new Map([...byTitle.values()].map((f) => [f.id, f.title]))
    const waiting = Map.groupBy(await sourcesOfBundles(tx, [...asked.bundles.values()]), (s) => s.bundle)
    const items: Array<Omit<ItemRow, 'phaseId'>> = []
    const settled: Parameters<typeof settleBundles>[1][number][] = []
    for (const { works, feature, title } of answer.items) {
      const bundles = works.map((key) => asked.bundles.get(key)!).filter((b) => waiting.has(b))
      if (bundles.length === 0) continue
      // the page of an agreed feature may have been accepted while the agent read
      const meant = feature && ('key' in feature ? asked.features.get(feature.key)! : { id: '', name: feature.name })
      const featureId = !meant ? null : live.has(meant.id) ? meant.id : (byTitle.get(low(meant.name))?.id ?? null)
      const id = Bun.randomUUIDv7()
      items.push({ id, title, featureId, featureName: featureId === null ? (meant?.name ?? null) : live.get(featureId)!, gathered: false, ...span(bundles.flatMap((b) => waiting.get(b)!.map((s) => s.at))) })
      settled.push(...bundles.map((bundle) => ({ bundle, itemId: id, leftOut: null })))
    }
    for (const [key, leftOut] of answer.notTold) settled.push({ bundle: asked.bundles.get(key)!, itemId: null, leftOut })
    await insertItems(tx, past, items, at)
    await settleBundles(tx, settled)
    return settled.length
  }
  if (asked.step === 'gather') {
    const answer = parseGatherPastWork(reply, [...asked.items.keys()])
    if (!answer || answer.length === 0) return null
    const there = new Map((await itemsById(tx, [...asked.items.values()])).filter((i) => !i.gathered && i.phaseId === null).map((i) => [i.id, i]))
    const moves: Array<{ from: string; to: string }> = []
    const news: Array<Omit<ItemRow, 'phaseId'>> = []
    for (const { items, title } of answer) {
      const old = items.flatMap((key) => there.get(asked.items.get(key)!) ?? [])
      if (old.length < 2) continue
      const id = Bun.randomUUIDv7()
      news.push({ id, title, ...featureOf(old[0]!), gathered: true, ...span(old.flatMap((i) => [i.from, i.to])) })
      moves.push(...old.map((i) => ({ from: i.id, to: id })))
    }
    await insertItems(tx, past, news, at)
    await moveSources(tx, moves)
    const moved = new Set(moves.map((m) => m.from))
    await setGathered(tx, [...there.keys()].filter((id) => !moved.has(id)))
    return there.size
  }
  const { task, names, features } = asked
  const answer = parsePastWorkPhases(reply, task.sections.length, task.most + Number(task.before !== null), names)
  if (!answer) return null
  const known = await phasesOf(tx, past.id)
  const made = placed(phasesFrom(task.sections, answer.phases), task.before, known)
  // one more than fits, because the first did not go on with the phase before it
  if (known.length + made.phases.length > PAST_WORK_LIMITS.phases) return null
  await insertPhases(tx, past, made.phases, at)
  await putIntoPhases(tx, made.items)
  await renameFeatures(tx, past.id, [...answer.same].filter(([from]) => !features.has(from)).map(([from, to]) => ({ from, to, featureId: features.get(to) ?? null })))
  return 1
}

export function readPastWorkKind(envOf: () => PastWorkEnv): AgentJobKind {
  return {
    kind: READ_PAST_WORK_KIND,
    automatable: false,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (input.source !== 'automation' || !input.pastWork) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, { ...actor, source: 'person' }, 'document.edit', { projectId: input.projectId })
      const { pastWorkId, step, works } = input.pastWork
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: READ_PAST_WORK_KIND, pastWorkId, step, counts: { works } } satisfies PastWorkReport }
    },

    async buildRequest(tx, job, { modelWords }) {
      const env = envOf()
      const { orgId, projectId, requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!env.flagEnabled({ orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const mine = await jobOf(tx, job.id)
      const past = mine && (await readPastWork(tx, mine.pastWorkId))
      if (!past) throw new AgentJobTargetGone('past_work_deleted')
      const { language } = await projectWritingStandard(tx, projectId)
      const { prompt, asked } = await ask(tx, past, mine, EARS_LANGUAGES[language].englishName)
      // the phases are one short question about the whole history: for that one the project's own model thinks
      const model = mine.step === 'phases' ? null : await quickModelOf(tx, projectId, modelWords)
      const thinking = mine.step === 'phases' ? undefined : mine.step === 'read' && (await readJobs(tx, past, mine.id)) < CAREFUL_JOBS ? 'low' : 'off'
      return { prompt, context: asked, noFiles: true, ...(model ? { model } : {}), ...(thinking ? { thinking } : {}) }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const asked = raw as Asked
      const { orgId, requestedBy } = job
      if (!env.flagEnabled({ orgId, ...(requestedBy ? { userId: requestedBy } : {}) })) return { error: 'feature_disabled', status: 'canceled' }
      const kept = await env.db.withOrg(
        orgId,
        async (tx) => {
          const found = await jobOf(tx, job.id)
          const past = found && (await readPastWork(tx, found.pastWorkId, { lock: true }))
          const mine = past && (await jobOf(tx, job.id))
          if (!mine) return 'gone' as const
          const answered = await keep(tx, past, asked, result.reply, new Date(env.now()))
          if (answered !== null) await setAnswered(tx, mine.id, answered)
          return answered
        },
        { name: 'specs.past_work.keep_answer' },
      )
      if (kept === 'gone') return { error: 'canceled', status: 'canceled' }
      if (kept === null) return { error: 'no_verdict', detail: 'no_past_work_block' }
      await saveReport(jobs, job, (r) => ({ ...r, counts: { ...(r as PastWorkReport).counts, answered: kept } }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}
