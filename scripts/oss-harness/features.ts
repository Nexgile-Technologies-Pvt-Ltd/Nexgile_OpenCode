/**
 * Every feature of the product, in 14 groups: the pages of the documentation that describe it, the platform-api routes
 * and the runner channels behind it. A person who tests with an open-source repository goes through all groups
 * (docs/test-scenarios/open-source/README.md); `coverage.ts` counts what was really called.
 *
 * `scripts/__tests__/oss-harness.test.ts` keeps this complete: a new page, route or channel must be in one group.
 */

export type GroupId =
  | 'accounts' | 'connect-code' | 'workspace' | 'code-knowledge' | 'writing' | 'agent' | 'review' | 'knowledge'
  | 'delivery' | 'old-code' | 'old-system' | 'portfolio' | 'tests-and-operation' | 'desktop'

export interface FeatureGroup {
  id: GroupId
  title: string
  /** `specs/<page>`, `cloud/<page>` or `desktop/<page>`: docs/specs, docs/cloud and docs/test-scenarios. */
  pages: readonly string[]
  /** Prefixes of the route ids of `ROUTES` (packages/platform-client). The longest one that fits decides. */
  routes: readonly string[]
  /** Namespaces of the runner's channels (packages/protocol/src/cloud-availability.ts). */
  channels: readonly string[]
}

