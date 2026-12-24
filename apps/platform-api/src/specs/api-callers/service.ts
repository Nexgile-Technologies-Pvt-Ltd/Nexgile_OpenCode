/**
 * Who calls an API, for one person (IMP-4): the page's answer, the comparison of a contract with those its changes touch, and
 * what people write: callers by hand and the plan of a breaking change.
 *
 * Nothing here holds a row or a connection while a repository's host is asked what the person may open, or while a contract
 * is read on its thread.
 */
import type { OrgTx } from '@nexgile/db'
import { API_CALLER_LIMITS, type ApiCallerByHand, type ApiCallers, type ApiChangePlan, type ApiPlanAnswer, type ChangeApiCallerBody, type ContractComparisonResult, type SetApiChangePlanBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext, type SpecsVerb } from '../activity.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { compareContract, currentContract, surfaceOf, type ComparedContract, type ContractsEnv } from '../contracts/compare.ts'
import type { SpecsChangeActor } from '../store.ts'
import { changeCallersJson, planAnswer, planJson, touchedBy, type TouchedBy } from './changes.ts'
import { apiSurfaces, routesOf, surfaceKeyOf } from './question.ts'
import { callersJson, knownCallers, ownersOfFiles, type KnownCallers, type OwnersOf } from './read.ts'
import { apiContract, deleteHandCaller, deleteLogs, deletePlan, findApi, handCallers, holdApi, insertHandCaller, plansOf, updateHandCaller, writePlan, type ApiContract, type HandCaller } from './store.ts'

const L = API_CALLER_LIMITS

export interface ApiReadEnv {
  contracts: ContractsEnv
  /** What the person may open on a repository's host is asked with this. */
  access: Parameters<typeof repositoryNotRead>[0]
}
export interface ApiCallersEnv extends ApiReadEnv {
  events: SpecsEventContext
  now: () => number
}

const gone = () => new ApiError('not_found', 'There is no such API contract.')

export async function contractOf(tx: OrgTx, documentId: string): Promise<ApiContract> {
  const contract = await apiContract(tx, documentId)
  if (!contract) throw gone()
  return contract
}

interface Known {
  known: KnownCallers
  /** The repositories that the person cannot open. */
  unread: Set<string>
  ownersOf: OwnersOf
}

/** What is known of the callers of APIs of one project, by their file name in lower case. */
async function knownFor(env: ApiReadEnv, orgId: string, userId: string, projectId: string, names: readonly string[]): Promise<Map<string, Known>> {
  const read = await env.contracts.db.withOrg(
    orgId,
    async (tx) => {
      const out = new Map<string, Omit<Known, 'unread'>>()
      for (const name of new Set(names.map((n) => n.toLowerCase()))) {
        const known = await knownCallers(tx, projectId, await findApi(tx, { projectId, name }))
        out.set(name, { known, ownersOf: await ownersOfFiles(tx, projectId, known) })
      }
      return out
    },
    { userId, name: 'specs.api_callers.known' },
  )
  const unread = new Set<string>()
  for (const id of new Set([...read.values()].flatMap((r) => r.known.repositories.map((g) => g.gitRepositoryId)))) if (await repositoryNotRead(env.access, { orgId, userId, repositoryId: id })) unread.add(id)
  return new Map([...read].map(([name, r]) => [name, { ...r, unread }]))
}

export async function readCallers(env: ApiReadEnv, orgId: string, userId: string, documentId: string, mayEdit: boolean): Promise<ApiCallers> {
  const { contract, after } = await currentContract(env.contracts, orgId, userId, documentId)
  const surface = await surfaceOf(env.contracts, documentId, await after())
  const { known, unread, ownersOf } = (await knownFor(env, orgId, userId, contract.projectId, [contract.name])).get(contract.name.toLowerCase())!
  return callersJson(known, unread, ownersOf, { documentId, name: contract.name, mayEdit, surface, surfaceKey: surface && surfaceKeyOf(surface) })
}

/** A comparison with those its breaking changes touch; null where nobody asked yet. */
export async function touchedByChanges(env: ApiReadEnv, orgId: string, userId: string, compared: readonly ComparedContract[]): Promise<Array<{ touched: TouchedBy[] | null; known: KnownCallers }>> {
  const [first] = compared
  if (!first) return []
  const all = await knownFor(env, orgId, userId, first.projectId, compared.map((c) => c.name))
  return compared.map((c) => {
    const { known, unread, ownersOf } = all.get(c.name.toLowerCase())!
    return { known, touched: c.found ? touchedBy(c.found, known, unread, ownersOf) : null }
  })
}

