/**
 * CLI-10: what the value of each kind of setting looks like (docs/cloud/settings-api.md). A field is the one that the page sends, with its own limits: what
 * the page refuses, the API refuses. What holds between two fields (a list only with `some`) is said by the route of the page when it is written.
 *
 * Only the platform API and the programs for administrators load this file: it brings the forms of all settings pages along, so the web app does not.
 */
import { OrgLanguage } from './languages.ts'
import { z } from 'zod'
import { LibrarySettingsBody } from '../skills-library.ts'
import { SetAddressListBody } from './address-list.ts'
import { PutAgentLimitsBody } from './agent-limits.ts'
import { CreateAiConnectionBody, PutAiHostedModelBody, PutAiPolicyBody, PutAiUseBody, UpdateAiConnectionBody } from './ai-settings.ts'
import { BUDGET_ASK_ROUTES } from './budget-asks.ts'
import { CreateGroupBudgetBody } from './budget-groups.ts'
import { CreateBudgetBody } from './budgets.ts'
import { UpdateChatRoomBody } from './chat-programs.ts'
import { CreateCloudSignInBody } from './cloud-sign-ins.ts'
import { SetCodeFindingSettingsBody } from './code-findings.ts'
import { CODE_SEARCHES, SetCodeSearchSettingsBody } from './code-searches.ts'
import { Id, Timestamp } from './common.ts'
import { SetDomainJoinBody } from './company.ts'
import { COMPANY_MAP_KINDS } from './company-map.ts'
import { SetOrgContainersBody } from './containers.ts'
import { DataConnectionBody, DataConnectionPatch } from './data-connections.ts'
import { PutOrgDictationBody } from './dictation.ts'
import { PutOrgTalkBody } from './talk.ts'
import { CreateEnvironmentBody, UpdateEnvironmentBody } from './environments.ts'
import { ChangeFindingSourceBody, FINDING_SOURCE_KINDS, SetFindingSourceProjectBody } from './finding-sources.ts'
import { CommentCommandRepositoryBody } from './comment-commands.ts'
import { AddRepositoriesBody, RotateTokenBody } from './git-connections.ts'
import { OrgGitSettingsBody } from './git-identities.ts'
import { SaveGitSignInBody } from './git-sign-ins.ts'
import { AddSigningKeyBody, SigningAccountBody } from './git-signing.ts'
import { GIT_PROVIDERS } from './git.ts'
import { UpdateGuestSettingsBody } from './guests.ts'
import { CreateInvitationBody } from './invitations.ts'
import { AddIncidentAgentBody } from './incidents.ts'
import { KnowledgeConnectionCredentialBody, KnowledgeConnectionUpdateBody, KnowledgeOriginalsBody, KNOWLEDGE_CONNECTION_KINDS } from './knowledge-connections.ts'
import { KnowledgeLabelCreateBody, KnowledgeLabelSettingsBody, KnowledgeLabelUpdateBody } from './knowledge-labels.ts'
import { UpdateMemberBody } from './members.ts'
import { CreateMessageRuleBody, SetMessageRulesForAllBody } from './message-rules.ts'
import { SetPersonalSecretRulesBody } from './personal-secrets.ts'
import { SetPublicCodeSettingsBody } from './public-code.ts'
import { PutOrgModelWordsBody } from './model-words.ts'
import {
  AcceptOneByOneSettings,
  CoworkSpecsSettings,
  DescribePicturesSettings,
  EgressSettingsChange,
  KeepRecordingsSettings,
  OrgTimeZone,
  RealTestDataSettings,
  RefuseSecretFilesSettings,
  SpecsWebSearchSettings,
  SetOrgFileLimitBody,
  UpdateOrgBody,
} from './orgs.ts'
import { CreateMachinePoolBody } from './own-machines.ts'
import { CreateRoleBody, RoleHolderKind } from './own-roles.ts'
import { UpdatePersonSourceBody } from './person-sources.ts'
import { PersonalDataSettingsBody } from './personal-data.ts'
import { PreviewRules } from './previews.ts'
import { PublicationRules } from './publications.ts'
import { ComputerRules } from './computers.ts'
import { TunnelRules } from './tunnels.ts'
import { SharedChatMost } from './shared-chats.ts'
import { SetSystemAccessBody } from './private-network.ts'
import { PushOrgSettings } from './push.ts'
import { MarketplaceInCode, PluginInCode, PLUGINS_ALLOWED } from './org-plugins.ts'
import { OrgWikiSettingsBody, WikiSettingsBody } from './repository-wiki.ts'
import { APPROVAL_RULE_STATES, REVIEW_APPROVAL_ROUTES } from './review-approvals.ts'
import { ReviewSettings } from './reviews.ts'
import { CreateRuleSetBody, RULE_PLACES } from './rule-sets.ts'
import { PutSecretBody } from './secrets.ts'
import type { SettingsArea, SettingsKind } from './settings-api.ts'
import { AgentHelpersSettings } from './specs-agent-chat-helpers.ts'
import { CreateApprovalTemplateBody } from './specs-approval-templates.ts'
import { SPEC_PHASES } from './specs-approvals.ts'
import { CreateAutomationBody } from './specs-automations.ts'
import { OutsideActionKindsBody } from './specs-outside-actions.ts'
import { PUBLISH_TARGET_KINDS, PublishTargetCredentialBody } from './specs-publishing.ts'
import { KnowledgeSourceUpdateBody } from './specs-knowledge.ts'
import { SpecQualityEntryContent, SpecQualityEntryId } from './specs-quality.ts'
import { RepositoryNameRuleBody, SaveRepositoryTemplateBody } from './specs-repository-templates.ts'
import { PutRequirementCasesBody } from './specs-requirement-cases.ts'
import { StandardsSettingsBody } from './specs-standards.ts'
import { PutTemplateBody } from './specs-templates.ts'
import { CreateSpecTermBody } from './specs-terms.ts'
import { OwnTopicContent } from './specs-topics.ts'
import { StudioGroupNew } from './studio-access.ts'
import { UpdateTicketStartsBody, UpdateTicketWritingBody } from './ticket-starts.ts'

