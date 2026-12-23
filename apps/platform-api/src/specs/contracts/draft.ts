/**
 * A contract the chat's agent proposes (DSI-1, mcp/tools/propose-contract.ts), read before the person sees it and again
 * when they press Create: a text it drafted, or an API file of a connected repository it takes over, with the
 * requirements of its routes written into the file (`@nexgile/spec-model/contracts/requirements`). The reading runs on
 * the contracts' threads; a file comes from the head of the repository's default branch through the project's
 * connection, and nothing else is fetched.
 */
import type { Db } from '@nexgile/db'
import type { AgentChatProposal } from '@nexgile/platform-client'
import { contractPath } from '@nexgile/spec-model/contracts/files'
import { ApiError } from '../../http/errors.ts'
import { databaseCopySql } from '../code-imports/kinds.ts'
import { connectedRepository, type ConnectedRepository } from '../repo-sync/store.ts'
import { contractRun, type ContractsEnv } from './compare.ts'
import { repositoryContract, type RepositoryHost } from './repository.ts'
import { contractWork } from './runner.ts'
import { fileOf, projectFiles, withReferences, type Query } from './texts.ts'
import type { ContractDraft } from './worker.ts'

export type ContractProposal = Extract<AgentChatProposal, { kind: 'contract' }>

/** The requirements each route is for, by the route. */
export type RouteRequirements = ReadonlyArray<{ route: string; requirements: string[] }>

/** What is wrong with a draft and which requirements its routes name; `requirements` are written into it first. */
export async function readDraft(env: Pick<ContractsEnv, 'logger' | 'stopped' | 'work'>, query: Query, projectId: string, specSlug: string, name: string, text: string, requirements?: RouteRequirements): Promise<ContractDraft> {
  const work = env.work ?? contractWork()
  return contractRun(env, projectId, async () => {
    const file = await withReferences(work, fileOf(contractPath(specSlug, name), text), projectFiles(query, projectId))
    const contract = (await file.input())!
    return work.runner.run({ task: 'draft', contract, ...(requirements ? { requirements: requirements.map((r) => [r.route, r.requirements] as [string, string[]]) } : {}) })
  })
}

/** The connected repositories of a project (one an organisation removed is none). */
export async function repositoriesOf(query: Query, projectId: string): Promise<Array<{ id: string; fullName: string }>> {
  return query(
    (tx) => tx.named('specs.contracts.repositories')<{ id: string; fullName: string }>`
      select c.id, r.full_name as "fullName" from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
      where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null and not ${databaseCopySql(tx)} order by c.id`,
  )
}

/** The text of an API file at the head of the repository's default branch; 404 `repository_file_missing`. */
export async function repositoryText(host: RepositoryHost, orgId: string, repo: ConnectedRepository, path: string): Promise<string> {
  const read = await repositoryContract(host, orgId, repo, path)
  const text = await read.file?.text()
  if (text === undefined || text === null) {
    throw new ApiError('not_found', `${repo.fullName} has no such text file of at most 2 MB on its branch ${read.branch}.`, { details: { reason: 'repository_file_missing', path, branch: read.branch } })
  }
  return text
}

/**
 * The text a proposal's **Create** adds: the draft as the person saw it, or the repository's file as it is now with the
 * proposal's requirements in it (a route that is gone by then, or whose place takes no line, is left as it is).
 */
export async function proposedText(env: ContractsEnv & { host: RepositoryHost }, db: Pick<Db, 'withOrg'>, orgId: string, userId: string, projectId: string, proposal: ContractProposal): Promise<string> {
  if (!proposal.repository) return proposal.text ?? ''
  const query: Query = (run) => db.withOrg(orgId, run, { userId, name: 'specs.contracts.proposed' })
  const { repositoryId, path } = proposal.repository
  const repo = await query((tx) => connectedRepository(tx, projectId, repositoryId))
  const text = await repositoryText(env.host, orgId, repo, path)
  if (!proposal.takenOver?.length) return text
  return (await readDraft(env, query, projectId, proposal.spec.slug, proposal.name, text, proposal.takenOver)).text
}
