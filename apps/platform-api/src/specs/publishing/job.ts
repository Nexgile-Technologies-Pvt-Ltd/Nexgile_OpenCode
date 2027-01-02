/**
 * SRC-17 (#920): when a spec is published.
 *
 * - **An approval, and the reopening of a phase**, mark the spec as due (`onSpecsActivity`), where its project publishes. A
 *   reopened phase matters only when a page is there: it says then that a newer version is being worked on.
 * - **`specs.publish.run`** (every 15 seconds) takes the specs that are due and publishes them (publish.ts), those of one
 *   target one after the other. Several instances may run it: a spec is held for as long as it is published (`lease_until`).
 * - **It asks first** when a source of the spec can be read by some people only, and a version would be published that is not
 *   there yet (`asks`), until an Admin says yes to exactly these sources.
 * - **What may pass is tried again** by itself, a few times and later each time: a wait that the system asked for, a file that
 *   somebody has open. Anything else waits for a person, who sees it on the spec's page.
 * - **A system that does not answer** is asked again every hour for about three days, with one of the specs that are due there: a server
 *   of a company can be away for a weekend. After that, a check that finds it again makes the specs due (`targetMended`).
 * - **What somebody changed in a page there** (SRC-18, edits.ts) is looked for before each publication and once a day (`look_at`).
 *   While somebody has to decide it, the spec waits (`edited`), 14 days at most (`due_at`); a run that finds everything decided
 *   makes it due at once.
 * - **The place is checked again** before the first publication of a day: a credential that was given more rights publishes
 *   nothing any more.
 *
 * The kill switch `specs.publishing` stops all of it; what is due then is published when it is on again. While
 * `specs.published_edits` is off, nobody looks for changes there, and the next publication writes over them.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { PublicationProblem, PublishTargetProblem } from '@nexgile/platform-client'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { BusyProblem, ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { problemOf } from '../../knowledge/connections/session.ts'
import { growingWaitMs, retryAfterAt } from '../../knowledge/sync-rules.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import type { Counter } from '../../observability/metrics.ts'
import type { RunMakerOptions } from '../../doc-files/run-maker.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { readOnlyRow } from '../authz.ts'
import { subjectOf, type Subject } from './content.ts'
import { PUBLISHED_EDITS_FLAG, type EditsEnv } from './edits.ts'
import { PublishProblem } from './problem.ts'
import { PageMoved, publishSpec } from './publish.ts'
import { approvedPhases, areThere, holdPublication, letPublicationGo, limitedSources, lookedAt, markDue, publicationOf, publishingOf, targetWaits, type HeldPublication, type Outcome } from './store.ts'
import { credentialOf, findTarget, storeTargetCheck, type TargetRow } from './target-store.ts'
import { recheck, targetSession, type TargetDeps } from './targets.ts'

export const PUBLISHING_FLAG = 'specs.publishing'
export { PUBLISHED_EDITS_FLAG }
export const PUBLISH_JOB = 'specs.publish.run'
export const PUBLISH_EVERY_SECONDS = 15

/** A run begins no further spec after this time. */
const RUN_MS = 60_000
/** The longest that one spec may take, and that it is held for. */
const SPEC_MS = 10 * 60_000
const LEASE_MS = 12 * 60_000
const DUE_AT_ONCE = 100
/** Each makes its files in a process of its own. */
const TARGETS_AT_ONCE = 2
const ATTEMPTS = 6
/** While nobody answers: 78 times an hour apart, after the first shorter waits. */
const ATTEMPTS_AWAY = 78
const CHECK_AGAIN_MS = 24 * 3_600_000
const LOOK_AGAIN_MS = 24 * 3_600_000

/** What may pass by itself. */
const PASSES: ReadonlySet<PublicationProblem> = new Set(['locked', 'unreachable', 'too_many_requests', 'failed'])
const isPassing = (problem: PublishTargetProblem | null): boolean => problem === 'unreachable' || problem === 'too_many_requests' || problem === 'relay_away'

/** `edited`: somebody has to decide what was changed there; `looked`: nothing was to be published, and nothing had changed. */
export type PublishResult = 'published' | 'unchanged' | 'nothing' | 'asks' | 'edited' | 'looked' | 'waiting' | 'failed' | 'skipped'