export interface SettingsKindInfo {
  area: SettingsArea
  /** The page that shows it: the id of a settings page in the web app, or of a page of Specs for the whole organisation; `project`: the settings of a project of Specs. */
  page: string
  /** There is one of it, with the id `org`. */
  one?: true
  /** Its ids are names that are the same in every organisation, and no UUIDs. */
  named?: true
  /** Its ids are a UUID and one of these words: `<repository>-<search>`. */
  words?: readonly string[]
  /** What can be done; read and list always. */
  may: readonly ('create' | 'change' | 'delete')[]
  /** The page asks for a fresh sign-in for a change, or for some of them: then a token needs `settings_protected:write` too. */
  isProtected?: true
  /** What names an item for a person: a field of its value, or (`about.email`) of what is said about it. A script finds the same thing elsewhere by it. */
  key?: string
  /** Fields that are set when it is made and never change. */
  fixed?: readonly string[]
  /** Fields that can be written and are never read back. */
  writeOnly?: readonly string[]
  /**
   * Where an id of another setting stands, with its kind: a field, one inside it (`policy.approvers`), or one in each entry of a list
   * (`triggers[].repositoryId`). `holderId: 'holder'`: the field `holder` says of what it is.
   */
  refs?: Readonly<Record<string, string>>
  /** Lists whose order says nothing. */
  sets?: readonly string[]
}

const change = ['change'] as const
const all = ['create', 'change', 'delete'] as const
const madeOrGone = ['create', 'delete'] as const

/** The people whom an approval policy names, for every phase and for one alone. */
const APPROVERS = Object.fromEntries(['policy', ...SPEC_PHASES.map((phase) => `policy.phases.${phase}`)].flatMap((at) => [[`${at}.approvers`, 'members'], [`${at}.steps[].approvers`, 'members']]))

