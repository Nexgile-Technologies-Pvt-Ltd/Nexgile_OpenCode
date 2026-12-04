/**
 * Who may read and manage a project's automations (SAG-04): PLT-04's resource-only actions `automations.read` and
 * `automations.manage`, given from the caller's effective project role (SPC-01's `effectiveRole`: an organisation
 * owner or admin acts as at least the project's admin):
 *
 * - `automations.read`: every role on the project (Viewer, Commenter, Editor, Admin, Owner);
 * - `automations.manage`: Editor, Admin and Owner.
 *
 * A caller without a role on the project, a deleted project or an id the organisation does not have resolves to
 * nothing (404). The risky settings (`RISKY_RESTRICTIONS`, a webhook action) need Admin or Owner as well, which the
 * service checks with `mayUseRiskySettings`. API tokens and OAuth clients get nothing: no scope names these actions.
 */
import type { OrgTx } from '@nexgile/db'
import type { Action } from '../authz/actions.ts'
import { defaultResourceGrants, memberIdOf, scopesOf, type ResourceGrantRegistry, type ResourceGrantResolver, type ResourceRef } from '../authz/authorize.ts'
import { scopesCover } from '../authz/scopes.ts'
import type { Principal } from '../http/context.ts'
import { effectiveRole, findLiveProject, type SpecsRole } from '../specs/authz.ts'

export const AUTOMATION_ACTION_NAMES = ['automations.read', 'automations.manage'] as const
export type AutomationAuthzAction = (typeof AUTOMATION_ACTION_NAMES)[number]

export const AUTOMATION_PROJECT_RESOURCE = 'automation_project'
export const AUTOMATION_RESOURCE = 'automation'
export const AUTOMATION_RUN_RESOURCE = 'automation_run'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MANAGERS: readonly SpecsRole[] = ['owner', 'admin', 'editor']
const RISKY: readonly SpecsRole[] = ['owner', 'admin']

/** The automation actions of a project role; null without a role (404). Pure. */
export function automationActionsOf(role: SpecsRole | null): Set<AutomationAuthzAction> | null {
  if (!role) return null
  const out = new Set<AutomationAuthzAction>(['automations.read'])
  if (MANAGERS.includes(role)) out.add('automations.manage')
  return out
}

/** Whether a project role may set the risky settings (step 13): Admin and Owner. */
export function roleMayUseRiskySettings(role: SpecsRole | null): boolean {
  return role !== null && RISKY.includes(role)
}

/** The person's effective role on a live project of the organisation, or null. */
export async function projectRoleOf(tx: OrgTx, userId: string, projectId: string): Promise<SpecsRole | null> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return null
  return effectiveRole(tx, { userId }, project)
}

export async function automationActionsOn(tx: OrgTx, userId: string, projectId: string): Promise<Set<AutomationAuthzAction> | null> {
  return automationActionsOf(await projectRoleOf(tx, userId, projectId))
}

export async function mayUseRiskySettings(tx: OrgTx, userId: string, projectId: string): Promise<boolean> {
  return roleMayUseRiskySettings(await projectRoleOf(tx, userId, projectId))
}

function narrowed(principal: Principal, actions: Set<AutomationAuthzAction> | null): ReadonlySet<Action> | null {
  if (!actions) return null
  const scopes = scopesOf(principal)
  const out = new Set<Action>()
  for (const a of actions) if (!scopes || scopesCover(scopes, a)) out.add(a)
  return out
}

/** The project of an automation, or of a run's automation (null: 404). */
async function projectOf(tx: OrgTx, kind: 'automation' | 'run', id: string): Promise<string | null> {
  if (!UUID.test(id)) return null
  const rows =
    kind === 'automation'
      ? await tx.named('automations.authz.automation')<{ projectId: string }>`
          select project_id as "projectId" from automations where org_id = ${tx.orgId} and id = ${id}`
      : await tx.named('automations.authz.run')<{ projectId: string }>`
          select a.project_id as "projectId" from automation_runs r join automations a on a.org_id = r.org_id and a.id = r.automation_id
          where r.org_id = ${tx.orgId} and r.id = ${id}`
  return rows[0]?.projectId ?? null
}

export function automationResolvers(): ResourceGrantResolver[] {
  const byRow = (type: string, kind: 'automation' | 'run'): ResourceGrantResolver => ({
    type,
    async resolve(tx, principal, ref) {
      const userId = memberIdOf(principal)
      if (!userId || ref.orgId !== tx.orgId) return null
      const projectId = await projectOf(tx, kind, ref.id)
      return projectId ? narrowed(principal, await automationActionsOn(tx, userId, projectId)) : null
    },
  })
  return [
    {
      type: AUTOMATION_PROJECT_RESOURCE,
      async resolve(tx, principal, ref) {
        const userId = memberIdOf(principal)
        if (!userId || ref.orgId !== tx.orgId || !UUID.test(ref.id)) return null
        return narrowed(principal, await automationActionsOn(tx, userId, ref.id))
      },
    },
    byRow(AUTOMATION_RESOURCE, 'automation'),
    byRow(AUTOMATION_RUN_RESOURCE, 'run'),
  ]
}

/** Register the automation resolvers in `registry` (each type once). */
export function registerAutomationResolvers(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  for (const resolver of automationResolvers()) if (!registry.get(resolver.type)) registry.register(resolver)
}

type Params<K extends string> = { params: { orgId: string } & Record<K, string> }

export const automationProjectResource = (i: Params<'projectId'>): ResourceRef => ({ type: AUTOMATION_PROJECT_RESOURCE, id: i.params.projectId, orgId: i.params.orgId })
export const automationResource = (i: Params<'automationId'>): ResourceRef => ({ type: AUTOMATION_RESOURCE, id: i.params.automationId, orgId: i.params.orgId })
export const automationRunResource = (i: Params<'runId'>): ResourceRef => ({ type: AUTOMATION_RUN_RESOURCE, id: i.params.runId, orgId: i.params.orgId })
