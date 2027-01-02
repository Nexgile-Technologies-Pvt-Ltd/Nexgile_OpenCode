/**
 * SCP-9: the repositories an organisation starts new ones from, the rule for the names of new ones, and the steps from
 * a template to a repository connected to a spec project (docs/specs/repository-templates.md; the tables
 * `repository_templates` and `repository_creations`, migration 0194).
 *
 * - Every member reads the list (`repo.list`); owners and admins change it and the rule (`git.installation.manage`).
 *   Who may start from a template is its own `usable_by`: whoever manages the project's repositories
 *   (`specs.repositories.manage`), or of them the organisation's owners and admins only.
 * - A person makes the repository on the host's own page. The API checks what it can before the person leaves (the
 *   rule, a name that is taken, a template that is none, an account that cannot open it), writes who started it, and
 *   gives the page's address. It has no right to create a repository and asks for none
 *   (`modules/git/github/permission-sets.ts`), and an agent has no tool that starts one: `list_repository_templates`
 *   only reads and gives the address of the form for a person.
 * - Once the repository is there, `connect` reads it from the host, keeps it in the organisation's list, connects it to
 *   the project as the existing dialog does, says whether the default branch is protected, adds the first work item and
 *   starts the export of the product and steering documents (a pull request, `repo-sync/export.ts`). What cannot be
 *   done then (nothing to export, an empty repository) is said and undoes nothing.
 * - Audit: `specs.repository_template.*` and `specs.repository_name_rule.updated` for the list;
 *   `specs.repository.creation_started` and `specs.repository.created_from_template`, with the person, for a
 *   repository. Ids, the host and yes or no only: never a name, a purpose or a description.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import {
  repositoryNameFits,
  REPOSITORY_TEMPLATE_LIMITS,
  type CheckRepositoryCreationBody,
  type ConnectedRepositoryCreation,
  type CreateRepositoryCreationBody,
  type HostProblem,
  type RepositoryCreation,
  type RepositoryCreationCheck,
  type RepositoryOwnerChoice,
  type RepositoryTemplate,
  type RepositoryTemplateList,
  type RepositoryTemplateUsers,
  type SaveRepositoryTemplateBody,
  type SPECS_REPOSITORY_TEMPLATE_ROUTES,
  type TemplateCheck,
} from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import { type Who } from '../authz/own-roles.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { uninstallUrl } from '../modules/git/handlers.ts'
import { listInstallations, upsertRepositories, type InstallationRow } from '../modules/git/github/store.ts'
import { personRepositoryAccess } from '../modules/repository-rights/person-access.ts'
import { createPageUrl, templateHost, TemplateHostError, type TemplateHost } from '../modules/git/template-host.ts'
import { credentialsOf, type CredentialRow } from '../modules/git/token-store.ts'
import { refuseOverwriting } from '../http/meanwhile.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { mayManageGit } from './authz.ts'
import { enqueueLinkCheck } from './design-docs/jobs.ts'
import { repositoryConnected } from './design-docs/store.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, repositoryJson, specsContext, WRITES } from './http.ts'
import { getRepository, type RepositoryView } from './reads.ts'
import { startExport } from './repo-sync/export.ts'
import { exportEnv } from './repo-sync/routes.ts'
import { askBeforeSending, askEnv } from './restricted/ways-out.ts'
import { connectRepository, type SpecsChangeActor, type SpecsContext } from './store.ts'
import { workItemsContext } from './work-items/routes.ts'
import { keyOf } from './work-items/records.ts'
import { createWorkItem } from './work-items/service.ts'
import { compareNames, nameOrder } from '../text-search/name-order.ts'

export const REPOSITORY_TEMPLATES_FLAG = 'specs.repository_templates'

/** A check asks the host up to three times: 60 a minute a person is more than typing with a pause needs. */
export const TEMPLATE_CHECKS_RATE: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

/** The first work item of a repository made from a template. It names both: a project can have several such items. */
export const TEMPLATE_WORK_ITEM = {
  title: 'Fill in what the template leaves open',
  purpose: (repository: string, template: string, fromTemplate: boolean | null) =>
    (fromTemplate === false
      ? `The repository \`${repository}\` was meant to start from the template \`${template}\`, but its host says that it was not made from it. Bring over what the template has and this repository does not. Then go`
      : `The repository \`${repository}\` was made from the template \`${template}\`. Go`) +
    ' through it and replace what the template left for this product: names, descriptions, owners, example code, addresses and settings of the build.',
  acceptance: ['No placeholder of the template is left in the repository.', 'The README says what this product is and how to run it.', 'The build and the tests pass on the default branch.'],
} as const

