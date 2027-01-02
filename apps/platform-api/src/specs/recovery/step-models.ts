/**
 * TIM-3: which model a long run takes for a step, and what it does while that model is away (docs/specs/recovery-runs.md, "Which model does
 * what").
 *
 * - **The word** of the run and the step say whether the strong or the quick model is wanted (`longWorkKindFor`, the one table). Which model
 *   that is says the organisation (`ai-settings/model-words.ts`), else what its models suggest. A run keeps the models it began with
 *   (`models`) while they are offered, also when the suggestion becomes another one; what an admin chooses counts at once.
 * - **A model is away** when the organisation does not offer it any more (`not_offered`: the policy or the connection changed), or when its
 *   provider does not answer (`no_answer`). Another one that is as large does the work then. A weaker one, or one that nobody can compare,
 *   does it only where the person allowed that (`mayBeWeaker`); else the run waits.
 * - **It asks again** by a piece of its own work, one at a time: after a minute, then two, at most every ten.
 *
 * A run without a word was started before there were any, and a project on Nexgile's own model has one model: both take the default, as ever.
 *
 * Names of connections and models only; nothing here reads a key.
 */
import type { OrgTx } from '@nexgile/db'
import { longWorkKindFor, MODEL_WORD_OF_KIND, type FlagKey, type LongWorkKind, type LongWorkStep, type ModelBehindWord, type ModelsBehindWords, type ModelWord } from '@nexgile/platform-client'
import { modelCapabilityRank } from '@nexgile/shared/agent/model-router'
import { SPEC_AGENT_MODEL_AWAY } from '@nexgile/shared/specs/agent-chat-runner'
import { chosenWords, fitting, isSame, offerOf, suggestWords, type Offer, type OfferedModel } from '../../modules/ai-settings/model-words.ts'
import { agentWorkspaceOf } from '../agent-jobs/readiness.ts'
import { FULL_DEPTH_FLAG, fullDepthOf } from '../full-depth.ts'
import type { RunRow } from './store.ts'

/** The model of one piece of work of a run, as its row keeps it. */
export interface WorkModel extends ModelBehindWord {
  step: LongWorkStep
  kind: LongWorkKind
  /** The word of the run when the piece began: the next one can have another. */
  word: ModelWord
  /** The model that was wanted and was away. */
  insteadOf?: string
}

export interface AwayModel extends ModelBehindWord {
  kind: LongWorkKind
  why: 'not_offered' | 'no_answer'
  since: string
  /** Pieces of work that it did not answer, one after another. */
  tries: number
  /** When it is asked again; null: when it is offered again. */
  until: string | null
  /** A piece of work asks it now. */
  isAsked?: true
}

/** The models that a run began with. */
export type RunModels = Partial<Record<LongWorkKind, ModelBehindWord>>

export type StepModel = { model: WorkModel | null; wanted: ModelBehindWord | null } | { away: AwayModel }

const MINUTE_MS = 60_000
/** The longest wait between two questions to a model that did not answer. */
const MOST_WAIT = 10
/** A piece of work that did not fail for so long has its model: others may begin beside it. The runner itself asks again for up to two minutes. */
const ASKING_MS = 3 * MINUTE_MS
/** A provider that comes back within this time loses nobody a page: only then a weaker model begins, where it may. */
export const WEAKER_AFTER_MS = 5 * MINUTE_MS
/** A model that did not answer for so long is not waited for any longer: the run pauses, and a person is told. */
export const AWAY_AT_MOST_MS = 6 * 60 * MINUTE_MS

/** Whether `other` may do less than `wanted`: smaller by its name, or nobody can say. */
export function isWeaker(other: ModelBehindWord, wanted: ModelBehindWord): boolean {
  const [a, b] = [modelCapabilityRank(other.model), modelCapabilityRank(wanted.model)]
  return a === undefined || b === undefined || a < b
}

export interface ModelFacts {
  offer: Offer
  /** What an admin put behind the words. */
  chosen: ModelsBehindWords | null
  models: RunModels | null
  away: readonly AwayModel[]
  mayBeWeaker: boolean
  at: Date
}

const bare = ({ connection, model }: ModelBehindWord): ModelBehindWord => ({ connection, model })
const untilOf = (a: AwayModel): number => (a.until === null ? Infinity : Date.parse(a.until))

