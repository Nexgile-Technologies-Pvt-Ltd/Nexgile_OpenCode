/**
 * The work on the wikis of repositories that nobody waits for (docs/cloud/repository-wiki.md):
 *
 * - `wiki.run` works on one run for a few minutes (`workOn`), and orders itself again until it has ended. Such jobs take a quarter of a
 *   worker's places at most, so that a day with many new repositories holds nothing else up.
 * - `wiki.due`, every half a minute: wikis whose time has come after a push, repositories that were just connected, and runs whose
 *   program was stopped, so that nobody orders their next step.
 *
 * With `cloud.repository_wiki` off for an organisation nothing is begun, and a run that goes on stands still until it is on again.
 */
import { type OrgTx, type Tx } from '@nexgile/db'
import { unlessHalted } from '../authz/halted.ts'
import type { AuditSink } from '../audit/sink.ts'
import { RetryJobAt, type JobRegistry } from '../jobs/registry.ts'
import type { WikiEnv } from './env.ts'
import { HELD_MS, dueWikis, forgottenRuns, lookAgain, makeWiki, newRepositories, noteAutomaticFrom, openRun, organisationsWithNew, organisationsWithRepositories, orgSettings, repositoryById, runById, wikiById } from './store.ts'
import { lookAtPullRequest } from './pull-request.ts'
import { workOn } from './run.ts'

export const WIKI_RUN_JOB = 'wiki.run'
export const WIKI_DUE_JOB = 'wiki.due'
const DUE_EVERY_SECONDS = 30
/** Wikis, and runs that nobody is at, that one look takes. */
const IN_A_LOOK = 200
/** So many new repositories of an organisation get their wiki by themselves in a day: one that connects 500 is asked for the rest. */
export const AUTOMATIC_A_DAY = 10
/** So long after its time a run counts as forgotten: the job that goes on with it has its own delays. */
const FORGOTTEN_MS = 120_000

export interface WikiJobsEnv extends WikiEnv {
  audit: Pick<AuditSink, 'record'>
}

/** Orders the next step of a run; the same step twice is one job. */
export async function orderRun(env: Pick<WikiEnv, 'queue'>, orgId: string, runId: string, at: Date, tx?: OrgTx): Promise<void> {
  await env.queue.enqueue({ kind: WIKI_RUN_JOB, orgId, payload: { runId }, runAt: at, dedupeKey: `wiki:${runId}:${at.getTime()}`, maxAttempts: 5 }, tx)
}

/** What is due now, in all organisations that have the switch on. */
export async function beginDue(env: WikiJobsEnv, signal?: AbortSignal): Promise<{ updates: number; made: number; forgotten: number }> {
  const at = new Date(env.now())
  const count = { updates: 0, made: 0, forgotten: 0 }
  const found = await env.db.system('wiki.due', async (tx: Tx) => {
    const organisations = (await organisationsWithRepositories(tx)).filter(env.isOn)
    if (organisations.length === 0) return null
    await noteAutomaticFrom(tx, organisations, at)
    return { withNew: await organisationsWithNew(tx, organisations), due: await dueWikis(tx, organisations, at, IN_A_LOOK), forgotten: await forgottenRuns(tx, organisations, new Date(at.getTime() - FORGOTTEN_MS), IN_A_LOOK) }
  }, { name: 'wiki.due' })
  if (!found) return count
  for (const { orgId, id, goOnAt } of found.forgotten) {
    if (signal?.aborted) return count
    // the same moment gives the same job: two workers order it once, and one whose job is still there waits for that
    await orderRun(env, orgId, id, new Date(Math.max(goOnAt.getTime() + FORGOTTEN_MS, at.getTime() - (at.getTime() % HELD_MS))))
    count.forgotten += 1
  }
  for (const { orgId, repositoryId } of found.due) {
    if (signal?.aborted) return count
    await env.db.withOrg(orgId, async (tx) => {
      const wiki = await wikiById(tx, repositoryId, true)
      if (!wiki?.isOn || !wiki.nextAt || wiki.nextAt > at) return
      await lookAgain(tx, repositoryId, null)
      const run = await openRun(tx, repositoryId, wiki.commit === null ? 'first' : 'update', null, at)
      // one that goes on read the repository before this push, so this one comes behind it
      if (!run.isNew) return lookAgain(tx, repositoryId, new Date(at.getTime() + 60_000), true)
      await orderRun(env, orgId, run.id, at, tx)
      count.updates += 1
    }, { name: 'wiki.update' })
  }
  for (const orgId of found.withNew) {
    if (signal?.aborted) return count
    count.made += await makeNew(env, orgId, at)
  }
  return count
}

/** The first wiki of repositories that were connected since the organisation has the switch on. */
async function makeNew(env: WikiJobsEnv, orgId: string, at: Date): Promise<number> {
  return env.db.withOrg(orgId, async (tx) => {
    const ids = await newRepositories(tx, await orgSettings(tx), AUTOMATIC_A_DAY, at)
    // without a model there is nothing to begin with; the repositories are still new when there is one
    if (ids.length === 0 || (await env.models.names(tx)).length === 0) return 0
    let made = 0
    for (const repositoryId of ids) {
      const repository = await repositoryById(tx, repositoryId)
      if (!repository || !env.isHostOn(orgId, repository.provider) || (await env.models.names(tx, { repositoryIds: [repositoryId] })).length === 0 || !(await makeWiki(tx, repositoryId, { userId: null, isAutomatic: true, language: 'en' }))) continue
      const run = await openRun(tx, repositoryId, 'first', null, at)
      await orderRun(env, orgId, run.id, at, tx)
      await env.audit.record({ action: 'wiki.write_requested', orgId, actor: { type: 'system', id: null }, target: { type: 'repository', id: repositoryId }, outcome: 'success', details: { run: run.id, all: false, automatic: true } }, tx)
      made += 1
    }
    return made
  }, { name: 'wiki.automatic' })
}

export function registerWikiJobs(registry: JobRegistry, envOf: () => WikiJobsEnv): void {
  if (registry.has(WIKI_RUN_JOB)) return
  registry.register(WIKI_RUN_JOB, {
    samplePayload: { runId: '0190a0a0-0000-7000-8000-000000000001' },
    maxAttempts: 5,
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)) },
    handler: unlessHalted(async (payload, ctx) => {
      const env = envOf()
      const { orgId } = ctx
      const runId = typeof payload.runId === 'string' ? payload.runId : ''
      if (!orgId || !env.isOn(orgId)) return
      const end = await workOn(env, orgId, runId, ctx.signal)
      if (!end.goesOn) {
        // a host that did not tell what became of the pull request is asked now
        const run = await env.db.withOrg(orgId, (tx) => runById(tx, runId), { name: 'wiki.ended' })
        if (run) await lookAtPullRequest(env, orgId, run.repositoryId)
        return
      }
      try {
        await orderRun(env, orgId, runId, end.at)
      } catch {
        throw new RetryJobAt(end.at, 'The next step of a wiki could not be ordered')
      }
    }),
  })
  registry.register(WIKI_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: DUE_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { updates, made, forgotten } = await beginDue(envOf(), ctx.signal)
      if (updates + made + forgotten > 0) ctx.log.info('Wikis of repositories are due', { event: WIKI_DUE_JOB, updates, made, forgotten })
    },
  })
}