interface TemplateRow {
  id: string
  installationId: string
  fullName: string
  purpose: string
  usableBy: RepositoryTemplateUsers
  revision: number
  updatedAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`id, installation_id as "installationId", full_name as "fullName", purpose, usable_by as "usableBy", revision, updated_at as "updatedAt"`

/** The organisation's connections that can make repositories: attached ones of GitHub and of a GitLab group. */
interface Connections {
  byId: Map<string, InstallationRow>
  credentials: Map<string, CredentialRow>
  githubWebUrl: string
}

async function connectionsOf(tx: OrgTx, githubWebUrl: string): Promise<Connections> {
  const all = (await listInstallations(tx)).filter((i) => i.provider === 'github' || i.provider === 'gitlab')
  return { byId: new Map(all.map((i) => [i.id, i])), credentials: await credentialsOf(tx, all.filter((i) => i.provider === 'gitlab').map((i) => i.id)), githubWebUrl }
}

const webUrlOf = (c: Connections, i: InstallationRow) => (i.provider === 'github' ? c.githubWebUrl : (c.credentials.get(i.id)?.baseUrl ?? c.githubWebUrl))
const pathUrl = (webUrl: string, fullName: string) => `${webUrl}/${fullName.split('/').map(encodeURIComponent).join('/')}`
/** `connectionsOf` keeps these two only. */
const providerOf = (i: Pick<InstallationRow, 'provider'>) => i.provider as RepositoryTemplate['provider']
const mayUse = (row: Pick<TemplateRow, 'usableBy'>, who: Who) => row.usableBy === 'project_admins' || mayManageGit(who)

function templateJson(row: TemplateRow, c: Connections, who: Who): RepositoryTemplate {
  const installation = c.byId.get(row.installationId)!
  const webUrl = webUrlOf(c, installation)
  return {
    id: row.id,
    installationId: row.installationId,
    provider: providerOf(installation),
    host: new URL(webUrl).host,
    fullName: row.fullName,
    url: pathUrl(webUrl, row.fullName),
    purpose: row.purpose,
    usableBy: row.usableBy,
    mayUse: mayUse(row, who),
    revision: row.revision,
    updatedAt: row.updatedAt.toISOString(),
  }
}

export async function repositoryNameRule(tx: OrgTx): Promise<string | null> {
  const rows = await tx.named('specs.repository_templates.rule')<{ rule: string | null }>`select repository_name_rule as rule from org_git_settings where org_id = ${tx.orgId}`
  return rows[0]?.rule ?? null
}

/** The templates whose connection is still there, by name. */
export async function listTemplates(tx: OrgTx, githubWebUrl: string, who: Who, enabled: boolean): Promise<RepositoryTemplateList> {
  const c = await connectionsOf(tx, githubWebUrl)
  const rows = await tx.named('specs.repository_templates.list')<TemplateRow>`
    select ${COLUMNS(tx)} from repository_templates where org_id = ${tx.orgId} order by ${nameOrder(tx, tx.fragment`full_name`)}, id`
  const owners: RepositoryOwnerChoice[] = [...c.byId.values()]
    // the token of a single project reaches no other one
    .filter((i) => i.provider === 'github' || i.accountType === 'group')
    .map((i) => ({ installationId: i.id, provider: providerOf(i), host: new URL(webUrlOf(c, i)).host, owner: i.accountLogin }))
    .sort((a, b) => compareNames(a.owner, b.owner))
  return {
    enabled,
    items: rows.filter((r) => c.byId.has(r.installationId)).map((r) => templateJson(r, c, who)),
    nameRule: await repositoryNameRule(tx),
    owners: owners.slice(0, 500),
    mayManage: mayManageGit(who),
  }
}

/** Whether the organisation has a template at all (the agent's prompt names its tool only then). */
export async function hasRepositoryTemplates(tx: OrgTx): Promise<boolean> {
  const rows = await tx.named('specs.repository_templates.any')`
    select 1 from repository_templates t where t.org_id = ${tx.orgId}
      and exists (select 1 from git_installations i where i.id = t.installation_id and i.org_id = t.org_id and i.removed_at is null) limit 1`
  return rows.length > 0
}

async function templateOf(tx: OrgTx, id: string, c: Connections): Promise<TemplateRow> {
  const rows = await tx.named('specs.repository_templates.get')<TemplateRow>`select ${COLUMNS(tx)} from repository_templates where id = ${id} and org_id = ${tx.orgId}`
  const row = rows[0]
  if (!row || !c.byId.has(row.installationId)) throw noTemplate()
  return row
}

const noTemplate = () => new ApiError('not_found', 'The organisation has no such template.')

const auditActor = (actor: SpecsChangeActor) => ({ actor: { type: 'user' as const, id: actor.userId }, ip: actor.meta?.ip ?? null, userAgent: actor.meta?.userAgent ?? null, requestId: actor.meta?.requestId ?? null })

const sameTemplate = () => new ApiError('name_taken', 'The list already has this repository.', { details: { reason: 'template_taken' } })

async function audited(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, verb: 'created' | 'updated' | 'deleted', row: { id: string; usableBy: RepositoryTemplateUsers }, provider: RepositoryTemplate['provider']): Promise<void> {
  await ctx.audit.record(
    { action: `specs.repository_template.${verb}`, orgId: tx.orgId, ...auditActor(actor), target: { type: 'repository_template', id: row.id }, outcome: 'success', details: { provider, usable_by: row.usableBy } },
    tx,
  )
}

/** The connection a template or a new repository is on: one of GitHub or GitLab that is still attached. */
function connectionIn(c: Connections, installationId: string, path: string): InstallationRow {
  const installation = c.byId.get(installationId)
  if (!installation) throw new ApiError('validation_failed', undefined, { details: [{ path, message: 'must be a GitHub or GitLab connection of the organisation' }] })
  return installation
}

export async function createTemplate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, githubWebUrl: string, who: Who, body: SaveRepositoryTemplateBody): Promise<RepositoryTemplate> {
  const c = await connectionsOf(tx, githubWebUrl)
  const installation = connectionIn(c, body.installationId, 'body.installationId')
  requirePathOf(installation, body.fullName)
  // one at a time for the organisation: the count is exact
  await tx.named('specs.repository_templates.lock')`select pg_advisory_xact_lock(hashtextextended(${`repository_templates:${tx.orgId}`}, 0))`
  const [{ n }] = (await tx.named('specs.repository_templates.count')<{ n: number }>`select count(*)::int as n from repository_templates where org_id = ${tx.orgId}`) as [{ n: number }]
  if (n >= REPOSITORY_TEMPLATE_LIMITS.perOrg) {
    ctx.onLimit?.('repository_templates_per_org')
    throw new ApiError('limit_reached', `An organisation has at most ${REPOSITORY_TEMPLATE_LIMITS.perOrg} repository templates.`, { details: { limit: 'repository_templates_per_org', max: REPOSITORY_TEMPLATE_LIMITS.perOrg } })
  }
  const at = new Date(ctx.now())
  const rows = await tx.named('specs.repository_templates.insert')<TemplateRow>`
    insert into repository_templates (id, org_id, installation_id, full_name, purpose, usable_by, created_by, updated_by, created_at, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${body.installationId}, ${body.fullName}, ${body.purpose}, ${body.usableBy}, ${actor.userId}, ${actor.userId}, ${at}, ${at})
    on conflict (org_id, installation_id, lower(full_name)) do nothing
    returning ${COLUMNS(tx)}`
  if (!rows[0]) throw sameTemplate()
  await audited(tx, ctx, actor, 'created', rows[0], providerOf(installation))
  return templateJson(rows[0], c, who)
}

