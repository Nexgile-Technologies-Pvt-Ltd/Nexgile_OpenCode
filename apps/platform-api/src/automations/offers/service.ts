/**
 * SWI-1: the offers of a project, for one person: what they see (`offersFor`), and what a press does (`answerOffer`, `tryOffer`,
 * `closeOffer`). The rules are in `moments.ts`.
 *
 * - Only who may switch the project's automations (`automations.manage`: Editors and above) is asked; DFT-6's question about a connected
 *   repository only Owners and Admins, as before. Nobody is, while a run could not start: a switch of the platform, the organisation's
 *   **Pause all**, no connection to an AI, an archived project.
 * - **Yes** does what the switch of the line does (`switchLine`), and at once its work for what the offer named: the push, the page, or the
 *   messages that are there. It is a run like any other, asked for by the person. When it fails, the line stays on and the page says why.
 *   When somebody switched it on by hand a moment before, nothing is begun a second time.
 * - **Try it once** adds the automation without switching it on, and makes the same runs as Tests. The offer stays.
 * - Each answer holds the project's row while it works, and names the `number` of the offer that was seen: who answers second is told what
 *   the first one said, and nothing is overwritten.
 */
import type { OrgTx } from '@nexgile/db'
import {
  AUTOMATION_OFFERS,
  OFFER_FIRST_MESSAGES,
  RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS,
  type AutomationOffer,
  type AutomationOfferAnswer,
  type AutomationOfferId,
  type AutomationOfferOutcome,
  type AutomationOffers,
} from '@nexgile/platform-client'
import { LINES, repositoriesOf } from '@nexgile/spec-model/automations/lines'
import { differenceChecks, wasAskedAbout, wereAsked } from '../../drift/differences/checks.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../../specs/activity.ts'
import { FULL_DEPTH_FLAG } from '../../specs/full-depth.ts'
import type { SpecsChangeActor } from '../../specs/store.ts'
import { automationActionsOf, projectRoleOf, roleMayUseRiskySettings } from '../authz.ts'
import { hideOffer } from '../code-drift-offer.ts'
import { automationsOf, lineStands, switchLine, type LinesEnv } from '../lines.ts'
import { addRecommended, firstRunOf, offeredOf } from '../recommended.ts'
import type { RecommendedCatalogue } from '../recommended-catalogue.ts'
import { startRun } from '../service.ts'
import { startOfUtcMonth } from '../rules.ts'
import { countForCreate, listAutomations, peopleNames, readOrgPause, runsWithNames, type AutomationRow, type RunRow } from '../store.ts'
import { feedbackSummary, firedIndex } from '../triggers/activity.ts'
import { whatHappened } from './facts.ts'
import { causeOf, dueOffers, quietUntil, shownTo, type Due, type Happened, type MergeChance, type OfferState } from './moments.ts'
import { costOfLine } from './price.ts'
import { closeOutcome, lockViewer, noteShown, readOffers, stateOf, viewOf, writeAnswer, writeTry, type OfferRow } from './store.ts'

/** The switch of what DFT-6 asks; the one of the offers is `FULL_DEPTH_FLAG` (#2219): off, everything is offered as before. */
const DIFFERENCES_FLAG = 'specs.drift_differences'
/** What a press began is shown to whoever pressed for so long, if they do not close it before. */
const OUTCOME_MS = 86_400_000

export interface OffersEnv extends LinesEnv {
  catalogue: RecommendedCatalogue
  events: SpecsEventContext
}

const flagOn = (env: Pick<OffersEnv, 'flagEnabled'>, orgId: string, key: string): boolean => env.flagEnabled?.(key, orgId) !== false

interface Known {
  rows: AutomationRow[]
  offers: Map<AutomationOfferId, OfferRow>
  states: Record<AutomationOfferId, OfferState>
  happened: Happened
  due: Due[]
}

/** What the project is to be asked now; `mayManage`: also what only its Owners and Admins are asked. */
async function dueNow(tx: OrgTx, env: OffersEnv, userId: string, projectId: string, mayManage: boolean): Promise<Known> {
  const now = env.now()
  const rows = await listAutomations(tx, projectId, Math.max(env.limits.projectMax, 1000))
  const offers = await readOffers(tx, projectId)
  const states = Object.fromEntries(AUTOMATION_OFFERS.map((offer) => [offer, stateOf(offers.get(offer))])) as Known['states']
  const nothing: Happened = { merge: null, requirement: null, feedback: { count: 0, themed: 0, at: null }, isConnected: false }
  if (await readOrgPause(tx)) return { rows, offers, states, happened: nothing, due: [] }
  const lines = await lineStands(tx, env, env.catalogue, userId, projectId, AUTOMATION_OFFERS, rows)
  const open = new Set(AUTOMATION_OFFERS.filter((offer) => lines[offer].canRun && !lines[offer].isOn && states[offer].answer !== 'yes' && states[offer].answer !== 'never'))
  const happened = await whatHappened(tx, projectId, open, now, async () => mayManage && (await asksOfConnected(tx, env, projectId, states.compare)))
  // the question of a connected repository was answered where it was asked before: a push is no reason to ask again
  if (happened.merge && states.compare.answer === null && (await wasAskedAbout(tx, env, projectId, happened.merge.repositoryId))) happened.merge = null
  return { rows, offers, states, happened, due: dueOffers(states, lines, happened, now) }
}

