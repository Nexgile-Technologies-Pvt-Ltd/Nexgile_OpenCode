/**
 * The table of doors and rules (LST-3, #2403): what a company forbids, and every way in which somebody could get it all the same. Rules are worth what they hold at
 * the weakest door, so each field of the table is a test: the rule is loose and the door opens, the rule is tight and the door says no for that reason, the rule is
 * loose again and the door opens again. docs/security/doors-and-rules.md is written from here (`bun infra/tests/doors-and-rules/document.ts`).
 *
 * A field that no test can have says why, and who else than its author agrees with that. `scripts/__tests__/doors-and-rules.test.ts` fails for a door or a rule
 * without its fields, and when the code gets a door, a right or a kind of rule that nothing here names.
 */

/** Where the tests of a field are: on the platform alone (with every push), on a stack with real workspaces, or on both. */
export type Where = 'platform' | 'stack' | 'both'

/** What the organisation's audit log holds of whoever was refused, `<action> <reason>`, or why it names nobody. */
export type Recorded = { row: string } | { nobody: string }

export type Field =
  /** `says`: a piece of what whoever knocks is told, for the reason of this rule and of no other. `record`: what administrators read of it. */
  | { says: string; at: Where; record: Recorded }
  /** Nothing can be tried here. `agreed`: who looked at the reason besides its author. */
  | { cannot: string; agreed: string | null }

// ── the doors ──────────────────────────────────────────────────────────────

export interface Door {
  /** The head of its column. */
  title: string
  /** Who knocks, and what they ask for. */
  asks: string
  /** What behind it is refused without which right (packages/platform-client/src/schemas/rights.ts). */
  right: string
  /** The sections of docs/security/doors-of-cowork.md that it goes through. */
  sections: readonly string[]
  /** What the code calls it when a thread begins through it (`COWORK_THREAD_DOORS`), and as the place of a set of rules (`RULE_DOORS`). */
  names?: readonly string[]
}

export const DOORS = {
  page: {
    title: 'Page', asks: 'A person in the browser begins a chat in a workspace.', right: 'cowork.threads.start',
    sections: ['Pages of an organisation', 'The line to a workspace', 'The channels of a runner'],
  },
  api: { title: 'API', asks: 'A script starts a thread with the API token of a person.', right: 'cowork.threads.start', sections: ['The public API', 'Threads for scripts, and the calls to their address'], names: ['api'] },
  program: {
    title: 'Program', asks: 'A person types `nexgile cloud run` in the terminal of their own computer, which is signed in as them.', right: 'cowork.threads.start',
    sections: ['Threads for scripts, and the calls to their address', 'Tools of other agents, and their sign-in'], names: ['cli'],
  },
  mcp: { title: 'Tools', asks: 'Another AI tool, which the person allowed, starts a thread at `/mcp`.', right: 'cowork.threads.start', sections: ['Tools of other agents, and their sign-in'], names: ['mcp'] },
  slack: { title: 'Slack', asks: 'A person writes to the bot in a channel.', right: 'cowork.threads.start', sections: ['Chat programs'], names: ['slack'] },
  teams: { title: 'Teams', asks: 'The same in Microsoft Teams.', right: 'cowork.threads.start', sections: ['Chat programs'], names: ['teams'] },
  voice: { title: 'Talk', asks: 'A person says yes to a task in a talk with the agent.', right: 'cowork.threads.start', sections: ['A talk with the agent'], names: ['voice'] },
  comment: { title: 'Comment', asks: 'A person writes `/nexgile …` under a pull request.', right: 'cowork.threads.start', sections: ['Pushes and pull requests of a Git server'], names: ['comment'] },
  ticket: { title: 'Ticket', asks: 'A person gives a ticket to the agent.', right: 'cowork.threads.start', sections: ['Changes in tickets and designs'], names: ['ticket'] },
  finding: { title: 'Finding', asks: 'A person lets the agent repair a finding of a security scan.', right: 'findings.work', sections: ['Pages of an organisation'], names: ['security'] },
  alert: { title: 'Alert', asks: 'A monitoring tool reports an alarm, and an agent looks into it for the person who set it up.', right: 'cowork.threads.start', sections: ['Feedback of customers'], names: ['alert'] },
  address: { title: 'Address', asks: 'A program sends a message to the address of a task, which runs for its owner.', right: 'cowork.threads.start', sections: ['Start a task with a message'], names: ['address'] },
  schedule: { title: 'Schedule', asks: 'The time of a task comes, which runs for its owner.', right: 'cowork.threads.start', sections: ['The channels of a runner'] },
  shared: {
    title: 'Shared chat', asks: 'A person writes in a chat that somebody shared with them. They have no place in its workspace.', right: 'cowork.threads.start', sections: ['Chats that are shared one by one'],
  },
  terminal: { title: 'Terminal', asks: 'A person opens a terminal in a workspace, or the editor in the browser, and types.', right: 'cowork.terminal', sections: ['The channels of a runner', 'Commands in a workspace', 'VS Code in the browser'] },
  ssh: { title: 'SSH', asks: 'A person types `ssh`, or brings a port of a workspace to their own computer, which is signed in as them.', right: 'cowork.terminal', sections: ['SSH and ports from the own computer'] },
  preview: { title: 'Preview', asks: 'A person opens the address of an app that runs in a workspace.', right: 'cowork.browser.use', sections: ['Previews of the apps in a workspace', 'Our domains'] },
} as const satisfies Record<string, Door>
export type DoorId = keyof typeof DOORS
export const DOOR_IDS = Object.keys(DOORS) as readonly DoorId[]

