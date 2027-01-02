/**
 * QAL-1: what the project knows of a repository follows its pushes. Three times the code is another one than before without a push that
 * anybody tells of: the default branch is another one now, the repository can be read again after a while in which it could not, or GitHub's
 * list knows a later push than the App told of. Until the next push, the project went on saying what it had read before.
 *
 * `git.repositories.read_again` (payload `{ repository_id }`) is queued by whoever keeps what a host says about its repositories
 * (`upsertRepositories`, `updateRepository` in github/store.ts), for repositories that a live project or a workspace has. It asks the host where the
 * default branch is. When that is not what was known, it queues `git.pushes.found` (push-look.ts) with `again`: everything that follows the
 * default branch reads it, and no automation starts, because nobody pushed.
 *
 * #2546: with `always` in the payload it queues that also when the branch is where it was known to be: a project that was closed for a while (specs/open-again.ts) followed
 * none of the pushes that were told meanwhile.
 *
 * It waits `READ_AGAIN_WAIT_MS` first (read-again-queue.ts): the message of a push that is on its way is there by then, and a repository that was given back has its default
 * branch from the list.
 */
import type { Db } from '@nexgile/db'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import { enqueueFoundPush, isFoundHost, type FoundPushDeps } from './push-look.ts'
import { IN_TX, READ_AGAIN_JOB } from './read-again-queue.ts'
import { keepLook, keepNoHead, LOOKED, type HeadToLookAt } from './repository-heads.ts'

/** A host that says "too many requests" is asked again after this. */
const LIMITED_MS = 15 * 60_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

interface Known extends Omit<HeadToLookAt, 'defaultBranch'> {
  fullName: string
  provider: string
  defaultBranch: string | null
}

/** Asks where the default branch is and queues what follows it. `gone` when there is nothing to read now: the next change of the list asks again. */
export async function readAgain(deps: Pick<FoundPushDeps, 'headOf' | 'failureOf' | 'enabled'>, db: Db, orgId: string, repositoryId: string, now: () => Date, { always = false } = {}): Promise<'moved' | 'same' | 'gone'> {
  const repo = await db.withOrg(
    orgId,
    async (tx) =>
      (
        await tx.named('git.read_again.repository')<Known>`
          select r.id, r.installation_id as "installationId", r.full_name as "fullName", r.provider, r.default_branch as "defaultBranch", r.head_branch as "headBranch", r.head_commit as "headCommit"
          from repositories r join git_installations i on i.org_id = r.org_id and i.id = r.installation_id
          where r.org_id = ${tx.orgId} and r.id = ${repositoryId} and r.removed_at is null and i.removed_at is null and i.suspended_at is null`
      )[0] ?? null,
    { name: 'git.read_again.repository' },
  )
  const host = repo?.provider
  if (!repo || repo.defaultBranch === null || !isFoundHost(host) || !deps.enabled(orgId, host)) return 'gone'
  const place = { ...repo, defaultBranch: repo.defaultBranch }
  let commit: string | null
  try {
    commit = await deps.headOf(orgId, repo, place.defaultBranch, host)
  } catch (err) {
    const failure = deps.failureOf(err)
    if (failure === 'limited') throw new RetryJobAt(new Date(now().getTime() + LIMITED_MS), 'the host asks to wait')
    if (failure === null || failure === 'not_now') throw err
    return 'gone'
  }
  const at = now()
  return db.withOrg(
    orgId,
    async (tx) => {
      if (commit === null) {
        await keepNoHead(tx, repo.id, at)
        return 'gone'
      }
      const source = `${LOOKED}again:${repo.id}:${commit.slice(0, 12)}:${Math.floor(at.getTime() / 1000)}`
      const kept = await keepLook(tx, place, { commit, source, at }, { isFirstTold: true })
      // overtaken: a push was reported while the host answered, and what follows it reads the branch as it is now
      if ((kept === 'same' && !always) || kept === 'overtaken') return 'same'
      // on the same branch it is a push that nobody told of, as the look finds them for the other hosts
      await enqueueFoundPush(IN_TX, tx, { repository_id: repo.id, branch: place.defaultBranch, before: kept === 'same' ? null : repo.headCommit, commit, delivery_id: source, again: kept !== 'moved' })
      return kept === 'same' ? 'same' : 'moved'
    },
    { name: 'git.read_again.keep' },
  )
}

/** Registers the job (worker role). `isBack` hears of each repository that the job was about: it can be read again after it could not. */
export function registerReadAgain(registry: JobRegistry, deps: () => FoundPushDeps, isBack?: (orgId: string, repositoryId: string) => Promise<void>): void {
  if (registry.has(READ_AGAIN_JOB)) return
  registry.register(READ_AGAIN_JOB, {
    samplePayload: { repository_id: '01934f5e-7a1b-7c3d-8e9f-00000000000b' },
    maxAttempts: 8,
    async handler(payload, ctx) {
      const { repository_id: repositoryId, always } = payload
      if (!ctx.orgId || typeof repositoryId !== 'string' || !UUID.test(repositoryId)) throw new Error(`${READ_AGAIN_JOB} needs an organisation and repository_id`)
      const result = await readAgain(deps(), ctx.db, ctx.orgId, repositoryId, ctx.now, { always: always === true })
      if (result !== 'gone') await isBack?.(ctx.orgId, repositoryId)
      ctx.log.info('A repository that is another one than before was looked at', { event: 'git.read_again', org_id: ctx.orgId, repository_id: repositoryId, result })
    },
  })
}