export interface PublishJobDeps {
  targets: TargetDeps
  objects: Pick<ObjectsService, 'read'>
  enabled(orgId: string): boolean
  /** TRC-9: whether it stops for restricted sources that no requirement names (`specs.restricted_sources`). */
  asksAboutMarks(orgId: string): boolean
  /** SRC-18: what writes suggestions and comments, and the kill switch of that alone. */
  edits: EditsEnv & { enabled(orgId: string): boolean }
  publicUrl: string
  /** `spec_publications_total{result}` */
  publications?: Counter
  /** Tests only. */
  maker?: RunMakerOptions
}

type RunContext = Pick<JobContext, 'db' | 'log' | 'signal' | 'now'>

interface Due {
  orgId: string
  specId: string
  targetId: string
  checkedAt: Date
  /** Nothing is to be published: its pages are looked at (SRC-18). */
  look: boolean
}

interface Task {
  held: HeldPublication
  subject: Subject
  target: TargetRow
  signIn: NonNullable<Awaited<ReturnType<typeof credentialOf>>>
}

/** Holds the spec and reads what is to be published; an outcome when there is nothing to do, null when another run has it. */
async function taskOf(tx: OrgTx, deps: PublishJobDeps, { specId, targetId }: Due, now: Date): Promise<{ held: HeldPublication; outcome: Outcome } | Task | null> {
  const held = await holdPublication(tx, specId, now, LEASE_MS)
  if (!held) return null
  const found = await subjectOf(tx, specId)
  const publishing = found && (await publishingOf(tx, found.project.id))
  // taken out by hand, or its project publishes nowhere or elsewhere since it was found
  if (!found || publishing?.targetId !== targetId || !(held.wanted ?? publishing.specs === 'all')) return { held, outcome: { state: 'nothing' } }
  const target = await findTarget(tx, targetId)
  const signIn = target && (await credentialOf(tx, deps.targets.decryptForOrg, targetId))
  if (!target || !signIn) return { held, outcome: { state: 'nothing' } }
  const subject: Subject = { ...found, phases: await approvedPhases(tx, specId), timeZone: publishing.timeZone }
  if (subject.phases.length === 0) return { held, outcome: { state: 'nothing' } }
  const problem = target.credentialExpiresAt && target.credentialExpiresAt <= now ? 'credential_expired' : target.problem
  if (problem && !isPassing(problem)) return { held, outcome: { state: 'failed', problem: 'target_failing', targetProblem: problem } }
  const limited = await limitedSources(tx, specId, { withMarks: deps.asksAboutMarks(tx.orgId) })
  if (limited.count > 0 && limited.mark !== held.acceptedSources && !(await areThere(tx, targetId, specId, subject.phases))) return { held, outcome: { state: 'asks', limitedSources: limited.count } }
  return { held, subject, target, signIn }
}

/** The error as one of the document system; null when it is something else, such as our database. */
function connectionProblem(err: unknown): ConnectionProblem | null {
  try {
    return problemOf(err)
  } catch {
    return null
  }
}

