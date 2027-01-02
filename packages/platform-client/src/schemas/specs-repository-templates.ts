/**
 * SCP-9: a new repository from one of the organisation's templates. A person creates it on the Git host's own page; the
 * API lists the templates, checks a name before the person leaves, gives the page's address with what was typed filled
 * in, and connects the repository once it is there. Nexgile never creates a repository: neither the GitHub App nor a
 * GitLab token of a connection has that right, and none is asked for (docs/specs/repository-templates.md).
 *
 * GET    /api/v1/orgs/:orgId/repository-templates                                              specs.repositoryTemplates.list    repo.list (every member)
 * POST   /api/v1/orgs/:orgId/repository-templates                                              specs.repositoryTemplates.create  git.installation.manage (201)
 * PUT    /api/v1/orgs/:orgId/repository-templates/:templateId                                  specs.repositoryTemplates.update  git.installation.manage
 * DELETE /api/v1/orgs/:orgId/repository-templates/:templateId                                  specs.repositoryTemplates.delete  git.installation.manage (204)
 * PUT    /api/v1/orgs/:orgId/repository-name-rule                                              specs.repositoryTemplates.rule    git.installation.manage
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/repository-creations                     specs.repositoryCreations.list    specs.repositories.manage
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/repository-creations                     specs.repositoryCreations.create  specs.repositories.manage (201)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/repository-creations/check               specs.repositoryCreations.check   specs.repositories.manage
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/repository-creations/:creationId/connect specs.repositoryCreations.connect specs.repositories.manage
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/repository-creations/:creationId         specs.repositoryCreations.cancel  specs.repositories.manage (204)
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { isRepositoryName, REPOSITORY_NAME_LIMITS, repositoryNameRuleFault } from '../repository-name-rule.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { rootsApart, SpecProjectRepository, SpecRepositoryRoot } from './specs.ts'

/** The limits of the templates and of the repositories started from them. */
export const REPOSITORY_TEMPLATE_LIMITS = {
  /** Templates of one organisation. */
  perOrg: 50,
  purposeChars: 500,
  /** A repository's path on its host (`owner/name`, or a GitLab project's with its groups). */
  fullNameChars: 512,
  ownerChars: 400,
  /** Repositories of one project a person opened the host's page for and nobody connected or gave up yet. */
  openPerProject: 20,
} as const

/** Who may start a repository from a template: whoever manages a project's repositories, or of them the organisation's owners and admins only. */
export const REPOSITORY_TEMPLATE_USERS = ['project_admins', 'org_admins'] as const
export type RepositoryTemplateUsers = (typeof REPOSITORY_TEMPLATE_USERS)[number]