/** Whether DFT-6's question is open: nobody was asked about the repository, or the two weeks after **Not now** are over. */
async function asksOfConnected(tx: OrgTx, env: OffersEnv, projectId: string, state: OfferState): Promise<boolean> {
  if (!flagOn(env, tx.orgId, DIFFERENCES_FLAG)) return false
  const { offer } = await differenceChecks(tx, { automations: env, catalogue: env.catalogue }, projectId, true)
  return offer !== null && (offer.isNew || state.answer !== null)
}

/** What the first work of an offer is about. */
interface FirstWork {
  merge: MergeChance | null
  requirement: Happened['requirement']
  messages: Array<{ id: string; number: number }>
}

async function firstWorkOf(tx: OrgTx, projectId: string, offer: AutomationOfferId, happened: Happened): Promise<FirstWork> {
  return {
    merge: offer === 'compare' ? happened.merge : null,
    requirement: offer === 'design' ? happened.requirement : null,
    messages: offer === 'sort' ? await unsorted(tx, projectId) : [],
  }
}

/** The newest messages that nobody sorted yet. */
async function unsorted(tx: OrgTx, projectId: string): Promise<FirstWork['messages']> {
  return tx.named('automations.offer_unsorted')<{ id: string; number: number }>`
    select id, number::int as number from feedback_items where org_id = ${tx.orgId} and project_id = ${projectId} and theme_id is null and duplicate_of is null and status = 'new'
    order by number desc limit ${OFFER_FIRST_MESSAGES}`
}

/** The documents that the first check of the comparison reads, by the repositories whose pushes nothing compares yet. */
async function firstCheckOf(tx: OrgTx, env: OffersEnv, projectId: string): Promise<number> {
  const entry = offeredOf(env.catalogue, env, tx.orgId).find((e) => e.id === LINES.compare.entryId)
  const plan = entry ? await firstRunOf(tx, entry, projectId) : null
  return plan?.repositories.reduce((n, r) => n + Math.min(r.documents, RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS), 0) ?? 0
}

async function offerJson(tx: OrgTx, env: OffersEnv, projectId: string, known: Known, due: Due): Promise<AutomationOffer> {
  const now = env.now()
  const { usdOf, thisMonth: _, ...cost } = await costOfLine(tx, due.offer, { projectId, automationIds: automationsOf(due.offer, known.rows).map((a) => a.id), now, monthStart: startOfUtcMonth(new Date(now)) })
  const work = await firstWorkOf(tx, projectId, due.offer, known.happened)
  const runs = work.messages.length + (work.merge ? 1 : 0) + (work.requirement ? 1 : 0)
  const documents = due.offer === 'compare' ? await firstCheckOf(tx, env, projectId) : 0
  const check = usdOf(documents)
  return {
    offer: due.offer,
    number: due.number,
    cause: due.cause,
    cost,
    first: { runs, documents, usd: runs + documents === 0 ? 0 : cost.each === null || check === null ? null : Math.round((runs * cost.each + check) * 10_000) / 10_000 },
  }
}

async function outcomesOf(tx: OrgTx, known: Known, userId: string, now: number): Promise<AutomationOfferOutcome[]> {
  const fresh = (at: Date | null): at is Date => at !== null && now - at.getTime() < OUTCOME_MS
  const mine: Array<{ row: OfferRow; what: AutomationOfferOutcome['what']; at: Date }> = []
  for (const offer of AUTOMATION_OFFERS) {
    const row = known.offers.get(offer)
    if (!row || row.closedAt) continue
    if (row.answer === 'yes' && row.answeredBy === userId && fresh(row.answeredAt)) mine.push({ row, what: 'on', at: row.answeredAt })
    else if (row.triedBy === userId && fresh(row.triedAt) && (row.answeredAt === null || row.triedAt > row.answeredAt)) mine.push({ row, what: 'tried', at: row.triedAt })
  }
  const runs = await runsWithNames(tx, mine.flatMap(({ row }) => row.runIds))
  return mine.map(({ row, what, at }) => ({
    offer: row.offer,
    what,
    at: at.toISOString(),
    automationId: automationsOf(row.offer, known.rows)[0]?.id ?? null,
    runs: row.runIds.flatMap((id) => {
      const run = runs.get(id)
      return run ? [{ runId: run.id, status: run.status, skippedReason: run.skippedReason, errorCode: run.errorCode }] : []
    }),
  }))
}