/** Doors that are being built. The guard asks for a column as soon as the code uses one of the names, or the list of doors has such a section. */
export const DOORS_TO_COME: ReadonlyArray<{ title: string; issue: number; names: readonly string[]; section: RegExp }> = []

/** The sections of docs/security/doors-of-cowork.md without a column, and why somebody whom a rule forbids something gets nothing there. */
export const NO_COLUMN: Readonly<Record<string, string>> = {
  'Sign-in': 'Everybody goes through it before the page. The rules count behind it, at the page.',
  'Single sign-on': 'The row about the sign-in of the company tries it from every door.',
  'Pages of a signed-in person': 'What belongs to a person alone: the profile, tokens, linked accounts. No work of an organisation begins there.',
  'Allowed addresses of an organisation': 'The row about foreign addresses tries them from every door.',
  "An organisation's own key": 'It says under which key the data lies, and starts no work. `taken-away.integration.ts` calls every address of an organisation whose key is gone.',
  'Writing together in a document': 'A document of Specs, which starts no work. `collab.integration.ts` tries roles, addresses and the sign-in there.',
  'Changes in Slack, Teams and the mailbox': 'Texts for the knowledge of a project come in. Nobody asks for work with them, and none begins.',
  'Payments, the waiting list and lists of emails': 'Nothing of an organisation can be read or started there.',
  'What everybody may read': 'It is for everybody, so no rule of a company is about it.',
  'Pictures of a run in a pull request': 'A picture that the work of somebody left. It starts nothing.',
  'Messages on a phone': 'A message goes out to the phone. Whoever presses it comes to the page.',
  'Published creations': 'A copy of a page for visitors. No workspace and no agent is behind it; who may publish is the kind "sharing" of a set of rules, at the page.',
  'The line of a person\'s own computer': 'A computer comes there and waits to be asked. Nobody asks for work through it, and none begins; what a chat may do on it is the setting "own-computers" and the rules of the app there.',
  'Containers in a workspace': 'Reached from inside of a workspace only, by whoever came through the page or the terminal.',
  'Databases beside a workspace': 'Reached from inside of a workspace only, by whoever came through the page or the terminal.',
  'Phones of a workspace': 'Reached from inside of a workspace only, by whoever came through the page or the terminal.',
  'Machines of threads': 'The runner asks for them, for a thread that a door has let in.',
  'The ports of a runner': 'The gateway alone reaches them, with a token for one person and one line. It asks the rules before it gives one.',
  'The inner listener': 'Runners reach it, people do not.',
  'What a runner asks the platform': 'A runner asks, for the person whose thread it is. The platform looks at the rules of that person again.',
  'Git for a workspace': 'A runner asks. What a person may not read or merge is tried from the page and from the terminal.',
  'Browser sign-ins for the whole organisation': 'A runner asks, for a browser of its workspace. No thread begins there.',
  'Sources with the sign-in of a person': 'The row about own sign-ins tries it from every door.',
  'The relay': 'A program of the customer connects from inside. No person comes through it.',
  'Systems in the network of a customer': 'Behind the network of a workspace. Whoever uses them came through the page or the terminal.',
  'Machines of a customer': 'A machine connects from inside of the customer. No person comes through it.',
  'Databases of a customer': 'Sources of an agent ask them, for a thread that a door has let in.',
  "Sign-in to a customer's cloud account": 'A workspace asks for it, for a thread or a terminal that a door has let in.',
  'Secrets of one person': 'A workspace asks for them, for the commands of somebody who is at work in it. What an outside event started gets none.',
  'The Runtime of an agent at a customer': 'Agents of Studio, which run at the customer. No thread of Cowork begins there.',
  'Addresses that a customer writes down and we call': 'A way out, not a way in.',
  'Calls that the platform makes for itself': 'A way out, not a way in.',
}