const TEMPLATE_HOSTS = ['github', 'gitlab'] as const

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const oneLine = (min: number, max: number) =>
  z.string().trim().min(min).max(max).regex(NO_CONTROLS, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

/** A path of names with `/` between them, as both hosts write one. */
const SEGMENT = /^[A-Za-z0-9_.-]+$/
const isPath = (value: string, min: number) => {
  const parts = value.split('/')
  return parts.length >= min && parts.every((p) => SEGMENT.test(p) && p !== '.' && p !== '..')
}
export const RepositoryFullName = z.string().trim().min(3).max(REPOSITORY_TEMPLATE_LIMITS.fullNameChars).refine((v) => isPath(v, 2), { message: 'must be owner/name' })
const RepositoryOwner = z.string().trim().min(1).max(REPOSITORY_TEMPLATE_LIMITS.ownerChars).refine((v) => isPath(v, 1), { message: 'must be an account or group of the host' })
const NewRepositoryName = z
  .string()
  .trim()
  .min(1)
  .max(REPOSITORY_NAME_LIMITS.nameChars)
  .refine(isRepositoryName, { message: 'must be a repository name: letters, digits, ".", "_" and "-"' })
const RepositoryNameRule = z.string().trim().min(1).max(REPOSITORY_NAME_LIMITS.ruleChars).refine((rule) => repositoryNameRuleFault(rule) === null, { message: 'is not a rule for names' })

export const RepositoryTemplate = z.strictObject({
  id: Id,
  /** The Git connection its host is asked through. */
  installationId: Id,
  provider: z.enum(TEMPLATE_HOSTS),
  host: z.string().max(261),
  fullName: z.string().max(REPOSITORY_TEMPLATE_LIMITS.fullNameChars),
  url: z.url().max(2_600),
  purpose: z.string().max(REPOSITORY_TEMPLATE_LIMITS.purposeChars),
  usableBy: z.enum(REPOSITORY_TEMPLATE_USERS),
  /** Whether the person who asks may start from it, as far as `usableBy` says. */
  mayUse: z.boolean(),
  revision: z.number().int().min(1),
  updatedAt: Timestamp,
})
export type RepositoryTemplate = z.infer<typeof RepositoryTemplate>

/** An account or group new repositories can go to: one a Git connection of the organisation reaches. */
export const RepositoryOwnerChoice = z.strictObject({ installationId: Id, provider: z.enum(TEMPLATE_HOSTS), host: z.string().max(261), owner: z.string().max(REPOSITORY_TEMPLATE_LIMITS.ownerChars) })
export type RepositoryOwnerChoice = z.infer<typeof RepositoryOwnerChoice>

export const RepositoryTemplateList = z.strictObject({
  /** False while the switch `specs.repository_templates` is off: nobody starts a repository from one or changes the list. */
  enabled: z.boolean(),
  items: z.array(RepositoryTemplate).max(REPOSITORY_TEMPLATE_LIMITS.perOrg),
  /** How new names look, or null for any (`repository-name-rule.ts`). */
  nameRule: z.string().max(REPOSITORY_NAME_LIMITS.ruleChars).nullable(),
  owners: z.array(RepositoryOwnerChoice).max(500),
  /** Whether the person may change the list and the rule. */
  mayManage: z.boolean(),
})
export type RepositoryTemplateList = z.infer<typeof RepositoryTemplateList>

/**
 * What the host said about a template: GitHub marks a repository as a template, and its page takes no other;
 * `not_seen` is a repository the connection cannot see (it may still be there), `not_asked` a host that did not answer.
 */
export const TEMPLATE_CHECKS = ['template', 'not_a_template', 'not_seen', 'not_asked'] as const
export type TemplateCheck = (typeof TEMPLATE_CHECKS)[number]
/** What the host said about a name: `taken`, `not_seen` (free, or a repository the connection cannot see) or `not_asked`. */
export const NAME_CHECKS = ['taken', 'not_seen', 'not_asked'] as const
export type NameCheck = (typeof NAME_CHECKS)[number]
/** Whether the person's own account can open the template: `may`, `may_not`, or not known. */
export const PERSON_CHECKS = ['may', 'may_not', 'unknown'] as const
/** Why a host was not asked or did not answer. */
export const HOST_PROBLEMS = ['rate_limited', 'unavailable', 'credential_invalid', 'suspended', 'connection_removed', 'not_configured'] as const
export type HostProblem = (typeof HOST_PROBLEMS)[number]

export const SaveRepositoryTemplateBody = z.strictObject({
  installationId: Id,
  fullName: RepositoryFullName,
  purpose: oneLine(1, REPOSITORY_TEMPLATE_LIMITS.purposeChars),
  usableBy: z.enum(REPOSITORY_TEMPLATE_USERS),
})
export type SaveRepositoryTemplateBody = z.infer<typeof SaveRepositoryTemplateBody>
export const UpdateRepositoryTemplateBody = SaveRepositoryTemplateBody.extend({ revision: z.number().int().min(1) })
export const SavedRepositoryTemplate = RepositoryTemplate.extend({ check: z.enum(TEMPLATE_CHECKS) })
export type SavedRepositoryTemplate = z.infer<typeof SavedRepositoryTemplate>

export const RepositoryNameRuleBody = z.strictObject({
  nameRule: RepositoryNameRule.nullable(),
  /** What the person saw: when somebody else wrote something else since, nothing changes, 409 `conflict` with the reason `changed_meanwhile` and what stands there `now`. */
  was: z.strictObject({ nameRule: z.string().max(1000).nullable() }).optional(),
})
export const RepositoryNameRuleAnswer = z.strictObject({ nameRule: z.string().max(REPOSITORY_NAME_LIMITS.ruleChars).nullable() })

const newRepository = { templateId: Id, installationId: Id, owner: RepositoryOwner, name: NewRepositoryName }
export const CheckRepositoryCreationBody = z.strictObject(newRepository)
export type CheckRepositoryCreationBody = z.infer<typeof CheckRepositoryCreationBody>
export const RepositoryCreationCheck = z.strictObject({
  /** Whether the name follows the organisation's rule. */
  fitsRule: z.boolean(),
  name: z.enum(NAME_CHECKS),
  template: z.enum(TEMPLATE_CHECKS),
  person: z.enum(PERSON_CHECKS),
  problem: z.enum(HOST_PROBLEMS).nullable(),
})
export type RepositoryCreationCheck = z.infer<typeof RepositoryCreationCheck>

export const CreateRepositoryCreationBody = z.strictObject({ ...newRepository, description: oneLine(0, REPOSITORY_NAME_LIMITS.descriptionChars).optional() })
export type CreateRepositoryCreationBody = z.infer<typeof CreateRepositoryCreationBody>

export const RepositoryCreation = z.strictObject({
  id: Id,
  templateName: z.string().max(REPOSITORY_TEMPLATE_LIMITS.fullNameChars),
  provider: z.enum(TEMPLATE_HOSTS),
  host: z.string().max(261),
  fullName: z.string().max(REPOSITORY_TEMPLATE_LIMITS.fullNameChars),
  /** Where it will be on the host. */
  url: z.url().max(2_600),
  description: z.string().max(REPOSITORY_NAME_LIMITS.descriptionChars),
  /** The host's page to create it on, with what the host takes filled in (`filled`). */
  createUrl: z.url().max(4_000),
  /** Whether the page has the template, owner, name and description filled in (GitHub), or the person types them there (GitLab). */
  filled: z.boolean(),
  /** GitHub, an installation of chosen repositories only: where its account's owner lets Nexgile see the new one. */
  accessUrl: z.url().max(2_600).nullable(),
  createdBy: z.strictObject({ id: Id, name: z.string().max(512).nullable() }).nullable(),
  createdAt: Timestamp,
})
export type RepositoryCreation = z.infer<typeof RepositoryCreation>
export const RepositoryCreationList = z.strictObject({ items: z.array(RepositoryCreation).max(REPOSITORY_TEMPLATE_LIMITS.openPerProject) })

export const ConnectRepositoryCreationBody = z.strictObject({ specsRoot: SpecRepositoryRoot.optional(), steeringRoot: SpecRepositoryRoot.optional() }).superRefine(rootsApart)
/** What became of the pull request with the product and steering documents. */
export const RepositoryCreationExport = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('started'), exportId: Id }),
  /** `reason` is the export route's (`nothing_to_export`, `base_branch_not_found`, …). */
  z.strictObject({ state: z.literal('not_started'), reason: z.string().max(100) }),
])
export const ConnectedRepositoryCreation = z.strictObject({
  repository: SpecProjectRepository,
  /** Null: the repository is empty, or the host did not say. */
  defaultBranch: z.string().max(255).nullable(),
  /** Whether the host protects the default branch; null: not known. */
  protected: z.boolean().nullable(),
  /** Whether the host says that it was made from the template; null: the host does not say. */
  fromTemplate: z.boolean().nullable(),
  /** The first work item, "Fill in what the template leaves open"; null: it could not be added. */
  workItem: z.strictObject({ id: Id, key: z.string().max(32) }).nullable(),
  export: RepositoryCreationExport,
})
export type ConnectedRepositoryCreation = z.infer<typeof ConnectedRepositoryCreation>

