/**
 * Studio proposes a model for an agent of a draft (BLD-2, docs/agents/models.md#studio-proposes-one). What must be so and how hard the work is comes from a program
 * (`@nexgile/agent-spec/pick-model`), at once and without any model. Only when somebody asks for it does a model of the company say how hard the work is, or do the tests of the project
 * run with each of the three. Both are orders for a connected Runtime, in an area for tests, so the limits, the approvals and the record of that area hold as for every other one.
 *
 * Nothing here changes the project but `takeModel`, which writes a role and its reserve into the draft as a person's change does.
 */
import { DAYS_BEFORE_END, levelJudge, levelWith, mayDoIt, type ModelResult, type OfferedModel, type Proposal, propose, type RulesOfModels, asGood, whatIsLeft } from '@nexgile/agent-spec/pick-model'
import { START_RULES } from '@nexgile/agent-spec/test-report'
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_PROJECT_LIMITS, type StudioModelAsk, type StudioModelAsked, type StudioModelChoice, type StudioModelHint, type StudioModelResult, type StudioModelTake, type StudioModelTry, type StudioModelTryNew, type StudioPickedModel, type StudioSaved,
} from '@nexgile/platform-client'
import { piModelPricing } from '@nexgile/shared/config/models-pi'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { DecryptForOrg } from '../../notifications/email-data.ts'
import { refuseLocked } from '../locks/check.ts'
import { holdProject, openProject, saveVersion, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { person, type ProjectRow } from '../projects/store.ts'
import { lastReport } from '../releases/store.ts'
import { makeOrder, readOrder, stopOrder, type OrderEnv, type OrderFailure } from '../runtimes/orders.ts'
import { runTests } from '../tests/run.ts'
import { textsOf } from '../tests/shared.ts'
import { EVERYTHING } from '../units/rules-store.ts'
import { rulesFor } from '../units/rules.ts'
import { isUnder } from '../units/store.ts'
import * as db from './store.ts'
import type { WorkOfAgent } from './tasks.ts'

export interface ModelChoiceEnv extends OrderEnv, StudioEnv {
  decryptForOrg: DecryptForOrg
}
interface Place {
  runtimeId: string
  area: string
}

const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const tooLarge = () => new ApiError('validation_failed', 'Reading this package takes too much time or memory. Make its largest files smaller, or make two packages of it.', { details: { reason: 'too_long' } })

function record<A extends AuditAction>(env: Pick<ModelChoiceEnv, 'audit'>, tx: OrgTx, by: StudioActor, action: A, projectId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_project', id: projectId }, outcome: 'success', ...by.meta, details }, tx)
}

/** Why there is no result, when the Runtime said nothing. */
const WHY: Partial<Record<OrderFailure, string>> = {
  not_taken: 'The Runtime did not take it within 15 minutes. Look whether its program runs and reaches Studio, and start again.',
  lost: 'The program of the Runtime stopped in the middle, again and again. Its log says more.',
  key_taken_back: 'The Runtime was disconnected in the middle.',
}

// ── what there is to choose from ─────────────────────────────────────────────

/** The areas for tests in which this project may run at all: those of another unit of the organisation are not its own. */
async function areasFor(env: Pick<ModelChoiceEnv, 'now'>, tx: OrgTx, project: Pick<ProjectRow, 'unitId'>, chosen?: string): Promise<db.AreaRow[]> {
  const units: Array<ProjectRow['unitId']> = []
  for (const unit of await db.unitsOfRuntimes(tx)) if ((await isUnder(tx, project.unitId, unit)) || (await isUnder(tx, unit, project.unitId))) units.push(unit)
  return db.areasOf(env, tx, units, chosen)
}

const tellsFacts = ({ models }: db.AreaRow): boolean => models.some(({ facts }) => facts !== undefined)

/** An area says what its models cost and can when its administrator lets it. Without that there are the names, and the prices of the list that comes with Studio. */
function offered({ models }: db.AreaRow): Array<OfferedModel & { priceFrom: 'runtime' | 'list' | null }> {
  return models.map(({ role, model, writes, facts }) => {
    const listed = facts?.price ? undefined : piModelPricing(model)
    return {
      role, model, writes: writes ?? true,
      price: facts?.price ? { input: Number(facts.price.input), output: Number(facts.price.output) } : listed ? { input: listed.input, output: listed.output } : null,
      priceFrom: facts?.price ? 'runtime' : listed ? 'list' : null,
      reads: facts?.reads ?? null, answers: facts?.answers ?? null, tools: facts?.tools ?? null, pictures: facts?.pictures ?? null,
      labels: facts?.labels ?? null, ends: facts?.ends ?? null, line: facts?.line ?? null, firstWordMs: facts?.firstWordMs ?? null,
    }
  })
}

async function rulesOf({ orgRulesHold, now }: Pick<ModelChoiceEnv, 'orgRulesHold' | 'now'>, tx: OrgTx, { unitId }: Pick<ProjectRow, 'unitId'>, place: Pick<db.AreaRow, 'rates'> | null = null): Promise<RulesOfModels> {
  const { models } = orgRulesHold(tx.orgId) ? await rulesFor(tx, unitId) : EVERYTHING
  const rates = Object.fromEntries(Object.entries(place?.rates ?? {}).map(([currency, dollars]) => [currency, Number(dollars)]))
  return { allowed: models, today: new Date(now()).toISOString().slice(0, 10), rates }
}

/** The first one that says the most and is there. A person can choose another one. */
function firstOf(areas: readonly db.AreaRow[]): db.AreaRow | null {
  const worth = (one: db.AreaRow): number => (one.isThere ? 4 : 0) + (tellsFacts(one) ? 2 : 0) + (one.takesTests ? 1 : 0)
  return [...areas].sort((a, b) => worth(b) - worth(a))[0] ?? null
}

function areaOf(areas: readonly db.AreaRow[], { runtimeId, area }: Place): db.AreaRow {
  const found = areas.find((one) => one.runtimeId === runtimeId && one.area === area)
  if (!found) throw new ApiError('not_found', 'No Runtime of this project has such an area for tests.')
  return found
}

async function workOf(tx: OrgTx, project: ProjectRow, agent: string): Promise<{ work: WorkOfAgent; files: Awaited<ReturnType<typeof textsOf>> }> {
  const files = await textsOf(tx, project)
  const read = await runTests({ task: 'model_of', files, agent })
  if (!read) throw tooLarge()
  if (read.found) return { work: read.found, files }
  if (!read.isBroken) throw new ApiError('not_found', 'This project has no such agent.')
  throw conflict('unreadable', 'Nobody can read the file of this agent. Repair what the check says about it, then Studio can propose a model.')
}

// ── the page ─────────────────────────────────────────────────────────────────

const stateOf = ({ state, order }: db.TryRow): StudioModelTry['models'][number]['state'] => state ?? (order === 'waiting' ? 'waiting' : order === 'taken' ? 'running' : order === 'stopped' ? 'stopped' : 'failed')
const isOpen = (row: db.TryRow): boolean => ['waiting', 'running'].includes(stateOf(row))
const messageOf = (row: db.TryRow): string | null => (stateOf(row) !== 'failed' ? null : (row.message ?? WHY[(row.orderFailed ?? 'lost') as OrderFailure] ?? 'The Runtime could not do it.'))
const resultJson = ({ tests, passed, runs, costUsd, ms }: db.TryRow): StudioModelResult | null =>
  tests === null || passed === null ? null : { tests, right: passed, runs: runs ?? 0, costUsd: costUsd === null ? null : Number(costUsd), ms }

/** The newest result of each model that still counts. */
function resultsIn(rows: readonly db.TryRow[], work: string): ModelResult[] {
  const known = new Map<string, ModelResult>()
  for (const row of rows) {
    const result = row.kind === 'tests' && row.work === work && row.state === 'done' && row.model !== null ? resultJson(row) : null
    if (result && !known.has(row.model!)) known.set(row.model!, { model: row.model!, ...result })
  }
  return [...known.values()]
}

/** What a model has said to the work as it is now. */
const askedIn = (rows: readonly db.TryRow[], work: string): db.TryRow | undefined => rows.find((row) => row.kind === 'level' && row.work === work)

async function askedJson(env: Pick<ModelChoiceEnv, 'decryptForOrg'>, tx: OrgTx, row: db.TryRow | undefined): Promise<StudioModelAsked | null> {
  const state = row && stateOf(row)
  // somebody stopped it: it is as if nobody had asked
  if (!row || !state || state === 'stopped') return null
  const answer = state === 'done' ? (await readOrder(env.decryptForOrg, tx, row.id))?.answer : null
  const reason = answer && 'result' in answer ? (answer.result as { reason?: unknown }).reason : null
  return { state, model: row.model, level: row.level, reason: typeof reason === 'string' ? reason.slice(0, 4_000) : null, message: messageOf(row) }
}

function tryJson(rows: readonly db.TryRow[], work: string): StudioModelTry | null {
  const newest = rows.find(({ kind }) => kind === 'tests')
  if (!newest) return null
  const some = rows.filter(({ setId }) => setId === newest.setId).sort((a, b) => (a.id < b.id ? -1 : 1))
  return {
    id: newest.setId, version: newest.version, runtime: newest.runtime, area: newest.area, startedBy: person(newest.createdBy, newest.createdByName), startedAt: newest.createdAt.toISOString(),
    isOpen: some.some(isOpen), isOld: newest.work !== work,
    models: some.map((row) => ({ role: row.role, model: row.model ?? '', state: stateOf(row), result: resultJson(row), message: messageOf(row) })),
  }
}

interface Look {
  project: ProjectRow
  agent: string
  work: WorkOfAgent
  areas: db.AreaRow[]
  place: db.AreaRow | null
}

async function pageOf(env: ModelChoiceEnv, tx: OrgTx, { project, agent, work, areas, place }: Look): Promise<StudioModelChoice> {
  const rows = await db.triesOf(tx, project.id, agent)
  const [rules, models, asked] = [await rulesOf(env, tx, project, place), place ? offered(place) : [], askedIn(rows, work.work)]
  const level = levelWith(work.level, asked?.state === 'done' ? asked.level : null)
  const { funnel, by, picked, reserve }: Proposal = propose({ models, needs: work.needs, rules, level, roleNow: work.role, results: resultsIn(rows, work.work) })
  const byRole = new Map(models.map((model) => [model.role, model]))
  const { needs } = work
  return {
    agent: { id: agent, title: work.title, role: work.role }, version: project.version,
    places: areas.map((one) => ({ runtimeId: one.runtimeId, name: one.name, area: one.area, isThere: one.isThere, tellsFacts: tellsFacts(one), takesTests: one.takesTests, takesQuestions: one.takesQuestions })),
    place: place && { runtimeId: place.runtimeId, area: place.area },
    models: models.length,
    needs: {
      tools: needs.tools, actions: needs.actions, helpers: needs.helpers, looksUp: needs.looksUp, files: needs.files, pictures: needs.pictures, readsTokens: needs.readsTokens, answerTokens: needs.answers.tokens,
      language: needs.language, beginsWithinMs: needs.beginsWithinMs, labels: needs.labels, calls: needs.calls,
      usual: needs.usual, budget: { amount: needs.budget.amount, currency: needs.budget.currency },
    },
    level: { level, byRules: work.level, reasons: work.reasons },
    asked: await askedJson(env, tx, asked),
    steps: funnel.steps, by,
    picked: picked.map((one): StudioPickedModel => {
      const model = byRole.get(one.role)!
      const result = one.result && { tests: one.result.tests, right: one.result.right, runs: one.result.runs, costUsd: one.result.costUsd, ms: one.result.ms }
      return { ...one, result, priceFrom: model.priceFrom, labels: model.labels && [...model.labels], unsaid: funnel.unsaid.find(({ role }) => role === one.role)?.conditions ?? [] }
    }),
    reserve, tests: work.tests, lastTry: tryJson(rows, work.work),
  }
}

export async function modelPage(env: ModelChoiceEnv, tx: OrgTx, projectId: string, agent: string, { runtimeId, area }: Partial<Place>): Promise<StudioModelChoice> {
  const project = await openProject(tx, projectId)
  const { work } = await workOf(tx, project, agent)
  const areas = await areasFor(env, tx, project, runtimeId)
  // an address with an area that was taken away since shows the first one
  const wanted = areas.find((one) => one.runtimeId === runtimeId && (area === undefined || one.area === area))
  return pageOf(env, tx, { project, agent, work, areas, place: wanted ?? firstOf(areas) })
}

// ── what a person starts ─────────────────────────────────────────────────────

type OpenLook = Look & { place: db.AreaRow; files: Awaited<ReturnType<typeof textsOf>> }

/** The agent as the person sees it, held: of two people who start at once, the second one finds the first. */
async function toChange(env: ModelChoiceEnv, tx: OrgTx, projectId: string, agent: string, { version, ...at }: Place & { version: number }): Promise<OpenLook> {
  const project = await holdProject(tx, projectId)
  if (version !== project.version) throw conflict('newer_version', 'Somebody changed the project meanwhile. Look at what is new, then do it again.', { currentVersion: project.version })
  const areas = await areasFor(env, tx, project, at.runtimeId)
  const place = areaOf(areas, at)
  return { project, agent, areas, place, ...(await workOf(tx, project, agent)) }
}

/** The model of a role of the area, when it fulfils everything that must be so. */
async function fitting(env: ModelChoiceEnv, tx: OrgTx, { project, work, place }: OpenLook, roles: readonly string[]): Promise<OfferedModel[]> {
  const [models, rules] = [offered(place), await rulesOf(env, tx, project, place)]
  return roles.map((role) => {
    const model = models.find((one) => one.role === role)
    if (!model) throw conflict('no_model', `The area "${place.area}" has no model for the role "${role}" any more.`, { role })
    if (mayDoIt(model, work.needs, rules)) return model
    const broken = whatIsLeft([model], work.needs, rules).out[0]?.condition
    throw conflict('does_not_fit', `The model for the role "${role}" does not fulfil what this agent needs, or a rule of the organisation does not allow it.`, { role, ...(broken && { condition: broken }) })
  })
}

/** Lets a model of the area say how hard the work is. It moves the level of the rules by one step at most, whatever it says. */
export async function askLevel(env: ModelChoiceEnv, tx: OrgTx, by: StudioActor, projectId: string, agent: string, at: StudioModelAsk): Promise<StudioModelChoice> {
  const look = await toChange(env, tx, projectId, agent, at)
  const { project, work, place } = look
  const open = askedIn(await db.triesOf(tx, projectId, agent), work.work)
  if (open && isOpen(open)) throw conflict('asking', 'A model is looking at this work already. Wait for its answer.')
  const [models, rules] = [offered(place), await rulesOf(env, tx, project)]
  const { left } = whatIsLeft(models, { ...work.needs, callsTools: false, pictures: 'no', readsTokens: 0, answers: { ...work.needs.answers, tokens: 0 } }, rules)
  const model = left.find(({ role }) => role === 'judge') ?? left.find(({ role }) => role === 'main') ?? left[0]
  if (!model) throw conflict('no_model', 'No model of this area may be asked. The rules have said how hard the work is.')
  const { orderId } = await makeOrder(env, tx, by, { do: 'judge', runtimeId: place.runtimeId, projectId, version: project.version, area: place.area, judge: { ...levelJudge(model.role) }, times: 1, answers: [{ id: 'work', answer: work.about }] })
  await db.insertTry(tx, { ...rowOf(env, by, look), id: orderId, setId: orderId, kind: 'level', role: model.role, model: model.model })
  await db.deleteOldTries(tx, projectId, agent)
  await record(env, tx, by, 'studio.model.asked', projectId, { orderId, agent, role: model.role, version: project.version })
  return pageOf(env, tx, look)
}

const rowOf = (env: Pick<ModelChoiceEnv, 'now'>, by: StudioActor, { project, agent, work, place }: OpenLook) =>
  ({ projectId: project.id, version: project.version, agent, work: work.work, runtime: place.name, area: place.area, userId: by.userId, at: new Date(env.now()) })

/** Runs the tests in which the agent works, once with each of these models: one order for each, which a Runtime does one after the other. */
export async function tryModels(env: ModelChoiceEnv, tx: OrgTx, by: StudioActor, projectId: string, agent: string, { roles, ...at }: StudioModelTryNew): Promise<StudioModelChoice> {
  const look = await toChange(env, tx, projectId, agent, at)
  const { project, work, place } = look
  if ((await db.triesOf(tx, projectId, agent)).some((row) => row.kind === 'tests' && isOpen(row))) throw conflict('trying', 'The tests of this agent run with some models already. Wait for them, or stop them.')
  if (work.tests === 0) throw conflict('no_tests', 'This project has no test in which this agent works. Write one first, then the models can be compared.')
  const models = await fitting(env, tx, look, roles)
  const setId = Bun.randomUUIDv7()
  for (const model of models) {
    const { orderId } = await makeOrder(env, tx, by, { do: 'tests', runtimeId: place.runtimeId, projectId, version: project.version, area: place.area, tests: null, times: START_RULES.runs, alone: true })
    await db.insertTry(tx, { ...rowOf(env, by, look), id: orderId, setId, kind: 'tests', role: model.role, model: model.model })
  }
  await db.deleteOldTries(tx, projectId, agent)
  await record(env, tx, by, 'studio.model.tried', projectId, { setId, agent, roles: [...roles], tests: work.tests, times: START_RULES.runs, version: project.version })
  return pageOf(env, tx, look)
}

export async function stopTrying(env: ModelChoiceEnv, tx: OrgTx, by: StudioActor, projectId: string, agent: string, setId: string): Promise<void> {
  await openProject(tx, projectId)
  const some = (await db.triesOf(tx, projectId, agent)).filter((row) => row.setId === setId)
  if (some.length === 0) throw new ApiError('not_found', 'This agent has no such try.')
  for (const row of some) if (isOpen(row)) await stopOrder(env, tx, by, row.id)
}

/** The role and its reserve go into the draft as a new version. A release needs its approval as before. */
export async function takeModel(env: ModelChoiceEnv, tx: OrgTx, by: StudioActor, projectId: string, agent: string, { role, reserve, ...at }: StudioModelTake): Promise<StudioSaved> {
  // before anything is read or tried: whoever may not change it now hears who locked it
  await openProject(tx, projectId)
  await refuseLocked(env, tx, projectId, 'project')
  const look = await toChange(env, tx, projectId, agent, at)
  await fitting(env, tx, look, reserve === null ? [role] : [role, reserve])
  const changed = await runTests({ task: 'model_into', files: look.files, agent, take: { role, reserve } })
  if (!changed) throw tooLarge()
  if (!changed.files) throw conflict('unreadable', 'Nobody can read "models.yaml" of this project. Repair what the check says about it first.')
  const title = look.work.title.replace(/\p{Cc}+/gu, ' ')
  const saved = await saveVersion(env, tx, by, projectId, { base: look.project.version, message: `The model of “${title}” is “${role}”`.slice(0, STUDIO_PROJECT_LIMITS.message), files: changed.files, deleted: [] })
  if (saved.saved) await record(env, tx, by, 'studio.model.taken', projectId, { agent, before: look.work.role, role, reserve, version: saved.version.version })
  return saved
}

// ── hints ────────────────────────────────────────────────────────────────────

/** Agents for which a cheaper model did as well in the last tests: those that somebody ran with several models, or those of the newest report with the model that steps in. */
export async function modelHints(env: ModelChoiceEnv, tx: OrgTx, projectId: string): Promise<{ hints: StudioModelHint[] }> {
  const project = await openProject(tx, projectId)
  const last = await lastReport(tx, project)
  const read = await runTests({ task: 'model_hints', files: await textsOf(tx, project), report: last?.report.report ?? null })
  if (!read) throw tooLarge()
  const { allowed, today } = await rulesOf(env, tx, project)
  const soon = new Date(Date.parse(today) + DAYS_BEFORE_END * 86_400_000).toISOString().slice(0, 10)
  // a model that nobody can choose any more is no hint
  const there = (await areasFor(env, tx, project)).flatMap(offered).filter(({ model, writes, ends }) => writes && (allowed === null || allowed.includes(model)) && (ends === null || ends > soon))
  const tried = Map.groupBy(await db.resultsOf(tx, projectId, read.agents.map(({ work }) => work)), ({ agent }) => agent)
  const hints = read.agents.flatMap(({ id, title, role, work }): StudioModelHint[] => {
    const known = new Map<string, NonNullable<Parameters<typeof asGood>[0]>>()
    for (const row of tried.get(id) ?? []) {
      const result = row.work === work && row.model !== null ? resultJson(row) : null
      if (result && !known.has(row.role) && there.some((one) => one.role === row.role && one.model === row.model)) known.set(row.role, { role: row.role, model: row.model!, ...result })
    }
    const now = known.get(role)
    const found = (now && asGood(now, [...known.values()].filter((one) => one !== now))) ?? read.reserves.find(({ agent }) => agent === id)?.found
    const its = found && there.find((one) => one.model === found.model && (found.role === null || one.role === found.role) && one.role !== role)
    return its ? [{ agent: { id, title }, role: its.role, model: its.model, now: found.now, savesPercent: found.savesPercent, right: found.right, rightNow: found.rightNow, tests: found.tests }] : []
  })
  return { hints: hints.slice(0, 100) }
}

