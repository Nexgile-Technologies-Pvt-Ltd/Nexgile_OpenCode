/**
 * AUT-2: a push to a repository of the organisation starts tasks of Cowork, at whatever host it is, by the rules of Specs' own code push trigger
 * (`automations/triggers/code-push.ts`): the branches that match, the default branch without any, the branches of releases, and only pushes that
 * change a file which a document of the project links. Of a push whose files the host's message does not name, a job asks the host.
 *
 * What starts nothing: a tag, a branch that is deleted, a repository that is read again, and the branches of our own threads
 * (`nexgile/thread-…`, or as their project names them, `ownBranchesIn`), so that a run does not start its task again with each change that it pushes. A push to another branch than the default one,
 * or by a program of the host, counts for its branch: the eleventh within an hour is a loop.
 */
import type { OrgTx } from '@nexgile/db'
import type { TaskTrigger, TaskTriggerOf } from '@nexgile/platform-client'
import { githubEventMark } from '@nexgile/shared/threads/github-events'
import { THREAD_BRANCH_PREFIX } from '@nexgile/shared/threads/worktrees'
import { connectionOf } from '../../automations/triggers/store.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { PUSH_EVENTS, pushOf, type GitPush } from '../../modules/git/push.ts'
import { getRepository, type RepositoryRow } from '../../modules/git/github/store.ts'
import { ownBranchesIn } from '../../modules/runners/watches.ts'
import { anyDocumentLinks } from '../../specs/design-docs/linking.ts'
import { releasesOfBranch } from '../../specs/release-fixes/watched.ts'
import { commitPage, comparePage } from '../../specs/repo-sync/host-pages.ts'
import { isOn } from '../task-starts/env.ts'
import { iso } from '../task-starts/store.ts'
import { Access } from './access.ts'
import type { TaskTriggersEnv } from './env.ts'
import { startTasks, type Happened, type Hit } from './event.ts'
import { matchPush, starts, type PushFacts } from './match.ts'
import { byMaker, listenersOf, type Listener } from './store.ts'

export const PUSH_SUBSCRIBER = 'cowork.task_push'
export const PUSH_FILES_JOB = 'cowork.task_push_files'
/** Paths that a run gets; the others are counted. */
const FILES_SHOWN = 200

/** A push as it is kept until its files are known. */
export interface Pushed extends Pick<GitPush, 'change' | 'before' | 'after' | 'defaultBranch'> {
  repositoryId: string
  provider: GitEvent['provider']
  deliveryId: string
  branch: string
  /** Null: nobody knows them all yet. */
  files: readonly string[] | null
  /** A program of the host did it (a bot), as far as the host says so. */
  isByProgram: boolean
}

const isBot = (payload: unknown): boolean => (payload as { sender?: { type?: unknown } } | null)?.sender?.type === 'Bot'

/** The push of an event, when it is one that can start a task. */
export function pushedOf(e: GitEvent): (Pushed & { some: readonly string[] }) | null {
  const push = pushOf(e)
  if (!push || !e.repositoryId || push.branch === null || push.change === 'deleted' || push.again || push.branch.startsWith(THREAD_BRANCH_PREFIX)) return null
  return {
    repositoryId: e.repositoryId, provider: e.provider, deliveryId: e.deliveryId, branch: push.branch, change: push.change, before: push.before, after: push.after, defaultBranch: push.defaultBranch,
    files: push.complete ? push.files : null, some: push.files, isByProgram: isBot(e.payload),
  }
}

export function eventOfPush(push: Omit<Pushed, 'files' | 'change'>, repository: Pick<RepositoryRow, 'fullName' | 'provider' | 'htmlUrl' | 'defaultBranch'>, files: readonly string[]): Happened {
  const page = push.before && push.after ? comparePage(repository, push.before, push.after) : push.after ? commitPage(repository, push.after) : null
  const isMain = push.branch === (push.defaultBranch ?? repository.defaultBranch)
  return {
    key: `push:${push.repositoryId}:${push.deliveryId}`,
    type: 'code_push',
    subject: isMain && !push.isByProgram ? null : `push:${push.repositoryId}:${push.branch}`.slice(0, 300),
    title: `${repository.fullName}: push to ${push.branch}`,
    fields: {
      title: `${repository.fullName}: push to ${push.branch}`, repository: repository.fullName, branch: push.branch, commit: push.after, before: push.before,
      files: files.slice(0, FILES_SHOWN).join(', '), ...(files.length > FILES_SHOWN ? { moreFiles: files.length - FILES_SHOWN } : {}), host: push.provider, link: page,
    },
    mark: push.provider === 'github' ? githubEventMark('push', { branch: push.branch, commit: push.after }) : null,
    chainDepth: 0,
    by: null,
  }
}

type PushTrigger = TaskTriggerOf<'code_push'>
type Of = Pick<TaskTriggersEnv, 'releaseBranches'>