export async function updateTemplate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, githubWebUrl: string, who: Who, id: string, body: SaveRepositoryTemplateBody & { revision: number }): Promise<RepositoryTemplate> {
  const c = await connectionsOf(tx, githubWebUrl)
  const before = await templateOf(tx, id, c)
  const installation = connectionIn(c, body.installationId, 'body.installationId')
  requirePathOf(installation, body.fullName)
  const at = new Date(ctx.now())
  const rows = await tx
    .named('specs.repository_templates.update')<TemplateRow>`
      update repository_templates set installation_id = ${body.installationId}, full_name = ${body.fullName}, purpose = ${body.purpose}, usable_by = ${body.usableBy},
        revision = revision + 1, updated_by = ${actor.userId}, updated_at = ${at}
      where id = ${id} and org_id = ${tx.orgId} and revision = ${body.revision}
      returning ${COLUMNS(tx)}`
    .catch((err: unknown) => {
      if (sqlState(err) === '23505') throw sameTemplate()
      throw err
    })
  if (!rows[0]) throw new ApiError('stale_revision', 'Somebody changed this template since you opened it: look at it again, then save.', { details: { revision: before.revision } })
  await audited(tx, ctx, actor, 'updated', rows[0], providerOf(installation))
  return templateJson(rows[0], c, who)
}

export async function deleteTemplate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, githubWebUrl: string, id: string): Promise<void> {
  const c = await connectionsOf(tx, githubWebUrl)
  const row = await templateOf(tx, id, c)
  const gone = await tx.named('specs.repository_templates.delete')`delete from repository_templates where id = ${id} and org_id = ${tx.orgId} returning id`
  if (gone.length === 0) throw noTemplate()
  await audited(tx, ctx, actor, 'deleted', row, providerOf(c.byId.get(row.installationId)!))
}