/** What each kind is, in the order of `SETTINGS_KIND_NAMES` (a test compares the two). */
export const SETTINGS_KINDS = {
  organization: { area: 'general', page: 'general', one: true, may: change },
  'time-zone': { area: 'general', page: 'general', one: true, may: change },
  language: { area: 'general', page: 'languages', one: true, may: change },
  messages: { area: 'general', page: 'general', one: true, may: change },
  invitations: { area: 'people', page: 'members', may: madeOrGone, key: 'email', fixed: ['email', 'role'], writeOnly: ['sendEmail'] },
  members: { area: 'people', page: 'members', may: ['change', 'delete'], key: 'about.email' },
  groups: { area: 'people', page: 'groups', may: all, key: 'name', refs: { people: 'members' }, sets: ['people'] },
  roles: { area: 'people', page: 'roles', may: all, key: 'name', fixed: ['madeFrom'], refs: { madeFrom: 'roles' }, sets: ['rights'] },
  'role-holders': { area: 'people', page: 'roles', may: madeOrGone, fixed: ['roleId', 'holder', 'holderId'], refs: { roleId: 'roles', holderId: 'holder' } },
  guests: { area: 'people', page: 'guests', one: true, may: change, sets: ['allowedDomains'] },
  'company-domain': { area: 'people', page: 'members', one: true, may: change, isProtected: true },
  'single-sign-on': { area: 'people', page: 'sso', one: true, may: [] },
  git: { area: 'git', page: 'git', one: true, may: change },
  'git-connections': { area: 'git', page: 'git', may: all, key: 'label', fixed: ['provider', 'baseUrl', 'label', 'through'], writeOnly: ['access', 'cloneUrls'] },
  'git-sign-ins': { area: 'git', page: 'git', may: all, key: 'baseUrl', fixed: ['baseUrl'], writeOnly: ['clientSecret'] },
  repositories: { area: 'git', page: 'git', may: ['delete'], key: 'fullName' },
  'signing-keys': { area: 'git', page: 'git', may: all, key: 'about.fingerprint', fixed: ['privateKey', 'changesAt'], writeOnly: ['privateKey', 'changesAt'] },
  'comment-commands': { area: 'git', page: 'git', may: change, key: 'about.repository', refs: { actsFor: 'members' } },
  reviews: { area: 'git', page: 'automatic-review', may: change, key: 'about.repository', sets: ['branches', 'authors', 'authorsNot', 'pathsNot'] },
  'approval-rules': { area: 'git', page: 'automatic-review', may: all, isProtected: true, fixed: ['repositoryId'], refs: { repositoryId: 'repositories' }, sets: ['paths', 'authors', 'checks'] },
  wiki: { area: 'git', page: 'git', one: true, may: change },
  'repository-wikis': { area: 'git', page: 'git', may: change, key: 'about.repository' },
  'repository-templates': { area: 'git', page: 'git', may: all, key: 'fullName', refs: { installationId: 'git-connections' } },
  'repository-names': { area: 'git', page: 'git', one: true, may: change },
  secrets: { area: 'secrets', page: 'secrets', may: all, key: 'name', fixed: ['name', 'kind'], writeOnly: ['value'] },
  network: { area: 'network', page: 'network', one: true, may: change, sets: ['allowedHosts'] },
  'network-systems': { area: 'network', page: 'network', may: change, key: 'about.name', refs: { repositoryIds: 'repositories', ruleSetIds: 'rule-sets' }, sets: ['workspaceIds', 'repositoryIds', 'ruleSetIds'] },
  containers: { area: 'network', page: 'network', one: true, may: change },
  'file-limit': { area: 'network', page: 'workspaces', one: true, may: change },
  previews: { area: 'network', page: 'previews', one: true, may: change },
  'published-pages': { area: 'network', page: 'published-pages', one: true, may: change },
  'shared-chats': { area: 'network', page: 'shared-chats', one: true, may: change },
  'own-computers': { area: 'network', page: 'own-computers', one: true, may: change },
  'ssh-access': { area: 'network', page: 'ssh', one: true, may: change },
  addresses: { area: 'network', page: 'sign-in-data', one: true, may: change, isProtected: true },
  'ai-connections': { area: 'tools', page: 'ai', may: all, key: 'slug', fixed: ['slug'], writeOnly: ['apiKey'], sets: ['workspaceIds'] },
  'ai-use': { area: 'tools', page: 'ai', one: true, may: change },
  'ai-policy': { area: 'tools', page: 'ai', one: true, may: change },
  'ai-models': { area: 'tools', page: 'ai', one: true, may: change },
  'ai-hosted-model': { area: 'tools', page: 'ai', one: true, may: change },
  dictation: { area: 'tools', page: 'ai', one: true, may: change },
  talk: { area: 'tools', page: 'ai', one: true, may: change },
  helpers: { area: 'tools', page: 'ai', one: true, may: change },
  'cowork-specs': { area: 'tools', page: 'ai', one: true, may: change },
  'web-search': { area: 'tools', page: 'ai', one: true, may: change },
  pictures: { area: 'tools', page: 'ai', one: true, may: change },
  'skills-library': { area: 'tools', page: 'ai', one: true, may: change, isProtected: true },
  'knowledge-connections': { area: 'tools', page: 'connections', may: all, key: 'name', fixed: ['kind', 'tenant', 'address', 'through'], writeOnly: ['credential', 'acceptExcessRights'], sets: ['places', 'tools'] },
  'knowledge-sources': { area: 'tools', page: 'knowledge', may: change, key: 'name', refs: { people: 'members' }, sets: ['people', 'onlyProjects'] },
  'person-sources': { area: 'tools', page: 'workspaces', may: change, key: 'about.name', writeOnly: ['client'] },
  'outside-actions': { area: 'tools', page: 'connections', one: true, may: change, sets: ['kinds'] },
  'publish-targets': { area: 'tools', page: 'connections', may: all, key: 'name', fixed: ['kind', 'name', 'tenant', 'address', 'place', 'through'], writeOnly: ['credential'] },
  'data-connections': { area: 'tools', page: 'databases', may: all, key: 'name', fixed: ['system'], writeOnly: ['secret'], refs: { people: 'members', relaySystemId: 'network-systems' }, sets: ['people'] },
  'company-map-entries': { area: 'company_map', page: 'company-map', named: true, may: all, fixed: ['kind'] },
  'chat-programs': { area: 'tools', page: 'chat-programs', may: ['change', 'delete'], key: 'about.name' },
  'chat-rooms': { area: 'tools', page: 'chat-programs', may: change, key: 'about.name', refs: { repositoryId: 'repositories', people: 'members' }, sets: ['people'] },
  'ticket-answers': { area: 'tools', page: 'connections', one: true, may: change },
  'ticket-starts': { area: 'tools', page: 'connections', may: change, key: 'about.name', refs: { repositoryId: 'repositories', people: 'members' }, sets: ['roles', 'people'] },
  budgets: { area: 'budgets', page: 'usage', may: all, fixed: ['scope', 'userId', 'work'], refs: { userId: 'members' } },
  'group-budgets': { area: 'budgets', page: 'usage', may: all, fixed: ['groupId', 'share', 'work'], refs: { groupId: 'groups', ownerId: 'members' } },
  'budget-raises': { area: 'budgets', page: 'usage', one: true, may: change },
  'group-choices': { area: 'budgets', page: 'usage', may: change, key: 'about.name', refs: { groupId: 'groups' } },
  'agent-limits': { area: 'budgets', page: 'ai', one: true, may: change },
  'rule-sets': { area: 'rules', page: 'rule-sets', may: all, key: 'name', fixed: ['ready'] },
  'rule-places': { area: 'rules', page: 'rule-sets', may: madeOrGone, fixed: ['setId', 'place', 'placeId', 'workspaceId'], refs: { setId: 'rule-sets', placeId: 'place' } },
  'message-rules': { area: 'rules', page: 'message-rules', may: all, key: 'name', refs: { setId: 'rule-sets' } },
  'message-rules-for-all': { area: 'rules', page: 'message-rules', one: true, may: change, sets: ['exceptions'] },
  'plugin-rules': { area: 'rules', page: 'plugins', one: true, may: change, isProtected: true },
  plugins: { area: 'rules', page: 'plugins', may: all, key: 'name', fixed: ['name', 'address', 'ref', 'path'], isProtected: true },
  'plugin-marketplaces': { area: 'rules', page: 'plugins', may: all, key: 'address', fixed: ['address'], isProtected: true },
  'cloud-sign-ins': { area: 'secrets', page: 'cloud-sign-in', may: all, key: 'name', refs: { repositoryIds: 'repositories', ruleSetIds: 'rule-sets' }, sets: ['repositoryIds', 'ruleSetIds'] },
  'personal-secrets': { area: 'secrets', page: 'secrets', one: true, may: change, sets: ['names'] },
  'personal-data': { area: 'rules', page: 'knowledge', one: true, may: change },
  'secret-files': { area: 'rules', page: 'knowledge', one: true, may: change },
  recordings: { area: 'rules', page: 'knowledge', one: true, may: change },
  'real-test-data': { area: 'rules', page: 'general', one: true, may: change },
  'accept-one-by-one': { area: 'rules', page: 'general', one: true, may: change },
  labels: { area: 'rules', page: 'knowledge', may: all, key: 'name', fixed: ['origin'], refs: { connections: 'ai-connections' }, sets: ['connections'] },
  'label-defaults': { area: 'rules', page: 'knowledge', one: true, may: change },
  'approval-templates': { area: 'rules', page: 'project', may: all, key: 'name', refs: APPROVERS },
  'spec-templates': { area: 'rules', page: 'templates', named: true, may: change, key: 'about.type' },
  'requirement-cases': { area: 'rules', page: 'templates', one: true, may: change },
  'spec-terms': { area: 'rules', page: 'terms', may: all, key: 'term', refs: { ownerUserId: 'members' } },
  'spec-topics': { area: 'rules', page: 'topics', may: all, key: 'name', sets: ['systems'] },
  'quality-entries': { area: 'rules', page: 'quality-questions', named: true, may: all, fixed: ['productEntry'] },
  standards: { area: 'rules', page: 'knowledge', one: true, may: change, sets: ['kinds'] },
  security: { area: 'rules', page: 'security', one: true, may: change },
  'security-sources': { area: 'rules', page: 'security', may: all, fixed: ['kind', 'address', 'account'], writeOnly: ['key'] },
  'security-projects': { area: 'rules', page: 'security', may: change, key: 'about.name', refs: { repositoryId: 'repositories' } },
  'public-code': { area: 'rules', page: 'security', one: true, may: change, sets: ['allowed'] },
  'security-searches': { area: 'rules', page: 'security', words: CODE_SEARCHES, may: change, key: 'about.name' },
  environments: { area: 'workspaces', page: 'environments', may: all, fixed: ['repositoryId', 'folder'], refs: { repositoryId: 'repositories' } },
  'machine-pools': { area: 'workspaces', page: 'machines', may: all, key: 'name', refs: { repositoryIds: 'repositories', userIds: 'members' }, sets: ['repositoryIds', 'userIds'], writeOnly: ['accepted'] },
  'automation-pause': { area: 'workspaces', page: 'automations', one: true, may: change },
  automations: { area: 'workspaces', page: 'automations', may: all, key: 'name', fixed: ['projectId'], refs: { 'triggers[].repositoryId': 'repositories', 'triggers[].startedBy.people': 'members' } },
  'incident-agents': {
    area: 'workspaces',
    page: 'incidents',
    may: all,
    key: 'name',
    refs: { repositoryIds: 'repositories', roomId: 'chat-rooms' },
    sets: ['projectIds', 'tools', 'severities', 'services', 'environments', 'repositoryIds', 'sources', 'secrets'],
    writeOnly: ['address'],
  },
} as const satisfies Record<SettingsKind, SettingsKindInfo>
export const settingsKind = (kind: SettingsKind): SettingsKindInfo => SETTINGS_KINDS[kind]


