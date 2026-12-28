/**
 * Who may read, triage and send feedback (SAG-05 step 3): PLT-04's actions `feedback.read`, `feedback.triage` and
 * `feedback.submit`, given only by the resolvers here (resource-only actions, like SPC-01's `specs.*`), from SPC-01's
 * effective project role:
 *
 * - `feedback.read` and `feedback.submit`: anyone with a role on the project (Viewers and above: project members, every
 *   member for an organisation-wide project, organisation owners and admins as the project's admin);
 * - `feedback.triage`: the project's Editors and above (status, theme, duplicates, links, themes, the form).
 *
 * The resolvers: `feedback_project` (a project's id), `feedback_item`, `feedback_theme`, `feedback_link` and
 * `feedback_quote` (FB-1) and `feedback_sender` (BTN-1) (the project of the row), and for Suggest themes (M3) `feedback_job` (a `group_feedback` agent job's project; a job of
 * another kind is not found) and `feedback_theme_proposal` (a proposal's project, its item's). A caller without a role there, an archived project or an id the organisation does not have gets
 * null (404), so nothing's existence leaks. API token and OAuth scopes only narrow the actions (a `feedback:write`
 * token keeps `feedback.submit`).
 */
import type { OrgTx } from '@nexgile/db'
import type { Action } from '../authz/actions.ts'
import { callerOf, defaultResourceGrants, scopesOf, type Caller, type ResourceGrantRegistry, type ResourceGrantResolver, type ResourceRef } from '../authz/authorize.ts'
import { scopesCover } from '../authz/scopes.ts'
import type { Principal } from '../http/context.ts'
import { effectiveRole, findLiveProject, isReadOnly, type SpecsRole } from '../specs/authz.ts'

export const FEEDBACK_ACTION_NAMES = ['feedback.read', 'feedback.triage', 'feedback.submit'] as const
export type FeedbackAction = (typeof FEEDBACK_ACTION_NAMES)[number]

export const FEEDBACK_PROJECT_RESOURCE = 'feedback_project'
export const FEEDBACK_ITEM_RESOURCE = 'feedback_item'
export const FEEDBACK_THEME_RESOURCE = 'feedback_theme'
export const FEEDBACK_LINK_RESOURCE = 'feedback_link'
export const FEEDBACK_QUOTE_RESOURCE = 'feedback_quote'
export const FEEDBACK_SENDER_RESOURCE = 'feedback_sender'
export const FEEDBACK_JOB_RESOURCE = 'feedback_job'
export const THEME_PROPOSAL_RESOURCE = 'feedback_theme_proposal'

type FeedbackRowTable = 'feedback_items' | 'feedback_themes' | 'feedback_links' | 'feedback_quotes' | 'feedback_senders' | 'group_feedback_jobs' | 'theme_proposals'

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
async function projectOfRow(tx: OrgTx, table: FeedbackRowTable, id: string): Promise<string | null> {
  if (!UUID.test(id)) return null
  type Row = { projectId: string }
  let rows: Row[]
  switch (table) {
    case 'feedback_items':
      rows = await tx.named('feedback.authz.item')<Row>`select project_id as "projectId" from feedback_items where org_id = ${tx.orgId} and id = ${id}`
      break
    case 'feedback_themes':
      rows = await tx.named('feedback.authz.theme')<Row>`select project_id as "projectId" from feedback_themes where org_id = ${tx.orgId} and id = ${id}`
      break
    case 'feedback_links':
      rows = await tx.named('feedback.authz.link')<Row>`select project_id as "projectId" from feedback_links where org_id = ${tx.orgId} and id = ${id}`
      break
    case 'feedback_quotes':
      rows = await tx.named('feedback.authz.quote')<Row>`select project_id as "projectId" from feedback_quotes where org_id = ${tx.orgId} and id = ${id}`
      break
    case 'feedback_senders':
      rows = await tx.named('feedback.authz.sender')<Row>`select project_id as "projectId" from feedback_senders where org_id = ${tx.orgId} and id = ${id}`
      break
    case 'group_feedback_jobs':
      rows = await tx.named('feedback.authz.job')<Row>`select project_id as "projectId" from agent_jobs where org_id = ${tx.orgId} and id = ${id} and kind = 'group_feedback'`
      break
    case 'theme_proposals':
      rows = await tx.named('feedback.authz.proposal')<Row>`
        select i.project_id as "projectId" from theme_proposals tp join feedback_items i on i.id = tp.item_id and i.org_id = tp.org_id
        where tp.org_id = ${tx.orgId} and tp.id = ${id}`
      break
  }
  return rows[0]?.projectId ?? null
}

