/**
 * BRN-4: the repositories a person's chat turn, agent job or test run reads, when their organisation turned on "Agents
 * read only repositories the person can open on the Git host" (modules/git/person-access.ts says who may read what).
 *
 * `personScopeCheck` is asked before the turn's own transaction (it may ask GitHub): null while the setting is off, else
 * the project's repositories the person may read. `narrowFacts` then narrows what `projectRunnerFacts` read: when the
 * person may read every repository, nothing changes (the project's agent workspace, as before); otherwise the turn runs
 * on an agent workspace that holds only the repositories the person may read (`accessKey`, agent-workspace.ts), and
 * `notRead` names the others for the prompt and the answer's note. A repository connected after the check is not read
 * (it is in neither list of the check).
 */
import type { RepositoryNotRead } from '@nexgile/platform-client'
import { orgGitSettings } from '../../modules/git/git-settings.ts'
import { accessKeyOf, personRepositoryAccess, type PersonAccessDeps } from '../../modules/git/person-access.ts'

export interface PersonScope {
  /** The repository ids (lower case) the person may have the agent read. */
  readable: ReadonlySet<string>
  notRead: RepositoryNotRead[]
}

export type PersonScopeCheck = (input: { orgId: string; projectId: string; userId: string }) => Promise<PersonScope | null>

/** The check of platform-api's dependencies (main.ts and the env builders). */
export function personScopeCheck(deps: PersonAccessDeps): PersonScopeCheck {
  return async ({ orgId, projectId, userId }) => {
    const seen = await deps.db.withOrg(
      orgId,
      async (tx) => {
        if (!(await orgGitSettings(tx)).agentReadsPersonAccess) return null
        const rows = await tx.named('specs.person_scope.repositories')<{ id: string }>`
          select c.git_repository_id::text as id from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
          where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null order by c.created_at, c.id`
        return rows.map((r) => r.id)
      },
      { name: 'specs.person_scope.repositories' },
    )
    if (seen === null) return null
    const access = await personRepositoryAccess(deps, { orgId, userId, repositoryIds: seen })
    return { readable: new Set(access.readable.map((id) => id.toLowerCase())), notRead: access.notRead }
  }
}

/**
 * Why the agent may not read one repository for `userId` (an MCP code tool's), or null when it may: the setting is
 * off, or the person can open it.
 */
export async function repositoryNotRead(deps: PersonAccessDeps, input: { orgId: string; userId: string; repositoryId: string }): Promise<RepositoryNotRead | null> {
  const on = await deps.db.withOrg(input.orgId, async (tx) => (await orgGitSettings(tx)).agentReadsPersonAccess, { name: 'specs.person_scope.setting' })
  if (!on) return null
  const access = await personRepositoryAccess(deps, { orgId: input.orgId, userId: input.userId, repositoryIds: [input.repositoryId] })
  if (access.readable.length > 0) return null
  return access.notRead[0] ?? { id: input.repositoryId, fullName: '', reason: 'no_access' }
}

export interface RunnerFactsLike {
  workspaceId: string | null
  repositoryIds: string[]
  repositoryNames: string[]
  /** RPO-5.1: the repositories opened on demand. */
  readingIds: string[]
  readingNames: string[]
  workspaceRepositoryIds: string[]
  workspaceReadingIds: string[]
}

export interface Narrowed {
  /** The key of the agent workspace that holds only `repositoryIds`; null: the project's own agent workspace. */
  accessKey: string | null
  /** The project's repositories not read for the person (empty with `accessKey` null). */
  notRead: RepositoryNotRead[]
}

/** `facts` limited to what the person may read (see the module's comment). */
export function narrowFacts<F extends RunnerFactsLike>(facts: F, scope: PersonScope | null): F & Narrowed {
  if (!scope) return { ...facts, accessKey: null, notRead: [] }
  const notRead: RepositoryNotRead[] = []
  const readable = (ids: readonly string[], names: readonly string[]) => {
    const kept = { ids: [] as string[], names: [] as string[] }
    ids.forEach((id, i) => {
      if (scope.readable.has(id.toLowerCase())) {
        kept.ids.push(id)
        kept.names.push(names[i]!)
      } else notRead.push(scope.notRead.find((n) => n.id.toLowerCase() === id.toLowerCase()) ?? { id, fullName: names[i] ?? '', reason: 'no_access' })
    })
    return kept
  }
  const main = readable(facts.repositoryIds, facts.repositoryNames)
  // RPO-5.1: one opened on demand counts too: a workspace that could open it keeps its clone where every chat reads it
  const reading = readable(facts.readingIds, facts.readingNames)
  if (notRead.length === 0) return { ...facts, accessKey: null, notRead: [] }
  return {
    ...facts,
    repositoryIds: main.ids,
    repositoryNames: main.names,
    readingIds: reading.ids,
    readingNames: reading.names,
    // the access workspace is found (or made) by its key; it never follows the project's repositories
    workspaceId: null,
    workspaceRepositoryIds: main.ids,
    workspaceReadingIds: reading.ids,
    accessKey: accessKeyOf(main.ids, reading.ids),
    notRead,
  }
}

/**
 * SGN-7: `facts` for somebody with a role on a part of the project: no code, because a repository belongs to no part. Their
 * questions run in an agent workspace of their own without a repository, so that nothing another chat left on the disk of the
 * project's workspace is within reach. It is made for the person: two people of one project see different parts of it.
 */
export function withoutCode<F extends RunnerFactsLike & { unreadNames?: string[] }>(facts: F, userId: string): F & Narrowed {
  return {
    ...facts,
    repositoryIds: [],
    repositoryNames: [],
    readingIds: [],
    readingNames: [],
    ...(facts.unreadNames ? { unreadNames: [] } : {}),
    workspaceId: null,
    workspaceRepositoryIds: [],
    workspaceReadingIds: [],
    accessKey: accessKeyOf([`part:${userId}`]),
    notRead: [],
  }
}