/** A field that a page may leave out, which a whole value has. */
const has = <T extends z.ZodType>(field: z.ZodOptional<T>): T => field.unwrap()
const { version: _limits, ...reviews } = ReviewSettings.omit({ repositoryId: true, changedAt: true }).shape
const { version: _patch, ...findings } = SetCodeFindingSettingsBody.shape
const { version: _searches, ...searches } = SetCodeSearchSettingsBody.shape
const { version: _writes, ...answers } = UpdateTicketWritingBody.shape
const { version: _standards, ...standards } = StandardsSettingsBody.shape
const { version: _containers, ...containers } = SetOrgContainersBody.shape
const { tell: _tell, ...incidentAgent } = AddIncidentAgentBody.shape
const { version: _addresses, ...addresses } = SetAddressListBody.shape
const { expectedVersion: _policy, ...policy } = PutAiPolicyBody.shape
const { expectedVersion: _wiki, ...wiki } = WikiSettingsBody.shape
const { expectedVersion: _orgWiki, ...orgWiki } = OrgWikiSettingsBody.shape
const { expected: _guests, ...guests } = UpdateGuestSettingsBody.shape
const connection = CreateAiConnectionBody.shape
const pool = CreateMachinePoolBody.shape
const room = UpdateChatRoomBody.shape
const starts = UpdateTicketStartsBody.shape
const data = DataConnectionPatch.shape
const place = has(data.place).shape