/** What the project of a trigger knows of the push. `isLinked`: null where nobody can tell yet. */
export async function factsOf(tx: OrgTx, env: Of, trigger: PushTrigger, push: Pushed & { some?: readonly string[] }, defaultBranch: string | null): Promise<PushFacts> {
  const isNew = push.change === 'created'
  const { projectId } = trigger
  const watches = projectId && trigger.releaseBranches?.ofReleases && !isNew && push.branch !== defaultBranch && env.releaseBranches.watched(tx.orgId)
  const releases = watches ? await releasesOfBranch(tx, { projectId, gitRepositoryId: push.repositoryId, branch: push.branch, on: env.releaseBranches.releases(tx.orgId) }) : []
  let isLinked: boolean | null = null
  if (trigger.linkedFilesOnly && projectId) {
    const connection = await connectionOf(tx, projectId, push.repositoryId)
    const paths = push.files ?? push.some ?? []
    // a repository that the project does not have any more: nothing of it links anything there
    const found = connection !== null && paths.length > 0 && (await anyDocumentLinks(tx, { projectId, repositoryId: connection, paths, releaseIds: releases.map((r) => r.id) }))
    isLinked = found || connection === null || push.files !== null ? found : null
  }
  return { name: push.branch, defaultBranch, ofRelease: releases.length > 0, isNew, isLinked }
}

/** The triggers of one person that the push matches; `asks`: those for which the host has to name its files first. */
async function hitsOf(env: TaskTriggersEnv, orgId: string, userId: string, listeners: readonly Listener[], push: Pushed & { some?: readonly string[] }, isLast: boolean): Promise<{ hits: Hit[]; asks: Listener[] }> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const access = new Access(tx, env, userId)
      const hits: Hit[] = []
      const asks: Listener[] = []
      const repository = await access.repository(push.repositoryId)
      for (const listener of listeners) {
        const trigger = listener.trigger as PushTrigger
        if (!repository || (await access.problem(trigger as TaskTrigger)) !== null) continue
        const facts = await factsOf(tx, env, trigger, push, push.defaultBranch ?? repository.defaultBranch)
        const checks = matchPush(trigger, facts)
        if (!starts(checks)) continue
        if (trigger.linkedFilesOnly && facts.isLinked === null && !isLast && push.before !== null && push.after !== null) asks.push(listener)
        else hits.push({ listener, event: eventOfPush(push, repository, push.files ?? push.some ?? []), why: checks.matched })
      }
      return { hits, asks }
    },
    { name: 'cowork.task_push', userId },
  )
}

interface FilesJob {
  triggerId: string
  push: Omit<Pushed, 'files'>
}

/** Paths of the newest push that are kept, and the characters of all of them: enough for "Try with the last one". */
const KEPT_PATHS = 500
const KEPT_CHARS = 100_000

async function keepLastPush(env: TaskTriggersEnv, orgId: string, push: Pushed & { some: readonly string[] }): Promise<void> {
  const { some, files, repositoryId, ...rest } = push
  let room = KEPT_CHARS
  const paths = some.slice(0, KEPT_PATHS).filter((path) => (room -= path.length) > 0)
  const kept = { ...rest, paths, isWhole: files !== null && paths.length === some.length, at: iso(new Date(env.now())) }
  await env.db.withOrg(orgId, (tx) => tx.named('cowork.last_push')`update repositories set last_push = ${kept as never}::jsonb where org_id = ${orgId} and id = ${repositoryId}`, { name: 'cowork.last_push' })
}

/** The newest push to a repository that the platform heard of; null: none since it looks for them. */
export async function lastPushOf(tx: OrgTx, repositoryId: string): Promise<(Pushed & { some: readonly string[]; at: Date }) | null> {
  const [row] = await tx.named('cowork.last_push_of')<{ push: Record<string, unknown> | null }>`select last_push as push from repositories where org_id = ${tx.orgId} and id = ${repositoryId}`
  const push = row?.push && readPush(repositoryId, row.push)
  if (!push) return null
  const paths = Array.isArray(row.push!.paths) ? row.push!.paths.filter((p): p is string => typeof p === 'string') : []
  return { ...push, files: row.push!.isWhole === true ? paths : null, some: paths, at: new Date(String(row.push!.at)) }
}

/** #2305: a push to the branch of a thread whose project names its branches otherwise: only the workspace knows that it is one. */
const isOfThread = (env: TaskTriggersEnv, orgId: string, push: Pushed): Promise<boolean> =>
  env.db.withOrg(
    orgId,
    async (tx) => {
      const repository = await getRepository(tx, push.repositoryId)
      return !!repository && (await ownBranchesIn(tx, repository))(push.branch)
    },
    { name: 'cowork.task_push_own_branch' },
  )