const NOTHING: AutomationOffers = { offers: [], outcomes: [] }

/** Whether offers are made in the organisation at all. */
export const offersOn = (env: Pick<OffersEnv, 'flagEnabled'>, orgId: string): boolean => env.flagEnabled !== undefined && env.flagEnabled(FULL_DEPTH_FLAG, orgId)

/** What the person sees now; what is new for them is noted, so the next one comes a day later at the earliest. */
export async function offersFor(tx: OrgTx, env: OffersEnv, userId: string, projectId: string): Promise<AutomationOffers> {
  if (!offersOn(env, tx.orgId)) return NOTHING
  const role = await projectRoleOf(tx, userId, projectId)
  if (!automationActionsOf(role)?.has('automations.manage')) return NOTHING
  const known = await dueNow(tx, env, userId, projectId, roleMayUseRiskySettings(role))
  const show = await shown(tx, projectId, userId, known.due, env.now())
  const offers: AutomationOffer[] = []
  for (const due of show) offers.push(await offerJson(tx, env, projectId, known, due))
  return { offers, outcomes: await outcomesOf(tx, known, userId, env.now()) }
}

async function shown(tx: OrgTx, projectId: string, userId: string, due: readonly Due[], now: number): Promise<Due[]> {
  const at = new Date(now)
  const first = shownTo(await viewOf(tx, projectId, userId, at), due, now)
  if (!first.isNew) return first.show
  // looked at once more under the lock: another tab, or another project of theirs, may have shown one meanwhile
  await lockViewer(tx, userId)
  const { show, isNew } = shownTo(await viewOf(tx, projectId, userId, at), due, now)
  if (isNew) await noteShown(tx, projectId, userId, isNew, at)
  return show
}

/** Whether the person is shown one offer now, and its number: the other places of the same question ask here (the page Designs, the settings of a repository). */
export async function offerNow(tx: OrgTx, env: OffersEnv, userId: string, projectId: string, offer: AutomationOfferId): Promise<{ isOffered: boolean; number: number }> {
  const role = await projectRoleOf(tx, userId, projectId)
  if (!automationActionsOf(role)?.has('automations.manage')) return { isOffered: false, number: 0 }
  const known = await dueNow(tx, env, userId, projectId, roleMayUseRiskySettings(role))
  return { isOffered: (await shown(tx, projectId, userId, known.due, env.now())).some((d) => d.offer === offer), number: known.states[offer].number }
}

/** **Not now** at another place: two weeks of quiet here too. What was answered for good stays; that place keeps its own record of the press. */
export async function notNowElsewhere(tx: OrgTx, env: Pick<OffersEnv, 'now'>, userId: string, projectId: string, offer: AutomationOfferId): Promise<void> {
  const now = env.now()
  const state = stateOf((await readOffers(tx, projectId)).get(offer))
  if (state.answer === 'yes' || state.answer === 'never' || (state.quietUntil && state.quietUntil.getTime() > now)) return
  await writeAnswer(tx, projectId, offer, { answer: 'not_now', by: userId, at: new Date(now), quietUntil: quietUntil(now), runIds: [] })
}

// ---- a press ----

/** The project's row is held, and the offer is still the one that was seen; else 409 with what was said. */
async function held(tx: OrgTx, projectId: string, offer: AutomationOfferId, number: number): Promise<OfferRow | undefined> {
  if ((await countForCreate(tx, projectId)) === null) throw new ApiError('not_found')
  const row = (await readOffers(tx, projectId)).get(offer)
  if ((row?.number ?? 0) === number) return row
  const by = row?.answeredBy ? ((await peopleNames(tx, [row.answeredBy])).get(row.answeredBy)?.name ?? null) : null
  throw new ApiError('conflict', 'Somebody has answered this offer already.', { details: { reason: 'offer_answered', answer: row?.answer ?? null, by, at: row?.answeredAt?.toISOString() ?? null } })
}

