/**
 * What each kind of setting is, in words, and what only a person can set, with the reason (CLI-10): for the answer of `GET …/config`, the guide
 * (docs/cloud/settings-api.md) and the page of the tokens. `__tests__/every-setting.test.ts` fails when a route that changes something of an organisation is
 * neither a kind, nor in `NOT` here, nor work.
 */
import type { RouteId, SettingsKind } from '@nexgile/platform-client'

/** `why`: what of it cannot be done through the API, and the reason. */
export const KIND_WORDS: Readonly<Record<SettingsKind, { title: string; why?: string }>> = {
  organization: { title: 'The name and the address of the organisation' },
  'time-zone': { title: 'The time zone in which a day starts, also for budgets' },
  language: { title: 'The language that the app starts in for people who chose none' },
  messages: { title: 'Which messages go to the devices of people' },
  invitations: { title: 'Who is invited, and with which role', why: 'an invitation does not change: delete it and make another one' },
  members: { title: 'The role of each member, the end of their time, and who approves in Studio or reads the audit log', why: 'nobody becomes a member without wanting to: invite them' },
  groups: { title: 'Groups of people', why: 'a group that comes from the directory of the company is changed there' },
  roles: { title: 'Roles that the organisation puts together itself' },
  'role-holders': { title: 'Who has such a role: a person, a group, a group of the directory or a service token', why: 'who has it does not change: take it away and give it to somebody else' },
  guests: { title: 'Whether people from outside may be let in, from where, for how long, and what they may do' },
  'company-domain': { title: 'With which role people of the company’s own domain come in' },
  'single-sign-on': { title: 'The domains of the organisation and the identity provider at which people sign in', why: 'it can only be read: it could lock everybody out, so an owner sets it on the page' },
  git: { title: 'With whose name agents commit, and what they may read with the access of a person' },
  'git-connections': { title: 'Git servers that are connected with an access token or through a relay', why: 'GitHub is connected by a person who installs the app there' },
  'git-sign-ins': { title: 'The apps with which people sign in to a Git server of their own' },
  repositories: { title: 'The repositories that the connected Git servers show', why: 'they are what the Git server shows: change it there. Only one of a server that cannot be asked can be taken away here' },
  reviews: { title: 'Automatic review of the pull requests of a repository', why: 'every repository has these settings from the start' },
  'approval-rules': { title: 'When an agent may approve a pull request' },
  wiki: { title: 'What all wikis of repositories together may cost' },
  'repository-wikis': { title: 'The wiki of a repository: whether it is kept, how often, and for whom it is written', why: 'every repository has these settings from the start' },
  'repository-templates': { title: 'Repositories from which new ones are made' },
  'repository-names': { title: 'How new repositories are called' },
  'signing-keys': { title: 'The key that signs commits of agents, and the one that takes its place', why: 'a person enters its public half at the Git server and tries it from the page' },
  'comment-commands': { title: 'Whether a comment on a pull request gives work to an agent, in which repository, and for whom it works', why: 'every connected repository has these settings from the start' },
  secrets: { title: 'Variables and secrets of all workspaces. Values can be written and never read' },
  network: { title: 'The hosts that workspaces may reach' },
  'network-systems': { title: 'For whom a system behind a relay is open', why: 'the systems are written in the file of the relay' },
  containers: { title: 'Whether agents may use containers in a workspace, and how large these may be' },
  'file-limit': { title: 'The largest file that a person may put into a workspace, in MB' },
  previews: { title: 'How far people may share an app that runs in a workspace' },
  'published-pages': { title: 'How far people may publish what was made in a workspace, for how long, and whether a published page may ask a model' },
  'shared-chats': { title: 'How far people may share a single chat with others of the organisation: to read, to write in, or not at all' },
  'own-computers': { title: 'How far people may let their own chats in the cloud use folders of their computers: to read, to write in, to run commands, or not at all' },
  'ssh-access': { title: 'Whether people may reach their workspaces from their own computer with SSH, and with which keys' },
  addresses: { title: 'The network addresses from which the organisation can be reached' },
  'ai-connections': { title: 'Providers of AI models with their keys. A key can be written and never read' },
  'ai-use': { title: 'Whether the organisation uses AI at all' },
  'ai-policy': { title: 'Which models are allowed, which one is the default, and how agents may work' },
  'ai-models': { title: 'Which model is used for “fast”, “standard” and “thorough”' },
  'ai-hosted-model': { title: 'Whether the model that comes with the platform is offered' },
  dictation: { title: 'Where spoken words become text' },
  talk: { title: 'Who speaks in a talk with the agent, and for how long' },
  helpers: { title: 'Whether agents may have helpers, and how many' },
  'cowork-specs': { title: 'Whether agents in a workspace see the specifications' },
  'web-search': { title: 'Whether agents search the web while they write specifications' },
  pictures: { title: 'Whether pictures in documents are described for the search' },
  'skills-library': { title: 'Whether a skill is looked at by a person before others can use it' },
  'knowledge-connections': { title: 'Document systems and trackers that are read. A key can be written and never read' },
  'knowledge-sources': { title: 'Libraries whose files are read: how often, who may see them, and how much they are trusted', why: 'a library is added on the page, which counts first what would be copied; and a person says when files go for good, or with their library' },
  'person-sources': { title: 'Whether agents use a system with the account of each person', why: 'such a system stands here as soon as a workspace has it' },
  'outside-actions': { title: 'What an automation may do outside of the organisation' },
  'publish-targets': { title: 'Places outside where specifications are published', why: 'only its credential changes: for another place delete it and make another one' },
  'data-connections': { title: 'Databases that can be asked, and for whom they are open' },
  'company-map-entries': { title: 'The entries of the company map, as they stand in its files. What a token writes waits until a person approves it', why: 'only people approve an entry, and only a person takes out what counts' },
  'chat-programs': { title: 'Chat programs that are connected', why: 'a chat program asks the person who connects it, in the browser' },
  'chat-rooms': { title: 'What a channel of a chat program is for, and who may start a thread there', why: 'a channel stands here as soon as somebody writes to the agent there' },
  'ticket-answers': { title: 'What is written back to a ticket' },
  'ticket-starts': { title: 'Whether a ticket starts a thread, for whom and in which repository', why: 'every connected tracker of a project has these settings from the start' },
  budgets: { title: 'Budgets of the organisation and of single people' },
  'group-budgets': { title: 'Budgets of groups' },
  'group-choices': { title: 'In which of their groups the use of a person counts', why: 'it is there for people who are in several groups with a budget for each person' },
  'budget-raises': { title: 'What people may add to their budget by themselves' },
  'agent-limits': { title: 'How long and how much an agent may work by itself' },
  'rule-sets': { title: 'Sets of rules that differ from those of the organisation' },
  'message-rules': { title: 'What is looked for in messages, files and results before they go to a model', why: 'the secret of a service of your own is shown once, to the person who makes a new one on the page' },
  'message-rules-for-all': { title: 'What holds for all rules for messages: whom to ask, and what everybody may read' },
  'plugin-rules': { title: 'Which plugins may be used: all, only those of the list, or none' },
  plugins: { title: 'The plugins of the list: which ones everybody has, which ones are recommended, allowed or forbidden', why: 'one out of a file is added on the page, and there a person takes over a newer version, who saw what it does' },
  'plugin-marketplaces': { title: 'Marketplaces of plugins, allowed or forbidden as a whole' },
  'cloud-sign-ins': { title: 'For the work of which repositories, or under which sets of rules, commands sign in to a cloud account without a saved key', why: 'the page also shows what to enter in the cloud, and tries it' },
  'personal-secrets': { title: 'Whether people may have secrets of their own, for which names, and whose value counts when both have the name' },
  'rule-places': { title: 'Where such a set holds: a repository, a group, a workspace and others', why: 'a place does not change: take the set away there and give it to another place' },
  'personal-data': { title: 'What happens to personal data in files that are read' },
  'secret-files': { title: 'Whether a file that holds a secret is refused' },
  recordings: { title: 'Whether recordings are kept after they became text' },
  'real-test-data': { title: 'Whether tests may use real data' },
  'accept-one-by-one': { title: 'Whether suggestions are accepted one by one only' },
  labels: { title: 'Labels of files, and what agents may do with them' },
  'label-defaults': { title: 'What holds for a file without a label' },
  'approval-templates': { title: 'Ready rules for who approves a specification' },
  'spec-templates': { title: 'The texts from which specifications and other documents begin', why: 'every kind of document has one from the start' },
  'requirement-cases': { title: 'Which cases every requirement is asked about' },
  'spec-terms': { title: 'The words of the organisation: what they mean, and which ones not to use' },
  'spec-topics': { title: 'What else every project is asked about' },
  'quality-entries': { title: 'Which quality targets are offered, and in which words' },
  standards: { title: 'Whether specifications are compared with the standards of the organisation' },
  'public-code': { title: 'What happens when new code is like public code, by the kind of its licence, and whose code may be used' },
  security: { title: 'How findings in the code are repaired by agents' },
  'security-sources': { title: 'Scanners whose findings are read. A key can be written and never read' },
  'security-projects': { title: 'Which projects of a scanner are read, and which repository each one is', why: 'the projects are what the scanner shows' },
  'security-searches': { title: 'How often a repository is searched for weaknesses, slow places, code that nobody uses, missing tests and barriers', why: 'every repository has these settings from the start' },
  environments: { title: 'What is made ready for the workspaces of a repository' },
  'machine-pools': { title: 'Who may use which of the organisation’s own machines' },
  'automation-pause': { title: 'Whether all automations are paused' },
  automations: { title: 'Automations of projects' },
  'incident-agents': { title: 'Which agent looks into an incident, in which repositories, and where it reports' },
}