export async function onPush(env: TaskTriggersEnv, e: GitEvent): Promise<number> {
  const push = pushedOf(e)
  if (!push || !isOn(env, e.orgId) || (await isOfThread(env, e.orgId, push))) return 0
  await keepLastPush(env, e.orgId, push)
  const listeners = await env.db.withOrg(e.orgId, (tx) => listenersOf(tx, [push.repositoryId], ['code_push']), { name: 'cowork.task_triggers_listening' })
  const all: Hit[] = []
  const asks: Listener[] = []
  for (const [userId, theirs] of byMaker(listeners)) {
    await env.rights.beforeWork({ orgId: e.orgId, userId }, { repositoryIds: [push.repositoryId] })
    const found = await hitsOf(env, e.orgId, userId, theirs, push, false)
    all.push(...found.hits)
    asks.push(...found.asks)
  }
  if (asks.length > 0) {
    const { files: _files, some: _some, ...kept } = push
    await env.db.withOrg(
      e.orgId,
      async (tx) => {
        for (const { id } of asks) {
          const payload: FilesJob = { triggerId: id, push: kept }
          await env.queue.enqueue({ kind: PUSH_FILES_JOB, payload: { ...payload }, maxAttempts: 4, dedupeKey: `task-push:${id}:${push.deliveryId}` }, tx)
        }
      },
      { name: 'cowork.task_push_files' },
    )
  }
  return startTasks(env, e.orgId, all)
}

/** Asks the host which files the push changed. One that cannot tell them starts the task without, as in Specs; one that answers later is asked again. */
export async function runPushFilesJob(env: TaskTriggersEnv, orgId: string, { triggerId, push }: FilesJob, isLast: boolean): Promise<number> {
  const listener = (await env.db.withOrg(orgId, (tx) => listenersOf(tx, [push.repositoryId], ['code_push']), { name: 'cowork.task_triggers_listening' })).find((l) => l.id === triggerId)
  if (!listener) return 0
  const { projectId } = listener.trigger as PushTrigger
  const connectionId = projectId ? await env.db.withOrg(orgId, (tx) => connectionOf(tx, projectId, push.repositoryId), { name: 'cowork.task_push_connection' }) : null
  let files: readonly string[] | null = null
  if (projectId && connectionId && push.before && push.after) {
    try {
      files = await env.pushedPaths(orgId, { projectId, connectionId, before: push.before, after: push.after })
    } catch (err) {
      if (!isLast) throw err
      env.logger.warn('The files of a push are not known: the task starts without them', { event: 'task_triggers.push_files', org_id: orgId, repository_id: push.repositoryId, delivery_id: push.deliveryId, err })
    }
  }
  const { hits } = await hitsOf(env, orgId, listener.madeBy, [listener], { ...push, files }, true)
  return startTasks(env, orgId, hits)
}

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)
const commit = (v: unknown): string | null => (typeof v === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v) ? v : null)
/** A push that was kept, without its files; null: it is none. */
function readPush(repositoryId: string, p: Readonly<Record<string, unknown>>): Omit<Pushed, 'files'> | null {
  const [deliveryId, branch] = [text(p.deliveryId, 200), text(p.branch, 255)]
  if (!deliveryId || !branch) return null
  return {
    repositoryId, deliveryId, branch, provider: p.provider as Pushed['provider'], change: p.change === 'created' ? 'created' : 'updated',
    before: commit(p.before), after: commit(p.after), defaultBranch: text(p.defaultBranch, 255), isByProgram: p.isByProgram === true,
  }
}
const SAMPLE = {
  triggerId: '01a2273d-97a2-7000-9e62-918f72541c99',
  push: {
    repositoryId: '01a2273d-97a2-7000-9e62-918f72541c98', provider: 'gitlab', deliveryId: '72d3162e-cc78-11e3-81ab-4c9367dc0958', branch: 'main', change: 'updated',
    before: '6113728f27ae82c7b1a177c8d03f9e96e0adf246', after: '0d1a26e67d8f5eaf1f6ba5c57fc3c7d91ac0fd1c', defaultBranch: 'main', isByProgram: false,
  },
}

export function registerPushFilesJob(registry: JobRegistry, envOf: () => TaskTriggersEnv): void {
  registry.register(PUSH_FILES_JOB, {
    samplePayload: SAMPLE,
    maxAttempts: 4,
    async handler(payload, ctx) {
      const p = (payload.push ?? {}) as Record<string, unknown>
      const triggerId = text(payload.triggerId, 100)
      const repositoryId = text(p.repositoryId, 100)
      const push = repositoryId && readPush(repositoryId, p)
      if (!ctx.orgId || !triggerId || !push) throw new Error(`${PUSH_FILES_JOB} needs the job's organisation, a trigger and a push`)
      await runPushFilesJob(envOf(), ctx.orgId, { triggerId, push }, ctx.attempt >= ctx.maxAttempts)
    },
  })
}

const registered = new WeakMap<GitEventBus, () => void>()
/** Registering again on the same bus replaces the subscription before it (a test that starts platform-api twice in one process). */
export function registerPushes(bus: GitEventBus, envOf: () => TaskTriggersEnv): () => void {
  registered.get(bus)?.()
  const off = bus.subscribe(PUSH_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
    await onPush(envOf(), e)
  })
  const remove = () => {
    if (registered.get(bus) !== remove) return
    registered.delete(bus)
    off()
  }
  registered.set(bus, remove)
  return remove
}