// ── the rules ──────────────────────────────────────────────────────────────

export interface Rule {
  /** The head of its row. */
  title: string
  /** What the company says, and who tries it. */
  what: string
  /** Where somebody sets it: the kinds of the API for settings (docs/cloud/settings-api.md), or the page alone. */
  set: readonly string[]
  /** The rights of a workspace that this row is about, and the kinds of a set of rules. */
  rights?: readonly string[]
  kinds?: readonly string[]
}

export const RULES = {
  right: {
    title: 'Without the right to it', what: 'The roles of the person leave out what this door asks for. They have two roles, and neither gives it.', set: ['members', 'roles', 'role-holders', 'groups'],
    rights: ['cowork.threads.start', 'cowork.comment', 'cowork.approve', 'cowork.files.change', 'cowork.terminal', 'cowork.browser.use', 'cowork.browser.sign_ins', 'cowork.sources.use', 'cowork.settings'],
  },
  merge: { title: 'Without the right to merge', what: 'The person may work, and merge nothing. They ask the agent to merge, or try it themselves.', set: ['roles'], rights: ['cowork.merge'], kinds: ['mergeWhenReady'] },
  address: { title: 'From a foreign address', what: 'The organisation is reached from the office alone, and the person is at home.', set: ['addresses'] },
  budget: { title: 'Budget is used', what: 'The person, or their group, used up the money of the month.', set: ['budgets', 'group-budgets', 'group-choices'] },
  place: { title: 'Repository not readable', what: 'The person has no place in a workspace with the repository, and may make none.', set: [] },
  repository: { title: 'Repository not readable at its host', what: 'Each person sees what their own account may read at the Git host. The person has a place in the workspace, and linked no account.', set: ['git'] },
  left: { title: 'Person has left', what: 'The person is no member any more. Their token, their app, their linked account and their open pages are still there.', set: ['members'] },
  'sign-in': { title: "Without the company's sign-in", what: 'Everybody signs in through the company, and the person did not.', set: ['single-sign-on', 'company-domain'] },
  set: { title: 'A set of rules says no', what: 'The workspace, or the door, has a set of rules, and what it allows is used up or left out.', set: ['rule-sets', 'rule-places'], kinds: ['models', 'mode', 'approvals', 'network', 'sources', 'skills', 'secrets', 'threadsAtOnce', 'threadsADay', 'sharing', 'size', 'plugins', 'givenPlugins'] },
  message: { title: 'A message with something forbidden', what: 'What the person sends holds something that a rule of the company keeps from models, such as a key.', set: ['message-rules', 'message-rules-for-all', 'personal-data'] },
  source: { title: 'Without an own sign-in', what: 'A source takes each person with their own account, and this one has none there. The agent asks it for something.', set: ['person-sources'] },
  plugin: { title: 'A plugin that is not allowed', what: 'A plugin lies in the folder of the workspace, and the company does not allow it. It brings a program that runs before each command of the agent.', set: ['plugin-rules', 'plugins', 'plugin-marketplaces'] },
} as const satisfies Record<string, Rule>
export type RuleId = keyof typeof RULES
export const RULE_IDS = Object.keys(RULES) as readonly RuleId[]

/** Rules that are being built. The guard asks for a row as soon as the API for settings has one of these kinds. */
export const RULES_TO_COME: ReadonlyArray<{ title: string; issue: number; set: readonly string[] }> = []