export async function saveNameRule(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, rule: string | null, was?: { nameRule: string | null }): Promise<string | null> {
  await tx.named('specs.repository_templates.lock_rule')`select pg_advisory_xact_lock(hashtextextended(${`repository_name_rule:${tx.orgId}`}, 0))`
  const before = await repositoryNameRule(tx)
  if (before === rule) return rule
  refuseOverwriting({ nameRule: before }, { nameRule: rule }, was)
  await tx.named('specs.repository_templates.save_rule')`
    insert into org_git_settings (org_id, repository_name_rule, updated_by, updated_at) values (${tx.orgId}, ${rule}, ${actor.userId}, ${new Date(ctx.now())})
    on conflict (org_id) do update set repository_name_rule = excluded.repository_name_rule, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  await ctx.audit.record({ action: 'specs.repository_name_rule.updated', orgId: tx.orgId, ...auditActor(actor), target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { set: rule !== null } }, tx)
  return rule
}

/** GitHub's paths are `owner/name`; GitLab's can go through groups. */
function requirePathOf(installation: InstallationRow, fullName: string): void {
  if (installation.provider === 'github' && fullName.split('/').length !== 2) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.fullName', message: 'must be owner/name on GitHub' }] })
}

// ── a repository of a project ───────────────────────────────────────────────

/** What a new repository was asked for, read and checked in the database: the rows, and the rule's answer. */
interface Asked {
  template: TemplateRow
  /** The connection the new repository goes to. */
  installation: InstallationRow
  fullName: string
  fitsRule: boolean
}

async function readAsked(tx: OrgTx, githubWebUrl: string, who: Who, body: CheckRepositoryCreationBody): Promise<Asked> {
  const c = await connectionsOf(tx, githubWebUrl)
  const template = await templateOf(tx, body.templateId, c)
  if (!mayUse(template, who)) throw new ApiError('forbidden', "Only the organisation's owners and admins start a repository from this template.", { details: { reason: 'template_for_admins' } })
  const installation = connectionIn(c, body.installationId, 'body.installationId')
  const from = c.byId.get(template.installationId)!
  const refuse = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
  if (webUrlOf(c, from) !== webUrlOf(c, installation) || from.provider !== installation.provider) throw refuse('body.installationId', "must be on the template's host")
  const owner = body.owner.toLowerCase()
  const account = installation.accountLogin.toLowerCase()
  if (installation.provider === 'github' ? owner !== account : installation.accountType !== 'group' || (owner !== account && !owner.startsWith(`${account}/`))) {
    // elsewhere the connection could not see the repository, and it could not be connected
    throw refuse('body.owner', installation.provider === 'github' ? "must be the connection's account" : "must be the connection's group or a group in it")
  }
  return { template, installation, fullName: `${body.owner}/${body.name}`, fitsRule: repositoryNameFits(await repositoryNameRule(tx), body.name) }
}

interface CreationEnv {
  deps: AppDeps
  orgId: string
  requestId: string
}

/** The host of a connection, or why it cannot be asked. */
async function hostOf(env: CreationEnv, installationId: string): Promise<{ host: TemplateHost } | { problem: HostProblem }> {
  try {
    return { host: await templateHost(env.deps, env.orgId, installationId, env.requestId) }
  } catch (err) {
    if (err instanceof TemplateHostError) return { problem: err.reason }
    throw err
  }
}

/** What the host of a connection says about a repository; `problem` when it did not answer. */
async function ask(env: CreationEnv, installationId: string, fullName: string) {
  const of = await hostOf(env, installationId)
  if ('problem' in of) return { repository: undefined, problem: of.problem }
  try {
    return { repository: await of.host.repository(fullName), problem: null }
  } catch (err) {
    if (err instanceof TemplateHostError) return { repository: undefined, problem: err.reason }
    throw err
  }
}

const templateCheckOf = (repository: Awaited<ReturnType<typeof ask>>['repository']): TemplateCheck =>
  repository === undefined ? 'not_asked' : repository === null ? 'not_seen' : repository.isTemplate === false ? 'not_a_template' : 'template'

/** Asks the host about a template an admin just saved, so that the answer can say what is wrong with it. */
export async function checkTemplate(env: CreationEnv, template: Pick<RepositoryTemplate, 'installationId' | 'fullName'>): Promise<TemplateCheck> {
  return templateCheckOf((await ask(env, template.installationId, template.fullName)).repository)
}

/** Whether the person's linked GitHub account can open the template; unknown on GitLab, without a linked account and for a template the organisation's list does not hold. */
async function personOnHost(env: CreationEnv, userId: string, template: TemplateRow): Promise<RepositoryCreationCheck['person']> {
  const id = await env.deps.db.withOrg(
    env.orgId,
    async (tx) =>
      (
        await tx.named('specs.repository_templates.repository')<{ id: string }>`
          select id from repositories where org_id = ${tx.orgId} and installation_id = ${template.installationId} and lower(full_name) = lower(${template.fullName}) and removed_at is null`
      )[0]?.id,
    { name: 'specs.repository_templates.repository' },
  )
  if (!id) return 'unknown'
  const access = await personRepositoryAccess({ db: env.deps.db, git: env.deps.git }, { orgId: env.orgId, userId, repositoryIds: [id] })
  if (access.readable.length > 0) return 'may'
  return access.notRead[0]?.reason === 'no_access' ? 'may_not' : 'unknown'
}

async function checkAsked(env: CreationEnv, userId: string, asked: Asked): Promise<RepositoryCreationCheck> {
  const [name, template, person] = await Promise.all([
    ask(env, asked.installation.id, asked.fullName),
    ask(env, asked.template.installationId, asked.template.fullName),
    personOnHost(env, userId, asked.template),
  ])
  return {
    fitsRule: asked.fitsRule,
    name: name.repository === undefined ? 'not_asked' : name.repository === null ? 'not_seen' : 'taken',
    template: templateCheckOf(template.repository),
    person,
    problem: name.problem ?? template.problem,
  }
}

/** What stops a person from leaving for the host's page; what the host did not say stops nothing. */
function refusalOf(check: RepositoryCreationCheck, fullName: string): ApiError | null {
  const refused = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
  if (!check.fitsRule) return refused('repository_name_rule', "The name does not follow the organisation's rule for repository names.")
  if (check.name === 'taken') return refused('repository_name_taken', `${fullName} is there already.`)
  if (check.template === 'not_a_template') return refused('not_a_template', 'The repository is not marked as a template on GitHub.')
  if (check.person === 'may_not') return refused('template_not_readable', 'Your GitHub account cannot open the template.')
  return null
}

interface CreationRow {
  id: string
  templateId: string | null
  templateName: string
  installationId: string
  fullName: string
  groupId: string | null
  description: string
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
}

const CREATION = (tx: OrgTx) => tx.fragment`
  c.id, c.template_id as "templateId", c.template_name as "templateName", c.installation_id as "installationId", c.full_name as "fullName", c.host_group_id as "groupId", c.description,
  c.created_by as "createdBy", (select u.display_name from users u where u.id = c.created_by) as "createdByName", c.created_at as "createdAt"`

/** The connection of a creation is still there; without it nobody can connect the repository, and the list leaves it out. */
const CONNECTED = (tx: OrgTx) => tx.fragment`exists (select 1 from git_installations i where i.id = c.installation_id and i.org_id = c.org_id and i.removed_at is null)`

async function openCreations(tx: OrgTx, projectId: string): Promise<CreationRow[]> {
  return tx.named('specs.repository_creations.list')<CreationRow>`
    select ${CREATION(tx)} from repository_creations c where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.state = 'opened' and ${CONNECTED(tx)}
    order by c.created_at desc, c.id desc limit ${REPOSITORY_TEMPLATE_LIMITS.openPerProject}`
}

function creationJson(row: CreationRow, c: Connections): RepositoryCreation | null {
  const installation = c.byId.get(row.installationId)
  if (!installation) return null
  const webUrl = webUrlOf(c, installation)
  const at = row.fullName.lastIndexOf('/')
  const page = createPageUrl({ provider: installation.provider, webUrl, template: row.templateName, owner: row.fullName.slice(0, at), name: row.fullName.slice(at + 1), description: row.description, groupId: row.groupId })
  return {
    id: row.id,
    templateName: row.templateName,
    provider: providerOf(installation),
    host: new URL(webUrl).host,
    fullName: row.fullName,
    url: pathUrl(webUrl, row.fullName),
    description: row.description,
    createUrl: page.url,
    filled: page.filled,
    accessUrl: installation.provider === 'github' && installation.repositorySelection === 'selected' ? uninstallUrl(webUrl, installation) : null,
    createdBy: row.createdBy ? { id: row.createdBy, name: row.createdByName } : null,
    createdAt: row.createdAt.toISOString(),
  }
}

/** The row of a repository a person goes to the host's page for, written with the person in the audit log; the open one of the same name when there is one. */
async function openCreation(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, asked: Asked, description: string, groupId: string | null): Promise<CreationRow> {
  await tx.named('specs.repository_creations.lock')`select 1 from spec_projects where id = ${projectId} and org_id = ${tx.orgId} for no key update`
  const same = async () =>
    (
      await tx.named('specs.repository_creations.same')<CreationRow>`
        select ${CREATION(tx)} from repository_creations c
        where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.installation_id = ${asked.installation.id} and lower(c.full_name) = lower(${asked.fullName}) and c.state = 'opened'`
    )[0]
  const at = new Date(ctx.now())
  const before = await same()
  if (before) {
    // asked for again, maybe from another template or with other words: the page is opened with the new ones
    await tx.named('specs.repository_creations.again')`
      update repository_creations set template_id = ${asked.template.id}, template_name = ${asked.template.fullName}, full_name = ${asked.fullName}, host_group_id = ${groupId}, description = ${description}, updated_at = ${at} where id = ${before.id}`
    return (await same())!
  }
  const [{ n }] = (await tx.named('specs.repository_creations.count')<{ n: number }>`
    select count(*)::int as n from repository_creations c where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.state = 'opened' and ${CONNECTED(tx)}`) as [{ n: number }]
  if (n >= REPOSITORY_TEMPLATE_LIMITS.openPerProject) {
    ctx.onLimit?.('repository_creations_per_project')
    throw new ApiError('limit_reached', `At most ${REPOSITORY_TEMPLATE_LIMITS.openPerProject} new repositories of a project wait to be connected.`, { details: { limit: 'repository_creations_per_project', max: REPOSITORY_TEMPLATE_LIMITS.openPerProject } })
  }
  const id = Bun.randomUUIDv7()
  await tx.named('specs.repository_creations.insert')`
    insert into repository_creations (id, org_id, project_id, template_id, template_name, installation_id, full_name, host_group_id, description, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${asked.template.id}, ${asked.template.fullName}, ${asked.installation.id}, ${asked.fullName}, ${groupId}, ${description}, ${actor.userId}, ${at}, ${at})`
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.repository.creation_started',
    objectType: 'repository_creation',
    objectId: id,
    ...eventActor(actor),
    data: { project_id: projectId, template_id: asked.template.id, provider: providerOf(asked.installation) },
    meta: actor.meta,
  })
  return (await same())!
}

/** An open creation of the project, locked; 404 for one that is connected or given up. */
async function lockOpen(tx: OrgTx, projectId: string, id: string): Promise<CreationRow> {
  const rows = await tx.named('specs.repository_creations.lock_open')<CreationRow>`
    select ${CREATION(tx)} from repository_creations c where c.id = ${id} and c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.state = 'opened' for update of c`
  if (!rows[0]) throw new ApiError('not_found', 'This repository was connected or given up meanwhile.')
  return rows[0]
}

/** Why a host cannot be asked, as the refusal of the routes that need its answer. */
function hostRefusal(problem: HostProblem): ApiError {
  if (problem === 'rate_limited' || problem === 'unavailable' || problem === 'not_configured') return new ApiError('unavailable', 'The Git host could not be asked.', { details: { reason: `host_${problem}` }, headers: { 'Retry-After': '30' } })
  return new ApiError('conflict', 'The Git connection cannot be used now.', { details: { reason: `host_${problem}` } })
}

/**
 * Connects a repository that a person made from a template (see the file comment). 409 `repository_not_there` while the
 * host shows none of that name: not made yet, or the connection may not see it.
 */
async function connectCreation(env: CreationEnv, ctx: SpecsContext, workItems: ReturnType<typeof workItemsContext>, actor: SpecsChangeActor, projectId: string, id: string, roots: { specsRoot?: string; steeringRoot?: string }): Promise<ConnectedRepositoryCreation> {
  const { deps, orgId } = env
  const row = await deps.db.withOrg(orgId, (tx) => lockOpen(tx, projectId, id), { userId: actor.userId, name: 'specs.repository_creations.read' })
  const of = await hostOf(env, row.installationId)
  if ('problem' in of) throw hostRefusal(of.problem)
  const { host } = of
  let found: Awaited<ReturnType<TemplateHost['repository']>>
  let isProtected: boolean | null = null
  try {
    found = await host.repository(row.fullName)
    if (found?.defaultBranch) isProtected = await host.branchProtected(found, found.defaultBranch).catch(() => null)
  } catch (err) {
    if (err instanceof TemplateHostError) throw hostRefusal(err.reason)
    throw err
  }
  if (!found) throw new ApiError('conflict', `The host shows no repository ${row.fullName} yet.`, { details: { reason: 'repository_not_there' } })
  const repository = found
  const fromTemplate = repository.madeFrom === null ? (repository.isTemplate === null ? null : false) : repository.madeFrom.toLowerCase() === row.templateName.toLowerCase()
  const made = await deps.db.withOrg(
    orgId,
    async (tx) => {
      // two tabs: the second finds it connected
      const open = await lockOpen(tx, projectId, id)
      const at = new Date(ctx.now())
      await upsertRepositories(tx, open.installationId, host.installation.provider, [repository.row], at)
      const [stored] = await tx.named('specs.repository_creations.stored')<{ id: string }>`
        select id from repositories where org_id = ${tx.orgId} and installation_id = ${open.installationId} and external_id = ${repository.row.externalId} and removed_at is null`
      if (!stored) throw new ApiError('conflict', 'The repository belongs to another connection.', { details: { reason: 'repository_elsewhere' } })
      const connection = await connectRepository(tx, ctx, actor, projectId, { gitRepositoryId: stored.id, ...roots })
      for (const documentId of await repositoryConnected(tx, projectId, connection.id)) await enqueueLinkCheck(deps.db, tx, documentId, deps.now(), 'revision')
      const item = await createWorkItem(tx, workItems, { userId: actor.userId, source: 'person', meta: actor.meta }, projectId, {
        title: TEMPLATE_WORK_ITEM.title,
        type: 'chore',
        description: { purpose: TEMPLATE_WORK_ITEM.purpose(open.fullName, open.templateName, fromTemplate), acceptance: [...TEMPLATE_WORK_ITEM.acceptance] },
      }).catch((err: unknown) => {
        // the project is full of items: the repository is connected all the same
        if (err instanceof ApiError && err.code === 'limit_reached') return null
        throw err
      })
      await tx.named('specs.repository_creations.connected')`
        update repository_creations set state = 'connected', connection_id = ${connection.id}, work_item_id = ${item?.id ?? null}::uuid, updated_at = ${at} where id = ${id}`
      await recordSpecsEvent(tx, ctx, {
        projectId,
        verb: 'specs.repository.created_from_template',
        objectType: 'spec_project_repository',
        objectId: connection.id,
        ...eventActor(actor),
        data: { project_id: projectId, git_repository_id: stored.id, template_id: open.templateId, provider: providerOf(host.installation), from_template: fromTemplate },
        meta: actor.meta,
      })
      return { view: (await getRepository(tx, connection.id)) as RepositoryView, connectionId: connection.id, item: item && { id: item.id, key: keyOf(item) } }
    },
    { userId: actor.userId, name: 'specs.repository_creations.connect' },
  )
  return {
    repository: repositoryJson(made.view),
    defaultBranch: repository.defaultBranch,
    protected: isProtected,
    fromTemplate,
    workItem: made.item,
    export: await exportDocuments(env, actor, projectId, id, made.connectionId),
  }
}

/**
 * The pull request with what belongs to the project as a whole: its product, steering and design documents, features and
 * skills. No spec goes with them: those there are were written for the project's other code. Or why there is none now.
 */
async function exportDocuments(env: CreationEnv, actor: SpecsChangeActor, projectId: string, creationId: string, connectionId: string): Promise<ConnectedRepositoryCreation['export']> {
  try {
    // TRC-9: nobody is asked here, so what rests on restricted sources is not sent: the answer says why, and Export asks
    await env.deps.db.withOrg(env.orgId, (tx) => askBeforeSending(tx, askEnv(env.deps), actor, 'pull_request', projectId, { specIds: [], projectDocuments: true }, undefined), { userId: actor.userId, name: 'specs.repository_creations.ask' })
    const { exportId } = await startExport(exportEnv(env.deps), { orgId: env.orgId, projectId, actor, body: { repositoryId: connectionId, specIds: [], includeProjectDocuments: true } })
    await env.deps.db.withOrg(env.orgId, (tx) => tx.named('specs.repository_creations.exported')`update repository_creations set export_id = ${exportId} where id = ${creationId}`, { name: 'specs.repository_creations.exported' })
    return { state: 'started', exportId }
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    const reason = (err.details as { reason?: unknown } | undefined)?.reason
    return { state: 'not_started', reason: typeof reason === 'string' ? reason.slice(0, 100) : err.code }
  }
}

type R = typeof SPECS_REPOSITORY_TEMPLATE_ROUTES

export function repositoryTemplateHandlers(deps: AppDeps): Handlers<R> {
  const githubWebUrl = deps.git.github.webUrl
  const envOf = (ctx: RequestContext, orgId: string): CreationEnv => ({ deps, orgId, requestId: ctx.requestId })
  const whoIs = (ctx: RequestContext) => ctx.org!.standing
  const manage = { action: 'git.installation.manage', orgFrom: 'params.orgId' } as const
  const ofProject = { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: projectResource } as const
  return {
    'specs.repositoryTemplates.list': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return listTemplates(orgScope(ctx).tx, githubWebUrl, whoIs(ctx), deps.flags.isEnabled(REPOSITORY_TEMPLATES_FLAG, { orgId: params.orgId, userId: actorOf(ctx).userId }))
      },
    },
    // the host is asked about the template once it is saved, so the row has its own transaction
    'specs.repositoryTemplates.create': {
      authz: { ...manage, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const saved = await deps.db.withOrg(params.orgId, (tx) => createTemplate(tx, specsContext(deps, ctx), actor, githubWebUrl, whoIs(ctx), body), { userId: actor.userId, name: 'specs.repository_templates.create' })
        ctx.log.info('Repository template added', { event: 'specs.repository_template.created', template_id: saved.id })
        return { ...saved, check: await checkTemplate(envOf(ctx, params.orgId), saved) }
      },
    },
    'specs.repositoryTemplates.update': {
      authz: { ...manage, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const saved = await deps.db.withOrg(params.orgId, (tx) => updateTemplate(tx, specsContext(deps, ctx), actor, githubWebUrl, whoIs(ctx), params.templateId, body), { userId: actor.userId, name: 'specs.repository_templates.update' })
        ctx.log.info('Repository template saved', { event: 'specs.repository_template.updated', template_id: saved.id })
        return { ...saved, check: await checkTemplate(envOf(ctx, params.orgId), saved) }
      },
    },
    'specs.repositoryTemplates.delete': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deleteTemplate(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), githubWebUrl, params.templateId)
        ctx.log.info('Repository template deleted', { event: 'specs.repository_template.deleted', template_id: params.templateId })
        return undefined
      },
    },
    'specs.repositoryTemplates.rule': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        return { nameRule: await saveNameRule(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), body.nameRule, body.was) }
      },
    },

    'specs.repositoryCreations.list': {
      authz: ofProject,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const c = await connectionsOf(tx, githubWebUrl)
        return { items: (await openCreations(tx, params.projectId)).map((row) => creationJson(row, c)).filter((row) => row !== null) }
      },
    },
    'specs.repositoryCreations.check': {
      authz: { ...ofProject, transaction: 'authz-only' },
      rateLimit: TEMPLATE_CHECKS_RATE,
      audit: { none: 'asks the Git host about a name and changes nothing' },
      async handle(ctx, { params, body }) {
        const asked = await deps.db.withOrg(params.orgId, (tx) => readAsked(tx, githubWebUrl, whoIs(ctx), body), { name: 'specs.repository_creations.asked' })
        return checkAsked(envOf(ctx, params.orgId), actorOf(ctx).userId, asked)
      },
    },
    'specs.repositoryCreations.create': {
      authz: { ...ofProject, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const env = envOf(ctx, params.orgId)
        const actor = actorOf(ctx)
        const { description = '', ...wanted } = body
        const asked = await deps.db.withOrg(params.orgId, (tx) => readAsked(tx, githubWebUrl, whoIs(ctx), wanted), { name: 'specs.repository_creations.asked' })
        const refusal = refusalOf(await checkAsked(env, actor.userId, asked), asked.fullName)
        if (refusal) throw refusal
        // GitLab's page takes the group by its id; without it the person chooses the group there
        const of = asked.installation.provider === 'gitlab' ? await hostOf(env, asked.installation.id) : null
        const groupId = of && 'host' in of ? await of.host.groupId(body.owner) : null
        const { row, connections } = await deps.db.withOrg(
          params.orgId,
          async (tx) => ({ row: await openCreation(tx, specsContext(deps, ctx), actor, params.projectId, asked, description, groupId), connections: await connectionsOf(tx, githubWebUrl) }),
          { userId: actor.userId, name: 'specs.repository_creations.create' },
        )
        ctx.log.info('Repository from a template started', { event: 'specs.repository.creation_started', creation_id: row.id })
        return creationJson(row, connections)!
      },
    },
    'specs.repositoryCreations.connect': {
      authz: { ...ofProject, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const made = await connectCreation(envOf(ctx, params.orgId), specsContext(deps, ctx), workItemsContext(deps, ctx), actorOf(ctx), params.projectId, params.creationId, body)
        ctx.log.info('Repository from a template connected', { event: 'specs.repository.created_from_template', repository_id: made.repository.id, export: made.export.state })
        return made
      },
    },
    'specs.repositoryCreations.cancel': {
      authz: ofProject,
      rateLimit: WRITES,
      audit: { none: 'gives up what specs.repository.creation_started recorded, and changes nothing at the Git host; a repository that is connected is recorded as specs.repository.created_from_template' },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await lockOpen(tx, params.projectId, params.creationId)
        await tx.named('specs.repository_creations.cancel')`update repository_creations set state = 'cancelled', updated_at = ${new Date(deps.now())} where id = ${params.creationId}`
        return undefined
      },
    },
  }
}
