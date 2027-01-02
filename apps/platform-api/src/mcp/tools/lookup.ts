/**
 * Where a tool finds what its arguments name (HND-01 step 4). A work item key such as `NEX-12`, a project key, a spec
 * slug or an id is looked up in the organisation the call names (`organisation`, a slug), or in every organisation of
 * the person: found in none answers `not_found`, in more than one `ambiguous_item` with the organisations' slugs.
 *
 * Every read runs in a `withOrg` transaction of one organisation as the person, after the organisation's own gate:
 * PLT-04's decision for the token (`decide`, as a route's), so a suspended organisation (OPS-13) or one that enforces
 * single sign-on the grant did not come through (PLT-18; the principal key is `oauth:<grant id>`) refuses the call.
 * Whether the person may see a match is SPC-01's `authorizeSpecs` with the person's role alone (an id of a project
 * they cannot see is not found, never forbidden); what the tool then does is checked again with the token's scopes.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import type { ProjectLevelDocKind } from '@nexgile/platform-client'
import { decide, decideProjectGuest, defaultResourceGrants } from '../../authz/authorize.ts'
import { issuerOf } from '../../modules/oauth/metadata.ts'
import { allowedSpecsActions, authorizeSpecs, effectiveRole, findAnyProject, findLiveProject, isReadOnly, SpecsForbidden, SpecsNotFound, specsAction, type SpecsAction, type SpecsActor, type SpecsTarget } from '../../specs/authz.ts'
import { getDocument, getProjectByKey, getSpecBySlug } from '../../specs/reads.ts'
import { getProject, getSpecRow, purgeDateOf } from '../../specs/store.ts'
import { findItem, type ItemLocation } from '../../specs/work-items/records.ts'
import { addressRefusedWords, McpToolFailure } from '../errors.ts'
import { projectDocumentsNamed } from '../project-documents.ts'
import type { McpOrganisation } from '../store.ts'
import { callOrgOf, type McpToolContext, type McpToolDeps } from './define.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The organisations a call looks in: the one `slug` names, or every one of the person's; a personal API token's
 * calls look only in its organisation (HND-04), an agent's only in the one of its answer (`callOrgOf`).
 */
export async function organisationsOf(deps: McpToolDeps, ctx: McpToolContext, slug?: string): Promise<McpOrganisation[]> {
  const only = callOrgOf(ctx)
  const all = await deps.store.organisations(ctx.principal.userId, SPECS_MCP_LIMITS.organisations, only)
  if (slug === undefined) return all
  const one = all.filter((o) => o.slug === slug)
  if (one.length === 0)
    throw new McpToolFailure('not_found', only !== null && all.length > 0 ? `Only the organisation "${all[0]!.slug}" can be read here, not "${slug}".` : `You are not a member of an organisation "${slug}". whoami lists yours.`)
  return one
}

/** Why the organisation's gate refused the token: a tool error that says what to do. */
export class OrgRefused extends McpToolFailure {}

/**
 * PLT-04's decision for the token on the organisation itself: membership, suspension and single sign-on enforcement.
 * The action's own rights (`specs.*` on a project) are `authorizeSpecs`'s, so other refusals are not this gate's.
 */
async function orgGate(deps: McpToolDeps, ctx: McpToolContext, tx: OrgTx, org: McpOrganisation): Promise<void> {
  const decision = await decide(tx, ctx.principal, specsAction('project.view'), { orgId: tx.orgId }, defaultResourceGrants, { ssoEnforcementOff: deps.app.config.sso.enforcementOff, addresses: deps.app.addressLists })
  if (decision.allow) return
  // from another address than the organisation listed (CTL-4): the person's own, so an agent can only tell them
  if (decision.reason === 'address_refused' && decision.address) throw addressRefused(org, decision.address)
  if (decision.reason === 'not_member' && guestsOn(deps, ctx, org) && (await decideProjectGuest(tx, ctx.principal, specsAction('project.view'), { orgId: tx.orgId })).decision.allow) {
    const refused = await deps.app.addressLists.refuses(tx, ctx.principal, false)
    if (refused) throw addressRefused(org, refused)
    if (tx.areasOf === ctx.principal.userId) return
    // a tool that is not made for guests: they were never a member, so do not say that they are none any more
    throw new OrgRefused('forbidden', `You are a guest of ${org.slug}: this tool is for its members only.`)
  }
  if (decision.reason === 'not_member') throw new OrgRefused('not_found', `You are no longer a member of ${org.slug}.`)
  if (decision.reason === 'suspended') throw new OrgRefused('forbidden', `The organisation ${org.slug} is suspended.`, { reason: 'org_suspended', organisation: org.slug })
  if (decision.reason === 'own_key') throw new OrgRefused('forbidden', `The data of ${org.slug} lies under a key of its own that cannot be used at the moment. Only an owner or admin of the organisation can change that.`, { reason: 'own_key_refused', organisation: org.slug })
  if (decision.reason === 'sso_required') {
    throw new OrgRefused('forbidden', `${org.slug} requires signing in through its single sign-on provider: sign this app in again through it.`, {
      reason: 'sso_required',
      organisation: org.slug,
    })
  }
}