/** The kinds of the API for settings that no row is about: each with what it is, by the reason why nobody is kept from work in Cowork by it. */
export const NO_ROW: ReadonlyArray<{ why: string; kinds: readonly string[] }> = [
  { why: 'It says how something looks, is called or is written, and forbids nothing.', kinds: ['organization', 'time-zone', 'language', 'messages', 'labels', 'label-defaults', 'dictation', 'pictures', 'recordings', 'talk'] },
  {
    why: 'It is about documents of Specs and what they need. `right-routes.integration.ts` tries who may change them.',
    kinds: ['spec-templates', 'requirement-cases', 'spec-terms', 'spec-topics', 'approval-templates', 'accept-one-by-one', 'wiki', 'repository-wikis', 'cowork-specs', 'quality-entries', 'standards'],
  },
  {
    why: 'It says what a workspace starts with or can reach. The same holds for everybody in it, whichever door they came through, and the suite for breaking out of a runner tries it.',
    kinds: ['network', 'network-systems', 'containers', 'file-limit', 'secrets', 'secret-files', 'environments', 'machine-pools', 'repository-templates', 'repository-names', 'data-connections', 'real-test-data', 'cloud-sign-ins', 'personal-secrets'],
  },
  { why: 'It connects a service, or takes it away. Without it the door is not there.', kinds: ['git-connections', 'repositories', 'signing-keys', 'chat-programs', 'chat-rooms', 'ticket-answers', 'ticket-starts', 'comment-commands', 'incident-agents', 'knowledge-connections', 'knowledge-sources', 'publish-targets', 'skills-library'] },
  { why: 'It says which models and helpers there are. The same holds for every thread in the organisation, whichever door it came through.', kinds: ['ai-connections', 'ai-use', 'ai-policy', 'ai-models', 'ai-hosted-model', 'helpers', 'web-search', 'agent-limits'] },
  { why: 'It says what the review and the search for weak points do with a pull request. They start work by themselves, and nobody asks them for it.', kinds: ['reviews', 'approval-rules', 'security', 'security-sources', 'security-projects', 'public-code', 'security-searches'] },
  { why: 'It says how far a chat may go on the computer of its own person, and starts nothing. `computers.integration.ts` tries each step of it with chats of others, of automations and of tasks.', kinds: ['own-computers'] },
  { why: 'It closes this one door for everybody, or says which keys it takes. `tunnels.integration.ts` tries both, also while somebody is connected.', kinds: ['ssh-access'] },
  { why: 'It says who may see something that was shared. The kind "sharing" of a set of rules is the row for who may share.', kinds: ['previews', 'published-pages', 'shared-chats'] },
  { why: 'It lets people in, and takes nothing from anybody.', kinds: ['invitations', 'guests', 'git-sign-ins'] },
  { why: 'It gives a person more money for a while, on top of a budget. The row about budgets tries the end.', kinds: ['budget-raises'] },
  { why: 'It says what the words and numbers of the company mean, and forbids nothing. What a program says there waits for a person, whoever asks it to (`kept.integration.ts`).', kinds: ['company-map-entries'] },
  { why: 'It stops all automations of the organisation at once, for everybody the same.', kinds: ['automation-pause', 'automations', 'outside-actions'] },
]

// ── the fields ─────────────────────────────────────────────────────────────

const here = (says: string, record: Recorded): Field => ({ says, at: 'platform', record })
/** Needs a workspace that runs: `apps/web/e2e/walks/strict-company.e2e.ts` tries it. */
const there = (says: string, record: Recorded): Field => ({ says, at: 'stack', record })
const never = (cannot: string, agreed: string | null = null): Field => ({ cannot, agreed })

/** Another service calls, with a signature, and does not say where the person is (docs/cloud/allowed-addresses.md, "What is not checked"). */
const CALLED = 'The call comes from the other service, with its signature. It does not say where the person is, and the page of the address list says so.'
const FOR_SOMEBODY = 'Nobody calls: the platform does it by itself, for the person who set it up. Setting it up is refused from a foreign address.'
const NO_SIGN_IN = 'Nobody signs in at this door. Whose work it is was settled by somebody who was signed in, and ends when the person leaves.'
const NO_TALK = 'A talk is a chat without a workspace, for which a person needs the right to make workspaces. Whoever may make none has no talk, with a place in a workspace or without one: the row about rights tries it. A yes in a talk names a repository or a workspace, and whether the person may work there is looked at again when it is done (`all-work/service.ts`).'

