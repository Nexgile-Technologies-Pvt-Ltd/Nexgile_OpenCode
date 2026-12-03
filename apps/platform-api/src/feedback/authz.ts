/**
 * Who may read, triage and send feedback (SAG-05 step 3): PLT-04's actions `feedback.read`, `feedback.triage` and
 * `feedback.submit`, given only by the resolvers here (resource-only actions, like SPC-01's `specs.*`), from SPC-01's
 * effective project role:
 *
 * - `feedback.read` and `feedback.submit`: anyone with a role on the project (Viewers and above: project members, every
 *   member for an organisation-wide project, organisation owners and admins as the project's admin);
 * - `feedback.triage`: the project's Editors and above (status, theme, duplicates, links, themes, the form).
 *
 * The resolvers: `feedback_project` (a project's id), `feedback_item`, `feedback_theme` and `feedback_link` (the
 * project of the row). A caller without a role there, an archived project or an id the organisation does not have gets
 * null (404), so nothing's existence leaks. API token and OAuth scopes only narrow the actions (a `feedback:write`
 * token keeps `feedback.submit`).
 */
import type { OrgTx } from '@nexgile/db'
import type { Action } from '../authz/actions.ts'
import { defaultResourceGrants, memberIdOf, scopesOf, type ResourceGrantRegistry, type ResourceGrantResolver, type ResourceRef } from '../authz/authorize.ts'
import { scopesCover } from '../authz/scopes.ts'
import type { Principal } from '../http/context.ts'
import { effectiveRole, findLiveProject, type SpecsRole } from '../specs/authz.ts'

export const FEEDBACK_ACTION_NAMES = ['feedback.read', 'feedback.triage', 'feedback.submit'] as const
export type FeedbackAction = (typeof FEEDBACK_ACTION_NAMES)[number]

export const FEEDBACK_PROJECT_RESOURCE = 'feedback_project'
export const FEEDBACK_ITEM_RESOURCE = 'feedback_item'
export const FEEDBACK_THEME_RESOURCE = 'feedback_theme'
export const FEEDBACK_LINK_RESOURCE = 'feedback_link'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TRIAGERS: readonly SpecsRole[] = ['owner', 'admin', 'editor']

/** The feedback actions of a project role; null without a role (404). Pure: the reads are in the resolvers. */
export function feedbackActionsOf(role: SpecsRole | null): Set<FeedbackAction> | null {
  if (!role) return null
  const out = new Set<FeedbackAction>(['feedback.read', 'feedback.submit'])
  if (TRIAGERS.includes(role)) out.add('feedback.triage')
  return out
}

/** The actions a token's scopes (API token or OAuth scope names) leave of `actions`; all of them for a session. */
function narrowed(principal: Principal, actions: Set<FeedbackAction> | null): ReadonlySet<Action> | null {
  if (!actions) return null
  const scopes = scopesOf(principal)
  const out = new Set<Action>()
  for (const a of actions) if (!scopes || scopesCover(scopes, a)) out.add(a)
  return out
}

/** The project of a feedback row of the organisation (null when it has none: 404). */
async function projectOfRow(tx: OrgTx, table: 'feedback_items' | 'feedback_themes' | 'feedback_links', id: string): Promise<string | null> {
  if (!UUID.test(id)) return null
  const rows =
    table === 'feedback_items'
      ? await tx.named('feedback.authz.item')<{ projectId: string }>`select project_id as "projectId" from feedback_items where org_id = ${tx.orgId} and id = ${id}`
      : table === 'feedback_themes'
        ? await tx.named('feedback.authz.theme')<{ projectId: string }>`select project_id as "projectId" from feedback_themes where org_id = ${tx.orgId} and id = ${id}`
        : await tx.named('feedback.authz.link')<{ projectId: string }>`select project_id as "projectId" from feedback_links where org_id = ${tx.orgId} and id = ${id}`
  return rows[0]?.projectId ?? null
}

/** The person's feedback actions on a live project of the organisation, or null (404). */
export async function feedbackActionsOn(tx: OrgTx, userId: string, projectId: string): Promise<Set<FeedbackAction> | null> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return null
  return feedbackActionsOf(await effectiveRole(tx, { userId }, project))
}

/** Whether `userId` may do `action` in the project (for code that is not a route: MCP tools, object reads, answers). */
export async function mayOnFeedback(tx: OrgTx, userId: string, projectId: string, action: FeedbackAction): Promise<boolean> {
  return Boolean((await feedbackActionsOn(tx, userId, projectId))?.has(action))
}

function rowResolver(type: string, table: 'feedback_items' | 'feedback_themes' | 'feedback_links'): ResourceGrantResolver {
  return {
    type,
    async resolve(tx, principal, ref) {
      const userId = memberIdOf(principal)
      if (!userId || ref.orgId !== tx.orgId) return null
      const projectId = await projectOfRow(tx, table, ref.id)
      return projectId ? narrowed(principal, await feedbackActionsOn(tx, userId, projectId)) : null
    },
  }
}

export function feedbackResolvers(): ResourceGrantResolver[] {
  return [
    {
      type: FEEDBACK_PROJECT_RESOURCE,
      async resolve(tx, principal, ref) {
        const userId = memberIdOf(principal)
        if (!userId || ref.orgId !== tx.orgId || !UUID.test(ref.id)) return null
        return narrowed(principal, await feedbackActionsOn(tx, userId, ref.id))
      },
    },
    rowResolver(FEEDBACK_ITEM_RESOURCE, 'feedback_items'),
    rowResolver(FEEDBACK_THEME_RESOURCE, 'feedback_themes'),
    rowResolver(FEEDBACK_LINK_RESOURCE, 'feedback_links'),
  ]
}

/** Register the feedback resolvers in `registry` (each type once; a registry that has them is left as it is). */
export function registerFeedbackResolvers(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  for (const resolver of feedbackResolvers()) if (!registry.get(resolver.type)) registry.register(resolver)
}

type Params<K extends string> = { params: { orgId: string } & Record<K, string> }

export const feedbackProjectResource = (i: Params<'projectId'>): ResourceRef => ({ type: FEEDBACK_PROJECT_RESOURCE, id: i.params.projectId, orgId: i.params.orgId })
export const feedbackItemResource = (i: Params<'itemId'>): ResourceRef => ({ type: FEEDBACK_ITEM_RESOURCE, id: i.params.itemId, orgId: i.params.orgId })
export const feedbackThemeResource = (i: Params<'themeId'>): ResourceRef => ({ type: FEEDBACK_THEME_RESOURCE, id: i.params.themeId, orgId: i.params.orgId })
export const feedbackLinkResource = (i: Params<'linkId'>): ResourceRef => ({ type: FEEDBACK_LINK_RESOURCE, id: i.params.linkId, orgId: i.params.orgId })