export interface NotByCode {
  name: string
  /** The settings page where a person does it. */
  page: string | null
  why: string
  /** The kind in which a token can read it nevertheless. */
  readAs?: SettingsKind
  routes: readonly RouteId[]
  /** Every route whose id begins like this. */
  starts?: readonly string[]
}

/** What a person does on the page. Each one has a reason that holds for good: “not yet” is none. */
export const NOT: readonly NotByCode[] = [
  {
    name: 'Single sign-on, the domains of the organisation and the link to its directory',
    page: 'sso',
    why: 'it could lock everybody out: an owner who has just signed in does it and tries it before it holds',
    readAs: 'single-sign-on',
    routes: ['sso.domains.create', 'sso.domains.verify', 'sso.domains.delete', 'sso.providers.create', 'sso.providers.update', 'sso.providers.delete', 'sso.providers.test', 'sso.providers.activate', 'sso.providers.disable', 'sso.settings.update', 'sso.directory.token', 'sso.directory.forget'],
  },
  { name: 'Closing, restoring and handing over the organisation', page: 'general', why: 'an owner who has just signed in does it, and types the name of the organisation: it cannot be taken back by a program', routes: ['orgs.delete', 'orgs.restore', 'orgs.transfer'] },
  { name: 'The organisation’s own key for its data', page: 'sign-in-data', why: 'with the key its data is lost: an owner who has just signed in puts the data under it and takes it away again, and tries it first', routes: ['customerKey.set', 'customerKey.remove', 'customerKey.check', 'customerKey.use', 'customerKey.return'] },
  { name: 'Making an owner', page: 'members', why: 'only an owner does it, on the page. A token can give every other role that its person may give', routes: [] },
  { name: 'API tokens', page: 'api-tokens', why: 'a token that makes tokens would give itself more time and more rights: a person who has just signed in makes them', routes: ['orgs.apiTokens.create', 'orgs.apiTokens.revoke', 'orgs.apiTokens.workspaces.set', 'me.apiTokens.create', 'me.apiTokens.revoke'] },
  { name: 'Hosts that are called when a thread from outside ends', page: 'api-tokens', why: 'its key is shown once, to the person who gives it to the other side', routes: ['callbackHosts.add', 'callbackHosts.renew', 'callbackHosts.remove'] },
  { name: 'Closing and opening a way in for threads: the API, other AI tools, the terminal program', page: 'api-tokens', why: 'a token would open its own way in again: a person who is signed in decides it', routes: ['threadDoors.set'] },
  { name: 'Opening and closing the lock of the approvals by agents', page: 'automatic-review', why: 'it is the emergency stop: whoever opens it again has looked at what happened', routes: ['reviews.approvals.lock'] },
  { name: 'The licence of the Android tools, for phones in workspaces', page: 'workspaces', why: 'a licence is accepted by a person who has read it', routes: ['orgs.phones.setLicence'] },
  { name: 'The webhook of a Git server', page: 'git', why: 'its key is shown once, to the person who enters it at the Git server', routes: ['git.connections.webhook'] },
  { name: 'A new secret for a service of your own that checks messages', page: 'message-rules', why: 'it is shown once, to the person who enters it at the service', routes: ['messageRules.newSecret'] },
  { name: 'An outside service that is asked whether new code is like public code', page: 'security', why: 'fingerprints of the code go there: a person who has just signed in reads what goes there and agrees to it', routes: ['publicCode.service', 'publicCode.removeService'] },
  { name: 'What an attack test may reach: its addresses, their proof, the repository behind them and the agreement', page: 'security', why: 'an agent attacks what stands there: an Owner who has just signed in agrees to it, for addresses that are proven to be theirs', routes: ['attackTests.targets.add', 'attackTests.targets.remove', 'attackTests.targets.verify', 'attackTests.targets.place', 'attackTests.agreement.accept'] },
  { name: 'Taking a library away, and the rule that deletes files which are gone at their source', page: 'knowledge', why: 'files go for good with it: an Owner or Admin decides it on the page', routes: ['specs.knowledge.sources.delete'] },
  { name: 'Installing the app on GitHub', page: 'git', why: 'GitHub asks the person who installs it, in the browser', routes: ['git.install'] },
  { name: 'A sign-in of the browser at a test environment for every workspace', page: 'browser-sign-ins', why: 'somebody signs in there in a browser first, and an administrator who is signed in says for how long it holds for all', routes: ['browserSignIns.share', 'browserSignIns.renew', 'browserSignIns.end'] },
  { name: 'Connecting a chat program, and whose account is whose there', page: 'chat-programs', why: 'the chat program asks the person who connects it, in the browser', routes: ['chatPrograms.prepare', 'chatPrograms.connect', 'chatPrograms.claimLink', 'chatPrograms.lookAtLink', 'chatPrograms.unlink'] },
  { name: 'What may leave an installation of your own, and the question whether there is a newer version', page: 'sign-in-data', why: 'each switch lets something out of the company, or stops something that people wait for: an Owner or Admin who has just signed in decides it. Whoever runs the installation closes a line for good with PLATFORM_OUTGOING_OFF', routes: ['installation.switch', 'installation.look'] },
  { name: 'Plan and payment', page: 'billing', why: 'it is a purchase: a person makes it at the payment provider, and says where the invoices go', routes: ['billing.checkout', 'billing.portal', 'billing.email.update'] },
  { name: 'Opening a new part of Studio, and who is in charge of Studio', page: 'new-parts', why: 'whoever opens a part says why, and that stands beside it', routes: ['studio.parts.turn', 'studio.parts.ask', 'studio.access.updateSettings', 'studio.access.letIn', 'orgs.people.setShown'] },
  {
    name: 'What Studio keeps for itself: its units, Runtimes, content rules, ways from development to live, signatures and the hosted Runtime',
    page: null,
    why: 'the people in charge of Studio set it there, and for much of it a second person signs. A program works in Studio with the scopes studio:read and studio:write',
    routes: [],
    starts: ['studio.units.', 'studio.runtimes.', 'studio.hosted.', 'studio.trial.', 'studio.contentRules.', 'studio.rulePapers.', 'studio.ways.', 'studio.signing.', 'studio.giving.', 'studio.given.', 'studio.builders.', 'studio.findings.', 'studio.registry.', 'studio.skills.', 'studio.readySkills.', 'studio.judges.', 'studio.decisionTables.', 'studio.store.', 'studio.texts.'],
  },
  { name: 'How the emails of Studio look', page: 'mail-designs', why: 'a second person signs a design before it is used', routes: ['studio.mailDesigns.create', 'studio.mailDesigns.delete', 'studio.mailDesigns.save', 'studio.mailDesigns.discard', 'studio.mailDesigns.goBack', 'studio.mailDesigns.test', 'studio.mailDesigns.use', 'studio.mailDesigns.sign', 'studio.mailDesigns.withdraw', 'studio.mailDesigns.allowFront', 'studio.mailDesigns.removeFront'] },
  {
    name: 'What the words and columns of a connected library mean',
    page: 'connections',
    why: 'they are known only once its files were read, and a person who knows the library says what they mean',
    routes: ['specs.knowledgeConnections.states.set', 'specs.knowledgeConnections.validity.set', 'specs.knowledgeConnections.owner.set', 'specs.knowledgeConnections.lookAfter', 'specs.knowledgeConnections.pairingCode'],
  },
  { name: 'The Word template and the standards of the organisation', page: 'knowledge', why: 'they are files, which a person uploads and reads through', routes: ['specs.wordTemplate.put', 'specs.wordTemplate.delete', 'specs.standards.add', 'specs.standards.update', 'specs.standards.remove', 'specs.standards.updateRule'] },
  {
    name: 'Adding a folder or a space of a connected system to the library',
    page: 'connections',
    why: 'what would be copied is counted first, and a person who saw the numbers starts it',
    routes: ['specs.knowledgeConnections.createSource', 'specs.knowledgeConnections.recount', 'specs.knowledgeConnections.discard', 'specs.knowledgeConnections.start'],
  },
  { name: 'Lists of demands and regulations that all projects are compared with', page: 'controls', why: 'they are read out of files, and a person goes through what was found in them', routes: ['specs.controlLists.create', 'specs.controlLists.delete'] },
  {
    name: 'What the page Benefit takes for the hours of one pull request, and whether it lists single people',
    page: 'benefit',
    why: 'every member is told which person switched on the list of single people, and the hours are an estimate that a person answers for',
    routes: ['benefit.settings.set'],
  },
  { name: 'Handing a step of the setup to a colleague', page: 'setup', why: 'it is a message from one person to another', routes: ['orgs.setup.handovers.create', 'orgs.setup.handovers.extend', 'orgs.setup.handovers.revoke'] },
  {
    name: 'A plugin out of a file, a newer version of a plugin, and looking for one at once',
    page: 'plugins',
    why: 'a plugin runs programs in everybody’s work: a person reads what a newer version does before anybody uses it. New versions are looked for every day',
    routes: ['orgPlugins.fromFile', 'orgPlugins.takeOver', 'orgPlugins.look', 'orgPlugins.lookMarketplace'],
  },
  {
    name: 'The sources of the company map: which databases are one and the same, who is responsible for each, and who sees it',
    page: null,
    why: 'that two databases are the same is a judgement: a person looks at both and answers for it',
    routes: [],
    starts: ['companySources.'],
  },
  {
    name: 'How many people have to approve an action of the company map that cannot be taken back, and whether other AI tools may read the map',
    page: null,
    why: 'whoever approves in the map answers for what these people approve and for what leaves it, and both are changed where they read what it is about',
    routes: ['companyMap.settings'],
  },
  {
    name: 'Whether the pairs of a match of the company map are kept',
    page: null,
    why: 'whoever switches it on lends their own rights to both sources to each night, and answers for what is kept of them',
    routes: ['companyMap.match.keep'],
  },
  {
    name: 'The repository that is the home of the company map',
    page: null,
    why: 'whoever reads that repository reads the whole map, so somebody who may ask every source looks at who that is',
    routes: ['companyMapHome.choose', 'companyMapHome.look', 'companyMapHome.leave'],
  },
  {
    name: 'What people say about doubtful pairs of a match',
    page: null,
    why: 'somebody has looked at both records and answers for what they say: a program that could write it would teach the match its own mistakes',
    routes: ['companyMap.match.look', 'companyMap.match.answer', 'companyMap.match.back'],
  },
  {
    name: 'Whether a term of the organisation says what the company map says',
    page: null,
    why: 'somebody has read both meanings and answers for which one counts',
    routes: ['specs.orgTerms.onMap'],
  },
  {
    name: 'Who sees which rows of a database that can be asked',
    page: 'databases',
    why: 'one wrong word opens the rows of others, so a person looks first at what somebody else would get',
    routes: ['data.putPerson', 'data.tryRows'],
  },
  { name: 'The account that a person has in such a database', page: 'databases', why: 'its password or sign-in is theirs, and only they enter it', routes: ['data.putMyAccount', 'data.beginMyAccount', 'data.deleteMyAccount'] },
  { name: 'Exporting all data of the organisation', page: 'data', why: 'there is nothing to set, and an owner or admin who has just signed in asks for it', routes: ['orgs.exports.create'] },
]