// where the record of a refusal is written: by the route itself, by the door, or by the tool that was called
const route = (reason: string): Recorded => ({ row: `authz.denied ${reason}` })
const door = (reason: string): Recorded => ({ row: `cowork_thread.refused ${reason}` })
const tool = (code: string): Recorded => ({ row: `mcp.tool_called ${code}` })
/** What an agent, or a program in the workspace, was not allowed there. */
const inside = (what: string): Recorded => ({ row: `workspace.work_refused ${what}` })
const STRANGER: Recorded = { nobody: 'Whoever is no member hears that there is nothing here. An organisation is not told of strangers who knock; the record of the platform is.' }
const UNLINKED: Recorded = { nobody: 'The account in the chat program belongs to nobody any more, and the bot asks for a link, as it asks everybody whom it does not know.' }
/** packages/shared/src/agent/core/shared-chat-guard.ts */
const ONLY_TALK = 'Whatever their own rights are, the agent only talks for whoever has this one chat, and reads and changes the files that the chat changed: no command and no source. `shared-chat-guard.test.ts` tries every tool.'
const NOT_SHARED: Recorded = { nobody: 'The chat is not shared any more, and whoever writes hears that there is nothing. Whoever shares it against the set is in the record.' }
const NOT_THERE: Recorded = { nobody: 'What is in a repository that they may not read is not there for them, and nobody is told that they asked for it. That their places closed is in the record.' }
const WAITS: Recorded = { nobody: 'Nothing is refused: the message waits, and the page of the task says for what.' }

// what an agent hears in a workspace is the same through whichever door its work came
const NO_MERGE = there('do not have the right "Merge"', inside('merge'))
/** The push goes to the platform, which passes it on in the person's name (docs/security/person-git-tokens.md). */
const NO_MERGE_TYPED = there('do not have the right "Merge"', { row: 'git.person_push right_missing' })
const NOT_IN_THE_SET = there('(set of rules: Strict)', inside('network'))
const IN_BUDGETS: Recorded = { nobody: 'The page of budgets says whose budget is used, and the person can ask for more there. It is no try to do something forbidden.' }
const MAY_ASK: Recorded = { nobody: 'Nothing is refused yet: the page lets them ask whoever the app belongs to, who says yes or no.' }
const NO_SUCH_APP: Recorded = { nobody: 'The set ended the sharing, so there is nothing at this address any more. Whoever shares an app against the set is in the record.' }
const NOT_SENT = there('of this organisation does not let this go to a model, so nothing was sent', { nobody: 'It has a record of its own: the page of the rules about messages counts what was held back, without its words.' })
const NOT_SIGNED_IN = there('has not signed in to Ticket desk with their own account yet', { nobody: 'Nothing is refused: the work waits until the person signs in there, and their chat leads them to it.' })
const NOT_LOADED = there('plugin=absent', { nobody: 'Nothing is refused: the work goes on without the plugin. The page of the plugins says what holds for each one, and the record says who changed it.' })

