/** The files of a pipeline come in like a file that somebody sends (SCN-3, findings/file.ts): the newest result of the default branch, once. */
import { ApiError } from '../../http/errors.ts'
import { takeRuns } from '../findings/file.ts'
import { readSarif, type SarifRun } from '../findings/sarif.ts'
import type { repositoryOf } from '../findings/take.ts'
import type { SourcesEnv } from './env.ts'
import { SourceTrouble } from './scanner.ts'
import { type ProjectRow, readProject, type SourceRow } from './store.ts'

export const RESULT_NAME = 'security'

export async function takeResult(env: SourcesEnv, orgId: string, source: SourceRow, project: ProjectRow, repository: Awaited<ReturnType<typeof repositoryOf>>): Promise<void> {
  const reader = await env.pipelineOf(orgId, source, repository)
  const from = new Date(env.now())
  const result = await reader.newest({ branch: repository.defaultBranch ?? 'main', name: source.settings.result ?? RESULT_NAME, last: project.lastRef })
  const isRead = (open: number | null) => env.db.withOrg(orgId, (tx) => tx.named('security.source_result_read')`
    update security_source_projects set last_read_at = ${from}, tried_at = ${from}, problem = null, open = coalesce(${open}, open) where org_id = ${orgId} and id = ${project.id}`, { name: 'security.source_result_read' })
  if (result === null) return void (await isRead(null))
  let runs: SarifRun[]
  try {
    runs = result.files.flatMap((file) => readSarif(file))
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    throw new SourceTrouble(error.code === 'limit_reached' ? 'too_many' : 'file_unreadable', 'sarif')
  }
  try {
    const taken = await takeRuns(env, orgId, { userId: null, audit: { type: 'system', id: null } }, repository, { branch: result.branch, ...(result.commit ? { commit: result.commit } : {}), isWhole: true }, runs, async (tx) => {
      const now = await readProject(tx, project.id, { lock: true })
      if (now?.lastRef !== project.lastRef || now.repositoryId !== project.repositoryId) return false
      await tx.named('security.source_result_taken')`update security_source_projects set last_ref = ${result.ref} where org_id = ${orgId} and id = ${project.id}`
      return true
    })
    await isRead(taken.found)
  } catch (error) {
    if (error instanceof ApiError && error.code === 'limit_reached') throw new SourceTrouble('too_many', 'take')
    throw error
  }
}