/**
 * What a token does through other routes, each with a scope of its own: nothing is set there. The audit log is taken out with `audit:read`, a machine is
 * connected with `machines:write`.
 */
export const ELSEWHERE: readonly { name: string; scope: string; routes: readonly RouteId[] }[] = [
  { name: 'Taking the audit log out', scope: 'audit:read', routes: ['audit.export'] },
  { name: 'The organisation’s own machines', scope: 'machines:write', routes: ['machines.keys.create', 'machines.keys.withdraw', 'machines.update', 'machines.remove', 'machines.people.add', 'machines.people.remove', 'machines.empty'] },
  { name: 'For which repositories the platform keeps an index of the code', scope: 'code_index:write', routes: ['codeIndex.update', 'codeIndex.build', 'codeIndex.remove'] },
  { name: 'Changing many people at once', scope: 'members:write', routes: ['orgs.people.change'] },
  { name: 'A library that a script fills, and its files', scope: 'knowledge:write', routes: ['specs.knowledge.org.sources.create', 'specs.knowledge.sources.seen', 'specs.knowledge.sources.sync', 'specs.knowledge.sources.retry', 'specs.knowledge.sources.deleteFile'] },
]

const SPACE = 'your personal space'
/** How these sentences read in a personal space, which is no organisation and has nobody else in it (ADR 0014). The page shows them (`scripts/i18n/built-in-words.ts`). */
const IN_PERSONAL_SPACE: Readonly<Record<string, string>> = {
  'How far people may share a single chat with others of the organisation: to read, to write in, or not at all': 'How far a single chat may be shared with others: to read, to write in, or not at all',
  'Roles that the organisation puts together itself': 'Roles that you put together yourself',
  'Budgets of the organisation and of single people': 'The budget of your personal space',
  'The organisation’s own key for its data': 'A key of your own for the data of your personal space',
  'an owner who has just signed in does it, and types the name of the organisation: it cannot be taken back by a program': 'whoever has just signed in does it, and types its name: it cannot be taken back by a program',
  'files go for good with it: an Owner or Admin decides it on the page': 'files go for good with it: a person decides it on the page',
  'each switch lets something out of the company, or stops something that people wait for: an Owner or Admin who has just signed in decides it. Whoever runs the installation closes a line for good with PLATFORM_OUTGOING_OFF':
    'each switch lets something out of the company, or stops something that people wait for: a person who has just signed in decides it. Whoever runs the installation closes a line for good with PLATFORM_OUTGOING_OFF',
  'every member is told which person switched on the list of single people, and the hours are an estimate that a person answers for': 'the hours are an estimate that a person answers for',
  'Handing a step of the setup to a colleague': 'Handing a step of the setup to somebody else',
  'there is nothing to set, and an owner or admin who has just signed in asks for it': 'there is nothing to set, and a person who has just signed in asks for it',
}

/** Every title and reason as the pages show it, each with what it says in a personal space where that is something else. */
export const SHOWN_WORDS: ReadonlyArray<{ text: string; personal?: string }> = [...new Set([
  ...Object.values(KIND_WORDS).flatMap(({ title, why }) => (why ? [title, why] : [title])),
  ...NOT.flatMap(({ name, why }) => [name, why]),
])].map((text) => {
  const personal = IN_PERSONAL_SPACE[text] ?? text.replace(/\bthe organisation\b/gi, SPACE)
  return personal === text ? { text } : { text, personal }
})