/** People that a group can have in one value; more are added in steps. */
export const SETTINGS_GROUP_PEOPLE_MAX = 5_000

export const SETTINGS_VALUES = {
  organization: z.strictObject({ name: has(UpdateOrgBody.shape.name), slug: has(UpdateOrgBody.shape.slug) }),
  'time-zone': OrgTimeZone,
  language: OrgLanguage,
  messages: PushOrgSettings,
  invitations: z.strictObject({ email: CreateInvitationBody.shape.email, role: CreateInvitationBody.shape.role, /** False: no email goes out. */ sendEmail: CreateInvitationBody.shape.sendEmail }),
  members: z.strictObject({ role: has(UpdateMemberBody.shape.role), endsOn: has(UpdateMemberBody.shape.endsOn), studioApprover: has(UpdateMemberBody.shape.studioApprover), auditor: has(UpdateMemberBody.shape.auditor) }),
  groups: z.strictObject({ ...StudioGroupNew.shape, people: z.array(Id).max(SETTINGS_GROUP_PEOPLE_MAX).default([]) }),
  roles: CreateRoleBody,
  'role-holders': z.strictObject({ roleId: Id, holder: RoleHolderKind, holderId: Id }),
  guests: z.strictObject({ ...guests, reviewMonths: has(guests.reviewMonths), agent: has(guests.agent), agentAnswers: has(guests.agentAnswers) }),
  // everything it says is in `about`: nothing of it is set here
  'single-sign-on': z.strictObject({}),
  'company-domain': z.strictObject({ role: SetDomainJoinBody.shape.role, onlyHere: has(SetDomainJoinBody.shape.onlyHere) }),
  git: z.strictObject({ agentReadsPersonAccess: has(OrgGitSettingsBody.shape.agentReadsPersonAccess), commits: has(OrgGitSettingsBody.shape.commits), approveOwn: has(OrgGitSettingsBody.shape.approveOwn), repositories: has(OrgGitSettingsBody.shape.repositories) }),
  'git-connections': z.strictObject({
    provider: z.enum(GIT_PROVIDERS),
    baseUrl: z.string().min(1).max(2048),
    label: z.string().min(1).max(80),
    /** What the server is signed in with, as the page takes it: `{ token }`, with `username` or `expiresAt` where the server has one, or `{ signIn }` for Azure DevOps. */
    access: z.strictObject({ token: RotateTokenBody.shape.token, username: RotateTokenBody.shape.username, expiresAt: RotateTokenBody.shape.expiresAt, signIn: RotateTokenBody.shape.signIn }).optional(),
    /** A server inside a network: the relay that reaches it, which has its credential. */
    through: z.strictObject({ connectionId: Id, source: z.string().max(100) }).nullable().default(null),
    /** Only of a server that cannot be asked which repositories it has. */
    cloneUrls: AddRepositoriesBody.shape.cloneUrls.optional(),
  }),
  'git-sign-ins': z.strictObject({ baseUrl: SaveGitSignInBody.shape.baseUrl, clientId: SaveGitSignInBody.shape.clientId, clientSecret: has(SaveGitSignInBody.shape.clientSecret), tenant: has(SaveGitSignInBody.shape.tenant).nullable().default(null) }),
  repositories: z.strictObject({ fullName: z.string().max(500), host: z.string().max(253) }),
  reviews: z.strictObject(reviews),
  'approval-rules': z.strictObject({ ...REVIEW_APPROVAL_ROUTES['reviews.approvals.rules.create'].body.shape, state: z.enum(APPROVAL_RULE_STATES).default('watch') }),
  wiki: z.strictObject(orgWiki),
  'repository-wikis': z.strictObject(wiki),
  'repository-templates': SaveRepositoryTemplateBody,
  'repository-names': RepositoryNameRuleBody.omit({ was: true }),
  'signing-keys': z.strictObject({
    account: SigningAccountBody,
    /** A key of one's own. Left out: the platform makes one. */
    privateKey: AddSigningKeyBody.shape.privateKey,
    /** When it takes the place of the one that signs now. Left out: at once. */
    changesAt: AddSigningKeyBody.shape.changesAt,
  }),
  'comment-commands': z.strictObject({ isOn: z.boolean(), budgetUsd: has(CommentCommandRepositoryBody.shape.budgetUsd), actsFor: Id.nullable() }),
  secrets: z.strictObject({
    name: z.string().min(1).max(100),
    kind: PutSecretBody.shape.kind,
    value: PutSecretBody.shape.value,
    shareWithWorkspaces: has(PutSecretBody.shape.shareWithWorkspaces).default(false),
    forBuilds: has(PutSecretBody.shape.forBuilds).default(false),
    expiresAt: Timestamp.nullable().default(null),
  }),
  network: z.strictObject({ allowedHosts: EgressSettingsChange.shape.allowedHosts }),
  'network-systems': z.strictObject({ openFor: SetSystemAccessBody.shape.openFor, workspaceIds: SetSystemAccessBody.shape.workspaceIds, repositoryIds: SetSystemAccessBody.shape.repositoryIds, ruleSetIds: SetSystemAccessBody.shape.ruleSetIds }),
  containers: z.strictObject(containers),
  'file-limit': SetOrgFileLimitBody.pick({ mb: true }),
  previews: PreviewRules,
  'published-pages': PublicationRules,
  'own-computers': ComputerRules,
  'ssh-access': TunnelRules,
  'shared-chats': SharedChatMost,
  addresses: z.strictObject(addresses),
  'ai-connections': z.strictObject({
    slug: connection.slug,
    name: connection.name,
    presetId: connection.presetId,
    providerType: connection.providerType,
    baseUrl: has(UpdateAiConnectionBody.shape.baseUrl).default(null),
    models: has(connection.models).default([]),
    defaultModel: has(UpdateAiConnectionBody.shape.defaultModel).default(null),
    modelDetails: has(connection.modelDetails).default({}),
    apiKey: connection.apiKey,
    workspaceScope: connection.workspaceScope,
    workspaceIds: has(connection.workspaceIds).default([]),
  }),
  'ai-use': PutAiUseBody,
  'ai-policy': z.strictObject({ ...policy, allowBypassPermissions: has(policy.allowBypassPermissions) }),
  'ai-models': z.strictObject({ models: PutOrgModelWordsBody.shape.models }),
  'ai-hosted-model': PutAiHostedModelBody,
  dictation: z.strictObject({ place: PutOrgDictationBody.shape.place }),
  talk: z.strictObject({ place: PutOrgTalkBody.shape.place, minutesPerDay: PutOrgTalkBody.shape.minutesPerDay }),
  helpers: AgentHelpersSettings,
  'cowork-specs': CoworkSpecsSettings,
  'web-search': SpecsWebSearchSettings,
  pictures: DescribePicturesSettings,
  'skills-library': z.strictObject({ reviewRequired: has(LibrarySettingsBody.shape.reviewRequired), scanLevel: has(LibrarySettingsBody.shape.scanLevel) }),
  'knowledge-connections': z.strictObject({
    kind: z.enum(KNOWLEDGE_CONNECTION_KINDS),
    name: has(KnowledgeConnectionUpdateBody.shape.name),
    tenant: z.string().max(200).nullable().default(null),
    clientId: z.string().max(500).nullable().default(null),
    address: z.string().max(2_000).nullable().default(null),
    /** Behind a relay: which one, and the word that its file has for it. */
    through: z.strictObject({ connectionId: Id, source: z.string().max(100) }).nullable().default(null),
    credential: KnowledgeConnectionCredentialBody.shape.credential.optional(),
    credentialExpiresAt: Timestamp.nullable().default(null),
    /** The person who runs the program read which rights are too much, and wants it all the same. */
    acceptExcessRights: z.boolean().optional(),
    places: has(KnowledgeConnectionUpdateBody.shape.places).default([]),
    /** Of an MCP server: the ones that are on. */
    tools: has(KnowledgeConnectionUpdateBody.shape.tools).default([]),
    isPaused: z.boolean().default(false),
  }),
  'knowledge-sources': z.strictObject({
    name: has(KnowledgeSourceUpdateBody.shape.name),
    /** Null: a source that a script fills. */
    syncEveryMinutes: has(KnowledgeSourceUpdateBody.shape.syncEveryMinutes).nullable(),
    trust: has(KnowledgeSourceUpdateBody.shape.trust).nullable(),
    originals: KnowledgeOriginalsBody.shape.originals,
    /** Who may read its files: whoever may at the source, some people, or everybody here. Null: a source that a script fills. */
    readers: z.enum(['source', 'people', 'everyone']).nullable(),
    people: z.array(Id).max(1_000),
    /** The projects of Specs that may use it. Null: all of them. */
    onlyProjects: z.array(Id).max(1_000).nullable(),
  }),
  'person-sources': z.strictObject({ mode: z.enum(['own', 'both']), unattended: z.boolean(), client: UpdatePersonSourceBody.shape.client }),
  'outside-actions': OutsideActionKindsBody.omit({ was: true }),
  'publish-targets': z.strictObject({
    kind: z.enum(PUBLISH_TARGET_KINDS),
    name: z.string().min(1).max(200),
    tenant: z.string().max(200).nullable().default(null),
    clientId: z.string().max(500).nullable().default(null),
    address: z.string().max(2_000).nullable().default(null),
    /** The space or the folder; read back as its address there. */
    place: z.string().max(4_000).nullable().default(null),
    through: z.strictObject({ connectionId: Id, source: z.string().max(100) }).nullable().default(null),
    credential: PublishTargetCredentialBody.shape.credential.optional(),
    credentialExpiresAt: Timestamp.nullable().default(null),
  }),
  'data-connections': z.strictObject({
    name: DataConnectionBody.shape.name,
    about: DataConnectionBody.shape.about,
    system: DataConnectionBody.shape.system,
    way: place.way,
    settings: place.settings,
    secret: DataConnectionBody.shape.secret,
    relaySystemId: place.relaySystemId.default(null),
    seen: has(data.seen).optional(),
    hidden: has(data.hidden).default([]),
    trustedViews: has(data.trustedViews).default([]),
    limits: has(data.limits).optional(),
    price: has(data.price).optional(),
    audience: has(data.audience).shape.of.default('people'),
    people: has(data.audience).shape.people.default([]),
    isPaused: has(data.isPaused).default(false),
  }),
  'company-map-entries': z.strictObject({
    kind: z.enum(COMPANY_MAP_KINDS),
    /** Everything that stands in the file of the entry, as the map gives it out (`company-map-files.ts`), with its `id`. */
    content: z.record(z.string().max(100), z.unknown()),
  }),
  'chat-programs': z.strictObject({ isPaused: z.boolean() }),
  'chat-rooms': z.strictObject({ repositoryId: has(room.repositoryId), who: has(room.who), people: has(room.people), shows: z.strictObject({ reports: z.boolean(), code: z.boolean(), cost: z.boolean(), data: z.boolean().optional() }) }),
  'ticket-answers': z.strictObject({ status: has(answers.status), questions: has(answers.questions), report: has(answers.report) }),
  'ticket-starts': z.strictObject({ assigned: has(starts.assigned), mentioned: has(starts.mentioned), roles: has(starts.startedBy).shape.roles, people: has(starts.startedBy).shape.people, repositoryId: has(starts.repositoryId) }),
  budgets: z.strictObject({ ...CreateBudgetBody.shape, userId: Id.nullable().default(null) }),
  'group-budgets': CreateGroupBudgetBody,
  'group-choices': z.strictObject({ /** Null: it follows from the budgets. */ groupId: Id.nullable() }),
  'budget-raises': z.strictObject({ on: z.boolean(), amountUsd: has(BUDGET_ASK_ROUTES['budgets.rule.set'].body.shape.amountUsd) }),
  'agent-limits': z.strictObject({ ...PutAgentLimitsBody.shape.own.shape, requestUsd: has(PutAgentLimitsBody.shape.own.shape.requestUsd) }),
  'rule-sets': CreateRuleSetBody,
  'message-rules': z.strictObject(CreateMessageRuleBody.shape),
  'message-rules-for-all': SetMessageRulesForAllBody.omit({ expectedVersion: true }),
  'plugin-rules': z.strictObject({ allowed: z.enum(PLUGINS_ALLOWED) }),
  plugins: PluginInCode,
  'plugin-marketplaces': MarketplaceInCode,
  'cloud-sign-ins': z.strictObject(CreateCloudSignInBody.shape),
  'personal-secrets': SetPersonalSecretRulesBody.omit({ expectedVersion: true }),
  'rule-places': z.strictObject({ setId: Id, place: z.enum(RULE_PLACES), /** The id of the place; of a door, its name. */ placeId: z.string().min(1).max(100), workspaceId: Id.nullable().default(null) }),
  'personal-data': PersonalDataSettingsBody.shape.policy,
  'secret-files': RefuseSecretFilesSettings,
  recordings: KeepRecordingsSettings,
  'real-test-data': RealTestDataSettings,
  'accept-one-by-one': AcceptOneByOneSettings,
  labels: z.strictObject({
    name: KnowledgeLabelCreateBody.shape.name,
    origin: z.enum(['own', 'microsoft', 'confluence']),
    rule: has(KnowledgeLabelUpdateBody.shape.rule),
    connections: has(KnowledgeLabelCreateBody.shape.connections).default([]),
    asks: has(KnowledgeLabelCreateBody.shape.asks).default(false),
  }),
  'label-defaults': z.strictObject({ defaultRule: has(KnowledgeLabelSettingsBody.shape.defaultRule), everyConfluenceLabel: has(KnowledgeLabelSettingsBody.shape.everyConfluenceLabel) }),
  'approval-templates': CreateApprovalTemplateBody,
  'spec-templates': z.strictObject({ /** Null: the one that comes with the platform. */ markdown: PutTemplateBody.shape.markdown.nullable() }),
  'requirement-cases': z.strictObject({ /** Null: the ones that come with the platform. */ cases: PutRequirementCasesBody.shape.cases.nullable() }),
  'spec-terms': CreateSpecTermBody.extend({ language: has(CreateSpecTermBody.shape.language).default('en') }),
  'spec-topics': OwnTopicContent,
  'quality-entries': z.strictObject({
    /** An entry that comes with the platform, whose words these take the place of. Null: one of the organisation's own. */
    productEntry: SpecQualityEntryId.nullable().default(null),
    isHidden: z.boolean().default(false),
    /** Null: the words that come with the platform. */
    entry: SpecQualityEntryContent.nullable(),
  }),
  standards: z.strictObject(standards),
  'public-code': SetPublicCodeSettingsBody.omit({ version: true }),
  security: z.strictObject({ ...findings, repairsAtOnce: has(findings.repairsAtOnce) }),
  'security-sources': z.strictObject({
    kind: z.enum(FINDING_SOURCE_KINDS),
    address: z.string().max(500).nullable().default(null),
    account: z.string().max(200).nullable().default(null),
    result: has(ChangeFindingSourceBody.shape.result).nullable().default(null),
    key: ChangeFindingSourceBody.shape.key,
    takesNew: z.boolean().default(true),
    writesBack: z.boolean().default(false),
    isPaused: z.boolean().default(false),
  }),
  'security-projects': z.strictObject({ isOn: SetFindingSourceProjectBody.shape.isOn, repositoryId: has(SetFindingSourceProjectBody.shape.repositoryId) }),
  'security-searches': z.strictObject(searches),
  environments: z.strictObject({
    name: has(UpdateEnvironmentBody.shape.name).default(null),
    repositoryId: Id.nullable().default(null),
    folder: has(CreateEnvironmentBody.shape.folder).default(''),
    description: has(CreateEnvironmentBody.shape.description).nullable().default(null),
    resourceClass: CreateEnvironmentBody.shape.resourceClass,
    timeZone: CreateEnvironmentBody.shape.timeZone,
  }),
  'machine-pools': z.strictObject({ name: pool.name, usedBy: pool.usedBy, repositoryIds: pool.repositoryIds, userIds: pool.userIds, onlyHere: pool.onlyHere, whenFull: pool.whenFull, /** Workspaces that this concerns may be concerned. */ accepted: z.boolean().optional() }),
  automations: z.strictObject({ projectId: Id, name: CreateAutomationBody.shape.name, isOn: z.boolean().default(true), triggers: has(CreateAutomationBody.shape.triggers), action: CreateAutomationBody.shape.action, restrictions: CreateAutomationBody.shape.restrictions }),
  'incident-agents': z.strictObject({
    ...incidentAgent,
    /** Left out when it is made: a new one with these repositories is made for it, and read back. */
    workspaceId: Id.optional(),
    isOn: z.boolean().default(true),
    /** Where it reports: the webhook of `address`, which can be written and never read, or the channel `roomId`. */
    tell: z.enum(['nobody', 'webhook', 'channel']).default('nobody'),
    address: z.string().max(2_000).optional(),
    roomId: Id.nullable().default(null),
  }),
  'automation-pause': z.strictObject({ isPaused: z.boolean() }),
} as const satisfies Record<SettingsKind, z.ZodObject>

export type SettingsValue<K extends SettingsKind = SettingsKind> = z.output<(typeof SETTINGS_VALUES)[K]>