const addressRefused = (org: McpOrganisation, refusal: { address: string | null; ask: string }): OrgRefused => new OrgRefused(...addressRefusedWords(org.slug, refusal))

/** Whoever asks here is an agent: an organisation that uses no AI (Settings > AI, the flag `cloud.ai`) gives it nothing. */
function usesAi(deps: McpToolDeps, org: McpOrganisation): void {;
  if (deps.app.flags.isEnabled('cloud.ai', { orgId: org.id })) return
  throw new OrgRefused('forbidden', `${org.slug} uses no AI, so agents get nothing from it here. Its owners and admins decide that in the AI settings.`, { reason: 'uses_no_ai', organisation: org.slug })
}

/** Whether guests with a role on a project come in here (SGN-10): the tools that are made for them say so by `OrgTx.areasOf`. */
const guestsOn = (deps: McpToolDeps, ctx: McpToolContext, org: McpOrganisation): boolean =>
  (['specs.guests', 'specs.project_guests'] as const).every((flag) => deps.app.flags.isEnabled(flag, { orgId: org.id, userId: ctx.principal.userId }))

/** Runs `fn` in a transaction of `org` as the person, after the organisation's gate. */
export function inOrg<T>(deps: McpToolDeps, ctx: McpToolContext, org: McpOrganisation, name: string, fn: (tx: OrgTx) => Promise<T>): Promise<T> {
  return deps.app.db.withOrg(
    org.id,
    async (tx) => {
      await orgGate(deps, ctx, tx, org)
      usesAi(deps, org)
      return fn(tx)
    },
    { userId: ctx.principal.userId, name: `mcp.${name}` },
  )
}

/** The actor without the token's scopes: whether the person may see something at all (their role). */
export const personOf = (actor: SpecsActor): SpecsActor => ({ userId: actor.userId, source: actor.source })

/** Transactions of an organisation that refuses the person for now, in which `canSee` asks for their role alone (`findOne`): nothing is read for them there. */
const asksForRolesOnly = new WeakSet<OrgTx>()

/** Whether the person may see `target` (their role, not the token's scopes); other refusals are thrown. */
export async function canSee(deps: McpToolDeps, tx: OrgTx, actor: SpecsActor, action: SpecsAction, target: SpecsTarget): Promise<boolean> {
  if (asksForRolesOnly.has(tx)) {
    const project = await findAnyProject(tx, target.projectId)
    return project !== null && (await effectiveRole(tx, personOf(actor), project)) !== null
  }
  try {
    await authorizeSpecs(tx, personOf(actor), action, target, deps.app.authorizer)
    return true
  } catch (err) {
    if (err instanceof SpecsNotFound) return false
    throw err
  }
}

/** Whether the caller may do `action`: their role and what their token allows. */
export async function canDo(deps: McpToolDeps, tx: OrgTx, actor: SpecsActor, action: SpecsAction, target: SpecsTarget): Promise<boolean> {
  try {
    await authorizeAction(deps, tx, actor, action, target)
    return true
  } catch (err) {
    if (err instanceof SpecsNotFound || err instanceof SpecsForbidden) return false
    throw err
  }
}

/**
 * A read tool's scope check before anything is read: a token without `specs:read` (`specs.project.view`) cannot
 * list or read, whatever the person's role.
 */
export function requireScope(ctx: McpToolContext, action: SpecsAction): void {
  if (ctx.actor.scopes && !ctx.actor.scopes.includes(specsAction(action))) {
    throw new McpToolFailure('forbidden', 'This sign-in does not allow reading specs: sign the app in again and allow specs:read.')
  }
}