/** The runs of the first work, by the automation of the line that takes them. `test`: as **Try it once**. */
async function beginWork(tx: OrgTx, env: OffersEnv, userId: string, projectId: string, offer: AutomationOfferId, work: FirstWork, test: boolean): Promise<RunRow[]> {
  const mine = automationsOf(offer, await listAutomations(tx, projectId, Math.max(env.limits.projectMax, 1000)))
  const out: RunRow[] = []
  const begin = async (row: AutomationRow | undefined, type: string, summary: Record<string, string | number | boolean | null>) => {
    if (!row) return
    const fired = firedIndex(row.triggers, Math.max(0, row.triggers.findIndex((t) => t.type === type)))
    out.push((await startRun(tx, env, row, { summary: { type, ...fired, ...summary, ...(test ? { test: true } : {}) }, chainDepth: 0, requestedBy: userId, ...(test ? { test: true } : {}) })).run)
  }
  if (work.merge) {
    const { repositoryId, commit, before, deliveryId } = work.merge
    await begin(mine.find((a) => repositoriesOf(a).includes(repositoryId)), 'code_push', { deliveryId, repositoryId, commit, ...(before ? { before } : {}) })
  }
  if (work.requirement) await begin(mine[0], 'document_edited', { documentId: work.requirement.documentId, lastEditAt: work.requirement.at.toISOString() })
  // the oldest first, as they came
  for (const m of work.messages.toReversed()) await begin(mine[0], 'feedback_created', { objectType: 'feedback_item', objectId: m.id, ...feedbackSummary({ verb: 'specs.feedback.created', data: { number: m.number } }) })
  return out
}

/** What happened for an offer that is pressed: as it is now, also when somebody else sees more of it than the person. */
async function happenedNow(tx: OrgTx, env: OffersEnv, projectId: string, offer: AutomationOfferId): Promise<Happened> {
  const happened = await whatHappened(tx, projectId, new Set([offer]), env.now(), async () => false)
  return causeOf(offer, happened, env.now()) ? happened : { merge: null, requirement: null, feedback: happened.feedback, isConnected: false }
}

export async function answerOffer(tx: OrgTx, env: OffersEnv, actor: SpecsChangeActor, projectId: string, offer: AutomationOfferId, body: { number: number; answer: AutomationOfferAnswer }): Promise<void> {
  await held(tx, projectId, offer, body.number)
  const now = env.now()
  const runs: RunRow[] = []
  if (body.answer === 'yes') {
    const { changed, firstRuns } = await switchLine(tx, env, env.catalogue, actor.userId, projectId, offer, { on: true })
    if (changed.length > 0) runs.push(...(await beginWork(tx, env, actor.userId, projectId, offer, await firstWorkOf(tx, projectId, offer, await happenedNow(tx, env, projectId, offer)), false)), ...firstRuns)
  }
  // the same question stands at other places too (the settings of a repository, the page Designs)
  if (offer === 'compare') {
    await wereAsked(tx, projectId, new Date(now))
    if (body.answer !== 'yes') await hideOffer(tx, env, projectId)
  }
  await writeAnswer(tx, projectId, offer, { answer: body.answer, by: actor.userId, at: new Date(now), quietUntil: body.answer === 'not_now' ? quietUntil(now) : null, runIds: runs.slice(0, 50).map((r) => r.id) })
  await recordSpecsEvent(tx, env.events, {
    projectId,
    verb: 'specs.automation.offer_answered',
    objectType: 'spec_project',
    objectId: projectId,
    data: { offer, answer: body.answer },
    ...eventActor(actor),
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
}

export async function tryOffer(tx: OrgTx, env: OffersEnv, actor: SpecsChangeActor, projectId: string, offer: AutomationOfferId, body: { number: number }): Promise<void> {
  await held(tx, projectId, offer, body.number)
  const work = await firstWorkOf(tx, projectId, offer, await happenedNow(tx, env, projectId, offer))
  const nothing = work.merge === null && work.requirement === null && work.messages.length === 0
  if (nothing) throw new ApiError('conflict', 'There is nothing to try it with now.', { details: { reason: 'nothing_to_try' } })
  const mine = automationsOf(offer, await listAutomations(tx, projectId, Math.max(env.limits.projectMax, 1000)))
  const isThere = work.merge ? mine.some((a) => repositoriesOf(a).includes(work.merge!.repositoryId)) : mine.length > 0
  if (!isThere) await addRecommended(tx, env, env.catalogue, actor.userId, projectId, LINES[offer].entryId, { name: LINES[offer].name, maxCostUsdPerMonth: LINES[offer].monthUsd, ...(work.merge ? { repositoryId: work.merge.repositoryId } : {}) })
  const runs = await beginWork(tx, env, actor.userId, projectId, offer, offer === 'sort' ? { ...work, messages: work.messages.slice(0, 3) } : work, true)
  await writeTry(tx, projectId, offer, { by: actor.userId, at: new Date(env.now()), runIds: runs.map((r) => r.id) })
}

export async function closeOffer(tx: OrgTx, env: Pick<OffersEnv, 'now'>, userId: string, projectId: string, offer: AutomationOfferId): Promise<void> {
  await closeOutcome(tx, projectId, offer, userId, new Date(env.now()))
}
