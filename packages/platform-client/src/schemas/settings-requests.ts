/**
 * CLI-10: the requests by which a page changes or deletes a setting of each kind. The web app loads this where `cloud.settings_api` is on, and asks before
 * such a request when the setting is kept in code. A test holds it together with what the settings API itself calls (every-setting.test.ts).
 */
import { SETTINGS_ONE, type SettingsKind } from './settings-api.ts'

export const SETTING_REQUESTS = {
  organization: ['orgs.update'],
  'time-zone': ['orgs.timeZone.set'],
  language: ['orgs.language.set'],
  messages: ['orgs.push.set'],
  invitations: ['orgs.invitations.revoke'],
  members: ['orgs.members.update', 'orgs.members.remove'],
  groups: ['studio.groups.update', 'studio.groups.add', 'studio.groups.remove', 'studio.groups.delete'],
  roles: ['roles.update', 'roles.delete'],
  'role-holders': ['roles.take'],
  guests: ['guests.updateSettings'],
  'company-domain': ['orgs.domainJoin.set'],
  'single-sign-on': [],
  git: ['git.settings.update'],
  'git-connections': ['git.connections.rotate', 'git.connections.repositories.add', 'git.installations.detach'],
  'git-sign-ins': ['git.signIns.save', 'git.signIns.remove'],
  repositories: ['git.connections.repositories.remove'],
  'signing-keys': ['git.signing.update', 'git.signing.remove'],
  'comment-commands': ['commentCommands.repositories.update'],
  reviews: ['reviews.repositories.update'],
  'approval-rules': ['reviews.approvals.rules.update', 'reviews.approvals.rules.delete'],
  wiki: ['wiki.org.put'],
  'repository-wikis': ['wiki.settings.put'],
  'repository-templates': ['specs.repositoryTemplates.update', 'specs.repositoryTemplates.delete'],
  'repository-names': ['specs.repositoryTemplates.rule'],
  secrets: ['secrets.org.put', 'secrets.org.delete'],
  network: ['orgs.egress.set'],
  'network-systems': ['network.systems.setAccess'],
  containers: ['orgs.containers.set'],
  'file-limit': ['orgs.fileLimit.set'],
  previews: ['previews.saveRules'],
  'published-pages': ['publications.saveRules'],
  'own-computers': ['computers.saveRules'],
  'ssh-access': ['tunnels.saveRules'],
  'shared-chats': ['sharedChats.saveRules'],
  addresses: ['addressList.set'],
  'ai-connections': ['ai.connections.update', 'ai.connections.rotateKey', 'ai.connections.delete'],
  'ai-use': ['ai.use.put'],
  'ai-policy': ['ai.policy.put'],
  'ai-models': ['ai.modelWords.put'],
  'ai-hosted-model': ['ai.hostedModel.put'],
  dictation: ['ai.dictation.put'],
  talk: ['talk.put'],
  helpers: ['orgs.agentHelpers.set'],
  'cowork-specs': ['orgs.coworkSpecs.set'],
  'web-search': ['orgs.specsWebSearch.set'],
  pictures: ['orgs.describePictures.set'],
  'skills-library': ['skills.library.settings.update'],
  'knowledge-connections': ['specs.knowledgeConnections.update', 'specs.knowledgeConnections.setCredential', 'specs.knowledgeConnections.pause', 'specs.knowledgeConnections.resume', 'specs.knowledgeConnections.delete'],
  'knowledge-sources': ['specs.knowledge.sources.update', 'specs.knowledgeConnections.originals.set', 'specs.knowledgeConnections.readers.set', 'specs.knowledgeShared.projects.change'],
  'person-sources': ['personSources.update'],
  'outside-actions': ['specs.outsideActionKinds.set'],
  'publish-targets': ['specs.publishTargets.setCredential', 'specs.publishTargets.delete'],
  'data-connections': ['data.update', 'data.delete'],
  /** A page writes another way: what a person writes there is theirs, and the code sees it as soon as somebody approved it. */
  'company-map-entries': ['companyMapFiles.keep', 'companyMapFiles.leave'],
  'chat-programs': ['chatPrograms.update', 'chatPrograms.remove'],
  'chat-rooms': ['chatPrograms.updateRoom'],
  'ticket-answers': ['ticketStarts.updateWriting'],
  'ticket-starts': ['ticketStarts.update'],
  budgets: ['budgets.update', 'budgets.delete'],
  'group-budgets': ['budgets.groups.update', 'budgets.groups.delete'],
  'budget-raises': ['budgets.rule.set'],
  'group-choices': ['budgets.several.choose'],
  'agent-limits': ['ai.agentLimits.put'],
  'rule-sets': ['ruleSets.update', 'ruleSets.delete'],
  'rule-places': ['ruleSets.take'],
  'message-rules': ['messageRules.update', 'messageRules.delete'],
  'message-rules-for-all': ['messageRules.forAll'],
  'plugin-rules': ['orgPlugins.setRules'],
  plugins: ['orgPlugins.update', 'orgPlugins.remove'],
  'plugin-marketplaces': ['orgPlugins.updateMarketplace', 'orgPlugins.removeMarketplace'],
  'cloud-sign-ins': ['cloudSignIns.update', 'cloudSignIns.delete'],
  'personal-secrets': ['personalSecrets.setRules'],
  'personal-data': ['orgs.personalData.set'],
  'secret-files': ['orgs.refuseSecretFiles.set'],
  recordings: ['orgs.keepRecordings.set'],
  'real-test-data': ['orgs.realTestData.set'],
  'accept-one-by-one': ['orgs.acceptOneByOne.set'],
  labels: ['specs.knowledgeLabels.update', 'specs.knowledgeLabels.delete'],
  'label-defaults': ['specs.knowledgeLabels.settings'],
  'approval-templates': ['specs.approvalTemplates.update', 'specs.approvalTemplates.delete'],
  'spec-templates': ['specs.orgTemplates.put', 'specs.orgTemplates.reset'],
  'requirement-cases': ['specs.orgRequirementCases.put', 'specs.orgRequirementCases.reset'],
  'spec-terms': ['specs.orgTerms.update', 'specs.orgTerms.delete'],
  'spec-topics': ['specs.ownTopics.put', 'specs.ownTopics.delete'],
  'quality-entries': ['specs.quality.put', 'specs.quality.reset'],
  standards: ['specs.standards.settings'],
  security: ['security.settings.set'],
  'security-sources': ['security.sources.change', 'security.sources.remove'],
  'security-projects': ['security.sources.project'],
  'public-code': ['publicCode.settings'],
  'security-searches': ['codeSearches.settings'],
  environments: ['environments.update', 'environments.delete'],
  'machine-pools': ['machines.pools.update', 'machines.pools.remove'],
  'automation-pause': ['specs.automations.pauseAll', 'specs.automations.resumeAll'],
  automations: ['specs.automations.update', 'specs.automations.enable', 'specs.automations.disable', 'specs.automations.delete'],
  'incident-agents': ['incidents.agents.change', 'incidents.agents.remove'],
} as const satisfies Record<SettingsKind, readonly string[]>