/** `authorizeSpecs` for what the tool does, with the token's scopes. */
export async function authorizeAction(deps: McpToolDeps, tx: OrgTx, actor: SpecsActor, action: SpecsAction, target: SpecsTarget): Promise<void> {
  try {
    await authorizeSpecs(tx, actor, action, target, deps.app.authorizer)
  } catch (err) {
    // RPL-9: no role helps in the project of a system that was switched off, so the answer must not send anybody for one
    if (err instanceof SpecsForbidden && err.by === 'role' && (await isReadOnly(tx, target.projectId))) throw new SpecsForbidden(action, 'read_only')
    throw err
  }
}

/** What a lookup found, and where. */
export interface Found<T> {
  org: McpOrganisation
  hit: T
}

/** Refusals that end, of an organisation that the person still belongs to. Under a key of its own (`own_key`) nothing can be looked up. */
const SHUT_FOR_NOW: ReadonlySet<string> = new Set(['sso_required', 'address_refused', 'org_suspended', 'uses_no_ai'])

/**
 * The one match of `attempt` across `orgs`: `not_found` for none, `ambiguous_item` naming the organisations for
 * several. An organisation whose gate refuses is skipped when there are several; when nothing is found anywhere, its
 * refusal is the answer (so a person signed in without their organisation's single sign-on hears why).
 *
 * END-5: two customers of one person can both have a project SHOP. While the one refuses for now, "SHOP-1" must not
 * quietly become the other's: when it exists there as well (`isAlsoIn`), the person says which one they mean.
 */
export async function pickOne<T>(
  orgs: readonly McpOrganisation[], what: string, attempt: (org: McpOrganisation) => Promise<T | null>, isAlsoIn: (org: McpOrganisation) => Promise<boolean> = async () => false,
): Promise<Found<T>> {
  const found: Array<Found<T>> = []
  const refusals: Array<{ org: McpOrganisation; why: OrgRefused }> = []
  for (const org of orgs) {
    try {
      const hit = await attempt(org)
      if (hit !== null) found.push({ org, hit })
    } catch (err) {
      if (!(err instanceof OrgRefused) || orgs.length === 1) throw err
      refusals.push({ org, why: err })
    }
  }
  const refused = refusals[0]?.why
  if (found.length === 1) {
    const { org } = found[0]!
    for (const other of refusals) {
      if (SHUT_FOR_NOW.has(String(other.why.details?.reason)) && (await isAlsoIn(other.org)))
        throw new McpToolFailure('ambiguous_item', `${what} exists in ${org.slug}, and in ${other.org.slug} too, which refuses now (${other.why.message.replace(/\.$/, '')}). Nothing was read or changed. Ask the person which one they mean, and pass organisation.`, { organisations: [org.slug, other.org.slug] })
    }
    return found[0]!
  }
  if (found.length > 1) {
    const slugs = found.map((f) => f.org.slug)
    throw new McpToolFailure('ambiguous_item', `${what} exists in more than one of your organisations (${slugs.join(', ')}): pass organisation.`, { organisations: slugs })
  }
  if (refused) throw refused
  throw new McpToolFailure('not_found', `${what} was not found, or you cannot open it.`)
}

/** `pickOne` with `find` run in a transaction of each organisation (`inOrg`). */
export async function findOne<T>(
  deps: McpToolDeps,
  ctx: McpToolContext,
  orgs: readonly McpOrganisation[],
  name: string,
  what: string,
  find: (tx: OrgTx, org: McpOrganisation) => Promise<T | null>,
): Promise<Found<T>> {
  const isAlsoIn = (org: McpOrganisation) =>
    deps.app.db.withOrg(
      org.id,
      async (tx) => {
        asksForRolesOnly.add(tx)
        return (await find(tx, org)) !== null
      },
      { userId: ctx.principal.userId, name: `mcp.${name}.elsewhere` },
    ).catch((err: unknown) => {
      if (err instanceof McpToolFailure || err instanceof SpecsNotFound || err instanceof SpecsForbidden) return false
      throw err
    })
  const found = await pickOne(orgs, what, (org) => inOrg(deps, ctx, org, name, (tx) => find(tx, org)), isAlsoIn)
  // where the call acts, for its audit event: an item's or document's project, or the project itself
  const hit = found.hit as { projectId?: unknown; id?: unknown; key?: unknown }
  noteScope(ctx, found.org, typeof hit.projectId === 'string' ? hit.projectId : typeof hit.key === 'string' && typeof hit.id === 'string' ? hit.id : null)
  return found
}

