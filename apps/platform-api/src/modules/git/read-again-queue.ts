/** Queues `git.repositories.read_again` (read-again.ts), in the transaction that keeps what a host said about its repositories. */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'

export const READ_AGAIN_JOB = 'git.repositories.read_again'
export const READ_AGAIN_WAIT_MS = 2 * 60_000

export const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('a repository is read again by a job of the transaction that kept the change only')
    },
  }),
)

/**
 * #2546: the same for a project that followed none of its repositories for a while (specs/open-again.ts): what follows the code reads it again also when nothing was pushed
 * since the last push that anybody told of.
 */
export async function readAgainForProject(tx: OrgTx, repositoryIds: readonly string[], at: Date): Promise<void> {
  for (const id of repositoryIds) await IN_TX.enqueue({ kind: READ_AGAIN_JOB, payload: { repository_id: id, always: true }, dedupeKey: `${READ_AGAIN_JOB}:${id}:always:${at.getTime()}`, maxAttempts: 8 }, tx)
}

/** Queues the question for those of these repositories that somebody uses: once for each time their row changed. */
export async function askToReadAgain(tx: OrgTx, repositoryIds: readonly string[], at: Date): Promise<void> {
  if (repositoryIds.length === 0) return
  const used = await tx.named('git.read_again.used')<{ id: string }>`
    select r.id from repositories r
    where r.org_id = ${tx.orgId} and r.id = any(array(select v::uuid from jsonb_array_elements_text((${{ ids: repositoryIds }}::jsonb) -> 'ids') as v))
      and (
        exists (select 1 from spec_project_repositories c join spec_projects p on p.org_id = c.org_id and p.id = c.project_id
          where c.org_id = r.org_id and c.git_repository_id = r.id and p.archived_at is null)
        or exists (select 1 from workspace_repositories wr join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id
          where wr.org_id = r.org_id and wr.repository_id = r.id and w.deleted_at is null)
        or exists (select 1 from environment_repositories er join environments e on e.org_id = er.org_id and e.id = er.environment_id
          where er.org_id = r.org_id and er.repository_id = r.id and e.deleted_at is null)
      )
    order by r.id`
  for (const { id } of used) {
    await IN_TX.enqueue(
      { kind: READ_AGAIN_JOB, payload: { repository_id: id }, dedupeKey: `${READ_AGAIN_JOB}:${id}:${at.getTime()}`, runAt: new Date(at.getTime() + READ_AGAIN_WAIT_MS), maxAttempts: 8 },
      tx,
    )
  }
}