/** The answer of `specs.contracts.compare`. The plan is that for what clients have, so it comes with `last` only. */
export async function compareWithCallers(env: ApiReadEnv, orgId: string, userId: string, documentId: string, base: string, isOn: boolean): Promise<{ projectId: string; result: ContractComparisonResult }> {
  const compared = await compareContract(env.contracts, orgId, userId, documentId, base)
  const { projectId, result } = compared
  if (!isOn) return { projectId, result: { ...result, callers: null, plan: null } }
  const [{ touched, known } = { touched: null, known: null }] = await touchedByChanges(env, orgId, userId, [compared])
  let plan: ApiPlanAnswer | null = null
  if (base === 'last') plan = planAnswer(compared, (await env.contracts.db.withOrg(orgId, (tx) => plansOf(tx, [documentId]), { userId, name: 'specs.api_callers.plan' })).get(documentId))
  return { projectId, result: { ...result, callers: touched && known && changeCallersJson(touched, known), plan } }
}

// ---- what people write ----

const event = (contract: ApiContract, actor: SpecsChangeActor, verb: SpecsVerb, data: Record<string, string | number | boolean>) => ({
  projectId: contract.projectId,
  specId: contract.specId,
  verb,
  objectType: 'spec_document' as const,
  objectId: contract.documentId,
  documentId: contract.documentId,
  ...eventActor(actor),
  // never a name, a contact or what a plan says
  data: { project_id: contract.projectId, spec_id: contract.specId, ...data },
  meta: actor.meta,
})

const callerJson = (c: HandCaller): ApiCallerByHand => ({ ...c, updatedAt: c.updatedAt.toISOString() })

/** Refuses a route that the API never had. `kept`: those the caller has already. */
async function checkRoutes(env: ApiCallersEnv, orgId: string, userId: string, documentId: string, routes: readonly string[], kept: readonly string[]): Promise<void> {
  const known = new Set(kept)
  if (routes.every((r) => known.has(r))) return
  for (const r of routesOf(await apiSurfaces(env.contracts, orgId, userId, documentId))) known.add(r.id)
  const issues = routes.flatMap((r, i) => (known.has(r) ? [] : [{ path: `body.routes.${i}`, message: 'is no route of this API' }]))
  if (issues.length > 0) throw new ApiError('validation_failed', undefined, { details: { issues } })
}

const nameTaken = () => new ApiError('conflict', 'A caller of this API has this name already.', { details: { reason: 'name_taken' } })

/** Somebody else wrote since the person began: they see what there is now, and decide. */
const changedMeanwhile = (current: ApiCallerByHand | ApiChangePlan | null) => new ApiError('version_conflict', 'Somebody else changed this since you opened it.', { details: { current } })

/** Adds a caller, or changes the one with the id `callerId`. */
export async function setHandCaller(env: ApiCallersEnv, orgId: string, actor: SpecsChangeActor, documentId: string, callerId: string | null, body: ChangeApiCallerBody): Promise<ApiCallerByHand> {
  const inOrg = { userId: actor.userId, name: 'specs.api_callers.set_caller' }
  const { db } = env.contracts
  const routes = [...new Set(body.routes)]
  const kept = await db.withOrg(
    orgId,
    async (tx) => {
      const apiId = await findApi(tx, await contractOf(tx, documentId))
      const own = callerId === null || apiId === null ? undefined : (await handCallers(tx, apiId)).find((c) => c.id === callerId)
      if (callerId !== null && !own) throw new ApiError('not_found', 'This caller is not there any more.')
      return own?.routes ?? []
    },
    inOrg,
  )
  await checkRoutes(env, orgId, actor.userId, documentId, routes, kept)
  return db.withOrg(
    orgId,
    async (tx) => {
      const at = new Date(env.now())
      const contract = await contractOf(tx, documentId)
      const apiId = await holdApi(tx, contract, at)
      const id = callerId ?? Bun.randomUUIDv7()
      const note = body.note?.trim() ? await enforceText(tx, body.note.trim(), L.noteChars) : null
      const written = { id, name: await enforceText(tx, body.name, L.nameChars), contact: await enforceText(tx, body.contact, L.contactChars), note, routes, by: actor.userId, at }
      if (callerId === null) {
        if ((await handCallers(tx, apiId)).length >= L.byHand) throw new ApiError('limit_reached', undefined, { details: { limit: 'api_callers', max: L.byHand } })
        if (!(await insertHandCaller(tx, apiId, written))) throw nameTaken()
      } else {
        const done = await updateHandCaller(tx, apiId, written, body.seenAt ?? null)
        if (done === 'changed') throw changedMeanwhile(callerJson((await handCallers(tx, apiId)).find((c) => c.id === id)!))
        if (done === 'name_taken') throw nameTaken()
        if (done === 'gone') throw new ApiError('not_found', 'This caller is not there any more.')
      }
      await recordSpecsEvent(tx, env.events, event(contract, actor, callerId === null ? 'specs.api_callers.caller_added' : 'specs.api_callers.caller_changed', { routes: routes.length }))
      return callerJson((await handCallers(tx, apiId)).find((c) => c.id === id)!)
    },
    inOrg,
  )
}