/**
 * For an answer over several organisations (END-5): their keys and names can be the same, and what reads the text alone would take one
 * customer's for the other's. So each row says whose it is, and the end says which organisations it has nothing of.
 */
export const ofWhom = (orgs: readonly McpOrganisation[], slug: string): string => (orgs.length > 1 ? ` of ${slug}` : '')
export const leftOutOf = (orgs: readonly McpOrganisation[], why: readonly string[], notAsked: readonly string[] = []): string[] => [
  ...(why.length > 0 ? [`Left out:\n${why.map((one) => `- ${one}`).join('\n')}`] : []),
  ...(orgs.length > 1 && notAsked.length > 0 ? [`The list was full before ${notAsked.join(', ')} ${notAsked.length === 1 ? 'was' : 'were'} looked into: call again with organisation to see what is there.`] : []),
]

/** Notes where the call acts (audit.ts): the organisation, and the project when known. */
export function noteScope(ctx: McpToolContext, org: Pick<McpOrganisation, 'id'>, projectId: string | null = null): void {
  ctx.scope.orgId = org.id
  if (projectId) ctx.scope.projectId = projectId
}

// ---- what the arguments name ----

/** The project of what the call names was archived: said to whoever has a role on it, in place of "not found". */
export class ProjectArchived extends OrgRefused {}

/** Throws `ProjectArchived` when the project is one that the person had open until somebody archived it. */
async function sayArchived(tx: OrgTx, actor: SpecsActor, project: { id: string; key: string; name: string; archivedAt: Date | null } | undefined): Promise<void> {
  if (!project?.archivedAt) return
  const ref = await findAnyProject(tx, project.id)
  if (!ref || !(await effectiveRole(tx, personOf(actor), ref))) return
  const day = (at: Date) => at.toISOString().slice(0, 10)
  throw new ProjectArchived(
    'not_found',
    `The project ${project.key} (${project.name.replace(/\s+/g, ' ')}) was archived on ${day(project.archivedAt)}: nothing in it can be read or changed. An Owner of it, or an Owner or Admin of the organisation, can restore it from Archived on the Specs home until ${day(purgeDateOf(project.archivedAt))}; after that it is deleted.`,
    { reason: 'archived', project: project.key },
  )
}

/** The archived project that a condition on `p` names; of several that had the key, the one that has it now. */
const archivedProject = async (tx: OrgTx, which: SqlFragment, key = '') =>
  (await tx.named('mcp.archived_project')<{ id: string; key: string; name: string; archivedAt: Date | null }>`
    select p.id, p.key, left(p.name, 200) as name, p.archived_at as "archivedAt" from spec_projects p where p.org_id = ${tx.orgId} and p.archived_at is not null and ${which}
    order by p.key = ${key} desc limit 1`)[0]

/** A work item by key or id that the person may see in the transaction's organisation, or null. */
export async function findVisibleItem(deps: McpToolDeps, tx: OrgTx, actor: SpecsActor, ref: string): Promise<ItemLocation | null> {
  const loc = await findItem(tx, ref)
  if (!loc) return null
  if (await canSee(deps, tx, actor, 'project.view', { projectId: loc.projectId })) return loc
  await sayArchived(tx, actor, await archivedProject(tx, tx.fragment`p.id = ${loc.projectId}::uuid`))
  return null
}

/** The project a key or an id names, if the person may see it. */
export async function findVisibleProject(deps: McpToolDeps, tx: OrgTx, actor: SpecsActor, ref: string): Promise<{ id: string; key: string; name: string } | null> {
  const row = UUID.test(ref) ? ((await findLiveProject(tx, ref)) ? await getProject(tx, ref) : null) : await getProjectByKey(tx, ref)
  if (!row || row.archivedAt) {
    await sayArchived(tx, actor, await archivedProject(tx, UUID.test(ref) ? tx.fragment`p.id = ${ref}::uuid` : tx.fragment`(p.key = ${ref} or ${ref} = any(p.former_keys))`, ref))
    return null
  }
  return (await canSee(deps, tx, actor, 'project.view', { projectId: row.id })) ? { id: row.id, key: row.key, name: row.name } : null
}