/** `unanswered`: nobody answered there, so nothing else needs to be tried now. */
export async function publishDue(deps: PublishJobDeps, due: Due, ctx: RunContext, unanswered?: () => void): Promise<PublishResult> {
  const { orgId, specId, targetId } = due
  const inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(orgId, work, { name: `specs.publishing.${name}` })
  const task = await inTx('hold', (tx) => taskOf(tx, deps, due, ctx.now()))
  if (!task) return 'skipped'
  const tomorrow = () => new Date(ctx.now().getTime() + LOOK_AGAIN_MS)
  const letGo = (outcome: Outcome) => inTx('let_go', (tx) => letPublicationGo(tx, specId, task.held, { look: outcome.state === 'nothing' ? null : tomorrow(), ...outcome }, ctx.now()))
  if ('outcome' in task) {
    if (task.held.look) {
      await inTx('looked_at', (tx) => lookedAt(tx, specId, task.held, { look: task.outcome.state === 'nothing' ? null : tomorrow() }, ctx.now()))
      return 'looked'
    }
    await letGo(task.outcome)
    return task.outcome.state === 'nothing' ? 'nothing' : task.outcome.state === 'asks' ? 'asks' : 'failed'
  }

  const { held, subject, target, signIn } = task
  /** Nothing is to be published: what goes wrong is no failed publication. */
  let looking = held.look
  /** Tried again by itself: when, or null when it was tried often enough. */
  const later = async (problem: PublicationProblem, at: Date | null = null): Promise<Date | null> => {
    const failures = held.failures + 1
    const again = at ?? (failures < (problem === 'unreachable' ? ATTEMPTS_AWAY : ATTEMPTS) ? new Date(ctx.now().getTime() + growingWaitMs(failures)) : null)
    await letGo({ state: 'failed', problem, ...(again ? { again } : {}) })
    return again
  }
  try {
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(SPEC_MS)])
    const { place, ...config } = target.config
    const session = targetSession(deps.targets, orgId, target.kind, config, signIn.credential, place.kind === 'folder' ? [place.siteUrl] : [], signal)
    const edits = place.kind === 'space' && deps.edits.enabled(orgId) ? deps.edits : null
    const env = { db: ctx.db, objects: deps.objects, publicUrl: deps.publicUrl, now: () => ctx.now().getTime(), edits, ...(deps.maker ? { maker: deps.maker } : {}) }
    const look = place.kind === 'space' ? tomorrow() : null
    if (held.look && !edits) {
      await inTx('looked_at', (tx) => lookedAt(tx, specId, held, { look }, ctx.now()))
      return 'looked'
    }
    const run = () => publishSpec(env, { orgId, targetId, subject, session, remake: held.remake, look: looking, signal }, place)
    let out = await run()
    if (looking && out.looked?.decided && !out.looked.waits) {
      looking = false
      out = await run()
    }
    const { made, changed, looked, written } = out
    const mended = async (tx: OrgTx) => {
      if (isPassing(target.problem)) await storeTargetCheck(tx, targetId, signIn.mark, { problem: null, elsewhere: [], at: ctx.now() })
    }
    if (looked && looked.suggestions + looked.comments > 0) {
      const { suggestions, comments } = looked
      const details = { project_id: subject.project.id, kind: target.kind, suggestions, comments }
      await inTx('edits_told', (tx) => deps.targets.auditSink.record({ action: 'specs.publishing.edits_found', orgId, actor: { type: 'system', id: null }, target: { type: 'spec', id: specId }, outcome: 'success', details }, tx))
      ctx.log.info('Somebody changed a published page', { event: 'specs.published_page_edited', org_id: orgId, spec_id: specId, target_id: targetId, suggestions, comments })
    }
    if (!written) {
      const until = looked?.waits ?? null
      await inTx('looked_at', async (tx) => {
        if (looking) await lookedAt(tx, specId, held, { until, look }, ctx.now())
        else await letPublicationGo(tx, specId, held, { state: 'edited', again: until!, look }, ctx.now())
        await mended(tx)
      })
      return until ? 'edited' : 'looked'
    }
    if (looked && looked.overdue > 0) ctx.log.info('A published page was written over after the days to decide', { event: 'specs.published_page_overdue', org_id: orgId, spec_id: specId, target_id: targetId, edits: looked.overdue })
    await inTx('published', async (tx) => {
      await letPublicationGo(tx, specId, held, { state: 'published', look }, ctx.now())
      await mended(tx)
      if (made + changed === 0) return
      const details = { project_id: subject.project.id, kind: target.kind, documents: subject.phases.length, made, changed }
      await deps.targets.auditSink.record({ action: 'specs.publishing.published', orgId, actor: { type: 'system', id: null }, target: { type: 'spec', id: specId }, outcome: 'success', details }, tx)
    })
    ctx.log.info('A spec was published', { event: 'specs.published', org_id: orgId, spec_id: specId, target_id: targetId, kind: target.kind, made, changed })
    return made + changed > 0 ? 'published' : 'unchanged'
  } catch (err) {
    if (err instanceof PageMoved) {
      await letGo({ state: 'waiting', again: ctx.now() })
      return 'edited'
    }
    const problem = err instanceof PublishProblem ? null : connectionProblem(err)
    if (problem instanceof BusyProblem && problem.code === 'too_many_requests') {
      const until = retryAfterAt(problem.retryAfter, ctx.now()) ?? new Date(ctx.now().getTime() + growingWaitMs(held.failures + 1))
      if (looking) await inTx('looked_at', (tx) => lookedAt(tx, specId, held, { look: until }, ctx.now()))
      else await later('too_many_requests', until)
      await inTx('wait', (tx) => targetWaits(tx, targetId, until))
      ctx.log.info('The document system asked for time', { event: 'specs.publish_waiting', org_id: orgId, target_id: targetId, until: until.toISOString() })
      return 'waiting'
    }
    if (problem && !isPassing(problem.code)) {
      // the credential does not work any more: everybody who looks at the target is told, and nothing is tried until it is mended
      if (looking) await inTx('looked_at', (tx) => lookedAt(tx, specId, held, { look: tomorrow() }, ctx.now()))
      else await letGo({ state: 'failed', problem: 'target_failing', targetProblem: problem.code })
      await inTx('target_failing', (tx) => storeTargetCheck(tx, targetId, signIn.mark, { problem: problem.code, elsewhere: [], at: ctx.now() }))
      ctx.log.warn('A place to publish to does not work', { event: 'specs.publish_target_failing', org_id: orgId, target_id: targetId, kind: target.kind, code: problem.code })
      return 'failed'
    }
    const code: PublicationProblem = err instanceof PublishProblem ? err.code : problem ? 'unreachable' : 'failed'
    if (looking) {
      await inTx('looked_at', (tx) => lookedAt(tx, specId, held, { look: tomorrow() }, ctx.now()))
      ctx.log.warn('The published pages of a spec could not be looked at', { event: 'specs.published_pages_unread', org_id: orgId, spec_id: specId, target_id: targetId, kind: target.kind, code, error_name: err instanceof Error ? err.name : typeof err })
      return 'looked'
    }
    ctx.log.warn('A spec was not published', { event: 'specs.publish_failed', org_id: orgId, spec_id: specId, target_id: targetId, kind: target.kind, code, attempt: held.failures + 1, error_name: err instanceof Error ? err.name : typeof err })
    if (!PASSES.has(code)) await letGo({ state: 'failed', problem: code })
    else {
      const again = await later(code)
      if (code === 'unreachable') {
        if (again) await inTx('wait', (tx) => targetWaits(tx, targetId, again))
        unanswered?.()
      }
    }
    return 'failed'
  }
}