/** The model of a step now, or why the run waits. Null as `model`: nothing is on offer that says more than the default. */
export function chooseModel(step: LongWorkStep, word: ModelWord, facts: ModelFacts): StepModel {
  const { offer, chosen, models, away, mayBeWeaker, at } = facts
  const kind = longWorkKindFor(word, step)
  const key = MODEL_WORD_OF_KIND[kind]
  const wanted = chosen?.[key] ?? models?.[kind] ?? suggestWords(offer)?.[key]
  if (!wanted) return { model: null, wanted: null }
  const isOffered = offer.models.some((m) => isSame(m, wanted))
  const silent = away.find((a) => a.why === 'no_answer' && isSame(a, wanted))
  if (isOffered && (!silent || at.getTime() >= untilOf(silent))) return { model: { ...bare(wanted), step, kind, word }, wanted }
  const waits: AwayModel = isOffered
    ? silent!
    : (away.find((a) => a.why === 'not_offered' && isSame(a, wanted)) ?? { ...bare(wanted), kind, why: 'not_offered', since: at.toISOString(), tries: 0, until: null })
  const answers = (m: OfferedModel) => !isSame(m, wanted) && !away.some((a) => a.why === 'no_answer' && isSame(a, m) && at.getTime() < untilOf(a))
  const [other] = fitting(kind, offer.models.filter(answers), wanted)
  const isAllowed = other && (!isWeaker(other, wanted) || (mayBeWeaker && (!isOffered || at.getTime() - Date.parse(waits.since) >= WEAKER_AFTER_MS)))
  return isAllowed ? { model: { ...bare(other), step, kind, word, insteadOf: wanted.model }, wanted } : { away: waits }
}

type ModelsOfRun = Pick<RunRow, 'models' | 'away'>

/** The run once a piece of work began with this model: the same object when that changes nothing. One that is asked again after a silence is asked by one piece only. */
export function withStarted<R extends ModelsOfRun>(run: R, { model, wanted }: Extract<StepModel, { model: WorkModel | null }>, at: Date): R {
  if (!model || !wanted) return run
  if (isSame(run.models?.[model.kind], wanted) && !run.away.some((a) => isSame(a, model))) return run
  const models = { ...run.models, [model.kind]: bare(wanted) }
  const away = run.away
    // it is offered again
    .filter((a) => a.why === 'no_answer' || !isSame(a, model))
    .map((a) => (isSame(a, model) ? { ...a, until: new Date(at.getTime() + ASKING_MS).toISOString(), isAsked: true as const } : a))
  return { ...run, models, away }
}

/** Nobody knows when this model will be there: a person hears of it, and can say what does its work. */
export const isAwayForGood = (away: AwayModel, at: Date): boolean => away.why === 'not_offered' || at.getTime() - Date.parse(away.since) >= AWAY_AT_MOST_MS

/** The run that waits for a model. */
export const withAway = <R extends ModelsOfRun>(run: R, away: AwayModel): R => ({ ...run, away: [away, ...run.away.filter((a) => !isSame(a, away))] })

/** What the end of a piece of work says about its model: it answered, it did not, or nothing (no machine, somebody stopped it). */
export type ModelSaid = 'answered' | 'away' | 'nothing'

export function withEnded<R extends ModelsOfRun>(run: R, model: Pick<WorkModel, 'connection' | 'model' | 'kind'> | null, said: ModelSaid, at: Date): R {
  if (!model) return run
  const known = run.away.find((a) => a.why === 'no_answer' && isSame(a, model))
  const others = run.away.filter((a) => a !== known)
  if (said === 'answered') return known ? { ...run, away: others } : run
  // the next piece of work asks it
  if (said === 'nothing') return known?.isAsked ? { ...run, away: [...others, silence(known, known.tries, at)] } : run
  // it worked beside the piece that said so first
  if (known && !known.isAsked && at.getTime() < untilOf(known)) return run
  const tries = (known?.tries ?? 0) + 1
  return { ...run, away: [...others, silence({ ...bare(model), kind: model.kind, since: known?.since ?? at.toISOString() }, tries, new Date(at.getTime() + Math.min(tries, MOST_WAIT) * MINUTE_MS))] }
}

const silence = ({ connection, model, kind, since }: Pick<AwayModel, 'connection' | 'model' | 'kind' | 'since'>, tries: number, until: Date): AwayModel => ({ connection, model, kind, why: 'no_answer', since, tries, until: until.toISOString() })