export const FEATURE_GROUPS: readonly FeatureGroup[] = [
  {
    id: 'accounts',
    title: 'Accounts, organisations, roles and sign-in',
    pages: [
      'cloud/sign-in', 'cloud/signing-in', 'cloud/single-sign-on', 'cloud/allowed-addresses', 'cloud/single-sign-on-entra-id', 'cloud/single-sign-on-google-workspace',
      'cloud/single-sign-on-okta', 'cloud/directory', 'cloud/organisations-and-roles', 'cloud/company-control', 'cloud/roles', 'cloud/groups', 'cloud/rule-sets', 'cloud/message-rules', 'cloud/plugin-rules', 'cloud/cloud-sign-in', 'cloud/customer-keys', 'cloud/personal-secrets', 'cloud/organisation-settings', 'cloud/leaving', 'cloud/settings-api', 'cloud/settings-as-code', 'cloud/api-tokens', 'cloud/oauth', 'cloud/README', 'cloud/home', 'cloud/setup',
      'cloud/notifications', 'cloud/notifications-and-tokens', 'cloud/what-ends', 'cloud/on-the-phone', 'cloud/phone-voice-languages', 'specs/roles', 'specs/guests', 'specs/deputies', 'specs/handover',
    ],
    routes: ['auth', 'me', 'orgs', 'addressList', 'roles', 'ruleSets', 'messageRules', 'orgPlugins', 'cloudSignIns', 'customerKey', 'personalSecrets', 'identity', 'settingsApi', 'invitations', 'setupHandovers', 'installation', 'sso', 'scim', 'oauth', 'guests', 'guest', 'legal', 'waitlist', 'keys', 'notifications', 'push', 'handover', 'specs.guests', 'specs.members', 'specs.deputies'],
    channels: ['auth', 'onboarding', 'credentials', 'cloud-workspace'],
  },
  {
    id: 'connect-code',
    title: 'Connecting code: Git hosts, uploads, templates, specs in a repository',
    pages: [
      'cloud/connect-a-repository', 'cloud/github-app', 'cloud/signed-commits', 'cloud/repository-rights', 'cloud/git-hosts', 'cloud/azure-devops', 'cloud/bitbucket', 'cloud/bitbucket-server', 'cloud/gitlab', 'cloud/git-server',
      'cloud/git-relay', 'cloud/code-upload', 'cloud/repository-wiki', 'cloud/knowledge', 'cloud/pull-requests', 'cloud/read-pull-requests', 'cloud/review-pull-requests', 'cloud/data-connections', 'cloud/data-apps', 'cloud/company-map-models', 'cloud/company-map-drafts', 'cloud/company-map-notes', 'cloud/data-questions', 'cloud/questions-over-several-sources', 'cloud/data-rows', 'cloud/company-map', 'cloud/company-map-begin', 'cloud/company-map-run', 'cloud/company-map-entries', 'cloud/company-map-ask', 'cloud/company-map-words', 'cloud/company-map-keys', 'cloud/company-map-same-things', 'cloud/company-map-graph', 'cloud/company-map-sources', 'cloud/company-map-changes', 'cloud/company-map-versions', 'cloud/company-map-watched-numbers', 'cloud/company-map-as-code', 'cloud/company-map-from-other-tools', 'cloud/company-map-quality', 'cloud/company-map-privacy', 'specs/repository', 'specs/repository-templates', 'cloud/company-map-wrong-answers',
    ],
    routes: [
      'git', 'repositories', 'repositoryRights', 'wiki', 'pullRequests', 'pullRequestReview', 'data', 'companyMap', 'companyMapFiles', 'companyMapGraph', 'companyMapHome', 'companyMapModels', 'companyMapNotes', 'companyMapNumbers', 'companyMapTours', 'companyMapVersions', 'companyMapWatched', 'companyMapWords', 'companySources', 'webhooks', 'relay', 'specs.repositories', 'specs.codeRepositories', 'specs.codeUploads', 'specs.repositoryTemplates',
      'specs.repositoryCreations', 'specs.repoStatus', 'specs.imports', 'specs.exports', 'specs.archives', 'specs.downloads',
    ],
    channels: ['git', 'sourceControl'],
  },
  {
    id: 'workspace',
    title: 'Cloud workspaces: chats, terminal, browser, files, AI connections',
    pages: [
      'cloud/workspaces-and-runners', 'cloud/working-in-a-workspace', 'cloud/browser-and-terminal', 'cloud/browser-sign-ins', 'cloud/databases-in-a-workspace', 'cloud/ssh', 'cloud/screen', 'cloud/phone-apps', 'cloud/previews', 'cloud/published-creations', 'cloud/web-editor', 'cloud/page-edits', 'cloud/code-completion', 'cloud/move-a-chat', 'cloud/all-work', 'cloud/what-is-new-in-cowork', 'cloud/share-a-chat', 'cloud/show-others', 'cloud/files-in-the-browser',
      'cloud/features-in-the-browser', 'cloud/inner-systems', 'cloud/scheduled-tasks', 'cloud/workstream-goals', 'cloud/workstreams-in-chat', 'cloud/tidy-memory', 'cloud/look-back', 'cloud/automations', 'cloud/start-a-task', 'cloud/agents-in-tickets', 'cloud/chat-programs', 'cloud/slack', 'cloud/teams', 'cloud/task-limits', 'cloud/threads-from-outside', 'cloud/api-threads', 'cloud/threads-from-other-tools', 'cloud/sources', 'cloud/personal-sign-ins', 'cloud/ai-connections', 'cloud/organisation-ai', 'cloud/dictation', 'cloud/talk-with-the-agent', 'cloud/secrets-and-keys', 'cloud/own-machines', 'cloud/own-machines-windows-macos', 'cloud/workspace-machines', 'cloud/environments', 'cloud/docker-in-a-workspace',
    ],
    routes: ['workspaces', 'threadMachines', 'environments', 'machines', 'tasks', 'starts', 'ticketStarts', 'chatPrograms', 'threads', 'callbackHosts', 'threadDoors', 'runner', 'network', 'previews', 'publications', 'computers', 'tunnels', 'webEditor', 'fileTransfers', 'chatMoves', 'allWork', 'coworkTours', 'talk', 'sharedChats', 'ai', 'sourceSignIns', 'personSources', 'browserSignIns', 'secrets', 'objects', 'storage', 'specs.agentModels', 'specs.modelWords'],
    channels: [
      'server', 'sessions', 'session', 'tasks', 'workspaces', 'window', 'file', 'fs', 'system', 'output', 'shell', 'LLM_Connection', 'chatgpt', 'copilot',
      'pi', 'drafts', 'input', 'sources', 'oauth', 'workspace', 'workspaceSettings', 'permissions', 'trust', 'sandbox', 'terminal', 'browser-pane',
      'browser-empty-state', 'browser-settings', 'browser-workflow', 'screen', 'phone', 'webEditor', 'chatMoves', 'publications', 'allWork', 'sharedChats', 'containers', 'debug', 'lsp', 'chatContext', 'resources', 'projects', 'threads', 'side-services',
    ],
  },
  {
    id: 'code-knowledge',
    title: 'What Nexgile knows of the code: index, graph, history, search, owners, findings',
    pages: [
      'cloud/code-index', 'cloud/code-index-on-the-platform', 'cloud/code-graph', 'cloud/code-history', 'specs/search', 'specs/code-uses', 'specs/code-owners', 'specs/unused-code',
      'specs/new-code', 'specs/api-callers', 'specs/export-api-logs', 'specs/security-findings', 'cloud/security-findings', 'cloud/other-scanners', 'cloud/are-we-affected', 'cloud/weak-code', 'cloud/code-searches', 'cloud/attack-tests', 'cloud/quality-searches', 'cloud/alerts-and-incidents', 'cloud/public-code-check', 'specs/removed-files', 'specs/second-look',
    ],
    routes: [
      'specs.search', 'specs.codeUses', 'specs.codeOwners', 'specs.codePage', 'specs.codeRules', 'specs.codeAreas', 'specs.codeImports', 'specs.unusedCode',
      'specs.newCode', 'specs.apiCallers', 'specs.findings', 'specs.securityContacts', 'specs.secondLook', 'specs.knowledgeRemovals', 'security', 'codeSearches', 'attackTests', 'codeIndex', 'incidents', 'publicCode',
    ],
    channels: ['workbench'],
  },
  {
    id: 'writing',
    title: 'Writing specs together: documents, designs, contracts, templates, versions, files',
    pages: [
      'specs/getting-started', 'specs/whats-new', 'specs/good-examples', 'specs/screen-pieces', 'specs/editing', 'specs/attachments', 'specs/comments', 'specs/suggestions', 'specs/versions', 'specs/templates',
      'specs/terms', 'specs/value-changes', 'specs/word-and-pdf', 'specs/checks', 'specs/product-documents', 'specs/design-documents', 'specs/api-contracts', 'specs/standards',
      'specs/spec-folders',
    ],
    routes: [
      'specs.projects', 'specs.specs', 'specs.connections', 'specs.designMap', 'specs.mapFeatures', 'specs.mapWords', 'specs.contents', 'specs.document', 'specs.documentFiles', 'specs.documentMarks', 'specs.activity', 'specs.workflows', 'specs.collab', 'specs.events',
      'specs.suggestions', 'specs.projectDocs', 'specs.designDocs', 'specs.designCategories', 'specs.templates', 'specs.orgTemplates', 'specs.writingStandard', 'specs.requirementCases', 'specs.orgRequirementCases', 'specs.caseStates', 'specs.depthCheck',
      'specs.contracts', 'specs.terms', 'specs.orgTerms', 'specs.comments', 'specs.flags', 'specs.offers', 'specs.reviewWalk', 'specs.commentChecks', 'specs.versions', 'specs.attachments', 'specs.wordTemplate', 'specs.returnedFiles',
      'specs.checks', 'specs.traceability', 'specs.standards', 'activity',
    ],
    channels: ['specs'],
  },
  {
    id: 'agent',
    title: 'The agent: Ask the agent, drafting, skills, automations, MCP, questions for people',
    pages: [
      'specs/ask-the-agent', 'specs/agent-jobs', 'specs/skills', 'specs/skills-library', 'specs/automations', 'specs/ai-features', 'specs/mcp',
      'specs/connect-coding-agents', 'specs/question-sets', 'specs/expert-interviews',
    ],
    routes: [
      'mcp', 'skills', 'specs.skills', 'specs.skillProposals', 'specs.agentChats', 'specs.severalAnswers', 'specs.pagesToTake', 'specs.pageTakes', 'specs.sentPages', 'specs.agentJobs', 'specs.automations', 'specs.aiTestSets', 'specs.questionSets',
      'specs.questionAnswers', 'specs.expertInterviews', 'specs.expertQuestions', 'specs.shares',
      // Studio (ADR 0033) has no group of its own: there are as many groups as people, one deep part for each
      'studio', 'studioLink',
    ],
    channels: [
      'skills', 'plugins', 'mcpConfig', 'catalog', 'marketplaces', 'automations', 'hooks', 'setupImport', 'steering', 'steeringDocs', 'customAgents', 'modes', 'memory', 'lookBack',
      'caching', 'agentIgnore', 'rtk', 'decisions', 'tools', 'coworkSpecs',
    ],
  },
  {
    id: 'review',
    title: 'Approval and rules: signatures, publishing, labels, personal data, controls, audit',
    pages: [
      'specs/approvals', 'specs/signatures', 'specs/publishing', 'specs/change-requests', 'specs/confidentiality-labels', 'specs/personal-data',
      'specs/restricted-sources', 'specs/controls', 'specs/demands', 'cloud/audit-log', 'cloud/security',
    ],
    routes: [
      'audit', 'specs.approvals', 'specs.approvalTemplates', 'specs.approvalDefault', 'specs.phases', 'specs.signing', 'specs.signatures', 'specs.publishTargets',
      'specs.publishing', 'specs.publication', 'specs.changeRequests', 'specs.knowledgeLabels', 'specs.heldTexts', 'specs.controls', 'specs.controlProofs',
      'specs.controlLists', 'specs.demandLists', 'specs.demandSections', 'specs.demands', 'specs.demandLinks', 'specs.demandRequirements', 'specs.documentDemands',
      'specs.contractScope',
    ],
    channels: [],
  },
  {
    id: 'knowledge',
    title: 'Knowledge: files, document systems, sources, feedback, designs in Figma, old specs',
    pages: [
      'specs/knowledge', 'specs/private-area', 'specs/knowledge-sources', 'specs/sources', 'specs/share-a-source', 'specs/old-specs', 'specs/missing-topics', 'specs/past-versions',
      'specs/figma-frames', 'specs/clickable-designs', 'specs/one-page-summary', 'specs/feedback', 'specs/feedback-button', 'specs/connect-confluence', 'specs/connect-figma', 'specs/connect-google-drive', 'specs/connect-google-meet', 'specs/connect-notion',
      'specs/connect-relay', 'specs/connect-sharepoint', 'specs/connect-slack', 'specs/connect-teams', 'specs/connect-teams-meetings', 'specs/connect-zoom', 'specs/meetings-arrive', 'specs/connection-tries', 'specs/connect-mcp', 'specs/other-systems',
    ],
    routes: [
      'specs.knowledge', 'specs.knowledgeConnections', 'specs.knowledgeMail', 'specs.knowledgeShared', 'specs.meetings', 'specs.arrivals', 'specs.sources', 'specs.sourceQuestions', 'specs.figma', 'specs.drawings', 'specs.summaries', 'specs.systems', 'specs.feedback',
      'specs.feedbackLinks', 'specs.feedbackSenders', 'specs.feedbackAlarms', 'specs.feedbackMail', 'specs.themes', 'specs.themeQuotes', 'specs.themeProposals', 'specs.themeCases', 'specs.themeVerdicts', 'specs.themeAnswers', 'specs.oldSpecs', 'specs.pastVersions', 'specs.topics', 'specs.ownTopics',
    ],
    channels: [],
  },
  {
    id: 'delivery',
    title: 'From spec to merged code: work items, trackers, cloud runs, pull requests, releases',
    pages: [
      'specs/work-items', 'specs/work-item-views', 'specs/jira', 'specs/azure-boards', 'specs/github-gitlab-issues', 'specs/connect-jira', 'specs/connect-azure-boards',
      'specs/connect-github-issues', 'specs/connect-gitlab-issues', 'specs/linear', 'specs/connect-linear', 'specs/outside-actions', 'specs/outside-actions-decision', 'specs/run-in-cloud',
      'specs/pull-requests', 'cloud/automatic-review', 'cloud/pull-request-commands', 'cloud/approval-rules', 'cloud/pull-request-templates', 'cloud/stacked-pull-requests', 'specs/drift-checks', 'specs/releases', 'specs/release-fixes', 'specs/urgent-fixes', 'specs/scope', 'specs/impact', 'specs/connections', 'specs/overlaps',
    ],
    routes: [
      'specs.workItems', 'specs.programWork', 'specs.workItemStatuses', 'specs.statusProposals', 'specs.views', 'specs.trackers', 'specs.trackerSync', 'specs.trackerSending', 'specs.outsideActions', 'specs.outsideActionKinds', 'specs.outsideActionAccounts', 'specs.cloudRuns', 'reviews', 'commentCommands', 'specs.drift', 'specs.differences', 'specs.alerts',
      'specs.releases', 'specs.releaseFixes', 'specs.urgentFixes', 'specs.scope', 'specs.impact', 'specs.overlaps',
    ],
    channels: ['prWatch', 'review'],
  },
  {
    id: 'old-code',
    title: 'Reading existing code: reverse engineering, features, rules and their evidence',
    pages: [
      'specs/reverse-engineering', 'specs/recovery-runs', 'specs/business-or-technical', 'specs/old-systems', 'specs/publish-old-system', 'specs/rule-verdicts', 'specs/features', 'specs/rule-evidence', 'specs/rule-checks', 'specs/feature-rechecks', 'specs/hold-behavior',
      'specs/oddities', 'specs/feature-flags', 'specs/config-tables', 'specs/measurements', 'specs/quality-targets', 'specs/open-points', 'specs/phase-4-acceptance',
    ],
    routes: [
      'specs.recovery', 'specs.codeSorts', 'specs.pastWork', 'specs.oldSystem', 'specs.ruleVerdicts', 'specs.ruleReasons', 'specs.ruleSamples', 'specs.wordChanges', 'specs.valueChanges', 'specs.oldSystemFiles', 'specs.features', 'specs.featurePairs', 'specs.room', 'specs.featureDesigns', 'specs.featureRules', 'specs.ruleChanges', 'specs.ruleChecks', 'specs.ruleIds', 'specs.ruleWhy', 'specs.rechecks', 'specs.configTables',
      'specs.measurements', 'specs.results', 'specs.quality', 'specs.openPoints',
    ],
    channels: [],
  },
  {
    id: 'old-system',
    title: 'Replacing an old system: batch jobs, lost programs, parity, data, switch-over',
    pages: [
      'specs/batch-jobs', 'specs/lost-programs', 'specs/parity', 'specs/parallel-runs', 'specs/data-migration', 'specs/transition', 'specs/switch-over',
      'specs/close-old-system', 'specs/compare-systems', 'specs/platform-upgrades', 'cloud/database-export', 'cloud/platform-exports',
    ],
    routes: [
      'specs.lostPrograms', 'specs.parity', 'specs.parityRuns', 'specs.transition', 'specs.cutover', 'specs.rehearsals', 'specs.closing', 'specs.retirement', 'specs.comparisons',
      'specs.platform',
    ],
    channels: [],
  },
  {
    id: 'portfolio',
    title: 'Several projects and products: programmes, requests, forks, variants, places, goals',
    pages: [
      'specs/programmes', 'specs/project-requests', 'specs/merge-products', 'specs/product-forks', 'specs/variants', 'specs/places', 'specs/areas',
      'specs/shared-requirements', 'specs/goals',
    ],
    routes: [
      'specs.programmes', 'specs.programmeReleases', 'specs.programmeWeeks', 'specs.projectRequests', 'specs.productMerges', 'specs.forks', 'specs.variants', 'specs.places',
      'specs.areas', 'specs.shared', 'specs.goals',
    ],
    channels: [],
  },
  {
    id: 'tests-and-operation',
    title: 'Test cases, test runs and bugs; plans, limits, operation of the cloud',
    pages: [
      'specs/tests', 'specs/test-accounts-file', 'specs/test-data', 'cloud/billing', 'cloud/usage-and-quotas', 'cloud/budgets', 'cloud/benefit', 'cloud/limits', 'cloud/feature-flags', 'cloud/switches', 'cloud/switches-to-turn-on', 'cloud/rest-api', 'cloud/supported-browsers', 'cloud/platform-api',
      'cloud/observability', 'cloud/slo', 'cloud/limits-under-load', 'cloud/capacity-and-cost', 'cloud/database', 'cloud/object-storage', 'cloud/backups', 'cloud/deploy', 'cloud/fly',
      'cloud/infrastructure', 'cloud/single-customer', 'cloud/runner-hosting', 'cloud/runner-gateway', 'cloud/runner-control-channel', 'cloud/local-stack', 'cloud/walks',
    ],
    routes: [
      'health', 'openapi', 'usage', 'budgets', 'benefit', 'plan', 'billing', 'flags', 'ops', 'specs.testRuns', 'specs.testAccounts', 'specs.testCases', 'specs.testCaseRules', 'specs.lineTests', 'specs.testData', 'specs.testExecutions',
      'specs.testBugs',
    ],
    channels: [],
  },
  {
    id: 'desktop',
    title: 'The desktop app and what it shares with the web app: editor, artifacts, pages, settings',
    pages: [
      'desktop/E0-independence', 'desktop/E1-safety', 'desktop/E2-ide-shell', 'desktop/E3-terminal', 'desktop/E4-review', 'desktop/E5-specs', 'desktop/E6-steering',
      'desktop/E7-hooks', 'desktop/E8-context-memory', 'desktop/E9-plugins-agents', 'desktop/E10-outputs-browser', 'desktop/E11-background', 'desktop/E12-enterprise',
      'desktop/E13-polish', 'desktop/E14-quality', 'desktop/E15-artifacts',
    ],
    routes: [],
    channels: [
      'artifacts', 'pages', 'designSystem', 'theme', 'toolIcons', 'logo', 'appearance', 'preferences', 'settings', 'managedSettings', 'telemetry', 'privacy', 'statuses', 'labels',
      'views', 'export',
    ],
  },
]