const KINDS: ReadonlyMap<string, SettingsKind> = new Map((Object.keys(SETTING_REQUESTS) as SettingsKind[]).flatMap((kind) => SETTING_REQUESTS[kind].map((route) => [route, kind] as const)))
/** Which kind of setting a request changes. */
export const settingChangedBy = (route: string): SettingsKind | undefined => KINDS.get(route)

export interface SentRequest {
  params?: object | undefined
  query?: object | undefined
  body?: unknown
}
const texts = (sent: unknown): string[] => (typeof sent === 'string' ? [sent] : sent !== null && typeof sent === 'object' ? Object.values(sent).flatMap(texts) : [])

/**
 * Whether a request that changes something of its kind is about this very setting: its address names it by its id or its name, and where the address holds
 * the organisation only, the rest of the request does. What an organisation has once is meant by every one of them.
 */
export function isAboutSetting(setting: { id: string; name: string | null }, sent: SentRequest | undefined): boolean {
  if (setting.id === SETTINGS_ONE) return true
  const { orgId: _, ...address } = (sent?.params ?? {}) as Record<string, unknown>
  const said = Object.keys(address).length > 0 ? texts(address) : texts([sent?.query, sent?.body])
  // where a thing has several settings of a kind, the id has both parts of the address: `<repository>-<search>`
  return [...said, said.join('-')].some((text) => text === setting.id || text === setting.name)
}