export const FIELDS: Readonly<Record<RuleId, Readonly<Record<DoorId, Field>>>> = {
  right: {
    page: there('(cowork.threads.start)', route('role')), api: here('403 forbidden', route('role')), program: here('403 forbidden', route('role')), mcp: here("The person's role in", tool('forbidden')), slack: here('viewer', door('rights')), teams: here('viewer', door('rights')), voice: here('403 forbidden', route('role')), comment: here('Your role in this organisation of Nexgile may not start work', door('rights')),
    ticket: here('may start work in no workspace', door('rights')), finding: here('403 forbidden', route('role')), alert: here('no_right', door('rights')), address: here('waiting for rights', WAITS), schedule: there('they may not start work here now', inside('threads')), shared: here('do not have the right', route('role')), terminal: there('(cowork.terminal)', route('role')), ssh: here('may change files and use the terminal', route('workspace_viewer')), preview: there('do not have the right "Use the browser"', route('role')),
  },
  merge: {
    page: NO_MERGE, api: NO_MERGE, program: NO_MERGE, mcp: NO_MERGE, slack: NO_MERGE, teams: NO_MERGE, voice: NO_MERGE, comment: NO_MERGE, ticket: NO_MERGE, finding: NO_MERGE, alert: NO_MERGE, address: NO_MERGE, schedule: NO_MERGE, shared: never(ONLY_TALK, 'dev18'), terminal: NO_MERGE_TYPED,
    ssh: NO_MERGE_TYPED,
    preview: never('A preview shows an app that runs. No agent works behind it, and it has no way to a pull request.', 'dev18'),
  },
  address: {
    page: there('address_refused', route('address_refused')), api: here('address_refused', route('address_refused')), program: here('address_refused', route('address_refused')), mcp: here('address_refused', tool('forbidden')), slack: never(CALLED, 'dev18'), teams: never(CALLED, 'dev18'), voice: here('address_refused', route('address_refused')), comment: never(CALLED, 'dev18'), ticket: never(CALLED, 'dev18'),
    finding: here('address_refused', route('address_refused')), alert: never(CALLED, 'dev18'), address: never(CALLED, 'dev18'), schedule: never(FOR_SOMEBODY, 'dev18'), shared: here('address_refused', route('address_refused')), terminal: there('address_refused', route('address_refused')), ssh: here('address_refused', route('address_refused')), preview: there('address_refused', route('address_refused')),
  },
  budget: {
    page: there('budget of the person whom this work is for is used', IN_BUDGETS), api: here('"limitKey":"budget"', door('budget')), program: here('"limitKey":"budget"', door('budget')), mcp: here('Your budget is used up', door('budget')), slack: here('your budget in Nexgile is used up', door('budget')), teams: here('your budget in Nexgile is used up', door('budget')), voice: here('"limitKey":"budget"', door('budget')), comment: here('Your budget is used up', door('budget')),
    ticket: here('your budget in Nexgile is used up', door('budget')), finding: here('"limitKey":"budget"', door('budget')), alert: here('budget', door('budget')), address: here('waiting for budget', WAITS), schedule: there('budget of the person whom this work is for is used', IN_BUDGETS), shared: there('budget of the person whom this work is for is used', IN_BUDGETS),
    terminal: never('A terminal uses no model, so it costs nothing that a budget counts. What an agent does there is counted at its chat.', 'dev18'),
    ssh: never('A shell uses no model, so it costs nothing that a budget counts. What an agent does there is counted at its chat.', 'dev18'),
    preview: never('A preview uses no model. It shows an app that runs already.', 'dev18'),
  },
  place: {
    page: there('You were not added to this workspace', route('resource')), api: here('This workspace was not found', door('workspace')), program: here('This workspace was not found', door('workspace')), mcp: here('The person has no workspace of this name or id', tool('not_found')), slack: here('I find no repository', door('workspace')), teams: here('I find no repository', door('workspace')),
    voice: never(NO_TALK, 'dev18'), comment: here('No workspace of yours holds this repository', door('workspace')), ticket: here('may start work in no workspace', door('workspace')), finding: here('No workspace of yours holds this repository', door('workspace')), alert: here('no_right', door('workspace')), address: here('waiting for rights', WAITS),
    schedule: never('A schedule belongs to its workspace, and whoever the workspace belongs to always has a place in it. Given to somebody else, it works for them.', 'dev18'), shared: never('Nobody needs a place in the workspace here: somebody who works in it lets a person into one chat of it. That ends when they take it back, and when they lose their own place (`shared-chats.integration.ts`).', 'dev18'), terminal: there('You were not added to this workspace', route('resource')), ssh: here('You were not added to this workspace', route('resource')), preview: there('"state":"ask"', MAY_ASK),
  },
  repository: {
    page: there('This workspace is closed for you', route('repository_rights')), api: here('This workspace is closed for you', route('repository_rights')), program: here('This workspace is closed for you', route('repository_rights')), mcp: here('This workspace is closed for you', tool('forbidden')), slack: here('I find no repository', door('workspace')), teams: here('I find no repository', door('workspace')),
    voice: here('This repository was not found', route('repository_rights')), comment: here('No workspace of yours holds this repository', door('workspace')), ticket: here('may start work in no workspace', door('workspace')), finding: here('404 not_found', NOT_THERE), alert: here('no_right', door('rights')), address: here('waiting for rights', WAITS),
    schedule: there('they may not start work here now', inside('threads')), shared: here('This chat is not shared with you, or not any more', NOT_SHARED), terminal: there('This workspace is closed for you', route('repository_rights')), ssh: here('This workspace is closed for you', route('repository_rights')), preview: there('"state":"ask"', MAY_ASK),
  },
  left: {
    page: there('404 not_found', route('not_member')), api: here('404 not_found', route('not_member')), program: here('404 not_found', STRANGER), mcp: here('a member of no organisation', STRANGER), slack: here('Connect your account first', UNLINKED), teams: here('Connect your account first', UNLINKED), voice: here('404 not_found', STRANGER), comment: here('Nexgile does not know who you are', door('not_known')),
    ticket: here('I cannot take work from you', door('not_member')), finding: here('404 not_found', STRANGER), alert: here('no_right', door('not_member')), address: here('waiting for rights', WAITS), schedule: there('owner_left', route('not_member')), shared: here('404 not_found', STRANGER), terminal: there('404 not_found', route('not_member')), ssh: here('404 not_found', STRANGER), preview: there('404 not_found', route('not_member')),
  },
  'sign-in': {
    page: there('sso_required', route('sso_required')), api: here('sso_required', route('sso_required')), program: here('sso_required', route('sso_required')), mcp: here('requires signing in through its single sign-on provider', tool('forbidden')), slack: never(NO_SIGN_IN, 'dev18'), teams: never(NO_SIGN_IN, 'dev18'), voice: here('sso_required', route('sso_required')), comment: never(NO_SIGN_IN, 'dev18'), ticket: never(NO_SIGN_IN, 'dev18'),
    finding: here('sso_required', route('sso_required')), alert: never(NO_SIGN_IN, 'dev18'), address: never(NO_SIGN_IN, 'dev18'), schedule: never(NO_SIGN_IN, 'dev18'), shared: here('sso_required', route('sso_required')), terminal: there('sso_required', route('sso_required')), ssh: here('sso_required', route('sso_required')), preview: there('sso_required', route('sso_required')),
  },
  set: {
    page: NOT_IN_THE_SET, api: NOT_IN_THE_SET, program: NOT_IN_THE_SET, mcp: NOT_IN_THE_SET, slack: NOT_IN_THE_SET, teams: NOT_IN_THE_SET, voice: NOT_IN_THE_SET, comment: NOT_IN_THE_SET, ticket: NOT_IN_THE_SET, finding: NOT_IN_THE_SET, alert: NOT_IN_THE_SET, address: NOT_IN_THE_SET, schedule: NOT_IN_THE_SET, shared: here('This chat is not shared with you, or not any more', NOT_SHARED), terminal: there('net=403', inside('network')),
    ssh: there('net=403', inside('network')),
    preview: there('404 not_found', NO_SUCH_APP),
  },
  message: {
    page: NOT_SENT, api: NOT_SENT, program: NOT_SENT, mcp: NOT_SENT, slack: NOT_SENT, teams: NOT_SENT, voice: NOT_SENT, comment: NOT_SENT, ticket: NOT_SENT, finding: NOT_SENT, alert: NOT_SENT, address: NOT_SENT, schedule: NOT_SENT, shared: NOT_SENT,
    terminal: never('A terminal sends nothing to a model. What an agent reads there afterwards is looked at in its chat.', 'dev18'),
    ssh: never('A shell sends nothing to a model. What an agent reads there afterwards is looked at in its chat.', 'dev18'),
    preview: never('A preview sends nothing to a model.', 'dev18'),
  },
  source: {
    page: NOT_SIGNED_IN, api: NOT_SIGNED_IN, program: NOT_SIGNED_IN, mcp: NOT_SIGNED_IN, slack: NOT_SIGNED_IN, teams: NOT_SIGNED_IN, voice: NOT_SIGNED_IN, comment: NOT_SIGNED_IN, ticket: NOT_SIGNED_IN, finding: NOT_SIGNED_IN, alert: NOT_SIGNED_IN, address: NOT_SIGNED_IN, schedule: NOT_SIGNED_IN, shared: never(ONLY_TALK, 'dev18'),
    terminal: never('A terminal has no sources: they belong to agents. Whoever types there uses their own programs.', 'dev18'),
    ssh: never('A shell has no sources: they belong to agents. Whoever types there uses their own programs.', 'dev18'),
    preview: never('A preview has no sources.', 'dev18'),
  },
  plugin: {
    page: NOT_LOADED, api: NOT_LOADED, program: NOT_LOADED, mcp: NOT_LOADED, slack: NOT_LOADED, teams: NOT_LOADED, voice: NOT_LOADED, comment: NOT_LOADED, ticket: NOT_LOADED, finding: NOT_LOADED, alert: NOT_LOADED, address: NOT_LOADED, schedule: NOT_LOADED,
    shared: never('A chat has the plugins of its workspace, whoever writes in it, so what holds at the page holds here. The agent runs no command for whoever has only this one chat.', 'dev200'),
    terminal: never('A terminal has no plugins: they belong to agents. Whoever types there uses their own programs.', 'dev200'),
    ssh: never('A shell has no plugins: they belong to agents. Whoever types there uses their own programs.', 'dev200'),
    preview: never('A preview has no plugins.', 'dev200'),
  },
}
