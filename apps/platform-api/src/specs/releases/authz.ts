/**
 * Who may read, plan, freeze and delete a project's releases (SCP-4): PLT-04's resource-only actions `releases.read`,
 * `releases.write` and `releases.delete`, given only by the resolvers here from SPC-01's effective project role (an
 * organisation owner or admin acts as at least the project's Admin):
 *
 * - `releases.read`: every role on the project;
 * - `releases.write`: Admin and Owner (plan, change, freeze, and what stops a freeze);
 * - `releases.delete`: the project's Owners only. An organisation owner who is not one may archive the project, which
 *   takes its releases with it 30 days later, but does not take a single release out of its record.
 *
 * The resolvers: `releases_project` (a project's id) and `spec_release` (the release's project; a deleted release is not
 * found). A caller without a role there, an archived project or an id the organisation does not have gets null (404).
 * An API token's or OAuth client's `specs:read` keeps `releases.read`; no scope keeps the other two.
 */
import type { OrgTx } from '@nexgile/db'
import { RELEASE_ROLES, RELEASES_ACTIONS, type ReleasesAction } from '@nexgile/platform-client'
import type { Action } from '../../authz/actions.ts'
import { callerOf, defaultResourceGrants, scopesOf, type Caller, type ResourceGrantRegistry, type ResourceGrantResolver, type ResourceRef } from '../../authz/authorize.ts'
import { scopesCover } from '../../authz/scopes.ts'
import type { Principal } from '../../http/context.ts'
import { effectiveRole, findLiveProject, type SpecsRole } from '../authz.ts'

export const RELEASES_PROJECT_RESOURCE = 'releases_project'
export const RELEASE_RESOURCE = 'spec_release'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The releases actions of a project role; null without a role (404). Pure. */
export function releasesActionsOf(role: SpecsRole | null): Set<ReleasesAction> | null {
  return role ? new Set(RELEASES_ACTIONS.filter((a) => RELEASE_ROLES[a].includes(role))) : null
}

/** The releases actions of a person (their id) or a caller on a live project of the organisation, or null (404). */
export async function releasesActionsOn(tx: OrgTx, caller: string | Caller, projectId: string): Promise<Set<ReleasesAction> | null> {
  if (!UUID.test(projectId)) return null
  const project = await findLiveProject(tx, projectId)
  return project ? releasesActionsOf(await effectiveRole(tx, typeof caller === 'string' ? { userId: caller } : caller, project)) : null
}

function narrowed(principal: Principal, actions: ReadonlySet<ReleasesAction> | null): Set<ReleasesAction> | null {
  if (!actions) return null
  const scopes = scopesOf(principal)
  return new Set([...actions].filter((a) => !scopes || scopesCover(scopes, a)))
}

/** The caller's actions on the project as answers list them (`allowed`), in the order of `RELEASES_ACTIONS`. */
export async function allowedReleasesActions(tx: OrgTx, principal: Principal, projectId: string): Promise<ReleasesAction[]> {
  const caller = callerOf(principal)
  if (!caller) return []
  const actions = narrowed(principal, await releasesActionsOn(tx, caller, projectId))
  return RELEASES_ACTIONS.filter((a) => actions?.has(a))
}

/** The project of a release that is not deleted, or null. */
export async function projectOfRelease(tx: OrgTx, releaseId: string): Promise<string | null> {
  if (!UUID.test(releaseId)) return null
  const rows = await tx.named('specs.releases.authz')<{ projectId: string }>`
    select project_id as "projectId" from spec_releases where org_id = ${tx.orgId} and id = ${releaseId} and deleted_at is null`
  return rows[0]?.projectId ?? null
}

export function releasesResolvers(): ResourceGrantResolver[] {
  const resolver = (type: string, projectOf: (tx: OrgTx, id: string) => Promise<string | null>): ResourceGrantResolver => ({
    type,
    async resolve(tx, principal, ref) {
      const caller = callerOf(principal)
      if (!caller || ref.orgId !== tx.orgId) return null
      const projectId = await projectOf(tx, ref.id)
      return projectId ? (narrowed(principal, await releasesActionsOn(tx, caller, projectId)) as ReadonlySet<Action> | null) : null
    },
  })
  return [resolver(RELEASES_PROJECT_RESOURCE, async (_tx, id) => id), resolver(RELEASE_RESOURCE, projectOfRelease)]
}

/** Register the releases resolvers in `registry` (each type once; a registry that has them is left as it is). */
export function registerReleasesResolvers(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  for (const resolver of releasesResolvers()) if (!registry.get(resolver.type)) registry.register(resolver)
}

type Params<K extends string> = { params: { orgId: string } & Record<K, string> }

export const releasesProjectResource = (i: Params<'projectId'>): ResourceRef => ({ type: RELEASES_PROJECT_RESOURCE, id: i.params.projectId, orgId: i.params.orgId })
export const releaseResource = (i: Params<'releaseId'>): ResourceRef => ({ type: RELEASE_RESOURCE, id: i.params.releaseId, orgId: i.params.orgId })