// ── the job ──────────────────────────────────────────────────────────────────

async function dueSpecs(db: Db, now: Date, leaveOut: readonly string[]): Promise<Due[]> {
  return db.system(
    'specs.publications_due',
    (tx) => tx.named('specs.publishing.due')<Due>`
      select u.org_id as "orgId", u.spec_id as "specId", p.target_id as "targetId", t.last_checked_at as "checkedAt", (u.due_at is null or u.due_at > ${now}) as look
      from spec_publications u join publish_projects p on p.org_id = u.org_id and p.project_id = u.project_id join publish_targets t on t.org_id = p.org_id and t.id = p.target_id
        join specs s on s.org_id = u.org_id and s.id = u.spec_id join spec_projects j on j.org_id = u.org_id and j.id = u.project_id join organizations o on o.id = u.org_id
      where (u.due_at <= ${now} or u.look_at <= ${now}) and (u.lease_until is null or u.lease_until <= ${now}) and s.deleted_at is null and j.archived_at is null and not ${readOnlyRow(tx, tx.fragment`j`)} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
        and u.org_id <> all(${`{${leaveOut.join(',')}}`}::uuid[])
      order by case when u.due_at <= ${now} then u.due_at end nulls last, u.look_at limit ${DUE_AT_ONCE}`,
    { name: 'specs.publishing.due' },
  )
}

/** Specs that waited for somebody to decide what was changed there, and nothing of it is open any more: they are due now (SRC-18). */
async function letDecidedGo(db: Db, now: Date): Promise<void> {
  await db.system(
    'specs.publications_due',
    (tx) => tx.named('specs.publishing.decided')`
      update spec_publications u set due_at = ${now}
      where u.state = 'edited' and u.due_at > ${now} and u.lease_until is null and not exists (
        select 1 from published_pages w join published_page_edits e on e.org_id = w.org_id and e.page_id = w.id
          left join spec_suggestions s on s.org_id = e.org_id and s.id = e.suggestion_id left join spec_comment_threads h on h.org_id = e.org_id and h.id = e.thread_id
        where w.org_id = u.org_id and w.spec_id = u.spec_id and (s.status = 'pending' or (e.suggestion_id is null and h.status = 'open')))`,
    { name: 'specs.publishing.decided' },
  )
}