/** The feedback actions of a person (their id) or a caller on a live project of the organisation, or null (404). */
export async function feedbackActionsOn(tx: OrgTx, caller: string | Caller, projectId: string): Promise<Set<FeedbackAction> | null> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return null
  const actions = feedbackActionsOf(await effectiveRole(tx, typeof caller === 'string' ? { userId: caller } : caller, project))
  // RPL-9: everybody who sees a project may tell it something, but not one whose system was switched off
  if (actions && (await isReadOnly(tx, project.id))) actions.delete('feedback.submit')
  return actions
}

/** Whether `userId` may do `action` in the project (for code that is not a route: MCP tools, object reads, answers). */
export async function mayOnFeedback(tx: OrgTx, userId: string, projectId: string, action: FeedbackAction): Promise<boolean> {
  return Boolean((await feedbackActionsOn(tx, userId, projectId))?.has(action))
}

function rowResolver(type: string, table: FeedbackRowTable): ResourceGrantResolver {
  return {
    type,
    async resolve(tx, principal, ref) {
      const caller = callerOf(principal)
      if (!caller || ref.orgId !== tx.orgId) return null
      const projectId = await projectOfRow(tx, table, ref.id)
      return projectId ? narrowed(principal, await feedbackActionsOn(tx, caller, projectId)) : null
    },
  }
}

export function feedbackResolvers(): ResourceGrantResolver[] {
  return [
    {
      type: FEEDBACK_PROJECT_RESOURCE,
      async resolve(tx, principal, ref) {
        const caller = callerOf(principal)
        if (!caller || ref.orgId !== tx.orgId || !UUID.test(ref.id)) return null
        return narrowed(principal, await feedbackActionsOn(tx, caller, ref.id))
      },
    },
    rowResolver(FEEDBACK_ITEM_RESOURCE, 'feedback_items'),
    rowResolver(FEEDBACK_THEME_RESOURCE, 'feedback_themes'),
    rowResolver(FEEDBACK_LINK_RESOURCE, 'feedback_links'),
    rowResolver(FEEDBACK_QUOTE_RESOURCE, 'feedback_quotes'),
    rowResolver(FEEDBACK_SENDER_RESOURCE, 'feedback_senders'),
    rowResolver(FEEDBACK_JOB_RESOURCE, 'group_feedback_jobs'),
    rowResolver(THEME_PROPOSAL_RESOURCE, 'theme_proposals'),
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
export const feedbackQuoteResource = (i: Params<'quoteId'>): ResourceRef => ({ type: FEEDBACK_QUOTE_RESOURCE, id: i.params.quoteId, orgId: i.params.orgId })
export const feedbackSenderResource = (i: Params<'senderId'>): ResourceRef => ({ type: FEEDBACK_SENDER_RESOURCE, id: i.params.senderId, orgId: i.params.orgId })
export const feedbackJobResource = (i: Params<'jobId'>): ResourceRef => ({ type: FEEDBACK_JOB_RESOURCE, id: i.params.jobId, orgId: i.params.orgId })
export const themeProposalResource = (i: Params<'proposalId'>): ResourceRef => ({ type: THEME_PROPOSAL_RESOURCE, id: i.params.proposalId, orgId: i.params.orgId })