const OrgParams = z.strictObject({ orgId: Id })
const TemplateParams = OrgParams.extend({ templateId: Id })
const ProjectParams = OrgParams.extend({ projectId: Id })
const CreationParams = ProjectParams.extend({ creationId: Id })
const TEMPLATES = '/api/v1/orgs/:orgId/repository-templates'
const CREATIONS = '/api/v1/orgs/:orgId/spec-projects/:projectId/repository-creations'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_REPOSITORY_TEMPLATE_ROUTES = {
  'specs.repositoryTemplates.list': defineRoute({ id: 'specs.repositoryTemplates.list', method: 'GET', path: TEMPLATES, params: OrgParams, response: RepositoryTemplateList, ...session }),
  'specs.repositoryTemplates.create': defineRoute({ id: 'specs.repositoryTemplates.create', method: 'POST', path: TEMPLATES, params: OrgParams, body: SaveRepositoryTemplateBody, response: SavedRepositoryTemplate, status: 201, idempotency: 'supported', ...session }),
  'specs.repositoryTemplates.update': defineRoute({ id: 'specs.repositoryTemplates.update', method: 'PUT', path: `${TEMPLATES}/:templateId`, params: TemplateParams, body: UpdateRepositoryTemplateBody, response: SavedRepositoryTemplate, ...session, idempotency: 'supported' }),
  'specs.repositoryTemplates.delete': defineRoute({ id: 'specs.repositoryTemplates.delete', method: 'DELETE', path: `${TEMPLATES}/:templateId`, params: TemplateParams, response: z.undefined(), status: 204, ...session }),
  'specs.repositoryTemplates.rule': defineRoute({ id: 'specs.repositoryTemplates.rule', method: 'PUT', path: '/api/v1/orgs/:orgId/repository-name-rule', params: OrgParams, body: RepositoryNameRuleBody, response: RepositoryNameRuleAnswer, ...session }),
  'specs.repositoryCreations.list': defineRoute({ id: 'specs.repositoryCreations.list', method: 'GET', path: CREATIONS, params: ProjectParams, response: RepositoryCreationList, ...session }),
  'specs.repositoryCreations.create': defineRoute({ id: 'specs.repositoryCreations.create', method: 'POST', path: CREATIONS, params: ProjectParams, body: CreateRepositoryCreationBody, response: RepositoryCreation, status: 201, idempotency: 'supported', ...session }),
  'specs.repositoryCreations.check': defineRoute({ id: 'specs.repositoryCreations.check', method: 'POST', path: `${CREATIONS}/check`, params: ProjectParams, body: CheckRepositoryCreationBody, response: RepositoryCreationCheck, ...session }),
  'specs.repositoryCreations.connect': defineRoute({ id: 'specs.repositoryCreations.connect', method: 'POST', path: `${CREATIONS}/:creationId/connect`, params: CreationParams, body: ConnectRepositoryCreationBody, response: ConnectedRepositoryCreation, ...session }),
  'specs.repositoryCreations.cancel': defineRoute({ id: 'specs.repositoryCreations.cancel', method: 'DELETE', path: `${CREATIONS}/:creationId`, params: CreationParams, response: z.undefined(), status: 204, ...session }),
} as const