/** Publishes the specs that are due, each at most once; answers how many came to what. */
export async function publishDueSpecs(deps: PublishJobDeps, ctx: RunContext, runMs = RUN_MS): Promise<Partial<Record<PublishResult, number>>> {
  const until = performance.now() + runMs
  const results: Partial<Record<PublishResult, number>> = {}
  await letDecidedGo(ctx.db, ctx.now())
  let due = await dueSpecs(ctx.db, ctx.now(), [])
  const off = [...new Set(due.map((d) => d.orgId))].filter((id) => !deps.enabled(id))
  if (off.length > 0) due = (await dueSpecs(ctx.db, ctx.now(), off)).filter((d) => deps.enabled(d.orgId))
  const targets = [...Map.groupBy(due, (d) => d.targetId).values()]
  const work = async () => {
    for (let specs = targets.shift(); specs; specs = targets.shift()) {
      const [{ orgId, targetId, checkedAt }] = specs as [Due]
      if (ctx.signal.aborted || performance.now() > until) return
      if (ctx.now().getTime() - checkedAt.getTime() > CHECK_AGAIN_MS && (deps.edits.enabled(orgId) || specs.some((d) => !d.look))) {
        // what it found is stored, and each spec looks there; a place that was removed meanwhile has no specs any more
        await recheck(deps.targets, orgId, targetId).catch((err: unknown) => ctx.log.warn('A place to publish to could not be checked', { event: 'specs.publish_check_failed', org_id: orgId, target_id: targetId, err }))
      }
      let answers = true
      for (const spec of specs) {
        if (ctx.signal.aborted || performance.now() > until) return
        const result = await publishDue(deps, spec, ctx, () => (answers = false))
        results[result] = (results[result] ?? 0) + 1
        if (result !== 'skipped') deps.publications?.inc({ result })
        if (result === 'waiting' || !answers) break
      }
    }
  }
  await Promise.all(Array.from({ length: TARGETS_AT_ONCE }, work))
  return results
}

export function registerPublishJobs(registry: JobRegistry, deps: PublishJobDeps | (() => PublishJobDeps)): void {
  if (registry.has(PUBLISH_JOB)) return
  registry.register(PUBLISH_JOB, {
    samplePayload: {},
    schedule: { everySeconds: PUBLISH_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const results = await publishDueSpecs(typeof deps === 'function' ? deps() : deps, ctx)
      if (Object.keys(results).length > 0) ctx.log.info('Specs that were due were published', { event: 'specs.publish_run', ...results })
    },
  })
}

// ── what makes a spec due ────────────────────────────────────────────────────

/** Marks the spec of an approval, or of a reopened phase, as due where its project publishes it. */
export async function onPhaseChanged(tx: OrgTx, entry: Pick<SpecsActivityEntry, 'verb' | 'projectId' | 'specId'>, now: Date): Promise<boolean> {
  if (!entry.specId) return false
  const publishing = await publishingOf(tx, entry.projectId)
  if (!publishing) return false
  const spec = await publicationOf(tx, entry.specId)
  if (!(spec?.wanted ?? publishing.specs === 'all')) return false
  // a phase that is worked on again changes a page only where one is
  if (entry.verb === 'specs.phase.reopened' && !spec?.publishedAt) return false
  await markDue(tx, { id: entry.specId, projectId: entry.projectId }, now)
  return true
}

/** Returns a function that stops it (tests). */
export function startPublishing({ db, now }: { db: Db; now(): number }): () => void {
  return onSpecsActivity('publishing', ['specs.phase.approved', 'specs.phase.reopened'], async (entry) => {
    await db.withOrg(entry.orgId, (tx) => onPhaseChanged(tx, entry, new Date(now())), { name: 'specs.publishing.changed' })
  })
}