export async function removeHandCaller(tx: OrgTx, env: Pick<ApiCallersEnv, 'events'>, actor: SpecsChangeActor, documentId: string, callerId: string): Promise<void> {
  const contract = await contractOf(tx, documentId)
  const apiId = await findApi(tx, contract)
  if (apiId === null || !(await deleteHandCaller(tx, apiId, callerId))) throw new ApiError('not_found', 'This caller is not there any more.')
  await recordSpecsEvent(tx, env.events, event(contract, actor, 'specs.api_callers.caller_removed', {}))
}

export async function removeLog(tx: OrgTx, env: Pick<ApiCallersEnv, 'events'>, actor: SpecsChangeActor, documentId: string, logId: string): Promise<void> {
  const contract = await contractOf(tx, documentId)
  const apiId = await findApi(tx, contract)
  if (apiId === null || (await deleteLogs(tx, apiId, [logId])) === 0) throw new ApiError('not_found', 'This log is not there any more.')
  await recordSpecsEvent(tx, env.events, event(contract, actor, 'specs.api_callers.log_removed', {}))
}

export async function setPlan(tx: OrgTx, env: Pick<ApiCallersEnv, 'events' | 'now'>, actor: SpecsChangeActor, documentId: string, body: SetApiChangePlanBody): Promise<ApiChangePlan> {
  const contract = await contractOf(tx, documentId)
  const planNow = async () => (await plansOf(tx, [documentId])).get(documentId)
  const before = await planNow()
  const { seenAt } = body
  if (seenAt !== undefined && (before?.updatedAt.getTime() ?? null) !== (seenAt === null ? null : Date.parse(seenAt))) throw changedMeanwhile(before ? planJson(before) : null)
  // the day it is where a day ends last; a plan whose day has come can still be corrected
  const today = new Date(env.now() - 12 * 3_600_000).toISOString().slice(0, 10)
  if (body.due < today && body.due !== before?.due) throw new ApiError('validation_failed', undefined, { details: { issues: [{ path: 'body.due', message: 'must not be in the past' }] } })
  const told: string[] = []
  for (const one of new Set(body.told.map((t) => t.trim()))) told.push(await enforceText(tx, one, L.contactChars))
  const note = body.note?.trim() ? await enforceText(tx, body.note.trim(), L.planNoteChars) : null
  const plan = { version: await enforceText(tx, body.version, L.planVersionChars), due: body.due, told, note, changeIds: [...new Set(body.changeIds)] }
  if (!(await writePlan(tx, contract, { ...plan, by: actor.userId, at: new Date(env.now()) }, seenAt === undefined ? undefined : (before?.updatedAt ?? null)))) {
    const now = await planNow()
    throw changedMeanwhile(now ? planJson(now) : null)
  }
  await recordSpecsEvent(tx, env.events, event(contract, actor, 'specs.api_callers.plan_set', { changes: plan.changeIds.length, told: told.length }))
  return planJson((await planNow())!)
}

export async function removePlan(tx: OrgTx, env: Pick<ApiCallersEnv, 'events'>, actor: SpecsChangeActor, documentId: string): Promise<void> {
  const contract = await contractOf(tx, documentId)
  if (!(await deletePlan(tx, documentId))) throw new ApiError('not_found', 'There is no plan.')
  await recordSpecsEvent(tx, env.events, event(contract, actor, 'specs.api_callers.plan_removed', {}))
}