/** A spec of the project by slug or id (not deleted), or null. */
export async function findSpec(tx: OrgTx, projectId: string, ref: string): Promise<{ id: string; slug: string; title: string } | null> {
  const row = UUID.test(ref) ? await getSpecRow(tx, ref) : await getSpecBySlug(tx, projectId, ref)
  if (!row || row.projectId !== projectId || row.deletedAt) return null
  return { id: row.id, slug: row.slug, title: row.title }
}

/** A live document the person may read in the transaction's organisation, or null. */
export async function findVisibleDocument(deps: McpToolDeps, tx: OrgTx, actor: SpecsActor, documentId: string) {
  const doc = await getDocument(tx, documentId)
  if (!doc) return null
  return (await canSee(deps, tx, actor, 'document.read', { projectId: doc.projectId, documentId: doc.id })) ? doc : null
}

/**
 * The document of `kind` of the spec `specRef` (slug or id) that the person may read, in `projectId` or in any
 * project of the transaction's organisation; `ambiguous_item` when the slug names specs of several projects.
 */
export async function findVisibleSpecDocument(deps: McpToolDeps, tx: OrgTx, actor: SpecsActor, specRef: string, kind: string, projectId: string | null) {
  const rows = await tx.named('mcp.spec_document_by_slug')<{ documentId: string; projectId: string; projectKey: string }>`
    select d.id as "documentId", d.project_id as "projectId", p.key as "projectKey"
    from specs s
    join spec_projects p on p.id = s.project_id and p.org_id = s.org_id
    join spec_documents d on d.spec_id = s.id and d.org_id = s.org_id and d.kind = ${kind} and d.deleted_at is null
    where s.org_id = ${tx.orgId} and s.deleted_at is null and p.archived_at is null
      and (s.slug = ${specRef} or s.id::text = ${specRef})
      and (${projectId}::uuid is null or s.project_id = ${projectId}::uuid)
    order by p.key
    limit 20`
  const visible: typeof rows = []
  for (const r of rows) if (await canSee(deps, tx, actor, 'document.read', { projectId: r.projectId, documentId: r.documentId })) visible.push(r)
  if (visible.length > 1) {
    const keys = [...new Set(visible.map((r) => r.projectKey))]
    if (keys.length === 1) throw new McpToolFailure('ambiguous_item', `The spec ${specRef} has ${visible.length} API contracts: pass document, the id of one of them (list_spec_documents names them).`, { documents: visible.map((r) => r.documentId) })
    throw new McpToolFailure('ambiguous_item', `The spec ${specRef} is in more than one project (${keys.join(', ')}): pass project.`, { projects: keys })
  }
  const one = visible[0]
  return one ? getDocument(tx, one.documentId) : null
}

/** The document of the project itself that is called `name`, or was before, and that the person may read: a feature, a design, a product document, a skill. */
export async function findVisibleProjectDocument(deps: McpToolDeps, tx: OrgTx, actor: SpecsActor, name: string, kind: ProjectLevelDocKind, projectId: string | null) {
  const visible: Awaited<ReturnType<typeof projectDocumentsNamed>> = []
  for (const r of await projectDocumentsNamed(tx, projectId, kind, name)) if (await canSee(deps, tx, actor, 'document.read', { projectId: r.projectId, documentId: r.id })) visible.push(r)
  if (visible.length > 1) {
    const keys = visible.map((r) => r.projectKey)
    throw new McpToolFailure('ambiguous_item', `${name} is in more than one project (${keys.join(', ')}): pass project.`, { projects: keys })
  }
  return visible[0] ? getDocument(tx, visible[0].id) : null
}

/** SGN-7: whether the person has a role on a part of the project only. */
export async function seesPart(tx: OrgTx, ctx: Pick<McpToolContext, 'principal'>, projectId: string): Promise<boolean> {
  const project = tx.areasOf === ctx.principal.userId ? await findLiveProject(tx, projectId) : null
  return project !== null && (await allowedSpecsActions(tx, { userId: ctx.principal.userId }, project)).areas === true
}

/** After a list for somebody with a part of the project: an agent must not say that the project has nothing else. */
export const PART_ONLY = 'The person you work for has a part of this project: only what belongs to it is listed here.'

// ---- links into the web app ----

const enc = encodeURIComponent

/** `<PLATFORM_PUBLIC_URL>/o/<slug>/specs/<KEY>`: a project's page in the web app. */
export const projectUrl = (deps: McpToolDeps, orgSlug: string, projectKey: string): string => `${issuerOf(deps.app.config.publicUrl)}/o/${enc(orgSlug)}/specs/${enc(projectKey)}`