/** Pages for the people who run the service: nothing of them is on a screen. Only the person whose deep part the group is checks them. */
export const OPERATOR_PAGES: ReadonlySet<string> = new Set([
  'cloud/platform-api', 'cloud/observability', 'cloud/slo', 'cloud/limits-under-load', 'cloud/capacity-and-cost', 'cloud/database', 'cloud/object-storage', 'cloud/backups', 'cloud/deploy', 'cloud/fly',
  'cloud/infrastructure', 'cloud/single-customer', 'cloud/runner-hosting', 'cloud/runner-gateway', 'cloud/runner-control-channel', 'cloud/local-stack', 'cloud/walks', 'cloud/secrets-and-keys', 'specs/phase-4-acceptance',
])

/**
 * Routes that came with a plan of their own, whose issues test each of their criteria: Nexgile Studio, Runtime and ADK
 * (#1351). They are in a group, so that none is forgotten, and no open-source test (#1109) waits for them.
 */
export const ROUTES_OF_OTHER_PLANS: readonly string[] = ['studio', 'studioLink']

export const isOfOtherPlan = (routeId: string): boolean => ROUTES_OF_OTHER_PLANS.some(prefix => routeId === prefix || routeId.startsWith(`${prefix}.`))

export const groupOfPage = (page: string): FeatureGroup | undefined => FEATURE_GROUPS.find(g => g.pages.includes(page))

/** The group whose longest prefix fits the route id: `specs.knowledge` before `specs`. */
export function groupOfRoute(id: string): FeatureGroup | undefined {
  let best: { group: FeatureGroup; length: number } | undefined
  for (const group of FEATURE_GROUPS) {
    for (const prefix of group.routes) {
      if ((id === prefix || id.startsWith(`${prefix}.`)) && prefix.length > (best?.length ?? 0)) best = { group, length: prefix.length }
    }
  }
  return best?.group
}

export const groupOfChannel = (channel: string): FeatureGroup | undefined => FEATURE_GROUPS.find(g => g.channels.includes(channel.split(':')[0]!))

/** The pages one person goes through: every page of a feature, and the operator's pages of the own deep part. */
export const pagesFor = (deep: GroupId): string[] => FEATURE_GROUPS.flatMap(g => g.pages.filter(p => g.id === deep || !OPERATOR_PAGES.has(p)))

export const pageFile = (page: string): string => {
  const [area, name] = page.split('/') as [string, string]
  return `docs/${area === 'desktop' ? 'test-scenarios' : area}/${name}.md`
}
