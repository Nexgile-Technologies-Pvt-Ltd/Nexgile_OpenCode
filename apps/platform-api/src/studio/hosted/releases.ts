/**
 * A release in the trial (HST-2, docs/agents/trial-runtime.md; migration 0527_studio_trial_releases.sql). Somebody presses "Try it hosted", and the machine of the trial does what
 * an operator, an administrator and a developer do in a Runtime of the company: it installs the release, connects what it needs and activates it.
 *
 * - **Only a release that was signed goes there**, as into every Runtime. Whoever has to approve it was asked before; here is no other way.
 * - **It is written down in the transaction of the request**, once for each release, and the job of the trial sends it (steps.ts), after the trial was made or woke up.
 *   What fails is tried again a few times. Then the page says what it was, and whoever presses again goes on from there: the machine finds what is there already.
 */
import { type JobQueue, type OrgTx, type Tx } from '@nexgile/db'
import {
  STUDIO_TRIAL_LIMITS as L, type StudioTrialObstacle, type StudioTrialOffer, type StudioTrialPlan, type StudioTrialRelease, type StudioTrialReleaseProblem, type StudioTrialSendRefusal,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { StudioActor } from '../projects/service.ts'
import { openProject } from '../projects/service.ts'
import { runRelease } from '../releases/run.ts'
import { findRelease, readArchive, type ReleaseRow } from '../releases/store.ts'
import type { SendAnswer } from './call.ts'
import { askForTrial, hurry, record, type TrialRights, type TrialServiceEnv, wakeTrial } from './service.ts'
import { countOwnTrials, findTrial, lockOpenTrial, type TrialRow } from './store.ts'

/** After a try that failed, by how many there were before. After the last one the page says what it was. */
const AGAIN_MS = [1_000, 3_000, 10_000, 30_000]
/** These can be over in a moment. What the trial refuses, it refuses again. */
const PASSES: ReadonlySet<StudioTrialReleaseProblem> = new Set(['not_there', 'away', 'failed', 'systems'])

interface SentRow {
  trialId: string
  releaseId: string
  projectId: string
  projectTitle: string
  package: string
  version: string
  digest: string
  forTests: boolean
  releaseState: ReleaseRow['state']
  approvedBy: string | null
  approvedByName: string | null
  askedBy: string | null
  askedByName: string | null
  askedAt: Date
  state: StudioTrialRelease['state']
  tries: number
  problem: StudioTrialReleaseProblem | null
  said: string | null
  activeAt: Date | null
  plan: StudioTrialPlan
  /** By connection whether its made-up system answered; `own_data`: it did, and could not hold what the examples of the package bring. */
  systems: Record<string, boolean | 'own_data'>
  isReplaced: boolean
}

const sentWith = (tx: Tx) => tx.fragment`
  s.trial_id as "trialId", s.release_id as "releaseId", s.project_id as "projectId", p.title as "projectTitle", r.package, r.version, r.digest, r.for_tests as "forTests", r.state as "releaseState",
  case when r.for_tests then null else r.reviewed_by end as "approvedBy", v.display_name as "approvedByName", s.asked_by as "askedBy", a.display_name as "askedByName", s.asked_at as "askedAt",
  s.state, s.tries, s.problem, s.said, s.active_at as "activeAt", s.plan, s.systems,
  exists (select 1 from studio_trial_releases o join studio_releases n on n.org_id = o.org_id and n.id = o.release_id
    where o.org_id = s.org_id and o.trial_id = s.trial_id and o.release_id <> s.release_id and n.package = r.package and o.active_at > s.active_at) as "isReplaced"
  from studio_trial_releases s join studio_releases r on r.org_id = s.org_id and r.id = s.release_id join studio_projects p on p.org_id = s.org_id and p.id = s.project_id
    left join users a on a.id = s.asked_by left join users v on v.id = r.reviewed_by`

const personOf = (id: string | null, name: string | null) => (id ? { id, name: name?.slice(0, 200) ?? null } : null)

const sentJson = (s: SentRow): StudioTrialRelease => ({
  projectId: s.projectId, projectTitle: s.projectTitle, releaseId: s.releaseId, package: s.package, version: s.version, forTests: s.forTests, approvedBy: personOf(s.approvedBy, s.approvedByName),
  isTakenBack: s.releaseState === 'taken_back', askedBy: personOf(s.askedBy, s.askedByName), askedAt: s.askedAt.toISOString(), state: s.state, problem: s.problem, said: s.said,
  activeAt: s.activeAt?.toISOString() ?? null, isReplaced: s.isReplaced, answered: Object.entries(s.systems).flatMap(([name, ok]) => (ok ? [name] : [])).sort(),
  ownData: Object.entries(s.systems).flatMap(([name, ok]) => (ok === 'own_data' ? [name] : [])).sort(), plan: s.plan,
})

/** The one that was sent last, of those whose project this person sees. */
export async function lastSent(tx: OrgTx, trialId: string): Promise<StudioTrialRelease | null> {
  const [row] = await tx.named('studio.trials.last_sent')<SentRow>`select ${sentWith(tx)} where s.org_id = ${tx.orgId} and s.trial_id = ${trialId} order by s.asked_at desc, s.release_id desc limit 1`
  return row ? sentJson(row) : null
}

async function findSent(tx: OrgTx, trialId: string, releaseId: string): Promise<SentRow | null> {
  const [row] = await tx.named('studio.trials.sent')<SentRow>`select ${sentWith(tx)} where s.org_id = ${tx.orgId} and s.trial_id = ${trialId} and s.release_id = ${releaseId}`
  return row ?? null
}

/** The version of a package that is active in the trial now. */
async function activeVersion(tx: OrgTx, trialId: string, name: string): Promise<{ releaseId: string; version: string } | null> {
  const [row] = await tx.named('studio.trials.active_version')<{ releaseId: string; version: string }>`
    select r.id as "releaseId", r.version from studio_trial_releases s join studio_releases r on r.org_id = s.org_id and r.id = s.release_id
    where s.org_id = ${tx.orgId} and s.trial_id = ${trialId} and r.package = ${name} and s.active_at is not null order by s.active_at desc limit 1`
  return row ?? null
}

// ── what a person sees and asks ──────────────────────────────────────────────

const NOTHING: StudioTrialPlan = { systems: [], obstacles: [], models: [], roles: [], chats: [], starts: [] }

async function knownRelease(tx: OrgTx, projectId: string, releaseId: string): Promise<ReleaseRow> {
  await openProject(tx, projectId)
  const release = await findRelease(tx, projectId, releaseId)
  if (!release) throw new ApiError('not_found', 'There is no such release in this project.')
  return release
}

/** What a release needs. One that nobody signed has no file yet. */
async function planOf(tx: OrgTx, release: ReleaseRow, sent: SentRow | null): Promise<StudioTrialPlan> {
  if (sent) return sent.plan
  const archive = await readArchive(tx, release.id)
  return archive ? ((await runRelease({ task: 'trial', archive })) ?? NOTHING) : NOTHING
}

function refusalOf(release: ReleaseRow, obstacles: readonly StudioTrialObstacle[], trial: TrialRow | null, left: number): StudioTrialSendRefusal | null {
  if (release.state !== 'published' && release.state !== 'replaced') return 'not_signed'
  if (obstacles.length > 0) return 'cannot'
  if (!trial) return left > 0 ? null : 'none_left'
  if (trial.state === 'ending') return 'ending'
  return Number(trial.spentUsd) >= Number(trial.limitUsd) ? 'at_limit' : null
}

/** Whoever works on the project and may use the trial of the organisation. */
export interface SendRights {
  edit: boolean
  use: boolean
}

export async function offerOf(tx: OrgTx, rights: SendRights, projectId: string, releaseId: string): Promise<StudioTrialOffer> {
  const release = await knownRelease(tx, projectId, releaseId)
  const last = await findTrial(tx)
  const trial = last?.state === 'ended' ? null : last
  const sent = trial && (await findSent(tx, trial.id, releaseId))
  const plan = await planOf(tx, release, sent)
  const active = trial && (await activeVersion(tx, trial.id, release.package))
  return {
    plan, trial: trial && { state: trial.state, endsAt: trial.endsAt.toISOString() }, sent: sent && sentJson(sent), replaces: active && active.releaseId !== releaseId ? active.version : null,
    refusal: refusalOf(release, plan.obstacles, trial, Math.max(0, L.perOrganization - (await countOwnTrials(tx)))), maySend: rights.edit && rights.use,
  }
}

const REFUSED: Record<StudioTrialSendRefusal, string> = {
  not_signed: 'Only a release that was signed can be tried in the trial.',
  cannot: 'This release needs what no trial has.',
  at_limit: 'The models of the trial cost as much as they may, so no agent answers there any more.',
  ending: 'The trial is being deleted now. Try again in a minute.',
  none_left: `This organisation had ${L.perOrganization} trials already. The next step is a Runtime in your own network.`,
}

/** Whoever comes second, at the same moment or later, finds it on its way. */
export async function sendToTrial(env: TrialServiceEnv, tx: OrgTx, actor: StudioActor, rights: TrialRights, projectId: string, releaseId: string): Promise<void> {
  if (!rights.use) throw new ApiError('forbidden', 'Owners, Admins and Editors use the trial of the organisation.')
  const release = await knownRelease(tx, projectId, releaseId)
  let trial = await lockOpenTrial(tx)
  let before = trial && (await findSent(tx, trial.id, releaseId))
  const plan = await planOf(tx, release, before)
  const refusal = refusalOf(release, plan.obstacles, trial, 1)
  if (refusal) throw new ApiError('conflict', REFUSED[refusal], { details: { reason: refusal } })
  if (!trial) {
    // it says itself when there is no place for one. Somebody else may have asked at the same moment, and sent it
    await askForTrial(env, tx, actor)
    trial = (await lockOpenTrial(tx))!
    before = await findSent(tx, trial.id, releaseId)
  }
  if (trial.state === 'sleeping') await wakeTrial(env, tx, actor)
  if (before && before.state === 'waiting') return
  if (before?.state === 'active' && !before.isReplaced) return
  const at = new Date(env.now())
  await tx.named('studio.trials.send')`
    insert into studio_trial_releases (org_id, trial_id, release_id, project_id, asked_by, asked_at, next_at, plan) values (${tx.orgId}, ${trial.id}, ${releaseId}, ${projectId}, ${actor.userId}, ${at}, ${at}, ${JSON.stringify(plan)}::text::jsonb)
    on conflict (org_id, trial_id, release_id) do update set asked_by = excluded.asked_by, asked_at = excluded.asked_at, state = 'waiting', next_at = excluded.next_at, tries = 0, problem = null, said = null, systems = '{}'`
  await tx.named('studio.trials.send_now')`update studio_trials set next_at = least(next_at, ${at}), last_used_at = greatest(last_used_at, ${at}) where org_id = ${tx.orgId} and id = ${trial.id}`
  await record(env, tx, actor, 'studio.trial.release_sent', trial.id, { projectId, releaseId, version: release.version, digest: release.digest })
  await hurry(env, tx, trial.id)
}

// ── what the job of the trial does ───────────────────────────────────────────

/** What the machine needs for it. The key is the one that signed it: the trial trusts no other. */
export interface ToSend {
  releaseId: string
  package: string
  version: string
  digest: string
  tries: number
  by: string
  key: { name: string; publicKey: string }
}

/** The one that waits longest, when it is its time. */
export async function nextToSend(tx: OrgTx, trialId: string, at: Date): Promise<ToSend | null> {
  const [row] = await tx.named('studio.trials.next_to_send')<ToSend>`
    select s.release_id as "releaseId", r.package, r.version, r.digest, s.tries, coalesce(nullif(trim(u.display_name), ''), 'Somebody who is not here any more') as by, json_build_object('name', k.name, 'publicKey', k.public_key) as key
    from studio_trial_releases s join studio_releases r on r.org_id = s.org_id and r.id = s.release_id join studio_signing_keys k on k.org_id = r.org_id and k.id = r.signed_with left join users u on u.id = s.asked_by
    where s.org_id = ${tx.orgId} and s.trial_id = ${trialId} and s.next_at <= ${at} order by s.asked_at, s.release_id limit 1`
  return row ?? null
}

/** The milliseconds until the next one has to be sent. Null: none waits. */
export async function msToNext(tx: OrgTx, trialId: string, at: Date): Promise<number | null> {
  const [row] = await tx.named('studio.trials.next_send_at')<{ next: Date | null }>`select min(next_at) as next from studio_trial_releases where org_id = ${tx.orgId} and trial_id = ${trialId}`
  return row?.next ? Math.max(0, row.next.getTime() - at.getTime()) : null
}

const SAID_MOST = 1_000

/** What came of it. Null: the machine did not answer. The answer is what is written down now: active, tried again, or failed. */
export async function keepAnswer(tx: OrgTx, trialId: string, { releaseId, tries }: Pick<ToSend, 'releaseId' | 'tries'>, answer: SendAnswer | null, at: Date): Promise<StudioTrialRelease['state']> {
  const systems = answer?.ok ? Object.fromEntries(answer.systems.map(({ name, ok, ownData }) => [name, ok && ownData ? 'own_data' : ok])) : {}
  const problem: StudioTrialReleaseProblem | null = answer === null ? 'away' : !answer.ok ? answer.why : Object.values(systems).includes(false) ? 'systems' : null
  const wait = problem !== null && PASSES.has(problem) ? AGAIN_MS[tries] : undefined
  const state = problem === null ? 'active' : wait === undefined ? 'failed' : 'waiting'
  const said = answer && !answer.ok && answer.why === 'refused' ? answer.message.slice(0, SAID_MOST) || null : null
  await tx.named('studio.trials.keep_answer')`
    update studio_trial_releases set state = ${state}, problem = ${problem}, said = ${said}, tries = tries + 1, next_at = ${wait === undefined ? null : new Date(at.getTime() + wait)},
      active_at = coalesce(${answer?.ok ? at : null}::timestamptz, active_at), systems = ${JSON.stringify(systems)}::text::jsonb
    where org_id = ${tx.orgId} and trial_id = ${trialId} and release_id = ${releaseId} and state = 'waiting'`
  return state
}