/** CAG-1: a knowledge note's page in the Specs editor (KB-3: `/o/<slug>/specs/knowledge/<documentId>`). */
export const knowledgeNoteUrl = (deps: McpToolDeps, orgSlug: string, documentId: string): string => `${issuerOf(deps.app.config.publicUrl)}/o/${enc(orgSlug)}/specs/knowledge/${enc(documentId)}`

/** A work item's page (`…/items/NEX-12`, the link of SPC-16's notifications). */
export const itemUrl = (deps: McpToolDeps, orgSlug: string, projectKey: string, itemKey: string): string => `${projectUrl(deps, orgSlug, projectKey)}/items/${enc(itemKey)}`

/** The same page with the question whether Cowork builds the item (the web app's `RUN_IN_CLOUD_PARAM`): it shows what that may cost and starts nothing. */
export const itemBuildUrl = (deps: McpToolDeps, orgSlug: string, projectKey: string, itemKey: string): string => `${itemUrl(deps, orgSlug, projectKey, itemKey)}?runInCloud=1`

/** The Plan page of a spec with `stories` chosen in it (the web app's `PLAN_BUILD_PARAM`): it asks who builds them and starts nothing. */
export const planUrl = (deps: McpToolDeps, orgSlug: string, projectKey: string, specSlug: string, stories: readonly string[]): string =>
  `${projectUrl(deps, orgSlug, projectKey)}/s/${enc(specSlug)}/plan?${new URLSearchParams(stories.map((id): [string, string] => ['build', id])).toString()}`

/**
 * A spec document's page (`…/s/<spec>/<kind>`); KB-4: a knowledge note's (KB-3, `<PLATFORM_PUBLIC_URL>/o/<slug>/specs/knowledge/<id>`)
 * when its id is given; BRN-7: a project document's own page when its `name` is given, as the web app's paths have it
 * (a feature's `…/features/<name>`, a system design's `…/design/<name>`, a skill's `…/skills/<name>`, a product or
 * steering document's `…/product/<name>`: `specs/search/query.ts`); the project's page otherwise.
 */
export const documentUrl = (deps: McpToolDeps, orgSlug: string, projectKey: string, specSlug: string | null, kind: string, documentId?: string, name?: string | null): string => {
  // DSI-1: a spec may have several API contracts, each at its file name
  if (specSlug) return `${projectUrl(deps, orgSlug, projectKey)}/s/${enc(specSlug)}/${enc(kind)}${kind === 'contract' && name ? `/${enc(name)}` : ''}`
  if (kind === 'knowledge' && documentId) return `${issuerOf(deps.app.config.publicUrl)}/o/${enc(orgSlug)}/specs/knowledge/${enc(documentId)}`
  if (!name) return projectUrl(deps, orgSlug, projectKey)
  const part = kind === 'feature' ? 'features' : kind === 'system_design' ? 'design' : kind === 'skill' ? 'skills' : 'product'
  return `${projectUrl(deps, orgSlug, projectKey)}/${part}/${enc(name)}`
}

/** The names of project documents and API contracts, by document id: what `documentUrl` needs for their own page (a spec's other documents have none). */
export async function documentNamesOf(tx: OrgTx, documentIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (documentIds.length === 0) return new Map()
  const rows = await tx.named('mcp.document_names')<{ id: string; name: string }>`
    select d.id, d.name from spec_documents d
    where d.org_id = ${tx.orgId} and d.id = any(${`{${documentIds.join(',')}}`}::uuid[]) and d.name is not null and (d.spec_id is null or d.kind = 'contract')`
  return new Map(rows.map((r) => [r.id, r.name]))
}

/** Where a document's page is: its project's key, its spec's slug and its name (null for a spec's document). */
export async function documentPlaceOf(tx: OrgTx, documentId: string): Promise<{ projectKey: string; specSlug: string | null; name: string | null } | null> {
  const rows = await tx.named('mcp.document_link')<{ projectKey: string; specSlug: string | null; name: string | null }>`
    select p.key as "projectKey", s.slug as "specSlug", case when d.spec_id is null or d.kind = 'contract' then d.name end as "name"
    from spec_documents d join spec_projects p on p.id = d.project_id and p.org_id = d.org_id left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId}`
  return rows[0] ?? null
}