/** Ends of a piece of work that say nothing about its model. */
const SAYS_NOTHING: ReadonlySet<string> = new Set(['running_limit', 'runner_time_limit', 'plan_limit', 'budget_ended', 'runner_unavailable', 'lost', 'canceled', 'feature_disabled', 'project_read_only', 'no_ai_connection', 'turn_failed', 'code_unavailable', 'target_gone'])
/** The end of an answer, and the detail of an agent job's end: the provider did not answer. */
export const MODEL_AWAY = SPEC_AGENT_MODEL_AWAY
/** The detail of an agent job's end: its model was not offered any more when it began. Nothing was asked. */
export const MODEL_GONE = 'model_not_offered'

export const modelSaid = (error: string | null): ModelSaid => (error === MODEL_AWAY ? 'away' : error !== null && SAYS_NOTHING.has(error) ? 'nothing' : 'answered')

/** What must be on for the words of a run to count. */
const SWITCHES = [FULL_DEPTH_FLAG, 'specs.model_words'] as const satisfies readonly FlagKey[]
export type SwitchOn = (key: (typeof SWITCHES)[number], who: { orgId: string; userId: string }) => boolean

/** Nobody started it yet: then there is nothing to choose a model for. */
export const wordsCount = (switchOn: SwitchOn, orgId: string, userId: string | null): boolean => userId !== null && SWITCHES.every((key) => switchOn(key, { orgId, userId }))

export type ChooseStep = (step: LongWorkStep, run: ModelsOfRun) => StepModel
const DEFAULT: StepModel = { model: null, wanted: null }

/** The models of a run now. `hosted`: the project is on Nexgile's own model, and there is one of it. */
export async function modelsOfRun(tx: OrgTx, run: Pick<RunRow, 'projectId' | 'modelWord' | 'mayBeWeaker' | 'startedBy'>, o: { switchOn: SwitchOn; hosted: boolean; at: Date }): Promise<ChooseStep> {
  const { modelWord: word, mayBeWeaker } = run
  if (word === null || o.hosted || !wordsCount(o.switchOn, tx.orgId, run.startedBy)) return () => DEFAULT
  const { words: chosen } = await chosenWords(tx)
  const offer = await offerOf(tx, await agentWorkspaceOf(tx, run.projectId))
  return (step, { models, away }) => chooseModel(step, word, { offer, chosen, models, away, mayBeWeaker, at: o.at })
}

/** Whether a model may still be asked for this project: work can wait for an hour before it begins. */
export async function isStillOffered(tx: OrgTx, projectId: string, model: ModelBehindWord): Promise<boolean> {
  return (await offerOf(tx, await agentWorkspaceOf(tx, projectId))).models.some((m) => isSame(m, model))
}

/** The model of a piece of long work that stands by itself, by its word; null: the default. A person sees how it ends, so nothing waits. */
export async function modelOfStep(tx: OrgTx, projectId: string, word: ModelWord, step: LongWorkStep): Promise<WorkModel | null> {
  const { words: chosen } = await chosenWords(tx)
  const offer = await offerOf(tx, await agentWorkspaceOf(tx, projectId))
  const found = chooseModel(step, word, { offer, chosen, models: null, away: [], mayBeWeaker: true, at: new Date(0) })
  return 'model' in found ? found.model : null
}

/** The same for the kind of agent job that is one step: its job has the word. */
export const modelByStep = (step: LongWorkStep) => async (tx: OrgTx, job: { projectId: string; modelWord?: ModelWord | null }): Promise<ModelBehindWord | null> => (job.modelWord ? modelOfStep(tx, job.projectId, job.modelWord, step) : null)

/** The model that sorts code: nobody says a word for it, so it is that of Recommended. */
export const sortingModel = async (tx: OrgTx, projectId: string): Promise<ModelBehindWord | null> => (fullDepthOf(tx.orgId) ? modelOfStep(tx, projectId, 'recommended', 'sort_code') : null)

/** The model that was given to a piece of a run, when its agent job begins. */
export async function givenModel(tx: OrgTx, projectId: string, model: WorkModel | null | undefined): Promise<ModelBehindWord | 'gone' | null> {
  if (!model) return null
  return (await isStillOffered(tx, projectId, model)) ? bare(model) : 'gone'
}
