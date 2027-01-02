/**
 * The feature flag registry (OPS-16 step 1): every flag and kill switch is declared once, here.
 *
 * - `killSwitch: true`: meant to stay, defaults on, turned off in an emergency (docs/runbooks/kill-switches.md has a
 *   section for each). `killSwitch: false`: a rollout flag that is removed later, so it needs `expires` (at most 180
 *   days after `created`) and an `owner` who removes it.
 * - `gates`: what the server itself refuses while the flag is off for the caller: route ids of `ROUTES` (403
 *   `feature_disabled` from the binder, http/bind-routes.ts) and RPC channels the gateway answers with
 *   `FEATURE_DISABLED` instead of forwarding (modules/gateway/relay.ts). Work that starts inside a runner reads
 *   the flags through PLT-15's heartbeat `disabledFeatures` (RUN-08); some flags are checked in code where their
 *   feature runs (the first sign-in, `requestRunning`), named in `enforcedIn`.
 *
 * `__tests__/registry.test.ts` checks every rule above, that each gate names a route of `ROUTES` or a channel of
 * `RPC_CHANNELS`, and that the keys are platform-client's `FLAG_KEYS`. A feature issue adds its flag here, to
 * `FLAG_KEYS`, and its section to the kill-switch runbook, in its own change (docs/cloud/feature-flags.md).
 */
import { SPECS_MAP_WORD_ROUTES, ATTACK_TEST_ROUTES, AUDIT_OVERVIEW_ROUTES, COMPANY_MAP_CHANGE_ROUTES, COMPANY_MAP_FILE_ROUTES, COMPANY_MAP_HOME_ROUTES, COMPANY_MAP_PAPER_CHANGE_ROUTES, COMPANY_MAP_GRAPH_ROUTES, COMPANY_MAP_NUMBER_ROUTES, COMPANY_MAP_WATCHED_ROUTES, COMPANY_MAP_ROUTES, COMPANY_MAP_TOUR_ROUTES, COMPANY_MAP_VALUE_ROUTES, COMPANY_MAP_VERSION_ROUTES, COMPANY_MAP_WORD_ROUTES, COMPANY_MODEL_ROUTES, DATA_ACROSS_ROUTES, COMPANY_NOTE_ROUTES, MAP_ASK_ROUTES, MAP_DRAFT_ROUTES, MAP_LEADS_ROUTES, MAP_MATCH_ROUTES, MAP_QUALITY_ROUTES, MAP_WRONG_ROUTES, BENEFIT_ROUTES, BUDGET_ASK_ROUTES, BUDGET_GROUP_ROUTES, BUDGET_ROUTES, CODE_SEARCH_ROUTES, HOSTED_CODE_ROUTES, INCIDENT_ROUTES, CONTAINERS_ROUTES, DICTATION_ROUTES, TALK_ROUTES, ENVIRONMENT_PROPOSAL_ROUTES, ENVIRONMENT_ROUTES, ENVIRONMENT_WORKSPACE_ROUTES, FLAG_KEY_PATTERN, FLAG_KEYS, type FlagKey, ORG_PEOPLE_ROUTES, MESSAGE_RULE_ROUTES, ORG_PLUGIN_ROUTES, OWN_ROLE_ROUTES, OWN_USE_ROUTES, PERSONAL_SECRET_ROUTES, PHONES_ROUTES, PUBLIC_CODE_ROUTES, ROUTES, type RouteTable, CLOUD_SIGN_IN_ROUTES,
  RULE_SET_ROUTES, STUDIO_ALL_FINDINGS_ROUTES, STUDIO_ALL_RUNTIMES_ROUTES, STUDIO_BRANCH_ROUTES, STUDIO_BUILDERS_ROUTES, STUDIO_CLASS_ROUTES, STUDIO_COMPANY_MAP_ROUTES, STUDIO_CONTENT_RULES_ROUTES, STUDIO_DECISION_TABLE_ROUTES, STUDIO_FINDING_ROUTES, STUDIO_GAPS_GROUPS, STUDIO_GIVEN_ROUTES, STUDIO_HOSTED_ROUTES, STUDIO_HOSTED_WATCH_ROUTES, STUDIO_IMPROVE_ROUTES, STUDIO_MAIL_DESIGN_ROUTES, STUDIO_MODEL_CHOICE_ROUTES, STUDIO_NOTE_ROUTES, STUDIO_PACKAGES_ROUTES, STUDIO_PIPELINE_ROUTES, STUDIO_PROMOTION_ROUTES, STUDIO_PROTECT_ROUTES, STUDIO_READY_SKILL_ROUTES, STUDIO_REGISTRY_ROUTES, STUDIO_ROUND_ROUTES, STUDIO_RULE_MEASURE_ROUTES, STUDIO_RULE_PAPERS_ROUTES, STUDIO_RULE_SETS_ROUTES, STUDIO_RULE_TRY_ROUTES, STUDIO_RULES_PERIOD_ROUTES, STUDIO_SKILL_ROUTES, STUDIO_SKILL_SOURCE_ROUTES, STUDIO_SYSTEMS_ROUTES, STUDIO_TABLES_ROUTES, STUDIO_TOOL_TEXTS_ROUTES, STUDIO_TOUR_ROUTES, STUDIO_TRIAL_ROUTES, STUDIO_TRY_FILE_ROUTES, STUDIO_TRY_PIN_ROUTES, STUDIO_USE_ROUTES, type StudioGapsGroup, SETTINGS_API_ROUTES, STUDIO_WAY_ROUTES } from '@nexgile/platform-client'
import { GROUP_FLAGS } from '@nexgile/platform-client'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'

export interface FlagGates {
  /** Route ids of `ROUTES`: 403 `feature_disabled` with `{ flag }` while off for the caller. */
  routes?: readonly string[]
  /** Route ids that take API tokens: 403 `feature_disabled` for a token while off, and as ever for a person who is signed in. */
  tokenRoutes?: readonly string[]
  /** RPC channels: the gateway answers `FEATURE_DISABLED` and does not forward the call to the runner. */
  rpcChannels?: readonly string[]
}

export interface FlagDefinition {
  key: FlagKey
  description: string
  /** GitHub handle of the person who removes it later (and who gets the expiry issue). */
  owner: string
  /** True: meant to stay, defaults on, turned off in an emergency. */
  killSwitch: boolean
  /** The value when no rule decides (no row, or rules that neither allow nor deny the caller). */
  defaultOn: boolean
  /**
   * True: it is an agent at work or a question to a language model, so it is off as well while `cloud.ai` is: for an organisation whose
   * owners or admins said that it uses no AI (Settings > AI), and wherever an operator turned `cloud.ai` off.
   */
  needsAi?: boolean
  /** YYYY-MM-DD: when the flag was added (the start of its 180 days). */
  created: string
  /** YYYY-MM-DD: required unless `killSwitch`; at most 180 days after `created`. */
  expires?: string
  gates?: FlagGates
  /** Where the flag is checked in code, besides `gates` (the runbook's "what users see" follows from it). */
  enforcedIn?: string
}

/** Most days a rollout flag may live. */
export const MAX_FLAG_DAYS = 180

/** The GitHub handle that owns the starting set (the repository's admin account). */
const OWNER = 'nexgileweb'
const CREATED = '2026-11-30'

/** Every route id starting `specs.` (PLT-13's `ROUTES`), so later Specs routes are covered without editing this file. */
export const SPECS_ROUTE_IDS: readonly string[] = Object.keys(ROUTES).filter((id) => id.startsWith('specs.'))

/** Every route id starting `studio.` (STU-1), so later Studio routes are covered without editing this file. */
export const STUDIO_ROUTE_IDS: readonly string[] = Object.keys(ROUTES).filter((id) => id.startsWith('studio.'))

/** Who sees a project of Studio, the groups of the organisation (ORG-1), what is locked in a project (ORG-4), and the units of the organisation (ORG-3). */
const STUDIO_ORG_ROUTE_IDS: readonly string[] = STUDIO_ROUTE_IDS.filter((id) => ['studio.access.', 'studio.groups.', 'studio.locks.', 'studio.units.'].some((start) => id.startsWith(start)))

/** The routes of Studio that a program reaches with an API token (OPN-1). */
const STUDIO_TOKEN_ROUTE_IDS: readonly string[] = STUDIO_ROUTE_IDS.filter((id) => (ROUTES as RouteTable)[id]!.auth === 'session_or_token')

const COMPARED = 'studio/ontology/routes.ts (studio.map.compare is for drafts of a service and of a database: it answers while one of the two groups is on)'

/**
 * The new parts of Studio, a switch for each group (BAS-1; docs/agents/new-parts.md). A route that a group adds stands in `routes` here:
 * while the group is off, the platform refuses it. Work that begins in another place asks `flags.isEnabled('studio.gaps.<group>', …)`.
 */
const STUDIO_GAPS: Record<StudioGapsGroup, { about: string; routes: readonly string[]; tokenRoutes?: readonly string[]; enforcedIn?: string }> = {
  cht: { about: 'Talk with an agent: a chat beside the cases: writing to an agent on the canvas, and what a package says about a chat.', routes: [] },
  chn: { about: 'Where people already are: agents that answer in Teams, Slack and Telegram, as far as Studio sets them up.', routes: [] },
  kbs: { about: 'Knowledge bases: collections of documents that agents search, and the pages that show what a search finds.', routes: [] },
  dat: { about: 'Ask databases: questions to the databases of a company in plain words, and what is set up for them. While it is off, Studio asks no Runtime what is in a database.', enforcedIn: COMPARED, routes: Object.keys(STUDIO_TABLES_ROUTES) },
  cnx: { about: 'Connect systems: the catalogue of systems, their pages, MCP and OpenAPI. A service is taken into the business map on a page, from a file, an address or a pasted command, and the fields of a company come from its systems. A model proposes better texts for the tools of a service. While it is off, Studio asks no Runtime for fields and no model for texts.', routes: ['studio.map.serviceFile', 'studio.map.source', ...Object.keys(STUDIO_SYSTEMS_ROUTES), ...Object.keys(STUDIO_TOOL_TEXTS_ROUTES)], enforcedIn: COMPARED },
  fil: {
    about: 'Files in and out: files that agents read and write. While it is off, no try of a draft begins with a file, and none answers a question of it.',
    routes: Object.keys(STUDIO_TRY_FILE_ROUTES),
    enforcedIn: 'studio/tries/routes.ts (the files of a try)',
  },
  mdl: { about: 'More models: more makers of models, and what an agent does when one fails. Studio proposes the model of an agent, with its reason and its price. The Console of a Runtime leads to the chat of Studio with the models that somebody compares there.', routes: Object.keys(STUDIO_MODEL_CHOICE_ROUTES), enforcedIn: 'studio/tries/place.ts (the way from the models of a Runtime to the chat)' },
  saf: {
    about: 'Safe content: rules for texts that hold for everybody. While it is off, nobody writes content rules for the organisation, no Runtime hears of a new version, and each one keeps the version that it has.',
    routes: [...Object.keys(STUDIO_CONTENT_RULES_ROUTES), ...Object.keys(STUDIO_RULE_TRY_ROUTES), ...Object.keys(STUDIO_RULE_MEASURE_ROUTES), ...Object.keys(STUDIO_RULE_SETS_ROUTES), ...Object.keys(STUDIO_RULES_PERIOD_ROUTES), ...Object.keys(STUDIO_RULE_PAPERS_ROUTES)],
    enforcedIn: 'studio/content-rules/for-runtimes.ts (what a connected Runtime hears)',
  },
  qua: {
    about: 'Quality: judges, marks and samples, before and after a release. While it is off, no look at the work of an agent begins by itself, and no Runtime can propose a test out of a real case either: it keeps them, and sends them later.',
    routes: [
      'studio.judges.list', 'studio.judges.create', 'studio.judges.get', 'studio.judges.write', 'studio.judges.version', 'studio.judges.delete',
      'studio.judges.answers', 'studio.judges.addAnswers', 'studio.judges.answer', 'studio.judges.mark', 'studio.judges.deleteAnswer',
      'studio.judges.ofProject', 'studio.judges.use', 'studio.judges.takeAll', 'studio.judges.setSeverity', 'studio.judges.severity', 'studio.judges.measure', 'studio.judges.stop',
      'studio.judges.propose', 'studio.judges.decide', 'studio.judges.runs', 'studio.judges.try', 'studio.judges.tried', 'studio.judges.stopTry',
      'studio.caseTests.list', 'studio.caseTests.get', 'studio.caseTests.take', 'studio.caseTests.decline',
      'studio.testReports.list', 'studio.testReports.get', 'studio.testReports.file',
      'studio.tests.change', 'studio.tests.ask', 'studio.tests.takeBack', 'studio.tests.accept', 'studio.tests.decline', 'studio.tests.saved', 'studio.tests.lookSaved', 'studio.tests.keepSaved',
      ...Object.keys(STUDIO_ROUND_ROUTES), ...Object.keys(STUDIO_IMPROVE_ROUTES), ...Object.keys(STUDIO_FINDING_ROUTES), ...Object.keys(STUDIO_ALL_FINDINGS_ROUTES),
    ],
    enforcedIn: 'studio/improve/looking.ts (what begins by itself)',
  },
  obs: {
    about: 'Operations: what agents do and cost, and who hears when something is wrong. One page over all connected Runtimes, with who answers for their agents, and an email each Monday for those who want it.',
    routes: Object.keys({ ...STUDIO_ALL_RUNTIMES_ROUTES, ...STUDIO_USE_ROUTES, ...STUDIO_BUILDERS_ROUTES }), enforcedIn: 'studio/all-runtimes/weekly.ts (the email)',
  },
  org: {
    about: 'Large organisations: units, rights for each project and budgets. While it is off, nobody makes a project that only some people see, or changes who sees one, and one that is there stays shut. Nobody locks a project or a part of it either, and what is locked can be changed, because nobody could unlock it. Nobody changes the units of the organisation either, and what belongs to one stays there: whoever works in a unit still makes new projects in it. The audit log is a list alone, without the numbers, what is worth a look and the seal above it. The members are a list of names and roles, and no day on which somebody was here is written down.',
    routes: [...STUDIO_ORG_ROUTE_IDS, ...Object.keys(AUDIT_OVERVIEW_ROUTES), ...Object.keys(ORG_PEOPLE_ROUTES)],
    enforcedIn: 'studio/projects/routes.ts (who sees a new project), studio/locks/check.ts (what a lock refuses), http/deps.ts (the days of the members)',
  },
  opn: {
    about: 'Open for others: interfaces for programs, pipelines and agents of other makers. While it is off, no API token reaches Studio, and none is made with a right for it.',
    routes: Object.keys(STUDIO_PIPELINE_ROUTES),
    tokenRoutes: STUDIO_TOKEN_ROUTE_IDS,
    enforcedIn: 'modules/api-tokens/handlers.ts (a new token with a right for Studio)',
  },
  flw: { about: 'Flows: new steps, new starts and new ways to repair a flow, a project as a file, notes on the picture, flows that call another project, decision tables that several projects use, and the design of emails to people outside. While it is off, no Runtime hears of a new design.', routes: ['studio.versions.download', ...Object.keys(STUDIO_NOTE_ROUTES), ...Object.keys(STUDIO_TRY_PIN_ROUTES), ...Object.keys(STUDIO_CLASS_ROUTES), ...Object.keys(STUDIO_PACKAGES_ROUTES), ...Object.keys(STUDIO_DECISION_TABLE_ROUTES), ...Object.keys(STUDIO_MAIL_DESIGN_ROUTES), ...Object.keys(STUDIO_PROTECT_ROUTES)], enforcedIn: 'studio/tries/routes.ts (the pinned answers of a try)' },
  sbx: { about: 'Sealed box: code and a computer in a closed place. While it is off, nobody proposes a judge that is a program, approves one or tries one.', routes: [], enforcedIn: 'studio/judges/routes.ts (a judge that is a program)' },
  lib: { about: 'Library: finding, sharing and beginning with agents, skills and ready projects. The list of all agents says who answers for each one, with folders, tags, kept views, how each one does in the Runtimes, and the agents of other platforms. The library of skills holds folders with files and small programs, taken in from a zip, from Git or from the address of a public repository, whose versions a second person approves. 25 ready skills come with the service. Short tours show the first project and the larger new parts. The app store has ready projects for six industries, one list of all projects and a search in the words of people. A project has branches, on which people work side by side, each with the one of its name in the repository; one is brought into another when somebody has seen what changes and who has to say yes; an organisation says what its way from development to live asks for; and a new repository can be made for it.', routes: [...Object.keys(STUDIO_REGISTRY_ROUTES), ...Object.keys(STUDIO_SKILL_ROUTES), ...Object.keys(STUDIO_SKILL_SOURCE_ROUTES), ...Object.keys(STUDIO_READY_SKILL_ROUTES), ...Object.keys(STUDIO_TOUR_ROUTES), ...Object.keys(STUDIO_GIVEN_ROUTES), ...Object.keys(STUDIO_BRANCH_ROUTES), ...Object.keys(STUDIO_PROMOTION_ROUTES), ...Object.keys(STUDIO_WAY_ROUTES), 'studio.git.owners', 'studio.git.make'], enforcedIn: 'studio/git (the branches of the repository, and a first commit for an empty one), studio/texts (a new version of a shared text waits for its approval only while it is on), studio/store/routes.ts (the ready projects for one industry, and those that other organisations gave)' },
  mem: { about: 'Memory: what agents remember, and the pages that show it.', routes: [] },
  hst: {
    about: 'Hosted Runtime: a first try on a Runtime that nobody has to install, and one for real work that Nexgile runs. Each also needs a place to run, which the settings of the installation name (STUDIO_TRIALS_PROVIDER, STUDIO_HOSTED_REAL). While it is off, nobody asks for a trial or opens one, and one that is there sleeps until its last day, when it is deleted; and nobody orders or changes a Runtime for real work, while one that is there goes on.',
    routes: [...Object.keys(STUDIO_TRIAL_ROUTES), ...Object.keys(STUDIO_HOSTED_ROUTES), ...Object.keys(STUDIO_HOSTED_WATCH_ROUTES)],
    enforcedIn: 'studio/hosted (the address of a trial, and the jobs)',
  },
}

const C = RPC_CHANNELS

export const FLAGS = [
  {
    key: 'cloud.signup',
    description: 'New accounts are made at the first sign-in. Off: the first sign-in of someone without an account ends at /sign-in?error=signup_closed; existing accounts still sign in.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: CREATED,
    enforcedIn: 'modules/identity/store.ts (finishSignIn, through beta/allowlist.ts)',
  },
  {
    key: 'cloud.beta_allowlist',
    description: 'While on (the beta), a first sign-in makes an account only for an email, a domain or an invited member of an organisation on the beta allow-list; others get /sign-in?error=not_in_beta and the waitlist form.',
    owner: OWNER,
    killSwitch: false,
    // Off by default so development and tests sign anyone in; staging and production turn it on for everyone with
    // `bun run admin flags set cloud.beta_allowlist --percent 100 …` (docs/runbooks/kill-switches.md).
    defaultOn: false,
    created: CREATED,
    expires: '2027-05-29',
    enforcedIn: 'modules/identity/store.ts (finishSignIn, through beta/allowlist.ts)',
  },
  {
    key: 'cloud.ai',
    description:
      'Everything where an agent works or a language model is asked: off for an organisation whose owners or admins said that it uses no AI (Settings > AI, `org_ai_policies.uses_ai`), or where an operator turns it off. Every flag with `needsAi` is off with it: Ask the agent, drafts and checks, automations, cloud runs, Cowork, Studio and the MCP server. Search by meaning, text recognition and transcripts run on our own servers and stay.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-29',
    enforcedIn: 'flags/flags.ts (every flag with `needsAi`), mcp/gate.ts (the MCP server), modules/ai-settings/service.ts (what a runner is given)',
  },
  {
    key: 'cloud.workspace.create',
    description: 'Creating a workspace (PLT-07).',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: CREATED,
    gates: { routes: ['workspaces.create'] },
  },
  {
    key: 'cloud.cowork.direct',
    description: 'Answer private Cowork messages using an allowed shared model without starting a runner.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: CREATED,
    gates: { routes: ['ai.cowork', 'ai.cowork.models'] },
  },
  {
    key: 'cloud.findings',
    description: 'The page Security in Cowork: one list of what is weak in the code of an organisation, from every source, with its repair (SCN-1), also of other scanners that it reads, and in groups (SCN-3); and the page "Are we affected?", which knows the packages of every repository and what is known to be weak of them (SCN-4). Off: the pages and their routes are not there, no scanner is read or written to, no repository is asked for its packages, and no source brings anything into the list; what is in it stays.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-30',
    expires: '2027-06-27',
    gates: {
      routes: [
        'security.findings.list', 'security.findings.get', 'security.findings.state', 'security.findings.assign', 'security.findings.severity', 'security.groups.list', 'security.numbers.get', 'security.file.get', 'security.file.take',
        'security.repairs.start', 'security.settings.get', 'security.settings.set',
        'security.sources.list', 'security.sources.add', 'security.sources.change', 'security.sources.remove', 'security.sources.read', 'security.sources.projects', 'security.sources.project',
        'security.batches.offer', 'security.batches.list', 'security.batches.start', 'security.batches.stop',
        'security.packages.get', 'security.packages.ask', 'security.packages.repositories', 'security.packages.repair', 'security.packages.mark', 'security.packages.unmark', 'security.packages.read', 'security.packages.file', 'security.packages.files',
      ],
    },
    enforcedIn: 'security/findings/take.ts (what sources bring), follow.ts (what Git hosts tell), tell.ts (messages, and the end of an acceptance), security/sources/jobs.ts (other scanners) security/batches/run.ts (repair in groups) and security/packages (the packages of repositories)',
  },
  {
    key: 'cloud.weakness_search',
    description:
      'The search of whole repositories for weaknesses in Cowork (SCN-2): agents that only read go through all of a repository, or what changed in it, by hand, each night or month, or before a version; others try to disprove what they found, and what holds goes into the list of `cloud.findings`, without which it does not run. Off: the page Searches and its routes are not there, a search that runs stands still, and none begins; what was found stays.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-27',
    needsAi: true,
    gates: { routes: Object.keys(CODE_SEARCH_ROUTES) },
    enforcedIn: 'security/search/run.ts (each step of a search) and schedule.ts (searches that begin by themselves), per organisation, together with `cloud.findings`',
  },
  {
    key: 'cloud.incident_agent',
    description:
      'The agent that looks into alarms in Cowork (AUT-6): an alarm of a Specs project starts a thread that only reads, which reports the probable cause to a channel and, where that was allowed, a second thread prepares the repair as a pull request. Off: the pages and their routes are not there, an alarm starts nothing, and threads that work go on.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-27',
    needsAi: true,
    gates: { routes: Object.keys(INCIDENT_ROUTES) },
    enforcedIn: 'incidents/gather.ts (alarms that come in), incidents/begin.ts (its threads), incidents/tell.ts (what it reports) and feedback/alarms/view.ts (the card on an item of the feedback), per organisation, together with `cloud.start_outside`',
  },
  {
    key: 'cloud.attack_tests',
    description:
      'Attack tests on a running app in Cowork (SCN-6): a test that tries a weakness against a running system the organisation owns and has proven it owns, after an owner accepts an agreement with a fresh sign-in. The run goes through a gateway of its own that lets only the agreed addresses through; what it shows goes into the list of `cloud.findings`, with a report and a failing test. Off: the page Attack test and its routes are not there, a run that runs stands still, and none begins; what was found stays.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    needsAi: true,
    gates: { routes: Object.keys(ATTACK_TEST_ROUTES) },
    enforcedIn: 'security/attack-tests/service.ts (a target, an agreement and a run), run.ts (each step of a run, through its own gateway) and schedule.ts (the window), per organisation, together with `cloud.findings`',
  },
  {
    key: 'cloud.public_code_check',
    description:
      'The check of new code against public code in Cowork (SCN-7): before a thread opens a pull request, fingerprints of its new lines are compared with those of open projects, and the organisation says what happens with which licence. Off: no thread is checked, a pull request is opened as before, and the card and its routes are not there.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: Object.keys(PUBLIC_CODE_ROUTES) },
    enforcedIn: 'security/public-code/runner-routes.ts and check.ts (the runner asks before each pull request), per organisation, together with the organisation\'s own setting',
  },
  {
    key: 'cloud.environments',
    description: 'Environments that are built ahead in Cowork (MCH-3): what the code of a repository needs is built on a machine without people, and new workspaces start with it. Off: the page and its routes are not there, a build that runs is stopped, none begins, and new workspaces start with an empty disk; what was built stays.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-30',
    expires: '2027-06-27',
    gates: { routes: [...Object.keys(ENVIRONMENT_ROUTES), ...Object.keys(ENVIRONMENT_PROPOSAL_ROUTES), ...Object.keys(ENVIRONMENT_WORKSPACE_ROUTES)] },
    enforcedIn: 'environments/advance.ts (builds that run), environments/due.ts (builds that begin by themselves), environments/choose.ts (what a new workspace starts with)',
  },
  {
    key: 'cloud.containers',
    description:
      'Docker in a workspace (MCH-5): `docker`, `docker compose` and `docker buildx` for the commands of agents and people, and system packages with `apt-get` that stay. Off: workspaces have neither, as before; Docker that runs ends with its containers within half a minute, and what it kept stays on the disk of the workspace.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: Object.keys(CONTAINERS_ROUTES), rpcChannels: [C.containers.SET_ON, C.containers.RESET, C.containers.ADD_PACKAGES, C.containers.REMOVE_PACKAGES, C.containers.RESET_PACKAGES] },
    enforcedIn: 'containers/index.ts (what a runner is told when it starts and with each heartbeat; without it, it has none: apps/cloud-runner/src/containers)',
  },
  {
    key: 'cloud.phone_emulator',
    description:
      'Phone apps (MCH-8): a workspace starts an Android phone for the app that it builds, the agent installs and walks through it (`phone_tool`), and the thread shows it live under Phone. Off: there is no phone and no Phone panel; phones that run end within half a minute, and what they kept stays on the disk of the workspace.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: Object.keys(PHONES_ROUTES), rpcChannels: [C.phone.START, C.phone.TAKEOVER, C.phone.DO, C.phone.WATCH, C.phone.INPUT] },
    enforcedIn: 'phones/index.ts (what a runner is told when it starts and with each heartbeat; without it, it has no phones: apps/cloud-runner/src/phone)',
  },
  {
    key: 'cloud.runner.wake',
    description: 'Starting and waking a stopped workspace (the start route, opening it, scheduled and GitHub wakes, platform calls). Running runners continue.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: CREATED,
    enforcedIn: 'modules/runners/index.ts (requestRunning)',
  },
  {
    key: 'cloud.tasks.start',
    description: 'Starting agent work: new sessions and messages, new thread messages; the runner also pauses scheduled runs and automatic resumes. A running turn finishes.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: CREATED,
    gates: { routes: ['ai.cowork'], rpcChannels: [C.sessions.CREATE, C.sessions.SEND_MESSAGE, C.threads.SEND_MESSAGE] },
    enforcedIn: 'the runner, through the heartbeat (scheduled runs and automatic resumes, RUN-08)',
  },
  {
    key: 'cloud.start_outside',
    description:
      'Work in Cowork that starts outside the app (DOR-1): the API, other AI tools, chat programs, comments on pull requests and the terminal program start threads, send them messages and follow them. Off: nothing starts and no message is taken; threads that work go on, and can be read and stopped.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    enforcedIn: 'cowork/threads/service.ts and dispatcher.ts (every start and every message, whatever the door), and the runner, through the heartbeat (packages/server-core/src/threads/outside.ts)',
  },
  {
    key: 'cloud.comment_commands',
    description:
      'Commands in the comments of pull requests (DOR-9): `/nexgile <task>` gives an agent work on the branch, and `review`, `drift`, `stop` and `help`, on every code host, for people who may push to the repository there. Off: no comment starts or stops anything but `/nexgile fix` of the automatic review and `/nexgile drift` of the drift checks, as before; Settings, Git does not show the commands; what is set for a repository stays, and threads that work go on.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['commentCommands.repositories.list', 'commentCommands.repositories.update'] },
    enforcedIn: '`commandsOn` of cowork/commands (webhooks.ts: no comment is taken; job.ts: one that waits does nothing). `cloud.start_outside` stops it too',
  },
  {
    key: 'cloud.terminal_program',
    description:
      'The terminal program (CLI-1), an agent on a person\'s own computer: the page of the account with the download of `nexgile` and how to sign in with it, and its sign-in with a code that somebody types in the browser. Off: no page, the authorization server names no such sign-in and refuses it. The program on a computer works without this, and one that signed in stays signed in.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    enforcedIn: 'modules/oauth/device.ts (whoever has an organisation in which it is on), and the account page of the web app',
  },
  {
    key: 'cloud.task_starts',
    description:
      'What starts a scheduled task of a Cowork workspace from outside (#2299): its address, that any tool can send a message to, what came in for it, and starting it again; and the check that says whether something that came in starts a run (AUT-4). Off: the page of a task, its schedule and its runs are as before; an address answers 403 and nothing starts; addresses and messages stay.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-30',
    expires: '2027-06-20',
    gates: { routes: ['tasks.list', 'tasks.read', 'tasks.address.make', 'tasks.address.update', 'tasks.address.remove', 'tasks.messages.list', 'tasks.messages.read', 'tasks.messages.again', 'tasks.messages.decide', 'tasks.check.read', 'tasks.check.save', 'tasks.check.remove', 'tasks.check.try'] },
    enforcedIn:
      'the route gates above, `isOn` of cowork/task-starts (receive.ts: a message is refused, once its address proved to be one; start.ts: messages that came before wait; runner.ts: no tasks are kept; task-checks/job.ts: no check is asked), and apps/cloud-runner/src/task-starts.ts from the heartbeat (the tasks and the runs are not told). `cloud.tasks.start` stops the starts too',
  },
  {
    key: 'cloud.ticket_agents',
    description:
      'An agent in the tickets of a tracker that Specs follows (DOR-7): a ticket that is assigned to the account of the connection, or a comment that mentions it, starts a thread of Cowork, which answers in the ticket. Off: nothing starts from a ticket and no comment is taken; the label starts work as before; agents that work go on, stop with their ticket, and write their report. Linear is connected as a tracker (DOR-8) only while it is on: off, no new connection to it is made, and one that is there goes on.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['ticketStarts.list', 'ticketStarts.read', 'ticketStarts.update', 'ticketStarts.updateWriting'] },
    enforcedIn: '`ticketAgentsOn` of automations/ticket-starts (decide.ts: nothing starts and no comment is taken; news.ts: only agents that work hear of their tickets). `cloud.start_outside`, `specs.trackers`, `specs.tracker_sync` and `specs.tracker_sending` stop it too',
  },
  {
    key: 'cloud.chat_programs',
    description:
      'Threads of Cowork that people start and follow from a chat program (DOR-4): they mention the bot, it asks what it needs to know with buttons, and one message there follows the thread. Off: the bot hears and says nothing, and the page Settings, Chat programs is not there; threads that it started go on in the app; what is connected and who is linked stays.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['chatPrograms.list', 'chatPrograms.connect', 'chatPrograms.update', 'chatPrograms.check', 'chatPrograms.problems', 'chatPrograms.remove', 'chatPrograms.rooms', 'chatPrograms.readRoom', 'chatPrograms.updateRoom', 'chatPrograms.people', 'chatPrograms.unlink', 'chatPrograms.lookAtLink', 'chatPrograms.claimLink', 'chatPrograms.homes', 'chatPrograms.workstreams', 'chatPrograms.connectHome', 'chatPrograms.updateHome', 'chatPrograms.removeHome'] },
    enforcedIn: '`chatProgramsOn` of cowork/chat (hear.ts: an event is refused, once its program proved to have sent it; desk.ts: what came before waits; say.ts: nothing is said; jobs.ts: nothing is swept). `cloud.start_outside` stops it too',
  },
  {
    key: 'cloud.browser_tool',
    description: "The agent's browser tools and the Browser panel in the runner (RUN-06): every browser call is refused and Chromium closes.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: CREATED,
    enforcedIn: 'the runner, through the heartbeat (apps/cloud-runner/src/browser.ts)',
  },
  {
    key: 'cloud.terminal',
    description: 'Terminals in the runner (RUN-07): opening, typing, resizing and restarting. Closing and stopping still work.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: CREATED,
    gates: { rpcChannels: [C.terminal.OPEN, C.terminal.WRITE, C.terminal.RESIZE, C.terminal.RESTART] },
    enforcedIn: 'also the runner, through the heartbeat (RUN-07)',
  },
  {
    key: 'cloud.signin',
    description: 'The Claude, ChatGPT and Copilot sign-ins in the runner (RUN-11): starting or finishing one. Status and sign-out still work.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: CREATED,
    gates: {
      rpcChannels: [C.onboarding.START_CLAUDE_OAUTH, C.onboarding.EXCHANGE_CLAUDE_CODE, C.chatgpt.START_OAUTH, C.chatgpt.COMPLETE_OAUTH, C.chatgpt.COMPLETE_OAUTH_FROM_URL, C.copilot.START_OAUTH],
    },
    enforcedIn: 'also the runner, through the heartbeat (RUN-11)',
  },
  {
    key: 'cloud.platform_code_index',
    description:
      'The code index of the connected repositories on the platform (WIS-1): a machine without people reads each repository after a push, and questions about the code are answered without a workspace, also in the chat of Cowork that needs none (WIS-2). Off: nothing is built or searched there, its machines are deleted, and questions go to the workspaces as before; the files that were made stay until their repository goes.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: Object.keys(HOSTED_CODE_ROUTES) },
    enforcedIn: 'code-index/hosted (build.ts and sweep.ts: what is built; search/: what is asked)',
  },
  {
    key: 'cloud.code_graph',
    description: "The agent's code graph tools in the runner, the graphs behind them and the Uses page of a project: off, no graph is built, the graphs are deleted, the agent works with its other tools and nobody looks uses up.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.codeUses.get', 'specs.codeUses.start'] },
    enforcedIn: 'the runner, through the heartbeat (apps/cloud-runner/src/code-graph.ts)',
  },
  {
    key: 'cloud.code_history',
    description: "The agent's `code_history` tool in the runner (DBR-3): which commits changed some lines, and their texts. Off, the agent does not have it.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-23',
    gates: {},
    enforcedIn: 'the runner, through the heartbeat (apps/cloud-runner/src/code-history.ts)',
  },
  {
    key: 'cloud.azure_devops',
    description:
      'Azure DevOps organisations as Git connections (RPO-3): Owners and Admins connect one with a service principal, its repositories are listed and kept up to date, Specs exports to them, imports from them and checks code links in them, a push and a pull request there start what they start on GitHub, and workspaces clone them, push and open pull requests. While off, nothing is asked of Azure DevOps: 403 feature_disabled for connecting, for a new credential, for branches, exports, imports and the path search; link checks and the coverage are paused; the sync, the daily check and the look for pushes skip these connections; the events of its service hooks end ignored; and a workspace gets no credential for its repositories. Connections stay in the list and can be removed.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn:
      'modules/git/azure-devops/connection.ts (requireAzure, through modules/git/connections.ts), modules/git/token-jobs.ts and token-validate.ts, modules/git/azure-devops/webhooks.ts (the azure_devops.webhook job), modules/git/push-look.ts, modules/git/azure-devops/runner-token.ts, and specs/repo-sync/hosts.ts (hostOn, assertHostOn)',
  },
  {
    key: 'cloud.bitbucket',
    description:
      'Bitbucket as a Git connection (RPO-4): Owners and Admins connect a workspace, a project or a repository of Bitbucket Cloud, or a Bitbucket Data Center server, with an access token, its repositories are listed and kept up to date, Specs exports to them, imports from them and checks code links in them, a push and a pull request there start what they start on GitHub, and workspaces clone them, push and open pull requests. While off, nothing is asked of Bitbucket: 403 feature_disabled for connecting, for a new token, for branches, exports, imports and the path search; link checks and the coverage are paused; the sync, the daily check and the look for pushes skip these connections; the events of its webhooks end ignored; and a workspace gets no credential for its repositories. Connections stay in the list and can be removed.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn:
      'modules/git/bitbucket/connection.ts (requireBitbucket, through modules/git/connections.ts), modules/git/token-jobs.ts and token-validate.ts, modules/git/bitbucket/webhooks.ts (the bitbucket.webhook job), modules/git/push-look.ts, modules/git/token-credentials.ts, and specs/repo-sync/hosts.ts (hostOn, assertHostOn)',
  },
  {
    key: 'cloud.git_relay',
    description:
      "Git servers inside customers' networks (RPO-9): while on for an organisation, its Owners and Admins connect a GitLab, a Bitbucket Data Center or another Git server that a relay of theirs names, and Specs and workspaces read, clone and push its repositories through the relay. Off by default, because it lets workspaces into a customer's network: it is turned on for one organisation at a time, after its steps on #1104, and needs specs.knowledge_relay and specs.knowledge_connections. Off: 403 feature_disabled for connecting, nothing is asked of the relay for Git, a workspace gets no address for these repositories and one that has it hears that it is turned off, and webhooks from the relay are refused. Connections stay in the list and can be removed.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-23',
    expires: '2027-06-20',
    enforcedIn:
      'relay/service.ts (requireGit), relay/git.ts (GitRelay: every request), relay/workspace-git.ts, modules/git/relay-connection.ts (requireGitRelay, through modules/git/connections.ts), and modules/git/token-credentials.ts, per organisation',
  },
  {
    key: 'cloud.person_commits',
    description:
      "Commits and pull requests in the person's name (PRQ-6): while on for an organisation, its Owners and Admins choose under Settings, Git whose name stands on what agents commit: our bot's, our bot's with the person beside it, or the person's, who links their account at the Git server for it. Off by default, because with the last choice the access of people to their Git servers is kept: it is turned on for one organisation at a time. Off: every commit and pull request is our bot's as before, no page offers another choice, no account can be linked for it and no access that is kept is used; the accounts stay until their person or the organisation takes them away.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-30',
    expires: '2027-06-20',
    needsAi: true,
    enforcedIn: 'modules/git/person/service.ts (PersonGit.choiceOf, which every use asks) and modules/git/identity-handlers.ts (the choice, 403 feature_disabled), per organisation',
  },
  {
    key: 'cloud.signed_commits',
    description:
      "Signed commits (PRQ-7, docs/cloud/signed-commits.md): while on for an organisation, its Owners and Admins make an SSH signing key under Settings, Git, or bring one, and every commit that agents and people make in its workspaces is signed with it, so that the Git server calls it verified; a person whose name stands on commits can add a key of their own. Off by default, because it changes who stands as the committer of every commit: it is turned on for one organisation at a time. Off: 403 feature_disabled for the page's routes, no commit is signed, and commits are made as before from the next turn; the keys stay, encrypted, until an Owner or Admin takes them away.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    needsAi: true,
    gates: { routes: ['git.signing.get', 'git.signing.add', 'git.signing.update', 'git.signing.remove', 'git.signing.check'] },
    enforcedIn: 'modules/git/signing/service.ts (CommitSigning.isOn, which the signatures, the keys of people and the jobs ask), per organisation; the runner reads it in person-git/signing.ts',
  },
  {
    key: 'cloud.private_network',
    description:
      "Systems inside customers' networks for the programs in their workspaces (MCH-12): while on for an organisation, a relay of theirs says which package servers, APIs and databases its file offers, an Owner or Admin opens each one for workspaces or repositories under Settings, Network access, and the commands there reach it by its ordinary name. Off by default, because it lets commands into a customer's network: it is turned on for one organisation at a time, and needs specs.knowledge_relay and specs.knowledge_connections. Off: 403 feature_disabled for the page and for a relay's list, a workspace hears of no system, and a connection that is open is ended within 20 seconds with a sentence that says why. What was opened for whom stays.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-30',
    expires: '2027-06-27',
    gates: { routes: ['network.systems.list', 'network.systems.setAccess', 'network.systems.uses'] },
    enforcedIn: 'relay/systems/service.ts (requireOn, forRunner), relay/systems/tunnels.ts (each connection when it is opened, and every 20 seconds) and relay/systems/sockets.ts, per organisation',
  },
  {
    key: 'cloud.customer_keys',
    description:
      "An organisation's own key for its data (CTL-9, docs/cloud/customer-keys.md): while on for an organisation, its Owners name a key in their own account at Amazon, Google Cloud or Azure under Settings, Sign-in and data, and put the keys with which the platform encrypts the organisation's data under it. Off by default, because whoever names a key that is lost later loses their data with it: it is turned on for one organisation at a time, after its steps on #2294. Off: no organisation can name a key or begin to use it (403 feature_disabled). An organisation whose data lies under its own key already keeps it, and it goes on working as ever, with its card: otherwise switching this off would lock it out, or lift what it relies on.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2027-01-01',
    expires: '2027-06-29',
    gates: { routes: ['customerKey.set', 'customerKey.use'] },
    enforcedIn: 'the binder (customerKey.set, customerKey.use) and modules/cloud-sign-ins/handlers.ts (the two public documents), per organisation; customerKey.get says whether it is on; one that has named a key can look at it, check it, take its data away from it and remove it whatever the switch says',
  },
  {
    key: 'cloud.ip_list',
    description:
      "The addresses from which an organisation is reached (CTL-4, docs/cloud/allowed-addresses.md): while on for an organisation, its Owners and Admins say under Settings, Sign-in and data from which addresses people, their tokens and the tokens of the organisation come, only watch who would be refused, and turn the list on. Off by default, because a wrong list keeps a whole company out: it is turned on for one organisation at a time, after its steps on #2294. Off: 403 feature_disabled for the page, no list counts, and everybody comes in from anywhere within 10 seconds, as ever; what was set stays. An organisation that turned the part off itself keeps its list: otherwise that would be the way around it.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['addressList.get', 'addressList.set', 'addressList.refusals'] },
    enforcedIn: 'modules/address-lists/address-lists.ts (asked by authz/authorize.ts for every caller of an organisation, by the sockets and streams at least twice a minute, and by the pages of a person), per organisation',
  },
  {
    key: 'cloud.personal_sign_ins',
    description:
      "Sources that each person signs in to with their own account (CTL-7, docs/cloud/personal-sign-ins.md): while on for an organisation, its Owners and Admins choose for a source whether one sign-in is for all, each person has their own, or both, a person signs in once under Account, Connected apps, and the agent's calls go out as the person whose message or thread they serve. Off by default, because it changes with whose rights an agent reads and writes in other services: it is turned on for one organisation at a time, after its steps on #2294. Off: 403 feature_disabled for every route of it, a call with a person's sign-in is refused, one that is under way ends within 15 seconds, and each source has the one sign-in of its workspace, as ever. What was chosen, and who is signed in, stays.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    needsAi: true,
    gates: { routes: ['personSources.list', 'personSources.update', 'personSources.people', 'personSources.endAll', 'personSources.endOne', 'personSources.ofWorkspace', 'personSources.choose'] },
    enforcedIn: 'modules/person-sources/service.ts (forRunner, mineOrNull, mine) and modules/person-sources/call.ts (each call, and every 15 seconds while its answer comes), per organisation',
  },
  {
    key: 'cloud.personal_secrets',
    description:
      "Secrets of one person in a shared workspace (CTL-8, docs/cloud/personal-secrets.md): while on for an organisation, whoever works in its workspaces keeps secrets of their own under Account, Secrets, and only the commands of their own chats, threads and terminal get them as variables; its Owners and Admins say whether there are any, for which names, and whose value counts when both have the name. Each person then has a terminal of their own in a shared workspace. Off by default, because it changes what a command gets and how a terminal is shared: it is turned on for one organisation at a time, after its steps on #2294. Off: 403 feature_disabled for every route of it, a running workspace takes the values away with its next heartbeat, and terminals are shared as ever. What people saved stays, encrypted.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    needsAi: true,
    gates: { routes: Object.keys(PERSONAL_SECRET_ROUTES) },
    enforcedIn: 'modules/personal-secrets/switch.ts (personalSecretsOn: the start of a runner, each heartbeat, and each question of a runner for a person), per organisation; the web app through useFlag',
  },
  {
    key: 'cloud.org_sign_ins',
    description:
      "Sign-ins of the browser for the whole organisation (SHW-9, docs/cloud/browser-sign-ins.md): while on for an organisation, its Owners and Admins share a sign-in at a test environment from the browser of a workspace, each workspace whose approved project file names the same environment and address opens it signed in, a test account makes a sign-in that ended new by itself, and the page Settings, Browser sign-ins shows, renews and ends them. Off by default, because cookies of a test environment then go to other workspaces: it is turned on for one organisation at a time.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['browserSignIns.list', 'browserSignIns.offer', 'browserSignIns.share', 'browserSignIns.uses', 'browserSignIns.renew', 'browserSignIns.end'] },
    enforcedIn: 'modules/browser-sign-ins/handlers.ts (each question of a runner) and modules/browser-sign-ins/service.ts (forRunner: without a version of the heartbeat no runner asks), per organisation',
  },
  {
    key: 'cloud.own_machines',
    description:
      "Machines that an organisation connects itself (MCH-9, docs/cloud/own-machines.md): while on for an organisation, its Owners and Admins pair machines in their own network, and a new workspace can run on one of them, with its code and its disk there. MCH-10: the machines can stand in pools with a rule for which repositories and people use them. Off by default: it is turned on for one organisation at a time, after its steps on #2294. Off: 403 feature_disabled for every route of the machines and for a new workspace on one, a program is told so and tries again later, and a workspace that is on such a machine cannot be reached until the switch is on again. A rule that keeps a repository or a person out of our cloud holds all the same: those workspaces do not start. Nothing on the machine is deleted.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-30',
    expires: '2027-06-27',
    gates: { routes: ['machines.list', 'machines.keys.create', 'machines.keys.withdraw', 'machines.get', 'machines.update', 'machines.remove', 'machines.people.add', 'machines.people.remove', 'machines.empty', 'machines.pools.create', 'machines.pools.update', 'machines.pools.remove'] },
    enforcedIn:
      'modules/own-machines/service.ts (pairing, a new workspace on a machine), modules/own-machines/handlers.ts (workspaces.places, which cloud.gpu_size opens too), modules/own-machines/doors.ts (the connection of a program, looked at again every 10 seconds), per organisation',
  },
  {
    key: 'cloud.gpu_size',
    description:
      "The size with a graphics card in our own cloud (MCH-10, docs/cloud/workspaces-and-runners.md): while on for an organisation whose plan names the size gpu, a new workspace, or one that is there, can have a card for itself, on nodes that have one (RUNNER_K8S_GPU_CARD). Such a machine costs many times what the others do, so it takes both: this switch and the plan. Off by default. Off: the size is not offered, a workspace in our cloud that has it does not start until it gets another one, and one that runs goes on until it stops. The cards of an organisation's own machines need neither (cloud.own_machines).",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: {},
    enforcedIn: 'modules/runners/index.ts (cardOfCloud: a new workspace, another size, each start) and modules/own-machines/handlers.ts (workspaces.places), per organisation',
  },
  {
    key: 'cloud.auto_review',
    description:
      "The automatic review of pull requests (PRQ-1, PRQ-2): in the repositories that an Owner or Admin chose, an agent that only reads looks at each new pull request and each new commit, a second one checks what it found, and what holds stands as comments beside the lines, with a summary and a check run. It follows the rules in the team's own REVIEW.md, keeps to the limits that an Owner or Admin set, and a page in Settings has its numbers. It never approves and never asks for changes. Off by default. Off: no review starts, one that runs is stopped, the routes answer 403 feature_disabled, and Settings and the pull request cards do not mention it. What was written on GitHub, what was found and which repositories were chosen stay.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-30',
    expires: '2027-06-27',
    needsAi: true,
    gates: { routes: ['reviews.repositories.list', 'reviews.repositories.update', 'reviews.overview', 'reviews.numbers.export', 'reviews.missed.run', 'reviews.rules.get', 'reviews.rules.add', 'reviews.kinds.update', 'reviews.get', 'reviews.again', 'reviews.findings.update', 'reviews.findings.fix'] },
    enforcedIn: 'review/pull-request-job.ts (each pull request), review/run.ts (each step of a review), per organisation',
  },
  {
    key: 'cloud.auto_approve',
    description:
      "Approving small pull requests by a rule (PRQ-9): an Owner or Admin says for a repository what a pull request must be like (its files, its lines, who opened it, its checks), the rule only watches for 14 days and writes down what it would have approved, and after that it may approve, up to a number a day. Every organisation has the lock \"Agents never approve\", which only an Owner opens. It works on top of cloud.auto_review: what no review looked at is never approved. Each approval has its record, and one that does not hold any more is taken back. It never merges. Off by default. Off: nothing is approved, what stands is taken back within minutes, the routes answer 403 feature_disabled, and Settings does not mention it. Rules, the lock and the record stay.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    needsAi: true,
    gates: { routes: ['reviews.approvals.overview', 'reviews.approvals.lock', 'reviews.approvals.rules.create', 'reviews.approvals.rules.update', 'reviews.approvals.rules.delete', 'reviews.approvals.records', 'reviews.approvals.takeBack'] },
    enforcedIn: 'review/approvals/job.ts (each look at a pull request, and once more before the code host is asked), together with cloud.auto_review, per organisation',
  },
  {
    key: 'cloud.dictation_languages',
    description:
      "Dictation in the person's language, everywhere one writes (EVR-3): while on for an organisation, people choose the language or leave it to the model that listens, words appear while they speak, names of files and functions are written right, and every long field has the microphone. An Owner or Admin says under Settings, AI where speech is turned into text, and a person can have it done in the browser by a model that is fetched when they choose it. Off by default, until the release notes say it. Off: 403 feature_disabled for its routes, and the microphone of the chat works as before, in English. A choice under Settings, AI holds in the workspaces even then, so that no speech goes where an organisation did not want it.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    needsAi: true,
    gates: { routes: Object.keys(DICTATION_ROUTES) },
    enforcedIn: 'the web app through useFlag (host.dictation); modules/ai-settings/service.ts gives a choice to the workspaces whatever this says',
  },
  {
    key: 'cloud.voice_talk',
    description:
      'Talk with the agent (EVR-4): while on for an organisation, people talk with it on the page Talk: what they say becomes text, the answer is read aloud and can be interrupted, and "what waits for me?" goes over all their chats and threads. After a clear yes it answers one of them, gives one a message or starts a thread; what cannot be undone needs a tap. Admins choose who speaks and how many minutes a person may talk in a day. Off by default, until the release notes say it. Off: 403 feature_disabled for its routes, the page and its buttons are not there, and a workspace takes no message from a talk.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    needsAi: true,
    gates: { routes: Object.keys(TALK_ROUTES) },
    enforcedIn: 'the web app through useFlag; the cloud runner (allWork:tell); turned into text by the routes of cloud.dictation_languages; the list of work needs cloud.handoff, and starting a thread cloud.start_outside',
  },
  {
    key: 'cloud.person_budgets',
    description:
      'Budgets in money (CTL-1): while on for an organisation, its Owners and Admins say what the organisation, each group and each person may spend in a day, a week or a month, whoever pays the model, whoever is at the end of a budget asks for more, and each use of a model is counted for them. Off by default, until the release notes say it. Off: 403 feature_disabled for its routes, nothing is counted in money for a person and no budget holds; what was counted before stays. When it is turned on, the use of the two months before is copied once.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-30',
    expires: '2027-06-27',
    gates: { routes: Object.keys({ ...BUDGET_ROUTES, ...OWN_USE_ROUTES, ...BUDGET_GROUP_ROUTES, ...BUDGET_ASK_ROUTES }) },
    enforcedIn: 'modules/usage/budgets.ts (createBudgetService: every question about a budget, the heartbeat answer and runner.spend), per organisation; the web app through useFlag',
  },
  {
    key: 'cloud.adoption_numbers',
    description:
      "Numbers that show whether the work of agents helps (CTL-11): while on for an organisation, its Owners and Admins see under Settings, Benefit how many people use agents, and what became of the pull requests of agents beside those of people in the same repositories. Once a day the platform reads the pull requests of the repositories in which agents work from their Git hosts and works out the sums. Off by default: nothing is read, counted or shown.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: Object.keys(BENEFIT_ROUTES) },
    enforcedIn: 'benefit/jobs.ts (the daily look and count), per organisation; the web app through useFlag',
  },
  {
    key: 'cloud.own_roles',
    description:
      'Roles that an organisation puts together itself (CTL-3): while on for an organisation, whoever may manage its roles makes own ones from a list of rights and gives them to people, groups and service tokens, on top of the built-in roles. Off by default, until the release notes say it. Off: 403 feature_disabled for its routes, and nobody has a right through an own role, from the next request on; the roles and who has them stay stored.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: Object.keys(OWN_ROLE_ROUTES) },
    enforcedIn: 'packages/db/src/own-roles.ts (each transaction says it to the database, whose functions own_rights, own_right_held and people_with_own_right answer "none" without it), authz/own-roles.ts and authz/authorize.ts, per organisation; the web app through useFlag',
  },
  {
    key: 'cloud.workstream_goal',
    description:
      'A goal of a workstream that is a number (AUT-7): while on for an organisation, a person says on the page Goal what is measured (a command in the repository, a check of the Git host, a tool of a source), how far it should go, until when, what must not get worse, and what it may cost in a week. Each day or week the workspace measures it, looks what the merged work brought, and the coordinator chooses at most two pieces of work for agents, within the approvals that the workstream has. With `cloud.chat_programs` a workstream can live in a channel of a chat program (AUT-8), which hears of it and speaks with it. Off by default, until the release notes say it. Off: 403 FEATURE_DISABLED for its channels, no page, and a running workspace begins no round from its next heartbeat on; goals and their values stay in the workspace.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { rpcChannels: [RPC_CHANNELS.threads.GET_GOAL, RPC_CHANNELS.threads.SET_GOAL, RPC_CHANNELS.threads.ACT_ON_GOAL, RPC_CHANNELS.threads.TRY_GOAL, RPC_CHANNELS.threads.FIND_GOAL_NUMBERS], routes: ['chatPrograms.homes', 'chatPrograms.workstreams', 'chatPrograms.connectHome', 'chatPrograms.updateHome', 'chatPrograms.removeHome'] },
    enforcedIn: 'the channel gates above, and the runner (apps/cloud-runner/src/workstream-goals.ts, through `enabledFeatures` of its heartbeat): no round begins, and nothing is started for a goal; `chatWorkstreamsOn` of cowork/chat (no channel hears of a workstream, and what is written there reaches none); the web app through useFlag',
  },
  {
    key: 'cloud.memory_tidy',
    description:
      'A look through the notes of a memory (WIS-7): while on for an organisation, the page of a workstream\'s memory and of the account memory names notes that contradict each other, stand there twice, name what the repository does not have any more, are over, or were not used for 90 days, by hand or once a week. The small model of the workspace may name more, and its use counts in the budgets of whoever looks. Nothing changes without a yes, and each change can be taken back for 30 days. A note that looks like an order to an agent does not go to its chats until a person says that it is fine. Off: the memory as before, and every note goes to the agent.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { rpcChannels: [RPC_CHANNELS.memory.GET_TIDY, RPC_CHANNELS.memory.LOOK_TIDY, RPC_CHANNELS.memory.ANSWER_TIDY, RPC_CHANNELS.memory.UNDO_TIDY, RPC_CHANNELS.memory.SET_TIDY] },
    enforcedIn: 'the channel gates above, and the runner (`memoryTidy` in apps/cloud-runner/src/index.ts, through `enabledFeatures` of its heartbeat): no weekly look, and no note is left out; the web app through useFlag',
  },
  {
    key: 'cloud.look_back',
    description:
      'A look back at a chat or a thread (WIS-6): while on for an organisation, a chat has **Look back**: how long each part of the work took, what each step cost, what was done again without success, what a person corrected and what went well, and up to three proposals for the next time (a line for the instructions, a note, a skill, a rule, the environment, a better way to ask), each taken over with one press and taken back for 30 days. The proposals of a workstream stand together. The small model of the workspace writes two sentences and proposals for at most 3 percent of what the chat cost, and its use counts in the budgets of whoever looks. An admin can switch it off for the organisation. Off: chats as before, and nothing is kept of their steps.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { rpcChannels: [RPC_CHANNELS.lookBack.GET, RPC_CHANNELS.lookBack.MAKE, RPC_CHANNELS.lookBack.ANSWER, RPC_CHANNELS.lookBack.UNDO, RPC_CHANNELS.lookBack.GET_WORKSTREAM, RPC_CHANNELS.lookBack.GET_STATE, RPC_CHANNELS.lookBack.SET] },
    enforcedIn: 'the channel gates above, and the runner (apps/cloud-runner/src/look-back.ts, through `enabledFeatures` of its heartbeat): nothing is kept of a step, and no chat is looked back at by itself; the web app through useFlag',
  },
  {
    key: 'cloud.folder_download',
    description:
      'A folder of a workspace as one .zip file (LST): while on for an organisation, **Download as .zip** stands in the menu of a folder in the Explorer and in the notice of a folder that a chat names or that holds the files of a chat. At most 10,000 files and 2 GiB. Whoever sees the workspace may download each of its files already, and gets no other one this way. Off: 403 FEATURE_DISABLED for its channel; files are downloaded one by one, as before.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2027-01-02',
    expires: '2027-06-28',
    gates: { rpcChannels: [RPC_CHANNELS.file.EXPORT_FOLDER] },
    enforcedIn: 'the channel gate above; the web app through useFlag',
  },
  {
    key: 'cloud.stacked_prs',
    description:
      'A large change as a stack of pull requests (PRQ-10): while on for an organisation, the coordinator of a workstream can plan a change in parts, each one the work of an agent whose branch stands on the branch of the part before it and whose pull request goes into that branch, on a card that a person changes and starts. It can take a large branch apart the same way. The app keeps the parts above up to date when one below changes, moves them when one is merged, and **Merge stack from below** merges each pull request when it is ready; only a person with the right to merge presses it. Off: 403 FEATURE_DISABLED for its channel, no stack is offered or moved from the next heartbeat on, and no part is merged by itself before the one below it; its threads and pull requests stay as they are.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2027-01-01',
    expires: '2027-06-28',
    gates: { rpcChannels: [RPC_CHANNELS.threads.STACK_ACTION] },
    enforcedIn: 'the channel gate above, and the runner (apps/cloud-runner/src/stacked-prs.ts, through `enabledFeatures` of its heartbeat): the coordinator has no tool for stacks, no stack starts, and nothing is moved; the pages show what the runner says',
  },
  {
    key: 'cloud.rule_sets',
    description:
      'Named sets of rules (CTL-6): while on for an organisation, whoever may manage them says in a set what differs from the organisation (models, permission mode, approvals, network, sources, skills, secrets, threads, merging, sharing, size) and gives it to repositories, groups, workspaces, scheduled tasks, automations and the doors for threads from outside. Where several meet, the strictest counts for each rule. Off by default, until the release notes say it. Off: 403 feature_disabled for its routes, no set holds for anybody, and a runner lets go of what it held with its next heartbeat; the sets and where they were given stay stored.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: Object.keys(RULE_SET_ROUTES) },
    enforcedIn: 'modules/rule-sets/switch.ts (ruleSetsOn: the heartbeat and the start of a runner, the signed answer for it, and each rule that the platform holds itself), per organisation; the web app through useFlag',
  },
  {
    key: 'cloud.identity_tokens',
    description:
      'Short-lived sign-in to a cloud account (MCH-13): while on for an organisation, whoever may manage its secrets says for which repositories or sets of rules commands may sign in to Amazon, Google, Azure, Vault or another place, and a command in a workspace gets a token for it that lasts minutes, so that no key is saved. The two public documents with which a cloud checks a token are there while it is on for anybody. Off by default, until the release notes say it. Off: 403 feature_disabled for its routes, no new token, and a running workspace takes its tokens away with its next heartbeat; what was allowed stays stored, and a token that was given stays good until its end (an hour at most).',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: Object.keys(CLOUD_SIGN_IN_ROUTES) },
    enforcedIn: 'modules/cloud-sign-ins/switch.ts (identityOn: the heartbeat and the start of a runner, and each token for it) and modules/cloud-sign-ins/handlers.ts (the two public documents), per organisation; the web app through useFlag',
  },
  {
    key: 'cloud.message_rules',
    description:
      'Rules for messages (CTL-13): while on for an organisation, what people write to an agent, what they attach, the files that it reads and the results of its commands and sources are checked before they go to a model: for personal data, keys, own words and patterns, subjects, files by their name, and by a checking service of the organisation. A rule only writes it down, hides it, asks the person or refuses it. Off by default, until the release notes say it. Off: 403 feature_disabled for its routes, and nothing is checked, in a running workspace from its next heartbeat on; the rules and their record stay stored.',
    owner: OWNER,
    needsAi: true,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: Object.keys(MESSAGE_RULE_ROUTES) },
    enforcedIn: 'modules/message-rules/switch.ts (messageRulesOn: the signed answer for a runner, the chat that needs no workspace, and the record), per organisation; apps/cloud-runner/src/message-rules holds the rules where the agent works; the web app through useFlag',
  },
  {
    key: 'cloud.plugin_rules',
    description:
      'Rules for plugins (CTL-14): while on for an organisation, an administrator says which plugins its agents may use (all, only those of its list, or none), gives plugins to everybody or recommends them, forbids others, and takes over new versions after reading what they change. A workspace uses only a copy whose files are the ones that were taken over, and the desktop app does the same for work in repositories of the organisation. Off by default, until the release notes say it. Off: 403 feature_disabled for its routes, and every plugin is used as it lies, in a running workspace from its next heartbeat on; the list and its versions stay stored.',
    owner: OWNER,
    needsAi: true,
    killSwitch: false,
    defaultOn: false,
    created: '2027-01-01',
    expires: '2027-06-29',
    gates: { routes: Object.keys(ORG_PLUGIN_ROUTES) },
    enforcedIn: 'modules/org-plugins/switch.ts (pluginRulesOn: the signed answer for a runner, the copies that it fetches, and the daily look), per organisation; packages/shared/src/plugins/rules.ts holds the rules where plugins load; the web app through useFlag',
  },
  {
    key: 'cloud.settings_api',
    description:
      'The settings of an organisation through the API (CLI-10): while on for an organisation, a token with the scopes of the settings reads, makes, changes, deletes and checks its settings, one shape for all of them, and the pages say what is kept in code. Off by default, until the release notes say it. Off: 403 feature_disabled for its routes; nothing that was set goes away, and the pages say nothing about code.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: Object.keys(SETTINGS_API_ROUTES) },
    enforcedIn: 'the routes alone; the switch of what a setting is about holds besides (modules/settings-api/call.ts); the web app through useFlag',
  },
  {
    key: 'cloud.languages',
    description:
      'The app in other languages (EVR-5): while on for an organisation, each of its people chooses the language of the app under Account, an owner or admin the one it starts with, and pages, dates, numbers and emails follow. The languages are translated by a machine and checked by a program; the page of the languages says who has read them. Specs and Studio stay in English. Off: everything is in English for everybody, and what was chosen stays stored.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['orgs.language.get', 'orgs.language.set'] },
    enforcedIn: 'languages/index.ts (myLanguages: what me.get says, and that nobody chooses one; the language of an email); the web app shows English while me.get names no languages',
  },
  {
    key: 'cloud.previews',
    description:
      "Preview addresses (SHW-1): an app that runs in a workspace gets an address of its own, which people of the organisation open after they signed in. They share it with a click, comment on it, and find it in the pull request (SHW-2). Off by default until the preview domain and its certificate are there (PLATFORM_PREVIEWS_ADDRESS); it is turned on for one organisation at a time. While it is off nobody makes an address, those that were made lead nobody to an app (within seconds, also for who has one open), and the runners refuse what still comes; when it is on again they work as before.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-30',
    expires: '2027-06-20',
    gates: { routes: ['previews.create', 'previews.list', 'previews.apps', 'previews.update', 'previews.end', 'previews.listAll', 'previews.endMany', 'previews.rules', 'previews.saveRules'] },
    enforcedIn: 'modules/previews/door.ts, handlers.ts (previews.open and previews.unlock) and making.ts (runner.previews.create), and the runner, through the heartbeat (apps/cloud-runner/src/previews.ts)',
  },
  {
    key: 'cloud.shared_chats',
    description:
      'One chat of a workspace, shared with people or groups of the organisation (SHW-4): they read along on a page of its own, or write in it, without a place in the workspace and without seeing anything else of it; their page is a copy that the workspace sends, without secrets and without what was left out. Off by default, until the release notes say it. Off: nobody shares, reads or writes that way (403 feature_disabled) and the workspaces send nothing; what is shared stays as it is, and whoever shares it can still end it.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['sharedChats.ofChat', 'sharedChats.look', 'sharedChats.whom', 'sharedChats.give', 'sharedChats.hide', 'sharedChats.open', 'sharedChats.entries', 'sharedChats.file', 'sharedChats.say', 'sharedChats.answer'] },
    enforcedIn: 'cowork/shares/runner.ts, for what the runners send and get (runner.sharedChats.*); sharedChats.list, take, end and the rules work whatever this says; the web app through useFlag',
  },
  {
    key: 'cloud.repository_rights',
    description:
      'Which repositories a person sees (CTL-5): an owner or admin chooses between the list that the organisation connected, the same for everybody, and what each person may read at GitHub, GitLab, Azure DevOps or Bitbucket with their own account, asked again at each opening and every hour. With the second one a workspace is closed for whoever may not read one of its repositories, unless an owner allows it by name. Off by default, until the release notes say it. Off: the list holds for everybody, as before, so workspaces that were closed for somebody open again; what was chosen stays stored.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['repositoryRights.mine', 'repositoryRights.look', 'repositoryRights.closed', 'workspaces.access.allow'] },
    enforcedIn: 'modules/repository-rights/rule.ts (repositoriesBy, which every list, door and job asks) and git.settings.update; the web app through useFlag',
  },
  {
    key: 'cloud.web_editor',
    description:
      'The editor that developers know, in the browser (SHW-6): whoever may change files and use the terminal in a workspace opens an open build of VS Code there, at a file, a thread or the changes, each person with their own settings and extensions, which come along into their next workspace. A workspace gets it when somebody opens it for the first time. It needs the preview domain (PLATFORM_PREVIEWS_ADDRESS). Off by default, until the release notes say it. While it is off nobody opens one (403 feature_disabled), its addresses lead nowhere within seconds, and the runners end those that run; the settings that people have are kept, and each person can have theirs forgotten.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['webEditor.state', 'webEditor.open', 'webEditor.close'] },
    enforcedIn: 'modules/previews/door.ts and handlers.ts (previews.open), for the addresses of the kind editor, and the runner, through the heartbeat (apps/cloud-runner/src/web-editor/way.ts); webEditor.forget works whatever this says',
  },
  {
    key: 'cloud.page_edits',
    description:
      "A page changed by hand in the Browser panel (SHW-5): after Select element a small panel changes the element's words, size, weight, colours, spaces, width, corner and place on the page, and only there. The list goes to the chat, and the agent writes it into the code. Off: Select element puts the element into the message box, as before, and the agent has no `check-edits`.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { rpcChannels: [C.browserPane.LOOK_AT_ELEMENT, C.browserPane.PAGE_EDITS, C.browserPane.EDIT_PAGE, C.browserPane.EDIT_PICTURES] },
    enforcedIn: 'the channel gates above, and the runner, through the heartbeat (apps/cloud-runner/src/handlers.ts and browser.ts: a pick answers without what can be changed, and the browser tool has no check-edits)',
  },
  {
    key: 'cloud.code_completion',
    description:
      "Suggestions while somebody types in the app's code editor (SHW-7): grey text after the cursor that a small model of the workspace's AI connection writes, taken with Tab. What it costs is the person's use and counts in the budgets. Off: the editor asks no model and shows nothing of it, and Settings, AI has no section for it.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { rpcChannels: [C.workbench.COMPLETE_CODE, C.settings.GET_CODE_COMPLETION, C.settings.SET_CODE_COMPLETION] },
    enforcedIn: 'the channel gates above, and the runner, through the heartbeat (apps/cloud-runner/src/code-completion.ts)',
  },
  {
    key: 'cloud.handoff',
    description:
      'A chat goes from the desktop app into a workspace and on there, with its folder, its commits and its changes (CLI-5), and back (CLI-6); and one list shows the chats and threads of the computer and of every cloud workspace (CLI-8). Off by default; it is turned on for one organisation at a time. While it is off the desktop app does not offer it, nothing can be sent, and what is on its way is not made into a chat (it is deleted after a day); no page names the list, and the runners tell nothing for it. Chats that moved before stay as they are.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-25',
    gates: { routes: ['chatMoves.targets', 'chatMoves.ask', 'chatMoves.begin', 'chatMoves.part', 'chatMoves.finish', 'chatMoves.get', 'chatMoves.look', 'chatMoves.out', 'chatMoves.content', 'allWork.list', 'allWork.waiting', 'allWork.answer'] },
    enforcedIn: 'modules/chat-moves/service.ts (the job chat_moves.take), out.ts (the file that a runner stores), and cowork/all-work/service.ts (what a runner tells), and the runner, through the heartbeat (apps/cloud-runner/src/chat-moves.ts and all-work.ts)',
  },
  {
    key: 'cloud.local_folder',
    description:
      "A chat in the cloud works with folders of its person's own computer (CLI-7): the desktop app shares them for a time, asks at the computer before each command, and opens the line itself. Only the person's own chats, and only as far as the organisation's rule allows (off until an administrator changes it). Off: no computer connects, no chat has the tools, and what was shared stops.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['computers.list', 'computers.share', 'computers.rules', 'computers.saveRules'] },
    enforcedIn: 'modules/computers/service.ts (each call of a workspace, and every line of a computer every ten seconds), and the runner, through the heartbeat (apps/cloud-runner/src/computers.ts); computers.stop works whatever this says',
  },
  {
    key: 'cloud.tunnels',
    description:
      "SSH into a workspace, and its ports, from a person's own computer (CLI-4): nexgile cloud ssh, forward and ssh-config, through a line of the platform, for whoever may change files and use the terminal there. Off by default; it is turned on for some organisations first.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['tunnels.open', 'tunnels.rules', 'tunnels.saveRules'] },
    enforcedIn: 'modules/tunnels/service.ts (every line when it is opened and every three seconds), and the runner, through the heartbeat (apps/cloud-runner/src/tunnels)',
  },
  {
    key: 'cloud.published_creations',
    description:
      'Creations with an address (SHW-3): whoever may change files in a workspace publishes a creation, for the people of the organisation, for named people, or for everybody with the link when an administrator allows it. It is shown from a copy that the platform keeps, so no workspace has to run; the next version goes to the same address, and visitors can keep notes with it. Off by default until the owner turns it on; off, no address opens and nothing is deleted.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['publications.look', 'publications.publish', 'publications.ofCreation', 'publications.list', 'publications.get', 'publications.update', 'publications.rules', 'publications.saveRules'] },
    enforcedIn: 'modules/publications/visits.ts (every route of a visitor, by the organisation of the page), and the runner, through the heartbeat (apps/cloud-runner/src/publications.ts); publications.end works whatever this says',
  },
  {
    key: 'cloud.push',
    description:
      "Messages on a phone or a computer while the web app is closed, and the app put on a phone (EVR-1): a person allows them in a browser under Account, Notifications, chooses which kinds and when it is quiet, and answers a question with two short answers in the message itself. For a person it is on as soon as it is on for one of their organisations; only the messages of those are sent. Off: no page offers it, the browser takes its service worker away at the next visit, 403 feature_disabled for the settings of an organisation and for an answer, and nothing is sent, not even what waited.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-30',
    expires: '2027-06-28',
    gates: { routes: ['orgs.push.get', 'orgs.push.set', 'orgs.pushMessages.answer'] },
    enforcedIn: 'notifications/push/handlers.ts (the routes of a person), notifications/push/queue.ts (whether a message is made) and notifications/push/sender.ts (again before it is sent), per organisation',
  },
  {
    key: 'cloud.prompt_hints',
    description:
      'A line under the message box when a first message leaves out something important, such as which code it is about, what goes wrong or how to check the result (EVR-6), with a small form for the text. Worked out by rules in the browser: no model, no request, nothing stored. Each person can end it for good. Off: the message boxes are as before.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: {},
    enforcedIn: 'the web app alone (apps/web/src/host/feature-flags.ts for a chat in a workspace, WebPromptHint and DirectChat for the boxes outside of one): there is no route behind it',
  },
  {
    key: 'cloud.data_agent',
    description:
      'Databases and warehouses of the organisation that a chat can ask (WIS-4): Snowflake, BigQuery, Databricks, Amazon Redshift, PostgreSQL and SQL Server under Settings, Databases. The platform asks them, reading only, with limits, hidden columns and a record of every question; a workspace gets rows and never the password. Off: nothing can be connected, asked or read there, a chat has no tools for it, and no database is called; the connections stay.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['data.list', 'data.create', 'data.get', 'data.update', 'data.delete', 'data.check', 'data.tables', 'data.table', 'data.ask', 'data.estimate', 'data.questions', 'data.question', 'data.costs', 'data.workspaceQuestions', ...Object.keys(DATA_ACROSS_ROUTES), 'data.notes', 'data.addNote', 'data.updateNote', 'data.deleteNote', 'data.askAgain', 'data.pages', 'data.keepPage', 'data.page', 'data.updatePage', 'data.deletePage', 'data.openPage', 'data.readChanges', 'data.useNumber', 'data.places', 'data.addSchedule', 'data.updateSchedule', 'data.deleteSchedule', 'data.sendNow', 'data.people', 'data.putPerson', 'data.tryRows', 'data.putMyAccount', 'data.beginMyAccount', 'data.deleteMyAccount'] },
    enforcedIn: 'the route gates above, data-connections/runner-routes.ts and the runner (databases.ts: a chat is told of none, can ask none and has no tool) and data-connections/jobs.ts (nothing is checked, read or asked by the clock)',
  },
  {
    key: 'cloud.company_map',
    description:
      'The company map (#2424): one meaning of things, links, numbers and words for the whole organisation, and questions that go to several sources at once. Off: no page, route, tool or job of it answers, no model and no source is asked for it, and chats, Studio and Specs work as before; what was written stays.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2027-01-01',
    expires: '2027-06-29',
    gates: { routes: [...Object.keys(SPECS_MAP_WORD_ROUTES), ...Object.keys(COMPANY_MAP_ROUTES), ...Object.keys(COMPANY_MAP_CHANGE_ROUTES), ...Object.keys(COMPANY_MAP_PAPER_CHANGE_ROUTES), ...Object.keys(COMPANY_MAP_VERSION_ROUTES), ...Object.keys(COMPANY_MAP_TOUR_ROUTES), ...Object.keys(COMPANY_MAP_WORD_ROUTES), ...Object.keys(COMPANY_MAP_VALUE_ROUTES), ...Object.keys(COMPANY_MAP_FILE_ROUTES), ...Object.keys(COMPANY_MAP_HOME_ROUTES), ...Object.keys(COMPANY_MAP_NUMBER_ROUTES), ...Object.keys(COMPANY_MAP_WATCHED_ROUTES), ...Object.keys(STUDIO_COMPANY_MAP_ROUTES), ...Object.keys(COMPANY_MAP_GRAPH_ROUTES), ...Object.keys(COMPANY_MODEL_ROUTES), ...Object.keys(COMPANY_NOTE_ROUTES), ...Object.keys(MAP_ASK_ROUTES), ...Object.keys(MAP_DRAFT_ROUTES), ...Object.keys(MAP_LEADS_ROUTES), ...Object.keys(MAP_MATCH_ROUTES), ...Object.keys(MAP_QUALITY_ROUTES), ...Object.keys(MAP_WRONG_ROUTES), ...Object.keys(DATA_ACROSS_ROUTES), 'data.readChanges', 'data.useNumber', 'data.costs', 'companySources.list', 'companySources.found', 'companySources.create', 'companySources.takeIn', 'companySources.apart', 'companySources.get', 'companySources.update', 'companySources.delete', 'companySources.join', 'companySources.separate', 'companySources.tables', 'companySources.table'] },
    enforcedIn: 'the route gates above, the page of the company map in the web app, company-map/events.ts (an open page hears nothing more), company-map/sources/jobs.ts (no database becomes a source), company-map/drafting/jobs.ts (the agent that drafts the map asks nothing and writes nothing), company-map/watch/jobs.ts (no source is looked at, no entry is stopped, and nobody counts where two systems differ), company-map/files/home/jobs.ts and run.ts (no repository is asked, and nothing goes there), modules/api-tokens/handlers.ts (no token is made that may ask numbers), company-map/notes/jobs.ts (no note and no term is read), company-map/quality/jobs.ts (no question with a known answer is asked), company-map/wrong/jobs.ts (no answer that somebody called wrong is looked at), company-map/watched-numbers/clock.ts (USE-6: no watched number is asked, nobody is told, and no task can wait for one. What was due meanwhile is left out) and company-map/matches/jobs.ts (no two lists are matched, and no kept pair is made again); data-connections/rows-handlers.ts and handlers.ts (ACR-5: who sees which rows of a database can be chosen only while it is on. A rule that was chosen holds on, and whoever looks after it can change it); company-map/across/runner-routes.ts and the runner\'s heartbeat (ACR-3: a chat has no company_map_search, company_map_read and data_ask, and no question goes over several sources; the questions that were asked stay readable); the same routes and the chat of the web app (USE-1: no word is asked back, "@" offers nothing of the map, and nothing on a card of before can be pressed on); data-connections/pages.ts, pages-handlers.ts and clock.ts (USE-3: a page over the map is there for nobody, none is made, and its orders by the clock wait until the switch is on again); data-connections/env.ts, handlers.ts, runner-routes.ts and jobs.ts (ACR-8: a connection to Salesforce, SAP, ServiceNow or Microsoft Dynamics cannot be made, is in no list, and is not asked, read or checked; it stays and comes back with the switch); data-connections/turns.ts and handlers.ts (ACR-9: a source has no budget over all who ask it, and each copy of platform-api has its own share, as before), and cowork/chat/data/env.ts (USE-4: the bot of a chat program takes a question for a number as work, and a channel has no such setting), and mcp/company-map/access.ts with mcp/auth.ts and modules/oauth/handlers.ts (USE-8: other AI tools have no tools for the map, no sign-in is asked for the rights to them, and the program in the terminal is told that there is nothing to ask), company-map/ask/places.ts (USE-2: it hears that the map is off there); specs/map-words/jobs.ts (USE-5: no document of Specs is read for the words of the map), specs/terms.ts (no term, prompt, check, report or export says a word of it) and specs/github/routes.ts (no project can show its guests the words)',
  },
  {
    key: 'cloud.repository_wiki',
    description:
      'A wiki for each repository, written by the agent, that keeps itself up to date (WIS-3): pages that say what the code is, how its parts work together, how to start and test it and where to begin, with the lines behind each sentence; after a push the pages whose lines changed are written again. Off: no page can be read or written, no thread or program is given one, and nothing is asked of a model; the pages stay.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-30',
    expires: '2027-06-27',
    gates: { routes: ['wiki.list', 'wiki.org.get', 'wiki.org.put', 'wiki.get', 'wiki.page.get', 'wiki.search', 'wiki.write', 'wiki.stop', 'wiki.settings.put', 'wiki.delete', 'wiki.page.put', 'wiki.page.decide', 'wiki.pullRequest'] },
    enforcedIn: 'the route gates above, wiki/jobs.ts (nothing is begun, and a run stands still), wiki/pushes.ts (no push is noted), wiki/runner-routes.ts and the runner (repository-wiki.ts: a chat is told nothing and has no tool), and mcp/tools/read-repository-wiki.ts (not listed, feature_disabled)',
  },
  {
    key: 'cloud.pull_request_page',
    description:
      'Pull requests in Cowork (PRQ-4): a list of the open ones of the connected repositories on GitHub, GitLab, Azure DevOps and Bitbucket that a person may open there, with what waits for them, and a page that shows one with its text, commits, checks and changed files, and with an explanation that the model of the organisation writes. There a person also asks about the change, writes comments, sends a review, approves and merges in their own name, and lets an agent repair something (PRQ-5). Off by default until the owner turns it on; while off the list and the page are not there, no Git host is asked for them, and everything is as before.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-28',
    gates: { routes: ['pullRequests.list', 'pullRequests.look', 'pullRequests.find', 'pullRequests.get', 'pullRequests.commits', 'pullRequests.files', 'pullRequests.differences', 'pullRequests.search', 'pullRequests.picture', 'pullRequests.readFiles', 'pullRequests.explanation', 'pullRequests.explain', 'pullRequestReview.ask', 'pullRequestReview.deleteDraft', 'pullRequestReview.get', 'pullRequestReview.merge', 'pullRequestReview.questions', 'pullRequestReview.repair', 'pullRequestReview.save', 'pullRequestReview.saveDraft', 'pullRequestReview.send', 'pullRequestReview.talk'] },
    enforcedIn: 'the route gates above, pull-requests/jobs.ts (no Git host is asked), pull-requests/explain/run.ts and pull-requests/ask/run.ts (no model is asked), pull-requests/review/send.ts (nothing is sent) and pull-requests/events.ts (nothing that a host tells is noted)',
  },
  {
    key: 'cloud.thread_machines',
    description:
      "Threads on machines of their own (MCH-1, MCH-2): while on for an organisation, a workstream has the setting Threads work on and the coordinator starts its threads there: a thread of a workspace gets a machine that starts with a copy of the workspace's disk, so that threads that build and test at the same time do not take each other's memory and ports. Off by default, because every such machine costs what a workspace costs. Off: 403 feature_disabled for a new one; those that are there go on, stop, and are deleted when their thread is over, and all threads work in the workspace as before.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-30',
    expires: '2027-06-20',
    gates: { routes: ['threadMachines.start'] },
  },
  {
    key: 'specs.enabled',
    description: 'The Specs product: every Specs route and the Specs area of the web app.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: CREATED,
    gates: { routes: SPECS_ROUTE_IDS },
  },
  {
    key: 'specs.coediting',
    description: 'Joining the co-editing channel of a spec document (SPC-02); while off, documents open read-only.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: CREATED,
    enforcedIn: 'specs/collab: the ticket route (every ticket `read`) and each room every 10 s (write connections turn read-only, `feature_disabled`)',
  },
  {
    key: 'specs.mcp',
    description: "The MCP endpoint (HND-01): while off it answers 503 mcp_disabled with Retry-After: 60 before checking the token.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: CREATED,
    enforcedIn: 'mcp/gate.ts, in front of the route binder (with the whole Specs product, `specs.enabled`)',
  },
  {
    key: 'specs.oauth_registration',
    description:
      'New OAuth clients (HND-06): while off, dynamic registration answers 503 temporarily_unavailable in the OAuth error body, and authorize shows the error page (registration_disabled) to a client ID metadata document it has not stored yet. Clients already stored, their grants and the desktop app keep signing in, refreshing and verifying.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-02',
    // Not `gates.routes`: the binder would answer 403 feature_disabled, which OAuth clients do not read (RFC 7591 §3.2.2)
    enforcedIn: 'modules/oauth/handlers.ts (oauth.register, and oauth.authorize through client-lookup.ts)',
  },
  {
    key: 'specs.agent_drafting',
    description:
      "Agent drafting and checks of specs (SAG-01): while off, new agent jobs answer 403 feature_disabled, a queued job ends refused without reaching a runner, a running one is cancelled within 10 seconds, and agents' suggestions are refused.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: CREATED,
    gates: { routes: ['specs.agentJobs.create'] },
    enforcedIn: "specs/agent-jobs (the dispatcher before each runner call and while it waits) and specs/suggestions.ts (agents' suggestions)",
  },
  {
    key: 'specs.agent_chat',
    description:
      'Ask the agent (SAG-09): while off, starting a chat and sending a message answer 403 feature_disabled and a streaming answer is cancelled within 30 seconds. Reading chats, applying proposals and deleting chats keep working.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-04',
    gates: { routes: ['specs.agentChats.create', 'specs.agentChats.send'] },
    enforcedIn: 'specs/agent-chat (the send path, and the turn that streams)',
  },
  {
    key: 'specs.agent_writes',
    description:
      "The Ask the agent chat writes as suggestions (AGT-2): while off, a chat turn's token reads only (specs:read), so the agent cannot suggest, comment or propose through its Specs tools, and a turn already running gets forbidden from them within 10 seconds; its answers still carry proposals a person applies by button, as before.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: "specs/agent-chat/turns.ts (the scope of a turn's token) and mcp/agent-turn.ts (each write of a turn's token)",
  },
  {
    key: 'specs.coding_agent_writes',
    description:
      "CAG-1's write tools for coding agents (create_work_item, update_work_item, create_knowledge_note, suggest_knowledge_change, create_feedback_theme): while off, each answers feature_disabled before it reads or writes anything. The other MCP tools, and the same changes in the web app, keep working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'mcp/tools/coding-agent-writes.ts (each call of the five tools, per organisation and person)',
  },
  {
    key: 'specs.agent_chat_references',
    description:
      "Ask the agent's references (AGT-4): while off, a question that points the agent at items (the @ picker's chips, Add to chat) answers 403 feature_disabled, and a turn that starts leaves the items of its question out of the prompt. Questions without them, and the chat itself, keep working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'specs/agent-chat/service.ts (the send path) and specs/agent-chat/turns.ts (the prompt of a turn that starts)',
  },
  {
    key: 'specs.agent_questions',
    description:
      'The Ask the agent Questions card (GRN-2): while off, a chat turn is not offered the Specs tool ask_questions (not listed, so a call answers forbidden), so the agent asks in its answer\'s text; cards already asked can still be answered or skipped.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'specs/agent-chat/turns.ts (the prompt), mcp/tools/index.ts (tools/list) and mcp/tools/ask-questions.ts (each call)',
  },
  {
    key: 'specs.agent_workflows',
    description:
      "The agent's guided workflows (GRN-1, Get started): while off, the Ask the agent chat is not offered the Specs tools get_workflow_state and set_workflow_state (not listed; a call answers feature_disabled), so a chat neither reads nor saves a workflow's progress, and the project's home shows neither Get started nor the next steps of a product's areas (RPL-4). Progress already saved is kept for when it is on again; the chat itself keeps working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'mcp/tools/index.ts (tools/list, and a call of an unlisted tool) and mcp/tools/workflow-state.ts (each call)',
  },
  {
    key: 'specs.agent_test_cases',
    description:
      "Draft test cases from Ask the agent (TST-2): while off, a chat turn is not offered the Specs tool propose_test_cases (not listed; a call answers feature_disabled), and the agent puts the cases in its answer's text instead. Proposals already made can still be created with Create drafts, while Tests (specs.tests) is on.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'specs/agent-chat/turns.ts (the prompt), mcp/tools/index.ts (tools/list, and a call of an unlisted tool) and mcp/tools/propose.ts (each call)',
  },
  {
    key: 'specs.agent_extract_work_items',
    description:
      "Extract work items from Ask the agent (WI-1): while off, the Specs tool propose_work_items refuses a call that names a source document (feature_disabled, saying to list the items in the answer instead), so the built-in skill Extract work items stops at its list. Work items proposed without a source, list_work_items, and Create on items proposed earlier keep working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'mcp/tools/propose.ts (each call with a source)',
  },
  {
    key: 'specs.agent_work_item_changes',
    description:
      "Work item changes proposed from Ask the agent (WI-2): while off, the Specs tool propose_work_item_changes is not listed to the chat and a call answers feature_disabled (saying to list the changes in the answer instead), so the built-in skills Phase planning and Duplicate check stop at their list. Review current phase's comments, list_work_items with its phases and dependencies, and Apply changes on proposals made earlier keep working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'mcp/tools/index.ts (tools/list), mcp/tools/propose.ts (each call)',
  },  {
    key: 'specs.agent_wireframes',
    description:
      "Wireframes proposed from Ask the agent (UX-1): while off, the Specs tool propose_wireframe is not listed to the chat and a call answers feature_disabled (saying to describe the screens in the answer instead), so the built-in skill Wireframe this requirement stops at its description. Wireframes already in documents, their embeds, their earlier versions and the suggestions made before keep working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'mcp/tools/index.ts (tools/list), mcp/tools/propose-wireframe.ts (each call)',
  },

  {
    key: 'specs.agent_chat_attachments',
    description:
      "Files attached to Ask the agent questions (AGT-4.2): while off, a new upload and a question that sends files answer 403 feature_disabled, a turn that starts leaves the files of its question out of the prompt, and the agent's read_chat_attachment finds nothing. Files already attached can still be listed, opened and deleted; the chat itself keeps working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn:
      'specs/agent-chat/attachments.ts (the upload route), specs/agent-chat/service.ts (the send path), specs/agent-chat/turns.ts (the prompt of a turn that starts) and mcp/tools/read-chat-attachment.ts',
  },
  {
    key: 'specs.agent_chat_skills',
    description:
      "Skills in Ask the agent (AGT-3): while off, a question that chooses a skill answers 403 feature_disabled, a turn that starts leaves the chosen skill and the list of the project's skills out of the prompt, and the agent's list_skills and read_skill answer feature_disabled. Questions without a skill, the chat itself and the Skills tab keep working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'specs/agent-chat/service.ts (the send path), specs/agent-chat/turns.ts (the prompt of a turn that starts), mcp/tools/list-skills.ts and mcp/tools/read-skill.ts',
  },
  {
    key: 'specs.skill_rules',
    description:
      "Skill rules (SSK-2.2): while off, the Specs agent's writes in a chat turn are not refused with rules_not_read, a turn's prompt neither lists the rules nor carries the writing rules of the document it is about, and Draft and Refine jobs leave the team's writing rules out of their prompt. Skills, their rules in the front matter and the Rules dialog keep working; the agent still reads skills when it chooses to. Also off in effect while specs.agent_chat_skills is off for chats (the agent could not read a skill then).",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-19',
    enforcedIn: 'mcp/turn-rules.ts (the refusal in suggest_spec_change and the propose_ tools), specs/agent-chat/turns.ts (the prompt of a turn that starts), specs/agent-jobs/dispatcher.ts (the prompt of a Draft or Refine job)',
  },
  {
    key: 'specs.agent_chat_sharing',
    description:
      "Chats shared on work items (AGT-6): while off, Share on a work item answers 403 feature_disabled and the agent's read_shared_chats answers feature_disabled. The chats already shared stay on their items, where people read them and their owners unshare them.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'specs/agent-chat/shares.ts (shareChat) and mcp/tools/read-shared-chats.ts',
  },
  {
    key: 'specs.agent_chat_models',
    description:
      "Choosing the model of an Ask the agent chat (AGT-7): while off, the list of models answers 403 feature_disabled and so does starting or changing a chat with a model; every turn answers on the organisation's default connection, whatever its chat names. The choice stays on the chat and is used again once the switch is back on.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    gates: { routes: ['specs.agentModels.list'] },
    enforcedIn: 'specs/agent-chat/models.ts (the list, a chat\'s model, and the turn in turns.ts)',
  },
  {
    key: 'specs.agent_plan_first',
    description:
      "Plan first in Ask the agent (GRN-7): while off, the question box has no Plan first switch, and a question sent with planOnly answers 403 feature_disabled (rather than being answered with writes the person did not want). Questions sent with it before keep their read-only answers; an answer to their cards still carries out the pick.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'specs/agent-chat/service.ts (the send), specs/agent-chat/queue.ts (a waiting question when it starts)',
  },
  {
    key: 'specs.agent_web_search',
    description:
      "Web search of the Ask the agent chat (AGT-8, ADR 0017): while off, search_web and read_web_page are not listed and answer feature_disabled, and a turn's prompt tells the agent web search is turned off here, so it says it cannot search. Organisation owners and admins also turn it off for their organisation (settings/specs-web-search).",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'mcp/tools/web.ts (search_web, read_web_page), mcp/tools/index.ts (their listing) and specs/agent-chat/turns.ts (the prompt of a turn that starts)',
  },
  {
    key: 'specs.agent_helpers',
    description:
      "The helpers of an Ask the agent answer (LIV-3): while off, an answer that starts has none: the agent is not offered ask_helpers and does all the reading itself. Organisation owners and admins also set how many work at the same time, 0 to 4 (settings/agent-helpers).",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-28',
    enforcedIn: 'specs/agent-chat/turns.ts (the request of an answer that starts)',
  },
  {
    key: 'specs.open_repository',
    description:
      "Repositories the agent opens on demand (RPO-5): while off, a project's agent reads its five main repositories only, open_repository is not listed and answers feature_disabled, and the chat, the prompt and each answer name the repositories that are not read. The agent workspaces give up the clones of the others at their next chat turn or job.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.search.code'] },
    enforcedIn: 'specs/agent-jobs/project-repositories.ts (what a turn, a job or a test run takes to its agent workspace), mcp/tools/open-repository.ts, mcp/tools/index.ts (its listing) and specs/code-repositories.ts (what the chat shows)',
  },
  {
    key: 'specs.search_all_code',
    description:
      "The search over the code of all of a project's repositories (RPO-5.2): while off, search_code_all is not listed and answers feature_disabled, and the agent opens a repository to look into it. Off as well while specs.open_repository is. The indexes stay on the agent workspaces' disks.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.search.code'] },
    enforcedIn: 'specs/agent-jobs/project-repositories.ts (searchesAllCode), mcp/tools/search-code-all.ts, mcp/tools/index.ts (its listing) and specs/agent-chat/turns.ts (what the prompt says)',
  },
  {
    key: 'specs.code_releases',
    description:
      "The code of a project's releases (RPO-10): while off, open_code_release and compare_code_releases are not listed and answer feature_disabled, the agent reads the default branches only, and the links and the coverage of a document that describes a release are not checked (what was found stays, and says since when). No agent workspace checks a release out; those on the disks go after 7 days.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'mcp/tools/code-releases.ts, mcp/tools/index.ts (their listing), specs/agent-chat/turns.ts (the prompt of a turn that starts) and specs/design-docs/link-check.ts',
  },
  {
    key: 'specs.agent_chat_queue',
    description:
      'Queue or steer a message while the Ask the agent answer streams (AGT-9): while off, a send with delivery while an answer streams answers 403 feature_disabled (the box shows Ask only, turned off, as before). Messages already waiting are not asked: when their turn would start they end failed / feature_disabled, and can be removed.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'specs/agent-chat/queue.ts (storeWaiting, startQueuedIn)',
  },
  {
    key: 'specs.run_in_cloud',
    description:
      '"Run in cloud" from a work item (HND-02): while off, new cloud runs answer 403 feature_disabled and a queued run ends refused (feature_disabled) without reaching a runner; threads already running go on until a person stops them. The pictures of runs in pull requests are not shown.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: CREATED,
    gates: { routes: ['specs.cloudRuns.create'] },
    enforcedIn: 'handoff/ (createCloudRun for people and automations, the dispatcher before the runner call, and the picture that a pull request shows without a sign-in)',
  },
  {
    key: 'specs.automations',
    description: 'Cloud automation runs (SAG-04): new runs are skipped and running ones cancelled.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: CREATED,
    gates: { routes: ['specs.automations.create', 'specs.automations.addRecommended', 'specs.automations.enable', 'specs.automations.runNow', 'specs.automations.test'] },
    enforcedIn: 'automations/ (every run checks isEnabled before it starts and is skipped `feature_disabled`; the runs still going are cancelled)',
  },
  {
    key: 'specs.pr_sync',
    description: 'Pull request status sync and backfill (SPC-12); links keep their last state.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: CREATED,
    enforcedIn: 'specs/github/pr-sync.ts (the delivery subscriber, the read, backfill and PR comment jobs, the reconciliation and the activity subscribers)',
  },
  {
    key: 'specs.repo_sync',
    description: "SPC-13's export, import and apply routes (403 feature_disabled; downloads keep working) and SPC-09's link checks, path picker and RPO-1's check in the other repositories (links keep their last status).",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: CREATED,
    gates: { routes: ['specs.exports.create', 'specs.imports.create', 'specs.imports.apply', 'specs.designDocs.check', 'specs.designDocs.paths', 'specs.designDocs.coverageLeftOut', 'specs.designDocs.elsewhere'] },
    enforcedIn: 'specs/repo-sync/jobs.ts (a queued export fails with feature_disabled before it calls GitHub); specs/design-docs/jobs.ts (a queued link check does nothing)',
  },
  {
    key: 'specs.code_index',
    description:
      "The code index of workspaces' repositories (SAG-07): while off, a push enqueues no refresh, Rebuild index answers 403 feature_disabled, and agent jobs get no code snippets (searchCode answers null). Runners keep their index.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-02',
    gates: { routes: ['workspaces.codeIndex.rebuild'] },
    enforcedIn: 'code-index/push-events.ts (the push subscriber), code-index/refresh-job.ts (a queued refresh) and code-index/search.ts (searchCode)',
  },
  {
    key: 'specs.knowledge',
    description:
      "Knowledge files (SAG-02): while off, uploads, notes, retries, new links, and opening, publishing, keeping or copying something private (KNW-3) answer 403, files that finished uploading wait in processing (the ingest job looks again every 10 minutes), and the MCP tools and agent jobs find no knowledge; list, search, download and delete keep working. Turning it on again processes the waiting files.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-03',
    // Upload, notes, retry and new links answer 403 feature_disabled; list, search, download and delete keep working.
    gates: {
      routes: [
        'specs.knowledge.org.upload',
        'specs.knowledge.project.upload',
        'specs.knowledge.org.checkFiles',
        'specs.knowledge.project.checkFiles',
        'specs.knowledge.org.createNote',
        'specs.knowledge.project.createNote',
        'specs.knowledge.retry',
        'specs.knowledge.links.workItem.create',
        'specs.knowledge.links.document.create',
        'specs.knowledge.private.open',
        'specs.knowledge.private.publish',
        'specs.knowledge.private.keep',
        'specs.knowledge.private.copy',
      ],
    },
    enforcedIn: 'knowledge/ingest.ts (a queued ingest waits 10 minutes and looks again), knowledge/agent-context.ts (no agent snippets), the MCP tools search_knowledge and read_knowledge_file (nothing found) and specs/work-items/context.ts (WI-3: adding a knowledge file to a work item\'s Context answers 403; the other kinds keep working)',
  },
  {
    key: 'specs.personal_data',
    description:
      "Personal data in knowledge files, notes, comments and chats (DSI-6): while off, nothing is looked at and everything is stored as it is, as before DSI-6; files that already wait for a decision keep waiting and can still be decided. Turning it on again checks what was stored meanwhile.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    enforcedIn: 'knowledge/personal-data/policy.ts (personalDataOn: the ingest and index jobs, notes, comments, chats, the MCP tools and the job over older files ask it, per organisation)',
  },
  {
    key: 'specs.knowledge_scans',
    description:
      "Text recognition in scanned pages and images of the knowledge base (DRD-5): while off, no page is read, a scan keeps the warning that it has no text, correcting the text of a page answers 403 feature_disabled, and what was read or corrected before stays. Pages that came meanwhile are read once it is on again.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.knowledge.pages.correct'] },
    enforcedIn: 'the route gate of the correction, knowledge/ingest.ts (withPages: the ingest job queues no reading) and knowledge/recognise-job.ts (a queued run ends, and knowledge.recognise_due queues none), per organisation',
  },
  {
    key: 'specs.knowledge_images',
    description:
      "Knowledge images for the agent (KB-1): while off, view_knowledge_image answers an image's name, size and description without the image (notShown: disabled). Uploading images, their previews and their search keep working (specs.knowledge governs those).",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-19',
    enforcedIn: 'mcp/tools/view-knowledge-image.ts (each call, per organisation)',
  },
  {
    key: 'specs.knowledge_old_files',
    description:
      "Old Office files and saved emails (DRD-11): while off, .doc, .xls, .ppt, .rtf, OpenDocument, .msg and .eml are refused as they were before (415 unsupported_media_type, details.reason cannot_read_here), as knowledge and as files of a question to the agent; a sync leaves them out (unsupported_type), and what is attached to an email that is already here does not become files. The files that are here stay, are searched, and can be converted again. Without LibreOffice (the extract service's image has it) old Office files are refused in the same way whatever the switch says.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    enforcedIn: 'knowledge/object-class.ts olderFilesOff (each upload, through the object classes knowledge and agent_chat_attachment, and each file of a sync) and knowledge/attachments.ts (each job knowledge.attachments), per organisation',
  },
  {
    key: 'specs.knowledge_passwords',
    description:
      "Entering the password of a locked knowledge file (DRD-13): while off, the route answers 403 feature_disabled. A locked file is still named as one, with the advice to upload a copy without a password, and files that were opened before stay as they are.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.knowledge.unlock'] },
  },
  {
    key: 'specs.knowledge_long_files',
    description:
      'Very long knowledge files (DRD-12): while off, a PDF, a Word file and a text are read as a whole within one time limit, as before (a long one fails with timeout or too_large), and a file over KNOWLEDGE_FILE_MAX_BYTES is refused (413 payload_too_large) whatever its type. The files that are here stay, are searched and can be opened.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'knowledge/long-files.ts (each conversion, and through the object class knowledge each upload and each file of a sync), per organisation',
  },
  {
    key: 'specs.knowledge_copies',
    description:
      'Near-copies of knowledge files (REG-2): while off, no file is compared with the others, the groups of similar files answer 403 feature_disabled, and a file that a person said another one replaces is searched and shown like every other, for people and agents. What people decided stays, and holds again once it is on.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.knowledge.org.copies.list', 'specs.knowledge.project.copies.list', 'specs.knowledge.copies.compare', 'specs.knowledge.copies.decide'] },
    enforcedIn: 'the route gate, and knowledge/copies/switch.ts (copiesOn: the job knowledge.compare, the search and the lists of files ask it), per organisation',
  },
  {
    key: 'specs.knowledge_removals',
    description:
      "Deleting knowledge files because their original had to go (SRC-19): while off, the rule of a source deletes no file that is gone there and cannot be set (403 feature_disabled; it can be taken away), and Delete for legal reasons answers the same. A deletion that began goes on to its end, the report of what was removed stays open, and what was deleted for legal reasons is still not copied again.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.knowledgeRemovals.preview', 'specs.knowledgeRemovals.create'] },
    enforcedIn: 'the route gate, and knowledge/removal/switch.ts (removalsOn: the jobs knowledge.remove_gone and knowledge.removals_due and the setting of the rule ask it), per organisation',
  },
  {
    key: 'specs.knowledge_shared_sources',
    description:
      "One source for several projects (SRC-8): while off, an Owner or Admin can share no source with projects, take none from one and open none to everyone again, and the Admin of a project cannot ask for a source (403 feature_disabled). What is shared stays shared with the same projects and nobody else reads it: that is a rule of the database, which no switch turns off.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.knowledgeShared.projects.change', 'specs.knowledgeShared.ask'] },
    enforcedIn: 'the route gate, and knowledge/connections/routes.ts for a source that is started with projects',
  },
  {
    key: 'specs.knowledge_states',
    description:
      'Whether a knowledge file is a draft, valid or replaced (REG-3): while off, no file is read for words that say so, no list, search, prompt, source of a requirement or approval names a state, and setting one (or what the words of a connection mean) answers 403 feature_disabled. What people and sources said stays and shows again with the switch. A file that another one replaces is the switch specs.knowledge_copies.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.knowledge.state.set', 'specs.knowledgeConnections.states.get', 'specs.knowledgeConnections.states.set'] },
    enforcedIn: 'the route gate, and knowledge/states/switch.ts (statesOn: what reads the files, the lists, the search and the prompts ask it), per organisation',
  },
  {
    key: 'specs.knowledge_trust',
    description:
      'How much a source and its files count when two of them differ (SRC-16): while off, no list, search, prompt, tool or source of a requirement names a level, suggestions do not say what they are based on, and setting a level answers 403 feature_disabled. The levels that people gave stay and show again with the switch.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.knowledge.trust.set'] },
    enforcedIn: 'the route gate, and knowledge/trust/switch.ts (trustOn: the lists, the search, the prompts and the change of a source ask it), per organisation',
  },
  {
    key: 'specs.knowledge_mail',
    description:
      'Emails that people forward to a project (SRC-13): while on for an organisation, a project can have an address, and an email that an Editor or above sends there from their confirmed address becomes a knowledge file. The same for an address of the project for feedback (BTN-3), where the email of a member becomes a message in the inbox. Off by default until the mail service of the deployment was tried with real mail servers (#1104); nothing works without PLATFORM_INBOUND_MAIL_DOMAIN either. Off again: every email is refused at once, no address is made or shown, and the files that came stay.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-23',
    expires: '2027-06-20',
    gates: { routes: ['specs.knowledgeMail.make', 'specs.feedbackMail.make'] },
  },
  {
    key: 'specs.knowledge_labels',
    description:
      'The confidentiality labels of knowledge files (SRC-15): while off, no label is read from a source or from a file, no label is added, and nobody gives a file one (403 feature_disabled). The labels that files have and their rules stay in force, and an Admin can still change a rule: switching this off hands nothing to a model.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.knowledgeLabels.create', 'specs.knowledgeLabels.setOnFile'] },
    enforcedIn: 'the route gate, and knowledge/labels/switch.ts (labelsOn: the syncs, the connectors of SharePoint and Confluence and the reading of a file ask it), per organisation',
  },
  {
    key: 'specs.knowledge_threads',
    description:
      'Threads that people send from Slack and Microsoft Teams with Save to Specs (SRC-13): while on for an organisation, an Owner or Admin can connect a Slack workspace or Teams, and an Editor or above of a project can send a thread there. Off by default until it was tried with a real workspace and a real tenant (#1104). Off again: no chat is connected, and who chooses Save to Specs is told that it is turned off; the threads that came stay, and are kept as they are in the chat while specs.knowledge_connections is on.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-23',
    expires: '2027-06-20',
    enforcedIn: 'knowledge/threads/routes.ts (threadsOn: the messages from both chats, and connecting one in knowledge/connections/routes.ts), per organisation',
  },
  {
    key: 'specs.arriving_meetings',
    description:
      'Meetings that arrive by themselves from Microsoft Teams, Zoom and Google Meet (KNW-6): while on for an organisation, an Owner or Admin can connect such a place, and an Editor or above signs in there with their own account and chooses which of their meetings come to a project. Off by default until it was tried with a real account of each. While off nothing is looked for and nothing arrives; what came stays, and everybody can still stop what they chose and sign out.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-28',
    expires: '2027-06-25',
    enforcedIn: 'http/deps.ts (`meetings` of the connections: connecting, signing in, choosing and the look every 5 minutes ask it), per organisation',
  },
  {
    key: 'specs.restricted_sources',
    description:
      'Asking before text that rests on a restricted or labelled file goes on (TRC-9): while off, what an agent, a job or a program writes from such a file is shown to the project at once, as before, and nobody is asked before a document with the mark is shared, published, exported or shown to a guest. What waits already can still be decided on, documents keep their marks, and an Admin can still take one away.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'mcp/restricted.ts (askBefore), specs/agent-chat/service.ts (Create of a card), specs/agent-jobs/dispatcher.ts (holdReply) and specs/restricted/ways-out.ts (askBeforeSending), per organisation and person',
  },
  {
    key: 'specs.knowledge_left_out',
    description:
      'Taking out of a knowledge file what speaks to an AI and what nobody who opens the file sees (SRC-16): while off, a file that is read keeps these words in the text the agent gets, without a note. What was taken out before stays out until the file is read again.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'knowledge/left-out/leave-out.ts (leaveOutFor: whatever stores the text of a file or hands an attachment of a chat to the agent asks it), per organisation',
  },
  {
    key: 'specs.knowledge_outline',
    description:
      'The map of a long knowledge file for agents (TRC-8): while off, the tool read_knowledge_outline is not offered (403 feature_disabled), a search says nothing of further passages of a file, and neither an answer of the agent nor a suggestion says which chapters were not read. Searching and reading go on as before, also by a section that was named already.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: {},
    enforcedIn: 'mcp/tools/knowledge-outline.ts (knowledgeOutlineOn: the tool, its listing, and what is noted as read) and knowledge/outline/switch.ts (outlinesOn: the search, answers and suggestions), per organisation',
  },
  {
    key: 'specs.knowledge_chapters',
    description:
      "What an agent writes of the chapters of a long knowledge file (TRC-8), one sentence each, once for a version: while off, no such agent job is made, and the outline shows the headings alone. Sentences that were written stay, and show again once it is on. The job also needs specs.agent_drafting and the organisation's AI connection.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-23',
    gates: {},
    enforcedIn: 'knowledge/outline/describe-kind.ts (startDescribingChapters and authorize) and knowledge/outline/chapters.ts (chapterWords), per organisation',
  },
  {
    key: 'specs.knowledge_passages',
    description:
      'The exact passage of a citation (TRC-6): while off, the text of a knowledge file cannot be opened (403 feature_disabled), what an answer of the agent cites is not kept with its words, and the citations, sources and search hits lead to the list of files as before. Passages that were kept stay, and lead to their place again once it is on',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.knowledge.text'] },
    enforcedIn: 'the route gate, and knowledge/passages/switch.ts (passagesOn: what an answer of the agent cites asks it), per organisation; the web app links to the files as before',
  },
  {
    key: 'specs.knowledge_owners',
    description:
      "Who keeps a knowledge file, and questions to them about what a source says (TRC-5): while off, nobody can say who keeps a file or ask them (403 feature_disabled), no source is asked for owners, they are shown nowhere, no reply can be made a source and nobody is reminded. The questions that were asked stay as ordinary comments; nothing is deleted.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: {
      routes: ['specs.knowledge.owner.set', 'specs.knowledgeConnections.owner.set', 'specs.sourceQuestions.get', 'specs.sourceQuestions.ask', 'specs.sourceQuestions.list', 'specs.sourceQuestions.takeReply'],
    },
    enforcedIn: 'the route gate, and knowledge/owners/switch.ts (ownersOn: the lists of files, the sync of a source, the comment threads and the job specs.source_questions.remind ask it), per organisation',
  },
  {
    key: 'specs.knowledge_validity',
    description:
      "The days from which and until which a knowledge file or a quoted passage holds (TRC-4): while off, nobody can say them (403 feature_disabled), no text and no column of a source is read for them, they are shown nowhere and not told to the agent, the search is in the order it had before, and nobody is asked about a rule that ends. What was said stays, and counts again once it is on; what ended meanwhile is asked about then.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.knowledge.validity.set', 'specs.sources.validity.set', 'specs.knowledgeConnections.validity.set'] },
    enforcedIn: 'the route gate, and knowledge/validity/switch.ts (validityOn: the ingest, the lists, the search, the agents\' tools and prompts, the sources to check and the jobs knowledge.validity and knowledge.validity_read ask it), per organisation',
  },
  {
    key: 'specs.knowledge_withdrawals',
    description:
      "Withdrawn knowledge files (TRC-3): while off, a file whose original was archived, deleted or closed is searched and shown like before, for people and agents, with no date or reason; nobody can mark an uploaded file as withdrawn (403 feature_disabled), and nobody is asked whether what rests on such a file still holds. What was withdrawn stays so, and counts as withdrawn again once it is on.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.knowledge.withdrawal.set'] },
    enforcedIn: 'the route gate, and knowledge/withdrawals/switch.ts (withdrawalsOn: the lists, the search, the agents\' tools, the sources to check and the job knowledge.source_changed ask it), per organisation',
  },
  {
    key: 'specs.knowledge_source_permissions',
    description:
      'Who may read copied files, asked at their sources (SRC-6): while off, no SharePoint or Confluence is asked who may open its files. What was read before counts for 60 minutes; from then on those files are left out of every answer and cannot be opened by anyone, and new copies stay closed. Files that an Admin opened to chosen people or to everyone are not affected, and copying goes on.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'knowledge/readers/now.ts, daily.ts and knowledge/sync.ts (all three ask before they ask a source), per organisation',
  },
  {
    key: 'specs.knowledge_company_readers',
    description:
      'What a whole company, or anybody, may open at the source (SRC-7): while off, a link for people in the company, "Everyone except external users", "Everyone", "All Confluence users" and a Confluence space that is open without an account let nobody in here. The other readers of each file stay, and a file without any is closed. What was let in before ends when the source is asked again: for an answer after 60 minutes, everywhere within 24 hours.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'knowledge/readers/switch.ts (companyReadersOn: the sync, the daily reading and the check before an answer ask it before they ask a source), per organisation',
  },
  {
    key: 'specs.knowledge_connection_care',
    description:
      'Connections that nobody looks after (SRC-9): while off, no connection is checked on its own each day, nobody is told before or after its access ends, and nobody can say that they look after one (403 feature_disabled). Files that are read by whom SharePoint or Confluence names close 24 hours after a connection is let in no more, and not after seven days. Checking by hand, copying and what was stored stay as they are.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.knowledgeConnections.lookAfter'] },
    enforcedIn: 'the route gate, and knowledge/connections/access.ts (careOn: the jobs knowledge.connections_due and knowledge.connection_check, the check of the readers before an answer, and the closing of files ask it), per organisation',
  },
  {
    key: 'specs.source_changes',
    description:
      "What became of a requirement's quotes when a knowledge file changes (TRC-2): while off, the text of a replaced version is not kept, no new text is compared with what requirements quote from the file, and no automation is told of a changed file. Sources and what was found before stay; files whose text changed meanwhile are compared once it is on again.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.knowledge.versions.compare'] },
    enforcedIn: 'also specs/source-changes/switch.ts (sourceChangesOn: the conversion of a file, and the job knowledge.source_changed for each file; fileChangesShown: the sources to check, Still right, the count before an approval and what read_spec_document says), per organisation',
  },
  {
    key: 'specs.source_coverage',
    description:
      'Requirements without a source (TRC-7): while off, the project home says no number, the list of them answers 403 feature_disabled, the setting "Every requirement needs a source" is hidden and asks nothing, and neither the checks, nor the approval, nor the agent names a requirement without one. The setting and the sources stay as they are.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.sources.without'] },
    enforcedIn: 'also specs/source-coverage.ts (coverageOn, together with specs.requirement_sources: the home, the checks routes, the approvals, read_spec_document); the web app hides the setting, the finding and the filter',
  },
  {
    key: 'specs.knowledge_previews',
    description:
      "Inline previews of knowledge files (KB-1.3): while off, the preview route answers 403 feature_disabled and the Knowledge page says previews are turned off, with the file's download link. Lists, downloads, uploads and the agents' reads keep working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-19',
    gates: { routes: ['specs.knowledge.preview'] },
    enforcedIn: 'the route gate of specs.knowledge.preview (each request, per organisation and person)',
  },
  {
    key: 'specs.knowledge_documents',
    description:
      "Knowledge notes in the Specs editor (KB-3): while off, New note (and Create on a note the agent proposed, KB-4) writes a plain note (as before KB-3) and a note that has no document yet cannot be opened in the editor (403 feature_disabled). Notes that have a document keep being edited, commented on and indexed.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-19',
    gates: { routes: ['specs.knowledge.document'] },
    enforcedIn: 'the route gate of specs.knowledge.document, knowledge/files.ts createNote (each New note, per organisation and person), and agent-chat/proposals.ts createProposedNote (each note the agent proposed, KB-4)',
  },
  {
    key: 'specs.knowledge_drawings',
    description:
      "Descriptions of the pictures in knowledge files (DRD-8): while off, Describe the drawings, confirming, writing and taking away a description answer 403 feature_disabled, a job that waits ends feature_disabled, and view_knowledge_image does not show a picture inside a file (notShown: disabled). What was confirmed stays in the files' text, and converting a file again keeps it. Whether an organisation allows the agent to look at all is its own setting (off at first).",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-22',
    gates: { routes: ['specs.knowledge.pictures.describe', 'specs.knowledge.pictures.confirm', 'specs.knowledge.pictures.forget'] },
    enforcedIn: 'the route gate of the three changes, knowledge/pictures/describe-kind.ts (a job when it is asked for and when it starts) and mcp/tools/view-knowledge-image.ts (each call), each per organisation and person',
  },
  {
    key: 'specs.knowledge_folders',
    description:
      "Knowledge folders (KB-2): while off, making, renaming, moving and deleting a folder answer 403 feature_disabled, as do making a page below a page, writing in a folder, every move in the tree, and deleting something with everything below it and bringing it back (KNW-2), filing a file in a folder (an upload's, a note's or a move's folderId) and the agents' proposals to move knowledge (propose_move answers feature_disabled; applying one answers 403). The folders, the files in them and their folder paths keep showing, and a file can still be taken out of its folder.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-19',
    gates: { routes: ['specs.knowledge.org.folders.create', 'specs.knowledge.project.folders.create', 'specs.knowledge.folders.update', 'specs.knowledge.folders.delete', 'specs.knowledge.tree.createPage', 'specs.knowledge.tree.write', 'specs.knowledge.tree.delete', 'specs.knowledge.tree.restore', 'specs.knowledge.tree.purge', 'specs.knowledge.tree.move', 'specs.knowledge.tree.copy'] },
    enforcedIn: 'the route gate of the four folder changes and of pages inside pages (KNW-2), knowledge/routes.ts (a folderId of an upload, a note or a PATCH), mcp/tools/propose.ts (propose_move of a knowledge file or folder) and specs/agent-chat/proposals.ts (applying one), each per organisation and person',
  },
  {
    key: 'specs.knowledge_sources',
    description:
      "Documents a script pushes with an API token (SRC-1): while off, making, renaming and checking a source (its seen call) answer 403 feature_disabled, as does an upload whose files have a source. The files that came from a source, their address and their state keep showing, search and the agents read them, and a source and its files can still be deleted. Uploads and notes without a source are not affected.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.knowledge.org.sources.create', 'specs.knowledge.project.sources.create', 'specs.knowledge.sources.update', 'specs.knowledge.sources.seen'] },
    enforcedIn: 'the route gate of the four source changes and knowledge/routes.ts (an upload whose files have a source), each per organisation and person',
  },
  {
    key: 'specs.knowledge_sync',
    description:
      'Copying documents from a connected system (SRC-5): while off, no sync starts, neither on its schedule nor with Sync now or Try the failed ones again (403 feature_disabled), and a run that is open waits and asks again every 10 minutes. The files that were copied, their address and their state keep showing, search and the agents read them. Sources that scripts push to (specs.knowledge_sources) are not affected.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.knowledge.sources.sync', 'specs.knowledge.sources.retry', 'specs.knowledgeConnections.createSource', 'specs.knowledgeConnections.recount', 'specs.knowledgeConnections.start'] },
    enforcedIn: 'the route gate of Sync now, Try the failed ones again, and counting and starting what a person chose, and knowledge/sync.ts (each start of a run and each of its jobs, per organisation)',
  },
  {
    key: 'specs.knowledge_text_only',
    description:
      'Keeping only the text and the address of the files of a connected source (SRC-11): while off, the choice is not offered when a place is connected, and starting a source that way or changing one to it answers 403 feature_disabled. A source that is like that goes on: its text is found, its new files are read for their text and not stored, and an Admin can have its files copied again. To stop the reading at the source too, use specs.knowledge_sync.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: {},
    enforcedIn: 'knowledge/connections/choose.ts (the choice and the start) and knowledge/source-originals.ts (the change to it), each per organisation',
  },
  {
    key: 'specs.knowledge_connections',
    description:
      "Connections to SharePoint, Confluence, Jira, Azure DevOps Boards, GitHub Issues and GitLab Issues (SRC-2, JSY-1, JSY-4): while off, nothing calls a customer's document system: making, checking and resuming a connection, changing its credential and choosing its places answer 403 feature_disabled, and a source of a connection cannot be opened by its sync. The list keeps showing, and a connection can still be paused and removed, with or without the copies, so an Admin can always take a credential away. The files that were copied keep working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.knowledgeConnections.create', 'specs.knowledgeConnections.update', 'specs.knowledgeConnections.check', 'specs.knowledgeConnections.setCredential', 'specs.knowledgeConnections.resume', 'specs.knowledgeConnections.places', 'specs.knowledgeConnections.findPlace', 'specs.knowledgeConnections.createSource', 'specs.knowledgeConnections.recount'] },
    enforcedIn: 'the route gate of the nine routes that call a document system and knowledge/connections/service.ts (openConnection, which every connector signs in with, per organisation)',
  },
  {
    key: 'specs.trackers',
    description:
      "Reading tickets from the organisation's Jira (JSY-1), Azure DevOps Boards, GitHub Issues or GitLab Issues (JSY-4): while off, no project of any of them can be chosen, changed or read (403 feature_disabled), no reading starts on its schedule, and one that is open waits and asks again every 10 minutes. The copied tickets and the last readings keep showing, and a project can still be removed, with or without its copy. Importing tickets from a file is not affected.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.trackers.choices', 'specs.trackers.add', 'specs.trackers.update', 'specs.trackers.read'] },
    enforcedIn: 'the four route gates above, and trackers/read.ts (each start of a run and each of its jobs, per organisation)',
  },
  {
    key: 'specs.tracker_sync',
    description:
      "Keeping work items and their tickets in Jira (JSY-2), Azure DevOps, GitHub or GitLab (JSY-4) in step: while off, no change of a ticket is applied to its work item, what webhooks say is not read (they still answer 202), and the settings of a project cannot be changed (403 feature_disabled). The fields that tickets set stay read-only, so nothing has to be sorted out afterwards; an Admin can still turn the sync of a project off, which gives the fields back, and take a webhook away. Once on again, everything that changed meanwhile is applied within minutes. Reading tickets and importing them go on.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.trackerSync.makeWebhook'] },
    enforcedIn: 'the route gate above, trackers/sync/routes.ts (a change of the settings other than turning the sync off), and trackers/sync (each application of tickets, each message of a webhook and each look at one, per organisation)',
  },
  {
    key: 'specs.tracker_sending',
    description:
      'Sending changes of work items to their tickets in Jira (JSY-2), Azure DevOps, GitHub or GitLab (JSY-4): while off, nothing is changed in any of them, no ticket is made of a work item, and the sending of a project cannot be started (403 feature_disabled). An Admin can still stop it and delete the token that may write. What tickets say is applied to the work items as before. Once on again, each ticket gets the values that its work item has by then, within a minute. Off for each project until an Admin starts it with a token that may write.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.trackerSending.start', 'specs.trackerSending.retry', 'specs.workItems.makeTicket', 'specs.workItems.retryTicket', 'specs.workItems.makePlanTickets'] },
    enforcedIn: 'the five route gates above, trackers/send/routes.ts (each of them, and the projects offered for a new ticket), trackers/levels (the tickets of a whole spec) and trackers/send/send.ts (each job, and each call that changes a ticket, per organisation)',
  },
  {
    key: 'specs.tracker_comments',
    description:
      'Comments and attached files of the copied tickets (JSY-3): while off, no run asks for them, those that were read are not shown to anybody, read_tracker_item gives a ticket without them, read_ticket_file brings no file into Knowledge, and no ticket or comment can be named as a source. Sources that name one keep their words and their link. Once on again, the next run reads every ticket.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'trackers/read.ts and trackers/sync/hear.ts (each page of tickets), trackers/service.ts (the numbers of the settings), mcp/tools/read-tracker-item.ts, mcp/tools/read-ticket-file.ts and specs/requirement-sources.ts (a new source), per organisation',
  },
  {
    key: 'specs.agent_tracker_items',
    description:
      'The Specs tool list_tracker_items (JSY-1): the copied tickets in groups with their numbers, which the built-in skill Import from Jira reads. While off it is not listed for any client and a call answers feature_disabled, telling the agent to import from an attached export instead; the project settings offer no import with the agent. Reading tickets, their mapping and what was imported stay.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-23',
    enforcedIn: 'mcp/tools/index.ts (its listing, and a call of it while unlisted) and mcp/tools/list-tracker-items.ts (each call, per organisation and person)',
  },
  {
    key: 'specs.figma_frames',
    description:
      'Frames in Figma as sources of requirements (DSI-5): while off, Figma is not asked, no file is chosen for a project and no frame becomes a source (403 feature_disabled), and no source is shown as changed because its frame did. What was read of the frames, with their pictures, stays and is shown, and a file can still be taken off a project.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.figma.addFile', 'specs.figma.askFile'] },
    enforcedIn: "the two route gates above, specs/frames/routes.ts (both, and Figma's messages), specs/requirement-sources.ts (a new source of the kind frame), specs/frames/read.ts (the reading, per organisation) and specs/source-changes/switch.ts (what is shown as changed)",
  },
  {
    key: 'specs.connected_systems',
    description:
      "Any other system with an MCP server as a place where a project's agent may look (docs/specs/other-systems.md): while off, no such system is asked by an agent, its tools are not listed, and none is connected, checked, given another credential or switched on for a project, and nobody can sign in at one (403 feature_disabled). The list, switching one off, signing out, and pausing and removing a connection go on.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-27',
    needsAi: true,
    gates: {},
    enforcedIn: "knowledge/systems/routes.ts (switching one on), knowledge/systems/people.ts (signing in), knowledge/connections/service.ts (connecting, checking, resuming and replacing the credential), mcp/tools/connected-systems.ts (both tools), mcp/tools/index.ts (their listing), and specs/agent-chat/turns.ts and specs/agent-jobs/dispatcher.ts (what the agent's instructions name)",
  },
  {
    key: 'specs.config_tables',
    description:
      'Configuration tables as evidence for rules (DBR-2): exports of small tables of a customer\'s database, whose cells rules rest on. The states of feature flags (DBR-5) are such a table. While off, its routes answer 403 feature_disabled, no cell becomes a source, agents do not read the tables, and no source is shown as changed because its cell did. Tables, and sources that name a cell with the value it had, stay.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: SPECS_ROUTE_IDS.filter((id) => id.startsWith('specs.configTables.')) },
    enforcedIn: 'the route gates above, specs/requirement-sources.ts (a new source of the kind config_row), mcp/tools/read-config-tables.ts and specs/source-changes/switch.ts (what is shown as changed), per organisation',
  },
  {
    key: 'specs.unused_code',
    description:
      'Code that is probably never used (DBR-8): what nothing in a repository uses, with lists of what production called. While off, its routes answer 403 feature_disabled, the agent is told nothing of it, and a recovery run plans the files that it would leave out. Lists, the last look at each repository and what people put back stay.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: SPECS_ROUTE_IDS.filter((id) => id.startsWith('specs.unusedCode.')) },
    enforcedIn: 'the route gates above, mcp/tools/get-code-coverage.ts (what the agent is told) and specs/recovery/jobs.ts (the plan of a run), per organisation',
  },
  {
    key: 'specs.job_plans',
    description:
      'Plans of batch jobs (DBR-6): the export of a scheduler as a configuration table, with the order, the chains and the circles of its jobs, its comparison with the code, the map as a document and its times as measurements. While off, no plan is imported, and these routes answer 403 feature_disabled. The table with its rows, the documents and the measurements that were made stay.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['jobs', 'jobsCode', 'jobsDocument', 'jobsMeasurements'].map((id) => `specs.configTables.${id}`) },
    enforcedIn: 'the route gates above and specs/config-tables/routes.ts (where a plan is checked and imported), per organisation and person',
  },
  {
    key: 'specs.lost_programs',
    description:
      'Programs whose source is lost (DBR-10): their screens, fields, limits and messages, recorded by people or by the test agent, from which rules with the state "observed" are made. While off, nothing is recorded, tried, accepted or written into a document, no session of the agent starts and one that runs stops (403 feature_disabled). What is there can be read and deleted, and the rules made of it stay.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['create', 'update', 'addScreen', 'updateScreen', 'acceptScreen', 'addTry', 'addNote', 'updateNote', 'startSession', 'writeDocument'].map((id) => `specs.lostPrograms.${id}`) },
    enforcedIn: "the route gates above, specs/lost-programs/session.ts (before a session starts, and every 10 seconds while it runs), mcp/tools/index.ts (the tools of a session) and specs/attachments.ts (a screen's pictures), per organisation and person",
  },
  {
    key: 'specs.test_evidence',
    description:
      'Tests as evidence for rules (DBR-7): whether lines of code that a rule names stand in a test, and whether that test runs. While off, lines of a test are evidence like other lines of code: a switched-off test is not refused and nothing new is stored of it. What is stored stays and is shown, so a rule that only a switched-off test speaks for stays without evidence.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'specs/rule-evidence/env.ts (what is refused and stored, per organisation), used by specs/rule-evidence/check.ts, jobs.ts and pushes.ts',
  },
  {
    key: 'specs.test_case_import',
    description:
      'Test cases imported from a file of another tool (DBR-7): while off, no file is read (403 feature_disabled) and the Import button is hidden. Cases that were imported stay, with their key in the other tool, and are changed like any other.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.testCases.import', 'specs.testCases.importTools'] },
  },
  {
    key: 'specs.test_case_rules',
    description:
      'The rules of features that test cases check (DBR-7): while off, no rule is linked to a case, no proposed link is shown or decided (403 feature_disabled), the agent has no propose_test_links and drafts no cases for the rules of a feature, and nothing about tests stands beside a rule. Links that a person accepted stay and count on: in what a change can touch, for the test cases of a feature and for controls.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.testCaseRules.list', 'specs.testCaseRules.decide', 'specs.testCaseRules.find', 'specs.testCaseRules.ofCase', 'specs.testCaseRules.link', 'specs.testCaseRules.unlink'] },
  },
  {
    key: 'specs.publishing',
    description:
      'Approved specs published as pages in Confluence or files in SharePoint (SRC-17): while off, nothing is written there, no place to publish to is added or checked, no project chooses one and no spec is published by hand (403 feature_disabled). The pages that are there stay as they are, a place can still be removed and a project can still turn publishing off. What is approved meanwhile is published when it is on again.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.publishTargets.create', 'specs.publishTargets.check', 'specs.publishTargets.setCredential', 'specs.publication.publish'] },
    enforcedIn: 'the four route gates above, specs/publishing/routes.ts (these, and the choice of a project) and specs/publishing/job.ts (the publishing, per organisation)',
  },
  {
    key: 'specs.published_edits',
    description:
      'What somebody changes in a published page of Confluence comes back as suggestions and comments in its document, and the next publication waits until they are decided, for 14 days at most (SRC-18). While off, nobody looks for changes there, and the next publication writes over them, as before. The suggestions and comments that are there stay.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'specs/publishing/job.ts (the look before each publication and once a day, per organisation)',
  },
  {
    key: 'specs.done_work_items',
    description:
      "The Specs tool list_done_work_items (KB-4): the work items of a project done in a range of dates, with their pull requests, which the built-in skill Release notes reads. While off it is not listed for any client and a call answers feature_disabled, telling the agent to list Done items with list_work_items instead and to say their dates are not known. Nothing is stored.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-19',
    enforcedIn: 'mcp/tools/index.ts (its listing, and a call of it while unlisted) and mcp/tools/list-done-work-items.ts (each call, per organisation and person)',
  },
  {
    key: 'specs.data_migration',
    description:
      'Specs that move data (RPL-2): while off, a spec cannot start from the Data migration template (the New spec dialog does not offer it) and rehearsals cannot be entered or deleted (403 feature_disabled). Rehearsals entered before can still be read, the checks of the mapping keep working, and an approval policy that asks for a rehearsal still asks for it.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.rehearsals.create', 'specs.rehearsals.delete'] },
    enforcedIn: 'the route gates above, and specs/specs.ts (a new spec with the template data_migration)',
  },
  {
    key: 'specs.theme_cases',
    description:
      "Business cases of feedback themes (SCP-8): while off, a case cannot be started, written, decided or removed and nobody can say whether its value came true (403 feature_disabled), the Case section shows only on themes that have one, the agent drafts none, a spec made from a theme starts without the case, and no case comes back or is asked about by itself. The cases stored can still be read, also on the Compare page.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.themeCases.save', 'specs.themeCases.remove', 'specs.themeCases.decide', 'specs.themeCases.result'] },
    enforcedIn: 'the route gates above, feedback/routes.ts (a spec made from a theme), mcp/tools/feedback-writes.ts (a drafted case), specs/agent-chat/service.ts (applying one) and feedback/case-reminders.ts (the hourly job, by organisation)',
  },
  {
    key: 'specs.agent_job_tools',
    description:
      "Specs read tools in agent jobs (KB-1.2): while off, Draft and Refine jobs run without the Specs MCP tools, with only the five knowledge passages and the documents in their prompt (as before KB-1.2). specs.mcp off does the same; a job that already runs keeps its tools until it ends (its token lives at most 15 minutes).",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'specs/agent-jobs/dispatcher.ts (each dispatch, per organisation and the person who asked)',
  },
  {
    key: 'specs.agent_job_sources',
    description:
      'Sources a person picks for Draft and Refine (GRN-6.1, "Use these sources"): while off, a request that names sources answers 403 feature_disabled and a queued job is dispatched without its sources (the prompt holds the documents and the knowledge passages only, as before GRN-6.1). Jobs without sources are not affected.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'specs/agent-jobs/service.ts createAgentJob (each request with sources) and specs/agent-jobs/dispatcher.ts (each dispatch), per organisation and the person who asked',
  },
  {
    key: 'specs.feature_updates',
    description:
      'Feature updates when a spec is finished (DOC-1.2): while off, a finished spec is still recorded, but no feature_update agent job starts for the features it changes; each one says "not updated automatically" (turned_off). A person can still start one. specs.agent_drafting off does the same (feature_disabled).',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'specs/feature-updates.ts (the specs.feature_update job, before it makes the agent job, per organisation)',
  },
  {
    key: 'specs.rule_states',
    description:
      'Rule states (IMP-3): whether each rule of a feature document is live, changing with an open spec, or retired, and which criterion of a spec changes which rule. While off, the routes of rules and rule changes answer 403 feature_disabled, the pages show no marks, agents read no states, drafts propose no rule changes, and a feature update may change any rule, as before IMP-3. Nothing is deleted; the rules are read again when it is back on.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.featureRules.list', 'specs.ruleChanges.list', 'specs.ruleChanges.create', 'specs.ruleChanges.update', 'specs.ruleChanges.delete'] },
    enforcedIn: 'also specs/feature-rules.ts (reading the rules after a revision), specs/feature-updates.ts, the agent jobs (prompts and proposals), the Specs MCP tools and the work item brief, per organisation',
  },
  {
    key: 'specs.overlaps',
    description:
      'Open specs that change the same (IMP-6): the line on top of a spec that names the other open specs with the same rule, feature or file, the notices to their authors, and We have agreed. While off, its routes answer 403 feature_disabled, the pages show no line, the Approve dialog names no conflict and nothing is looked for. What was agreed stays; the pairs of a spec are looked for again with its next change once it is back on.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.overlaps.list', 'specs.overlaps.agree', 'specs.overlaps.withdraw'] },
    enforcedIn: 'also specs/overlaps/job.ts (the subscriber after a change), per organisation',
  },
  {
    key: 'specs.impact',
    description:
      "What a spec touches (IMP-1): the report of the code, rules, features, specs and tests that a spec's changes reach, its marks, and its line in the Approve dialog. While off, its routes answer 403 feature_disabled, no report is worked out and none gets old with a push; the rule that the impact must be looked at keeps nobody from approving. Reports and marks that are there stay.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.impact.get', 'specs.impact.look', 'specs.impact.mark', 'specs.impact.hold'] },
    enforcedIn: 'also specs/impact/job.ts and pushes.ts (the jobs), and approvals.ts (nothing is asked of an approval or kept with it), per organisation',
  },
  {
    key: 'specs.api_callers',
    description:
      "Who calls an API (IMP-4): the callers of a contract's routes in the code of the project's repositories, in imported logs and added by hand, the callers beside a breaking change, and its plan. While off, its routes answer 403 feature_disabled, no code is looked at, a comparison and an impact report name no callers, and an approval asks for no plan. What was found, imported and written stays.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: {
      routes: [
        'specs.apiCallers.get',
        'specs.apiCallers.look',
        'specs.apiCallers.importLog',
        'specs.apiCallers.deleteLog',
        'specs.apiCallers.add',
        'specs.apiCallers.change',
        'specs.apiCallers.remove',
        'specs.apiCallers.setPlan',
        'specs.apiCallers.deletePlan',
        'specs.impact.apis',
      ],
    },
    enforcedIn: 'also specs/api-callers/job.ts (the look), contracts/routes.ts (the comparison), impact/routes.ts and approvals.ts, per organisation',
  },
  {
    key: 'specs.hold_behavior',
    description:
      "Hold today's behaviour (IMP-2): from the rules without a test of an impact report, work items that ask for tests of how the code behaves now, before the spec changes them; and the part of the pull request check that says when such an item changes a product file, and which tests must change with a rule. While off, the route answers 403 feature_disabled, the report shows the rules without the button, no pull request is looked through for it and the agent's brief says nothing of it. Work items, their dependencies and test cases that were made stay and are changed as any other.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'specs/impact/routes.ts (specs.impact.hold), drift/held.ts (the check of a pull request) and specs/holds/agent.ts (the brief), per organisation',
  },
  {
    key: 'specs.rule_evidence',
    description:
      'Ids of rules and evidence from code (RUL-1): Number the rules gives each rule of a feature an id, and a source can name lines of a connected repository, which the server compares with the file. While off, the route answers 403 feature_disabled, a source of the kind code is refused, agents are not asked for evidence and what they name is left out, evidence that waits for a host is not checked, and a push is not followed. Ids and evidence that are there stay, are shown and are exported.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.ruleIds.create', 'specs.sources.codeFiles'] },
    enforcedIn: 'also specs/requirement-sources.ts (addSource), the Specs MCP tools propose_document and suggest_spec_change, specs/agent-jobs (feature_update), specs/rule-evidence/jobs.ts and specs/rule-evidence/pushes.ts, per organisation',
  },
  {
    key: 'specs.rule_files',
    description:
      "Processes, decision tables, loads, reports, programs of SAS, notebooks and exports of ServiceNow, Power Platform and SAP in words (CIX-8, CIX-10, DBR-9): the agent's tool read_code_file_as_rules, which reads such a file of a connected repository and answers its steps and rows with their lines. While off, the tool is not listed and answers feature_disabled, no prompt names it, and the agent reads such a file as plain text. The search goes on showing these files in words and leaves out what a notebook printed and what an export says about people, and evidence that is there stays.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'mcp/tools/read-code-file-as-rules.ts, mcp/tools/index.ts (its listing) and specs/agent-chat/turns.ts (what the prompt says)',
  },
  {
    key: 'specs.rule_certainty',
    description:
      'How far a rule can be relied on (RUL-2): each rule of a feature says whether it was read in the code, concluded by the agent or confirmed by a person, with the numbers on the document, the project home and in the answers of the Specs MCP server. While off, the routes that confirm a rule and take that back answer 403 feature_disabled, the pages show no states, agents are told none and what they conclude is left out, and an import takes over no confirmations. Conclusions and confirmations are kept, follow their rules and are exported.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.featureRules.confirm', 'specs.featureRules.unconfirm'] },
    enforcedIn: 'also specs/feature-rules.ts (the list of rules), specs/project-home.ts, specs/agent-chat (proposals), specs/agent-jobs (prompts), specs/repo-sync (import) and the Specs MCP tools, per organisation',
  },
  {
    key: 'specs.rule_why',
    description:
      '"Why?" beside a rule (DBR-3.2): why the lines of code a rule rests on were changed, from the commits, their pull requests at GitHub or GitLab and the tickets these name. While off, its routes answer 403 feature_disabled, the button is hidden, and a question at work ends without an answer. Answers and the sources that were kept from them stay. Also off while specs.rule_evidence is.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-23',
    gates: { routes: ['specs.ruleWhy.get', 'specs.ruleWhy.ask', 'specs.ruleWhy.keep'] },
    enforcedIn: 'the route gates above, specs/rule-why/service.ts and the agent job kind explain_rule, per organisation',
  },
  {
    key: 'specs.rule_checks',
    description:
      'Checks of single rules (RUL-3): rules of features sent to the people who know them, each with a queue of their own, where they say whether a rule is right. While off, its routes answer 403 feature_disabled, the pages and what sends rules are hidden, nobody is reminded, and an accepted correction confirms nothing. What was sent and answered is kept, and so are the confirmations that came of it. Also off while specs.rule_certainty is.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.ruleChecks.progress', 'specs.ruleChecks.send', 'specs.ruleChecks.areas', 'specs.ruleChecks.rules', 'specs.ruleChecks.passOn', 'specs.ruleChecks.mine', 'specs.ruleChecks.answer'] },
    enforcedIn: 'the route gates above, specs/rule-checks/service.ts (requireRuleChecks, startRuleChecks) and specs/rule-checks/reminders.ts (the hourly job, by organisation)',
  },
  {
    key: 'specs.rule_decisions',
    description:
      'Decisions on rules that look wrong (RUL-4): a person says of a rule of a feature that it stays, that the code is wrong (a bug is filed) or that nobody knows yet. While off, no such open point can be added, proposed by an agent or decided, no bug and no new wording comes of one, the rules carry no marks of them, and an expert who says that the code is wrong corrects the document as before. The points there are stay in the list of open points and can be dismissed. Also off while specs.open_points is.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.openPoints.suggestWording'] },
    enforcedIn: 'the route gates above, specs/open-points/behaviour.ts (requireRuleDecisions), specs/feature-rules.ts (the marks), specs/rule-checks/service.ts and the Specs MCP tools, per organisation',
  },
  {
    key: 'specs.oddities',
    description:
      'Oddities that somebody relies on (IMP-7): what a product does that looks wrong, who relies on it, and whether it stays or is fixed. While off, the page Oddities is gone, none can be added, proposed by an agent, decided or held by a test, who relies on one cannot be changed, and nobody who changes the code is told: the group in the impact report and the part in the brief of a work item are left out. The points there are stay in the list of open points and can be dismissed. Also off while specs.open_points is.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.openPoints.holdTest'] },
    enforcedIn: 'the route gate above, specs/open-points/oddities.ts (requireOddities), oddity-brief.ts (the brief and the item), specs/impact/job.ts (the group) and the Specs MCP tools, per organisation',
  },
  {
    key: 'specs.new_code',
    description:
      'New code without a document (RPO-8): the files a push to the default branch adds that no document links, listed by folder on the Design page. While off, no push is looked at, the list is gone from the Design page and from get_code_coverage, its changes answer 403 feature_disabled, nobody is told, and the Recommended automation Document new code is not offered and its runs are skipped. The rows stay; when it is back on, the next push brings in what came meanwhile.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.newCode.leaveOut', 'specs.newCode.putBack', 'specs.newCode.link', 'specs.newCode.settings'] },
    enforcedIn: 'also specs/new-code/ (the pushes, the look, the list and the notices), per organisation',
  },
  {
    key: 'specs.release_fixes',
    description:
      "Release branches (RPO-14): an automation that starts on pushes can watch release branches as well, and a change that is on one of them and not on the default branch is listed on the Releases page. While off, a push to a release branch starts no automation through that setting and nothing is compared, the list is gone from the Releases page (its routes answer 403 feature_disabled) and nobody is told; the settings, the fixes that were found and their work items stay.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.releaseFixes.makeItem', 'specs.releaseFixes.close', 'specs.releaseFixes.open'] },
    enforcedIn: 'also automations/triggers/code-push.ts and specs/release-fixes/ (the pushes, the looks, the list and the notice), per organisation',
  },
  {
    key: 'specs.urgent_fixes',
    description:
      "Urgent fixes (IMP-5): code that goes live before its spec, with the spec owed by a date. While off, every route of urgent fixes answers 403 feature_disabled, the label of a pull request records none, its drift check runs like any other, no draft is started (one that runs ends without suggestions), and nobody is reminded. The recorded fixes stay, and a pull request merged meanwhile is read again when it is back on.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: {
      routes: [
        'specs.urgentFixes.list',
        'specs.urgentFixes.create',
        'specs.urgentFixes.export',
        'specs.urgentFixes.settings',
        'specs.urgentFixes.get',
        'specs.urgentFixes.update',
        'specs.urgentFixes.draft',
        'specs.urgentFixes.close',
        'specs.urgentFixes.reopen',
      ],
    },
    enforcedIn: 'also specs/urgent-fixes/ (the webhook, the draft and the reminders), specs/project-home.ts and drift/pull-request-job.ts, per organisation',
  },
  {
    key: 'specs.project_requests',
    description:
      'Requests between projects (SGN-5): what a project needs from another one, by a date. While off, every route of requests answers 403 feature_disabled and nobody is told that a request has no answer. The requests stay, work items wait for the open ones as before, and a request still follows the status and the due date of the work item that answers it.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: {
      routes: [
        'specs.projectRequests.list',
        'specs.projectRequests.create',
        'specs.projectRequests.targets',
        'specs.projectRequests.settings',
        'specs.projectRequests.get',
        'specs.projectRequests.update',
        'specs.projectRequests.withdraw',
        'specs.projectRequests.accept',
        'specs.projectRequests.refuse',
        'specs.projectRequests.move',
      ],
    },
    enforcedIn: 'also specs/project-requests/reminders.ts, per organisation',
  },
  {
    key: 'specs.handover',
    description:
      'Passing on what somebody looks after (SGN-9). While off, every route of it answers 403 feature_disabled, the pages have no Pass on, and nothing is written down when somebody leaves the organisation: what they looked after keeps their name, as before.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: {
      routes: [
        'handover.org.people',
        'handover.org.things',
        'handover.org.passOn',
        'handover.project.people',
        'handover.project.things',
        'handover.project.passOn',
        'handover.requests.list',
        'handover.requests.answer',
      ],
    },
    enforcedIn: 'also handover/index.ts (when somebody leaves, and the notice to the owners), per organisation',
  },
  {
    key: 'specs.deputies',
    description:
      'Deputies (SGN-8): somebody stands in for a person from one day to another. While off, every route of it answers 403 feature_disabled, the pages have no deputies, and a deputy approves nothing for anybody and hears of nothing; approvals given before stay, with both names.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.deputies.list', 'specs.deputies.set', 'specs.deputies.change', 'specs.deputies.end'] },
    enforcedIn: 'also specs/deputies/store.ts (whom somebody stands in for, and who stands in for them), per organisation',
  },
  {
    key: 'specs.programmes',
    description:
      'Programmes (SGN-4): several projects that build one thing, with documents of their own, releases that name one of each project, and a weekly state. While off, every route of programmes answers 403 feature_disabled and the pages have none. The programmes, which projects are in them and what these publish stay as they are, and so do the documents of a programme, which its people still open and find by search like those of a project.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: {
      routes: [
        'specs.programmes.list',
        'specs.programmes.create',
        'specs.programmes.get',
        'specs.programmes.addProject',
        'specs.programmes.removeProject',
        'specs.programmes.ofProject',
        'specs.programmes.publish',
        'specs.programmes.leave',
        'specs.programmeReleases.list',
        'specs.programmeReleases.create',
        'specs.programmeReleases.get',
        'specs.programmeReleases.update',
        'specs.programmeReleases.delete',
        'specs.programmeReleases.leaveOut',
        'specs.programmeReleases.freeze',
        'specs.programmeReleases.export',
        'specs.programmeReleases.ofProject',
        'specs.programmeReleases.name',
        'specs.programmeWeeks.list',
        'specs.programmeWeeks.write',
        'specs.programmeWeeks.get',
        'specs.programmeWeeks.edit',
        'specs.programmeWeeks.send',
        'specs.programmeWeeks.delete',
      ],
    },
  },
  {
    key: 'specs.areas',
    description:
      'Roles on a part of a project (SGN-7): a member of the organisation who sees chosen features with everything under them, and what belongs to those, and nothing else of the project. While off, nobody can be given such a role and the people who have one are answered as if they had none. Who has one can still be read and taken away. A guest who was given a part keeps it: guests have a switch of their own.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.areas.put'] },
    enforcedIn: 'also http/bind-routes.ts (the routes of authz/area-routes.ts admit nobody because of a part), mcp and the agent chat likewise, per person',
  },
  {
    key: 'specs.guests',
    description:
      'Guests (SGN-2): people outside the organisation who read, comment on or approve chosen documents. While off, nobody can be invited, an invitation link opens nothing, and guests are answered like strangers (404); their open documents close at the next reconnect. The lists of guests, ending their access, withdrawing invitations and the organisation\'s settings go on working, and nobody loses what they were given.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.guests.invite', 'specs.guests.resend', 'guest.documents.list', 'guest.documents.get', 'guest.documents.approve', 'guest.documents.withdrawApproval', 'guest.documents.sendBack', 'guest.changeRequests.list', 'guest.changeRequests.get', 'guest.changeRequests.decide', 'guest.questionSets.list', 'guest.questionSets.get', 'guest.questionSets.answer'] },
    enforcedIn: 'also authz/authorize.ts (every request of a guest) and specs/guests/routes.ts (an invitation link), per organisation',
  },
  {
    key: 'specs.project_guests',
    description:
      'Guests with a role on a whole project (SGN-10): Viewer, Commenter or Editor of one project until a day that must be named. While off, nobody can be given such a role, and the guests who have one are answered like strangers on everything but the documents they were given one by one; their API tokens and connected tools reach nothing of the organisation. The days on which accesses end, the questions before them and the confirmation every few months go on working, also for members with an end date. Nobody loses what they were given.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'authz/authorize.ts (every request and tool call of such a guest), specs/guests/routes.ts (an invitation to a project, their organisations) and mcp/store.ts, per organisation and person. The switch specs.guests turns these guests off too',
  },
  {
    key: 'specs.agent_job_guesses',
    description:
      'Guess comments of Draft and Refine (GRN-6.2): while on, the prompt asks the agent to report where it had to guess, and each guess becomes a comment thread on its passage, by the agent for the person who asked. While off, the prompt asks for none and an answer\'s guesses are dropped (a job that ends while it is off writes no comment). Suggestions are not affected.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'specs/agent-jobs/dispatcher.ts (each dispatch: the prompt) and specs/agent-jobs/document-kinds.ts onResult (each answer: the comments), per organisation and the person who asked',
  },
  {
    key: 'specs.drift_checks',
    description:
      "Drift checks on pull requests (SAG-06): while off, a pull request event creates no check run, and checks already queued complete neutral with \"Drift checks are turned off for now\". specs.agent_drafting also stops the agent part (neutral, feature_disabled).",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-03',
    enforcedIn: 'drift/pull-request-job.ts (the drift.pull_request job, per organisation) and drift/drift-check-kind.ts (a queued check before its agent job starts)',
  },
  {
    key: 'specs.drift_differences',
    description:
      'Differences between code and documents (DFT-1): each place where the two say different things is written down once, with who looks after it and what was decided. While off, nothing new is written down, no push is followed, nobody is told, and every route of differences answers 403 feature_disabled. The differences and the answers stay, and follow the text of their documents; the first push after it is back on brings what the code says up to date.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-28',
    gates: { routes: ['specs.differences.list', 'specs.differences.counts', 'specs.differences.overview', 'specs.differences.decideTogether', 'specs.differences.checks', 'specs.differences.checksCost', 'specs.differences.switchChecksOn', 'specs.differences.checksNotNow', 'specs.differences.get', 'specs.differences.decide', 'specs.differences.handOver', 'specs.differences.reopen', 'specs.differences.work', 'specs.differences.takeTest', 'specs.differences.lookedAfter', 'specs.differences.lookAfter'] },
    enforcedIn: 'also drift/differences/ (what checks write down, the pushes and the notice), per organisation',
  },
  {
    key: 'specs.code_drift',
    description:
      'Drift on push, the Recommended automation Detect code drift (SYNC-1.2): while off, the entry is not listed, added (404) or updated, no first run starts, and the runs of automations added from it are skipped feature_disabled. The pull request drift check (specs.drift_checks) is not affected.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: "automations/recommended.ts (the list, Add and the update) and automations/service.ts (startRun: a run of an automation added from the entry)",
  },
  {
    key: 'specs.code_drift_offer',
    description:
      'The offer to keep a project\'s documents in step with its code (RPO-13): the card under the last answer of a Reverse engineering run and the line on the Design page that turn on Detect code drift. While off, neither shows. The check itself (specs.code_drift) and the Automations page are not affected.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-23',
    enforcedIn: 'automations/code-drift-offer.ts (codeDriftOffer: the answer holds no offer)',
  },
  {
    key: 'specs.design_in_step',
    description:
      'The Recommended automation Requirements and design in step (SYNC-2.2): while off, the entry is not listed, added (404) or updated, and the runs of automations added from it are skipped feature_disabled. The skill in a chat and its toolbar action Check design against requirements are not affected (specs.agent_chat_skills turns those off).',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'automations/recommended.ts (the list, Add and the update) and automations/service.ts (startRun: a run of an automation added from the entry)',
  },
  {
    key: 'specs.design_references',
    description:
      'The Recommended automation Check design references (SYNC-3): while off, the entry is not listed, added (404) or updated, and the runs of automations added from it are skipped feature_disabled. The skill in a chat and the read tools get_document_changes and list_backlinks are not affected (specs.agent_chat_skills turns the skill off).',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'automations/recommended.ts (the list, Add and the update) and automations/service.ts (startRun: a run of an automation added from the entry)',
  },
  {
    key: 'specs.suggestion_answers',
    description:
      'A suggestion that answers a comment thread (SYNC-4): while off, a suggestion that names a thread (answersThreadId, and suggest_spec_change\'s answersThread) is refused feature_disabled, and accepting a suggestion that answers a thread leaves the thread as it is. Suggestions without a thread, comments and the skill Fix design from drift in a chat are not affected (specs.agent_chat_skills turns the skill off).',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-19',
    enforcedIn: 'specs/suggestions.ts (checkCreate: a create that names a thread; resolveAnswered: the resolve when a suggestion is accepted)',
  },
  {
    key: 'specs.meeting_points',
    description:
      'What a meeting decided (KNW-4): while off, no agent reads a recording, a transcript or notes for decisions, the panel "From this meeting" is not there, and its routes answer 403 feature_disabled. What was found and what it became are kept. Files, their text and the players of recordings are not affected.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-28',
    gates: { routes: ['specs.meetings.get', 'specs.meetings.read', 'specs.meetings.update', 'specs.meetings.suggest', 'specs.meetings.cases', 'specs.meetings.answer', 'specs.meetings.ask'] },
    enforcedIn: 'the route gates above, specs/meetings/reading.ts (the next part of a long meeting), specs/meetings/kind.ts and cases.ts (what an agent found) and specs/home-waits/read.ts (what waits)',
  },
  {
    key: 'specs.requirement_sources',
    description:
      'The sources of a requirement (TRC-1): while off, no source can be added (feature_disabled), the lists of a document and of a version answer none, and the agent is neither asked for sources nor may it name any. Sources that exist are kept and still follow their text, a suggestion takes its own along when it is decided, and one can still be removed.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    enforcedIn: 'specs/requirement-sources.ts (addSource and the two lists), specs/agent-jobs (the prompt) and mcp/tools (suggest_spec_change, propose_document)',
  },
  {
    key: 'specs.open_points',
    description:
      'Open points of a project (REG-1): while off, its page is hidden and its routes answer 403 feature_disabled, the search and the tools of agents answer none, no agent can propose one, nobody is reminded of one, and an approval waits for none. The points, their decisions and the places they concern are kept; a requirement still shows the decision it rests on.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.openPoints.list', 'specs.openPoints.create', 'specs.openPoints.get', 'specs.openPoints.update', 'specs.openPoints.decide', 'specs.openPoints.fileBug', 'specs.openPoints.log', 'specs.openPoints.comment', 'specs.openPoints.link', 'specs.openPoints.unlink'] },
    enforcedIn: 'the route gates above, specs/open-points/service.ts (requireOpenPoints) and specs/open-points/reminders.ts (the hourly job, by organisation)',
  },
  {
    key: 'specs.change_requests',
    description:
      'Change requests of a project (SCP-3): while off, nobody writes, sends, decides or finishes one, the settings of them cannot be changed, and reopening an approved phase asks for none, also where a project requires them. The requests there are, their effects and their decisions can still be read and exported.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.changeRequests.create', 'specs.changeRequests.update', 'specs.changeRequests.delete', 'specs.changeRequests.send', 'specs.changeRequests.takeBack', 'specs.changeRequests.decide', 'specs.changeRequests.finish', 'specs.changeRequests.copy', 'specs.changeRequests.settings', 'guest.changeRequests.decide'] },
    enforcedIn: 'the route gates above, specs/change-requests/service.ts (requireChangeRequests) and specs/change-requests/gate.ts (reopening a phase)',
  },
  {
    key: 'specs.approval_steps',
    description:
      "Approval steps (SGN-1): while off, a spec's approval policy cannot get steps or a rule for a single phase (403 feature_disabled), and nobody is reminded of an open step. The policies that have steps keep counting by step, so turning this off never lets a phase through with fewer approvals; an owner or admin can still take the steps away.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    enforcedIn: 'specs/approvals.ts (updatePolicyOf: a change that sets steps or phases; remindOpenSteps: the reminders of an organisation)',
  },
  {
    key: 'specs.document_files',
    description:
      "Word files and PDFs made from documents (SGN-3): while off, nobody asks for one (403 feature_disabled), one that waits fails, and nobody uploads a Word template. A file that is made can still be downloaded until its seven days are over, and an owner or admin can still take the template away.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.documentFiles.createForDocument', 'specs.documentFiles.create', 'specs.wordTemplate.put'] },
    enforcedIn: 'specs/doc-files/files.ts (makeFile: the job)',
  },
  {
    key: 'specs.code_imports',
    description:
      "Database exports imported as code (DBR-1.2): while off, no export is imported (403 feature_disabled), one that waits fails, nothing is compared with the project's repositories, and no runner fetches an import. The imports that exist can still be read and deleted.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.codeImports.create', 'specs.codeImports.addVersion', 'specs.codeImports.compare'] },
    enforcedIn: 'specs/code-imports/service.ts (readVersion: the job), comparison.ts (compareImport), routes.ts (what a runner’s Git asks)',
  },
  {
    key: 'specs.code_uploads',
    description:
      'Folders of code uploaded as an archive (RPO-17): while off, no file is taken (403 feature_disabled), one that waits fails, and no runner fetches uploaded code. What was uploaded can still be read, compared and deleted.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.codeUploads.create', 'specs.codeUploads.addVersion', 'specs.codeUploads.part', 'specs.codeUploads.complete'] },
    enforcedIn: 'specs/code-imports/uploads.ts (readArchiveVersion: the job), routes.ts (what a runner’s Git asks)',
  },
  {
    key: 'specs.test_data',
    description:
      'Test data made up, made harmless or real (OLD-8): while off, no set is made, changed, kept or used by a test case (403 feature_disabled), and an upload that waits fails, with its files deleted. What is there can still be read, downloaded and deleted, and what is over is still deleted.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-28',
    gates: { routes: ['specs.testData.create', 'specs.testData.update', 'specs.testData.setPlan', 'specs.testData.decide', 'specs.testData.keep', 'specs.testData.setOfCase'] },
    enforcedIn: 'testing/test-data/service.ts (workOnSet: the job)',
  },
  {
    key: 'specs.drawings',
    description:
      'Clickable designs and slides (KNW-5): while off, none is made, changed, kept or commented on, by a person or by the agent (403 feature_disabled). What is there can still be read, pressed through and deleted.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-28',
    gates: { routes: ['specs.drawings.create', 'specs.drawings.update', 'specs.drawings.addVersion', 'specs.drawings.keep', 'specs.drawings.comment', 'specs.drawings.changeComment'] },
    enforcedIn: 'mcp/tools/drawings.ts (the agent of a chat), specs/drawings/routes.ts (the list says that nothing can be made)',
  },
  {
    key: 'specs.one_page_summaries',
    description:
      'The one-page summary for people who decide (PGE-7): while off, the agent makes and updates none, nobody says that one is right (403 feature_disabled), and no alert says that its sources changed. The summaries that are there stay pages like any other.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-28',
    gates: { routes: ['specs.summaries.confirm'] },
    enforcedIn: 'mcp/tools/propose-summary.ts (the agent of a chat), specs/agent-chat/proposals.ts (Create), specs/summaries/service.ts, specs/page-alerts/read.ts',
  },
  {
    key: 'specs.contracts',
    description:
      "API contracts of a spec (DSI-1): while off, no OpenAPI or AsyncAPI file is added to a spec, renamed or replaced (feature_disabled), and the agent neither drafts nor takes one over. Contracts that exist can still be read and edited as text, compared, checked, exported, imported, approved with the Design phase and deleted.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.contracts.create', 'specs.contracts.update', 'specs.contracts.replace'] },
    enforcedIn: 'specs/contracts/routes.ts (the list says that nothing can be changed), specs/agent-jobs and mcp/tools (propose_contract)',
  },
  {
    key: 'specs.returned_files',
    description:
      "Comments and tracked changes of a Word file that came back (SGN-3.3): while off, nobody uploads such a file or adds what is in it (403 feature_disabled). The comments and suggestions that were added stay and work like any other.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.returnedFiles.read', 'specs.returnedFiles.add'] },
  },
  {
    key: 'specs.repository_templates',
    description:
      "New repositories from the organisation's templates (SCP-9): while off, the list answers enabled: false and nobody changes the templates or the rule for names, starts a repository from one or connects one that was started (403 feature_disabled); the agent is not offered list_repository_templates. A template can still be deleted and a started repository given up. A repository that was made meanwhile can be connected in the project's settings as any other.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: {
      routes: [
        'specs.repositoryTemplates.create',
        'specs.repositoryTemplates.update',
        'specs.repositoryTemplates.rule',
        'specs.repositoryCreations.check',
        'specs.repositoryCreations.create',
        'specs.repositoryCreations.connect',
      ],
    },
    enforcedIn: 'the route gates above, specs/repository-templates.ts (the list says enabled) and mcp/tools (list_repository_templates)',
  },
  {
    key: 'specs.parity',
    description:
      'Parity plans (RPL-1): what an old system does and whether the new one does it. While off, the list answers enabled: false, plans can be read and exported, and nobody starts, changes or deletes one, pairs, decides, answers a proposal, undoes a change, agrees to a drop or names a proof (403 feature_disabled); the agent proposes no pairs (read_parity_folder and propose_parity are not offered), and its tool list_parity goes on reading.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.parity.create', 'specs.parity.update', 'specs.parity.delete', 'specs.parity.pair', 'specs.parity.prove', 'specs.parity.decide', 'specs.parity.second', 'specs.parity.proposals', 'specs.parity.undo'] },
    enforcedIn: 'the route gates above, specs/parity/routes.ts (the answers say that nothing may be changed), mcp/tools (read_parity_folder, propose_parity) and the prompt of Ask the agent',
  },
  {
    key: 'specs.transition',
    description:
      'Transition steps of a parity plan (RPL-3): in which step a feature is used in the old or in the new system, and which of them owns each kind of record. While off, the table answers enabled: false and can be read, and nobody adds, changes or deletes a step or a kind of record or makes a spec from a step (403 feature_disabled); list_parity goes on naming the steps. Turning it on again brings everything back as it was.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.transition.addStep', 'specs.transition.updateStep', 'specs.transition.deleteStep', 'specs.transition.set', 'specs.transition.makeSpec', 'specs.transition.addRecord', 'specs.transition.updateRecord', 'specs.transition.deleteRecord'] },
    enforcedIn: 'the route gates above and specs/parity/transition/routes.ts (the answer says that nothing may be changed)',
  },
  {
    key: 'specs.cutover',
    description:
      'The plan for a switch-over, its rehearsals and its run (RPL-5). While off, plans, runs and their records answer enabled: false and can be read, printed and downloaded, and nobody changes a plan, starts a run or presses a button in one (403 feature_disabled); the agent proposes no plan. A run that is going on waits where it stands.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.cutover.create', 'specs.cutover.update', 'specs.cutover.delete', 'specs.cutover.addStep', 'specs.cutover.updateStep', 'specs.cutover.deleteStep', 'specs.cutover.acceptProposal', 'specs.cutover.dropProposal', 'specs.cutover.startRun', 'specs.cutover.act'] },
    enforcedIn: 'the route gates above, specs/cutover/routes.ts (the answers say that nothing may be changed) and mcp/tools/propose-cutover.ts',
  },
  {
    key: 'specs.parity_runs',
    description:
      'Compared runs of a parity plan (RPL-6): the import of what the old and the new system answered differently, the expected differences and the decisions. While off, everything there is can be read, and nobody imports a run, decides or changes a rule (403 feature_disabled).',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.parityRuns.import', 'specs.parityRuns.delete', 'specs.parityRuns.decide', 'specs.parityRuns.addRule', 'specs.parityRuns.changeRule', 'specs.parityRuns.deleteRule', 'specs.parityRuns.setGoal'] },
    enforcedIn: 'the route gates above and specs/parity/runs/routes.ts (the answers say that nothing may be changed)',
  },
  {
    key: 'specs.measurements',
    description:
      'What was measured of the system that runs today (IMP-8): the import of a file, the targets set from it, and the marks on targets that later values do not hold. While off, everything there is can be read, nobody imports, deletes or sets a target from it (403 feature_disabled), and no target is marked.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.measurements.import', 'specs.measurements.delete', 'specs.measurements.suggest'] },
    enforcedIn: 'the route gates above, specs/measurements/routes.ts (the answers say that nothing may be changed), specs/source-changes/switch.ts (the marks) and mcp/tools/index.ts',
  },
  {
    key: 'specs.shared_requirements',
    description:
      'Requirements that several projects use (SGN-6): publishing one for other projects, putting it into a document, and what happens in the places that use it when a new version comes or it is withdrawn. While off, everything there is can be read, nobody publishes, withdraws, inserts or answers (403 feature_disabled), and no place is one to check. The texts in the documents stay.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.shared.publish', 'specs.shared.withdraw', 'specs.shared.insert', 'specs.shared.answer'] },
    enforcedIn: 'the route gates above, specs/shared-requirements/routes.ts (the answers say that nothing may be changed), specs/shared-requirements/job.ts and specs/source-changes/switch.ts (the marks)',
  },
  {
    key: 'specs.platform_upgrades',
    description:
      'What a project has on SAP or Salesforce, and its upgrades (IMP-9): while off, everything there is can be read, no repository is read for it, no upgrade is compared, and nothing is changed (403 feature_disabled).',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: {
      routes: ['specs.platform.read', 'specs.platform.risk', 'specs.platform.upgrades.create', 'specs.platform.upgrades.update', 'specs.platform.upgrades.delete', 'specs.platform.upgrades.compare', 'specs.platform.upgrades.say'],
    },
    enforcedIn: 'the route gates above, specs/platform-upgrades/routes.ts (the answers say that nothing may be changed), specs/platform-upgrades/read.ts (the job) and mcp/tools/index.ts',
  },
  {
    key: 'specs.signatures',
    description:
      'Signatures (SGN-11): approvals that a person signs with a meaning after signing in again. While off, no approval policy can start to ask for signatures and nobody signs. A policy that asks for them goes on asking, so nothing is approved there until this is on again; an owner or admin can take the setting away. Signatures that were given are shown, checked and printed as before.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.signing.start', 'specs.signing.sign', 'guest.documents.startSigning'] },
    enforcedIn: 'the route gates above, and specs/approvals.ts and specs/approval-templates.ts (a policy that starts to ask for signatures)',
  },
  {
    key: 'specs.feature_retirement',
    description:
      'Retiring a feature (IMP-11): the plan with its reason, day and approver, the decisions about open work, and the work items. While off, what was planned can be read, nobody plans, answers or changes anything (403 feature_disabled), and no feature is retired on its day; a feature that is retired can still be brought back. The first hour after it is on again retires those whose day has come.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.retirement.plan', 'specs.retirement.change', 'specs.retirement.withdraw', 'specs.retirement.decide', 'specs.retirement.decideWork', 'specs.retirement.makeItems'] },
    enforcedIn: 'the route gates above, specs/retirement/routes.ts (the answers say that nothing may be changed) and specs/retirement/job.ts (the job of the day), per organisation',
  },
  {
    key: 'specs.closing',
    description:
      'Closing the old system of a parity plan (RPL-9): its list, the proofs and the later dates. While off, everything there is can be read, nobody changes it or closes a system (403 feature_disabled), and nobody is reminded of a date; a system that is closed stays closed, its project can only be read, and an Admin can open it again.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: {
      routes: [
        'specs.closing.start',
        'specs.closing.addPoint',
        'specs.closing.updatePoint',
        'specs.closing.deletePoint',
        'specs.closing.prove',
        'specs.closing.confirm',
        'specs.closing.makeItems',
        'specs.closing.acceptProposal',
        'specs.closing.dropProposal',
        'specs.closing.close',
        'specs.closing.addDate',
        'specs.closing.updateDate',
        'specs.closing.deleteDate',
        'specs.closing.doneDate',
        'specs.closing.confirmDate',
      ],
    },
    enforcedIn: 'the route gates above, specs/parity/closing/routes.ts (the answers say that nothing may be changed), specs/parity/closing/reminders.ts, specs/attachments.ts and mcp/tools/propose-closing.ts',
  },
  {
    key: 'specs.product_merge',
    description:
      'Two or three products become one (RPL-8): their features side by side, what is chosen for each, and the feature tree of the target. While off, everything there is can be read and nothing changes (403 feature_disabled), and the agent describes no differences; the lists of the sides are parity plans, which have a switch of their own.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: {
      routes: [
        'specs.productMerges.create',
        'specs.productMerges.update',
        'specs.productMerges.delete',
        'specs.productMerges.updateRow',
        'specs.productMerges.choose',
        'specs.productMerges.join',
        'specs.productMerges.split',
        'specs.productMerges.answer',
        'specs.productMerges.make',
      ],
    },
    enforcedIn: 'the route gates above, specs/product-merges/routes.ts (the answers say that nothing may be changed) and mcp/tools/propose-merge.ts',
  },
  {
    key: 'specs.places',
    description:
      'Where each feature is live (RPL-7): the countries, customers or sites of a project, and the state of its features in them. While off, the places and states answer enabled: false and can be read and exported, search and the agent still read them, and nobody changes a place or a state (403 feature_disabled).',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.places.add', 'specs.places.change', 'specs.places.rename', 'specs.places.delete', 'specs.places.set', 'specs.places.undo', 'specs.places.answerStep'] },
    enforcedIn: 'the route gates above and specs/places/routes.ts (the answers say that nothing may be changed)',
  },
  {
    key: 'specs.folders',
    description:
      'The specification of a project in folders (DOC-7): folders of specs and documents, their order and the index. While off, the contents answer enabled: false and can be read, the specs are listed as before, and nobody makes, renames, moves or deletes a folder or puts a spec into one (403 feature_disabled).',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-27',
    gates: { routes: ['specs.contents.addFolder', 'specs.contents.changeFolder', 'specs.contents.deleteFolder', 'specs.contents.move', 'specs.contents.arrange'] },
    enforcedIn: 'the route gates above, specs/folders/routes.ts (the answer says that nothing may be changed) and specs/specs.ts (the folder of a new spec)',
  },
  {
    key: 'specs.terms',
    description:
      "The terms of a project and its organisation (DSI-4): while off, the lists answer enabled: false and nobody adds, changes or deletes a term (403 feature_disabled); the checks give no hints about words, prompts carry no terms, the agent is not offered list_terms and propose_terms, its searches of the code do not look for a term's name in the code, and an export writes no glossary.md. The terms themselves stay.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: {
      routes: [
        'specs.terms.create',
        'specs.terms.update',
        'specs.terms.delete',
        'specs.terms.meanings',
        'specs.orgTerms.create',
        'specs.orgTerms.update',
        'specs.orgTerms.delete',
      ],
    },
    enforcedIn: 'specs/terms.ts (`usableTerms`, which the checks, the prompts of chats and jobs, the agent tools and the export read)',
  },
  {
    key: 'specs.quality_targets',
    description:
      "Quality targets (SCP-5): while off, Choose quality targets is not in a spec's requirements or a product document, the organisation's entries cannot be changed (403 feature_disabled; their list answers enabled: false), the checks list no target without a proof, and the agent is not offered list_quality_questions and suggest_quality_targets. Targets already in documents stay, and so do the organisation's entries.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.quality.create', 'specs.quality.put', 'specs.quality.reset'] },
    enforcedIn: 'specs/quality.ts (`qualityOn`, which the checks and the agent tools read)',
  },
  {
    key: 'specs.two_ways',
    description:
      "Days and amounts that can be two (#2547), such as 03/04/2027 and 1.500 EUR: while off, the checks do not find them, neither a source, read_spec_document, read_knowledge_file nor the brief of a work item says anything of them, and agents that write are not told to ask. Documents stay as they are, and so do suggestions already made.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2027-01-02',
    enforcedIn: 'specs/two-ways.ts (`twoWaysOn`, which the checks, the sources, the agent tools, the briefs and the prompts of agents that write read) and the web app, which leaves the check out',
  },
  {
    key: 'specs.missing_topics',
    description:
      "Missing topics (SCP-12): while off, the page Topics of a project and the organisation's list of topics are not offered and nothing on them can be changed (403 feature_disabled; reading answers enabled: false), the Approve dialog names no missing topic, and the agent is not offered list_topics and record_topics. What was found and what people called not relevant stays.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.ownTopics.create', 'specs.ownTopics.put', 'specs.ownTopics.delete', 'specs.topics.setSystems', 'specs.topics.exclude', 'specs.topics.include', 'specs.topics.setPoint'] },
    enforcedIn: 'specs/topics/routes.ts (`topicsOn`, which the agent tools read)',
  },
  {
    key: 'specs.scope',
    description:
      'The Scope board (SCP-11): while off, the board and the marks beside the requirements are not offered and nothing on them can be changed (403 feature_disabled; reading answers enabled: false), and "not now" keeps no requirement out of the work items, the checks and what the agent is told. What was decided stays, and a release still records it when it is frozen.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.scope.set', 'specs.scope.setPlan', 'specs.scope.cut', 'specs.scope.setSettings'] },
    enforcedIn: 'the route gate of the four changes, and `scopeOn` in specs/scope/flag.ts, which the board, the work items, the checks and read_spec_document read',
  },
  {
    key: 'specs.goals',
    description:
      'Goals (SCP-14): while off, the goals of a project, the requirements that serve them and what became of those are not offered, nothing about them can be changed (403 feature_disabled; reading answers enabled: false), and the agent proposes no goals. The goals and their changes are still read from the product documents, and what was decided stays, so nothing is missing when the flag is on again.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.goals.decide', 'specs.goals.explain', 'specs.goals.decideWork'] },
    enforcedIn: 'the route gate of the three changes, and `goalsOn` in specs/goals/flag.ts, which the pages and the agent tool read',
  },
  {
    key: 'specs.variants',
    description:
      "Variants (SCP-10): while off, the list of a project's variants cannot be changed (403 feature_disabled; reading answers enabled: false), Show for is not offered above a document, a document, a file or read_spec_document for one variant is refused (403 feature_disabled), and the checks say nothing of variants. The marks in the documents are then only text; they and the list stay.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.variants.put'] },
    enforcedIn: 'the route gate of the change, and `variantsOn` in specs/variants/flag.ts, which the checks, the downloads, the tests and the agent tools read',
  },
  {
    key: 'specs.question_sets',
    description:
      'Questions for each role (SCP-6): while off, no set is written, sent or answered and no answer is read (403 feature_disabled), the link of somebody who is asked opens nothing, the agent proposes none, nobody is reminded, and no set is closed. What was asked and answered stays, as do the suggestions and open points made from it; a set whose last day passed meanwhile is closed within the hour after the flag is on again.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: {
      routes: [
        'specs.questionSets.list',
        'specs.questionSets.create',
        'specs.questionSets.send',
        'specs.questionSets.get',
        'specs.questionSets.save',
        'specs.questionSets.delete',
        'specs.questionSets.close',
        'specs.questionSets.until',
        'specs.questionSets.addPerson',
        'specs.questionSets.removePerson',
        'specs.questionSets.remind',
        'specs.questionAnswers.list',
        'specs.questionAnswers.settle',
        'specs.questionSets.mine',
        'specs.questionSets.answer',
        'guest.questionSets.list',
        'guest.questionSets.get',
        'guest.questionSets.answer',
      ],
    },
    enforcedIn: 'the route gate, and `questionSetsOn` in specs/question-sets/flag.ts, which the hourly job and the agent tools read',
  },
  {
    key: 'specs.past_versions',
    description:
      "The history a document had before Nexgile (JSY-5): while off, nobody takes an earlier version or approval over (403 feature_disabled): not by hand, from a file, a table or a connected source, and a job that waits to read a file ends feature_disabled. What was taken over stays readable, also in an export, and can still be removed.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.pastVersions.add', 'specs.pastVersions.read', 'specs.pastVersions.fromSource', 'specs.pastVersions.confirm', 'specs.pastVersions.table'] },
    enforcedIn: 'the route gate of the five changes, and specs/past-versions/read-kind.ts (a job when it is asked for and when it starts)',
  },
  {
    key: 'specs.demands',
    description:
      "Lists of demands (SCP-1): while off, no list of a tender's, a contract's or a regulation's demands is made, read from a newer version, renamed or deleted, no section is read, and nothing is accepted, declined, answered or linked to a requirement (403 feature_disabled); the agent is not offered read_demand_section, propose_demands, list_demands and propose_demand_links, and the Demands page is not shown. The lists that are there can still be read and exported over the API (their list answers enabled: false), with every answer, and a demand still opens again when its requirement is deleted.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: {
      routes: [
        'specs.demandLists.create',
        'specs.demandLists.update',
        'specs.demandLists.delete',
        'specs.demandLists.newEdition',
        'specs.demandSections.read',
        'specs.demands.create',
        'specs.demands.update',
        'specs.demands.decide',
        'specs.demands.changeMany',
        'specs.demandLinks.create',
        'specs.demandLinks.delete',
        'specs.demandLinks.decide',
      ],
    },
    enforcedIn: 'specs/demands/handlers.ts (`demandsOn`, which the agent tools read)',
  },
  {
    key: 'specs.contract_scope',
    description:
      "What a contract says and what is delivered (SCP-2): while off, nobody says who a list of demands is for, what a clause delivers, how it is accepted or that the customer accepted it, nor why something is done that no clause asks for (403 feature_disabled), and no clause is on its owner's home. A list that is for named people alone stays closed to everybody else, and all of it can still be read: how far each clause is, and what stands outside the contract.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.demandLists.setPeople', 'specs.contractScope.mark'] },
    enforcedIn: 'the route gates above, specs/demands/handlers.ts (requireScopeOn: making a list for named people, the fields of a clause) and specs/project-home.ts',
  },
  {
    key: 'specs.controls',
    description:
      "Controls of a regulation (SCP-7): the state of each demand of a regulation's list, worked out from its requirements, their tests and its proofs. While off, no proof is added, changed or deleted, no control is said to be checked, and the organisation's lists are not made, deleted, used or left (403 feature_disabled); the state of a regulation's demand is set by a person as before, nobody hears of a control that went back, and a document's side panel does not show the worked-out states. Lists, proofs and their files stay, and can be read over the API with their states (enabled: false). Also off while specs.demands is.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: {
      routes: ['specs.controls.check', 'specs.controlProofs.create', 'specs.controlProofs.update', 'specs.controlProofs.delete', 'specs.controlLists.use', 'specs.controlLists.leave', 'specs.controlLists.create', 'specs.controlLists.delete'],
    },
    enforcedIn: 'also specs/demands/answers.ts (which states a person may set), specs/attachments.ts (the file of a proof), specs/releases/freeze.ts (a release frozen meanwhile holds no controls) and specs/controls/follow.ts (the job, by organisation)',
  },
  {
    key: 'specs.integration_sheets',
    description:
      "The sheets of outside systems (DSI-3, a design document's ```integration block): while off, the project's registry answers none, so the Design page has no Outside systems list, a sheet has no page and a component does not show one it depends on. The blocks stay in their documents, and in the registry for when it is on again.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    enforcedIn: 'specs/design-docs/registry.ts (listComponents and componentDefinitions)',
  },
  {
    key: 'specs.architecture_standards',
    description:
      'The Recommended automation Architecture standards (SYNC-5): while off, the entry is not listed, added (404) or updated, and the runs of automations added from it are skipped feature_disabled. Review design in a chat, and an automation of its own that names a knowledge file, are not affected.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'automations/recommended.ts (the list, Add and the update) and automations/service.ts (startRun: a run of an automation added from the entry)',
  },
  {
    key: 'specs.company_standards',
    description:
      "Checking designs against the company's standards (DSI-2): while off, no design is checked (by itself, for a review or with Check now), marked files are not read again, and settings, rules and exceptions cannot be changed or asked for (403 feature_disabled). Rules, results, exceptions and comments made before stay and are shown; an exception still counts until its day.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: {
      routes: [
        'specs.standards.settings',
        'specs.standards.add',
        'specs.standards.update',
        'specs.standards.updateRule',
        'specs.standards.check',
        'specs.standards.setKinds',
        'specs.standards.ask',
        'specs.standards.decide',
      ],
    },
    enforcedIn: 'standards/sweep.ts (the round of every minute and the check of a requested review skip the organisation)',
  },
  {
    key: 'specs.knowledge_automations',
    description:
      'The Recommended automations Weekly decision log and Release notes each Friday (KB-5): while off, neither is listed, added (404) or updated, and the runs of automations added from them are skipped feature_disabled. The knowledge skills in a chat (KB-4), the notes and the suggestions already made are not affected.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn: 'automations/recommended.ts (the list, Add and the update) and automations/service.ts (startRun: a run of an automation added from the entries)',
  },
  {
    key: 'specs.feedback_form',
    description:
      'The public feedback forms (SAG-05): while off, both public form routes answer 403 feature_disabled and the form page says "This form is closed for now". Feedback from members, the API and MCP keeps arriving.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-03',
    gates: { routes: ['specs.feedback.publicForm', 'specs.feedback.publicSubmit'] },
  },
  {
    key: 'specs.feedback_button',
    description:
      "Feedback from customers' own applications (BTN-1): while off, a message or a file sent with a sender's public key answers 403 feature_disabled and nothing is stored; the feedback button says that it cannot be sent now. Setting up senders, the public form, the API and MCP keep working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-28',
    gates: { routes: ['specs.feedback.send', 'specs.feedback.sendFile'] },
  },
  {
    key: 'specs.feedback_alarms',
    description:
      "Alarms from production as feedback (BTN-4): while off, an alarm that a monitoring tool posts to a project's address answers 403 feature_disabled and nothing is stored, and no repository is read for what was merged before one. Making, changing and removing an address, and the feedback that came before, keep working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-28',
    gates: { routes: ['specs.feedback.alarm'] },
  },
  {
    key: 'specs.feedback_told',
    description:
      "Messages to the people who wrote feedback when it is live (FDB-3): while off, Send answers 403 feature_disabled, nothing goes out by itself, and emails that wait stay waiting. That a theme is live and that it came back is still worked out and shown, and the link in an email that was sent still deletes the person's address.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-28',
    gates: { routes: ['specs.themes.tell'] },
    enforcedIn: 'feedback/live.ts (the message that goes out by itself, and the word to the person who looks after the theme) and notifications/email/sender.ts (each email that waits)',
  },
  {
    key: 'specs.feedback_agent',
    description:
      "The project agent's feedback changes (FB-3): while off, triage_feedback, update_feedback_theme and merge_feedback_themes are not listed and a call answers feature_disabled, an Ask the agent chat's feedback proposal is not applied (feature_disabled), and the Recommended automation Triage feedback is not listed, added (404) or updated, its runs skipped feature_disabled. The agent is not asked what a theme is (FDB-1: `specs.themeVerdicts.ask` answers feature_disabled unless the dates decide it); what the dates and the links say is still worked out. Reading feedback (get_feedback_item, get_feedback_theme) and people's own triage keep working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    enforcedIn:
      'mcp/tools/index.ts (tools/list), mcp/tools/feedback-writes.ts (each call), specs/agent-chat/service.ts (applying a feedback proposal), automations/recommended.ts (the list, Add and the update), automations/service.ts (startRun: a run of an automation added from the entry) automations/actions/run.ts (the first message of a run leaves the writes out) and feedback/verdict-work.ts (what a theme is)',
  },
  {
    key: 'specs.skill_learning',
    description:
      'The nightly automation Improve our skills (LRN-4): while off it is not listed nor added under Recommended, and its runs are skipped (feature_disabled), so nothing is read and nothing is proposed. The proposals that are there stay readable, and people go on deciding about them.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-28',
    enforcedIn: 'automations/recommended.ts (the list, Add and the update), automations/service.ts (startRun: feature_disabled)',
  },
  {
    key: 'specs.skills_library',
    description:
      "The organisation Skills Library (SAG-03): while off, publishing and installing answer 403 feature_disabled, and what desktop apps and cloud runners load is an empty list with revision `disabled`, so each removes its library skills at its next sync (6 hours at most, at once for a runner that starts). Browsing, review and deprecation keep working. To take one skill away at once, an Admin deprecates it instead. SSK-4: a spec project's Publish to organisation, its list of the library's Specs agent skills, Add from library, Update from source and Merge with mine answer 403 feature_disabled too, and the Skills tab offers no newer library version (Keep mine still works; the copies stay as they are).",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-10',
    gates: {
      routes: [
        'skills.library.publish',
        'skills.library.publishFromWorkspace',
        'skills.library.workspaceInstall',
        'skills.library.meInstall',
        'specs.skills.publish',
        'specs.skills.libraryList',
        'specs.skills.addFromLibrary',
        'specs.skills.updateFromLibrary',
        'specs.skills.mergeLibrary',
      ],
    },
    enforcedIn: "skills-library/routes.ts (the `skills.library.mine` list answers revision `disabled`; M3 adds the runner's list); specs/skills.ts (SSK-4: the Skills tab's list offers no newer library version)",
  },
  {
    key: 'specs.releases',
    description:
      "Releases (SCP-4): while off, a project's documents and states cannot be frozen as one version, every release route (list, read, plan, change, check, freeze, policy, delete, compare, export) answers 403 feature_disabled, the MCP tool read_spec_document refuses a release name, and the project's Releases tab is hidden. Frozen releases stay in the database and what they hold stays held: the retention of versions and the purge of deleted documents never remove a held version, whatever this switch says.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: {
      routes: [
        'specs.releases.list',
        'specs.releases.create',
        'specs.releases.check',
        'specs.releases.setPolicy',
        'specs.releases.get',
        'specs.releases.update',
        'specs.releases.freeze',
        'specs.releases.delete',
        'specs.releases.contents',
        'specs.releases.document',
        'specs.releases.states',
        'specs.releases.compare',
        'specs.releases.compareDocument',
        'specs.releases.export',
        'specs.releases.exportControls',
      ],
    },
  },
  {
    key: 'specs.search_languages',
    description:
      'Search in the language of each passage (LNG-2): while off, the knowledge search and Search in Specs ask every passage in English, as before LNG-2 ("Rechnung" does not find "Rechnungen", and Japanese, Chinese, Korean and Thai words are not found inside a sentence), and passages indexed before LNG-2 are not read again. The languages found and chosen stay, and new text is still read in its language, so everything is found again when it is on.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: [] },
    enforcedIn: 'knowledge/retrieve.ts and specs/search/query.ts (the configurations a question is asked in) and text-search/rebuild.ts (the job search.languages)',
  },
  {
    key: 'specs.knowledge_meaning',
    description:
      'Search Knowledge by meaning (LNG-1): while off, the search finds words alone, for people, agents and MCP clients, and no vectors are computed for its passages (the job knowledge.embed). The vectors that are there stay, and those of files added meanwhile are computed when it is on again.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: [] },
    enforcedIn: 'knowledge/retrieve.ts (the search) and knowledge/embed/fill.ts (the job knowledge.embed)',
  },
  {
    key: 'specs.tests',
    description:
      "The Tests module (TST-1): while off, the project's Tests tab is hidden, every test case, test run and bug route answers 403 feature_disabled, the lines of a work item show no tests and its brief names none, the MCP tools list_test_cases, get_test_case and file_bug refuse with feature_disabled, files cannot be attached to a test case, an execution of a run or a bug, and a work item done while it is off does not resolve its bugs. Test cases, runs, results, bugs and their evidence stay in the database and come back as they were when it is on again.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-19',
    gates: {
      routes: [
        'specs.testCases.list',
        'specs.testCases.create',
        'specs.testCases.bulk',
        'specs.testCases.criteria',
        'specs.lineTests.list',
        'specs.lineTests.change',
        'specs.testCases.import',
        'specs.testCases.importTools',
        'specs.testCaseRules.list',
        'specs.testCaseRules.decide',
        'specs.testCaseRules.find',
        'specs.testCaseRules.ofCase',
        'specs.testCaseRules.link',
        'specs.testCaseRules.unlink',
        'specs.testCases.get',
        'specs.testCases.update',
        'specs.testCases.delete',
        'specs.testCases.history',
        'specs.testCases.comments',
        'specs.testCases.comment',
        'specs.testCases.attachments',
        // TST-3: test runs and their results
        'specs.testCases.executions',
        'specs.testRuns.list',
        'specs.testRuns.create',
        'specs.testRuns.get',
        'specs.testRuns.update',
        'specs.testRuns.delete',
        'specs.testRuns.addCases',
        'specs.testRuns.start',
        'specs.testRuns.end',
        'specs.testRuns.executions',
        'specs.testRuns.assign',
        'specs.testRuns.export',
        'specs.testExecutions.attachments',
        'specs.testExecutions.get',
        'specs.testExecutions.update',
        // TST-4: the test agent
        'specs.testRuns.agentRunGet',
        'specs.testRuns.agentRun',
        'specs.testRuns.agentRunStop',
        // #793: the test agent's test accounts in the project's settings
        'specs.testAccounts.get',
        'specs.testAccounts.file',
        'specs.testAccounts.approve',
        'specs.testAccounts.revoke',
        'specs.testAccounts.setSecret',
        'specs.testAccounts.deleteSecret',
        // TST-5: bugs
        'specs.testBugs.list',
        'specs.testBugs.create',
        'specs.testBugs.get',
        'specs.testBugs.update',
        'specs.testBugs.delete',
        'specs.testBugs.linkWorkItem',
        'specs.testBugs.unlinkWorkItem',
        'specs.testBugs.history',
        'specs.testBugs.comments',
        'specs.testBugs.comment',
        'specs.testBugs.attachments',
        // TST-7: Create regression test
        'specs.testBugs.regressionCase',
        // DSI-7: the test sets of features that use AI
        'specs.aiTestSets.list',
        'specs.aiTestSets.import',
        'specs.aiTestSets.get',
        'specs.aiTestSets.rename',
        'specs.aiTestSets.remove',
        'specs.aiTestSets.cases',
        'specs.aiTestSets.export',
        'specs.aiTestSets.importResult',
        'specs.aiTestSets.count',
        'specs.aiTestSets.removeResult',
      ],
    },
    enforcedIn: 'mcp/tools/list-test-cases.ts, get-test-case.ts and file-bug.ts (feature_disabled), specs/attachments.ts (an upload to a test case, an execution or a bug answers 403 feature_disabled), testing/bugs.ts (the resolution job skips while off) and the web app (the Tests tab)',
  },
  {
    key: 'specs.tests_agent',
    description:
      "Run with agent on a test run (TST-4): while off, starting an agent run answers 403 feature_disabled (the web app hides the button), an agent run that runs stops before its next execution and its current turn within 10 seconds (the run ends stopped / feature_disabled, the rest stays Untested), and record_test_result refuses with forbidden. A session that goes through a program whose source is lost (DBR-10) is an agent run of the same kind: it cannot start, and one that runs ends stopped / feature_disabled. Results the agent recorded and their evidence stay; Tests (specs.tests) keeps working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-19',
    gates: { routes: ['specs.testRuns.agentRun', 'specs.lostPrograms.startSession'] },
    enforcedIn: 'testing/agent-run.ts (before each execution and every 10 seconds of a turn), mcp/test-turn.ts (record_test_result and file_bug of a test agent turn), specs/lost-programs/session.ts and mcp/program-turn.ts (a session of a program without source) and the web app (Run with agent)',
  },
  {
    key: 'specs.security_findings',
    description:
      "Reporting security weaknesses to named people only (IMP-10): while off, the Specs agent has no report_security_finding tool (a call answers feature_disabled) and is not told of it. Findings reported before stay with their people, who read, share and close them as before, and the project's security contacts can still be changed.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: [] },
    enforcedIn: 'mcp/tools/index.ts and mcp/tools/report-security-finding.ts (the tool) and specs/agent-chat/turns.ts (the prompt)',
  },
  {
    key: 'specs.code_rules',
    description:
      "Leaving copied libraries and generated files out (CIX-5): while off, only the folders and types that were always left out are, and the repository's .nexgileignore in a workspace's code index; .gitattributes, a project's folder choices and what generated files say of themselves do not hold, so the code coverage, the drift lists and the code index count committed libraries again. A folder choice answers 403 feature_disabled; the ones made are kept. Runners read the switch with their heartbeat and go through their index again.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    gates: { routes: ['specs.codeRules.set'] },
    enforcedIn: 'specs/design-docs/code-rules.ts (coverage and drift lists) and apps/cloud-runner/src/code-index.ts (the code index, from the heartbeat)',
  },
  {
    key: 'specs.code_areas',
    description:
      "Large repositories by area (RPO-6): while off, a workspace's code index holds the first 20,000 files of a repository, those nearest its root, whatever the workspace's memory, a project's folders to index first and the folders a run works on are not followed, choosing folders answers 403 feature_disabled (the ones chosen are kept), and a GitHub repository whose list GitHub cuts (100,000 files and folders, or 7 MB) is counted as far as that list goes. Runners read the switch with their heartbeat and go through their index again.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.codeAreas.set'] },
    enforcedIn: 'specs/repo-sync/hosts.ts (the folder by folder list), specs/design-docs/code-areas-routes.ts (the proposal) and apps/cloud-runner/src/code-index.ts (the index, from the heartbeat)',
  },
  {
    key: 'specs.code_files',
    description:
      "Large source files and older character sets (CIX-9): while off, no file over 512 KB is indexed or counted, source code included, every file is read as UTF-8 (one in UTF-16 is left out as no text), a repository's EBCDIC code page is not followed, and choosing one answers 403 feature_disabled (the ones chosen are kept). Runners read the switch with their heartbeat and go through the files it is about again.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.codePage.set'] },
    enforcedIn: 'specs/design-docs/code-rules.ts (coverage and drift lists) and apps/cloud-runner/src/code-index.ts (the code index, from the heartbeat)',
  },
  {
    key: 'specs.recovery_runs',
    description:
      'Long recovery runs (RPO-7): while off, runs, their plans and what they made answer enabled: false and can be read, nobody plans, starts, changes, pauses or stops a run or says what it may cost (403 feature_disabled), and a run whose areas are still being listed ends as failed. The chat goes on recovering a project area by area with the person.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-23',
    gates: { routes: ['specs.recovery.create', 'specs.recovery.setBudget', 'specs.recovery.setModel', 'specs.recovery.start', 'specs.recovery.pause', 'specs.recovery.continue', 'specs.recovery.stop', 'specs.recovery.updateArea', 'specs.recovery.splitArea', 'specs.recovery.mergeAreas', 'specs.recovery.tree.change', 'specs.recovery.tree.undo', 'specs.recovery.tree.ask', 'specs.recovery.tree.answer', 'specs.recovery.tree.approve', 'specs.recovery.report.weigh'] },
    enforcedIn: 'the route gates above, specs/recovery/routes.ts (the answers say that nothing may be changed) and specs/recovery/jobs.ts (the plan)',
  },
  {
    key: 'specs.feature_rechecks',
    description:
      'What changed in the code since the rules were read (RUL-7): while off, the newest look can be read, nobody looks again, has the agent read what changed, stops it, takes new lines over or says that a feature is right as it is (403 feature_disabled), a look at work ends as failed, and a reading stops before its next feature; what the agent answers then is not used. Suggestions it made before stay. The evidence of rules is still found again after each push (specs.rule_evidence).',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.rechecks.create', 'specs.rechecks.start', 'specs.rechecks.stop', 'specs.rechecks.settle', 'specs.rechecks.takeLines'] },
    enforcedIn: 'the route gates above, specs/feature-rechecks/look.ts (the look) and specs/feature-rechecks/reading.ts (each feature the agent reads, and its answer)',
  },
  {
    key: 'specs.product_forks',
    description:
      'The forks of a product (RPO-15): while off, the table can be read, nobody says which repositories are forks, compares them, has the agent read what is different, stops it or has a difference suggested in a feature (403 feature_disabled), a comparison at work ends as failed, and a reading stops before its next feature; what the agent answers then is not used. Forks stay out of the code coverage, the list of new code and long recovery runs.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.forks.set', 'specs.forks.compare', 'specs.forks.start', 'specs.forks.stop', 'specs.forks.suggest'] },
    enforcedIn: 'the route gates above, specs/product-forks/look.ts (the comparison) and specs/product-forks/reading.ts (each feature the agent reads, and its answer)',
  },
  {
    key: 'specs.second_look',
    description:
      'A second look at the code of a feature (RUL-6): while off, what was found can be read, nobody has the code read again and nothing of it is taken over (403 feature_disabled), and a look at work ends without a result (feature_disabled). Suggestions and open points that were made before stay.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-23',
    gates: { routes: ['specs.secondLook.start', 'specs.secondLook.take'] },
    enforcedIn: 'the route gates above, specs/second-look/service.ts (what the answers let a person do) and specs/second-look/kind.ts (the agent job and its answer)',
  },
  {
    key: 'specs.code_owners',
    description:
      'Who owns the code, from the CODEOWNERS files of the repositories (RPO-12): while off, no file is read, long recovery runs are planned without owners, nobody is proposed as an owner where rules are sent for checking or review of a spec is asked for, the answers are empty (enabled: false), and nobody says who an owner is (403 feature_disabled). What people chose and the owners in plans that were made before stay.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.codeOwners.read', 'specs.codeOwners.setPeople'] },
    enforcedIn: 'the route gates above, specs/code-owners/files.ts (the file; also for the plan of a run and the link checks), specs/code-owners/routes.ts (the answers) and specs/rule-checks/routes.ts (who is proposed)',
  },
  {
    key: 'specs.compare_systems',
    description:
      'The same capability in several systems (RPO-16): while off, the comparisons there are can be read and downloaded, nobody looks for features that are the same, says of two that they are or are not, takes one out, deletes a comparison or has the agent compare the rules (403 feature_disabled), a look at work ends as failed, and what an agent job answers then is not used.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.comparisons.look', 'specs.comparisons.answer', 'specs.comparisons.delete', 'specs.comparisons.removeFeature', 'specs.comparisons.compare'] },
    enforcedIn: 'the route gates above, specs/comparisons/look.ts (the look) and specs/comparisons/compare.ts (the agent job)',
  },
  {
    key: 'specs.expert_interviews',
    description:
      'Questions to people who know the work (RUL-5): an agent writes at most 15 questions about what nobody wrote down, one person answers them, and the answers become proposed rules. While off, its routes answer 403 feature_disabled, the pages are hidden, an agent at work on questions or answers ends without a result, and an accepted sentence confirms nothing. Questions, answers, suggestions and open points that were made stay. Also off while specs.rule_checks or specs.rule_certainty is.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-23',
    gates: { routes: ['specs.expertInterviews.list', 'specs.expertInterviews.start', 'specs.expertInterviews.get', 'specs.expertInterviews.write', 'specs.expertInterviews.state', 'specs.expertInterviews.read', 'specs.expertInterviews.pass', 'specs.expertInterviews.place', 'specs.expertQuestions.mine', 'specs.expertQuestions.answer', 'specs.expertQuestions.decide'] },
    enforcedIn: 'the route gates above, specs/expert-interviews/service.ts (requireInterviews, startExpertInterviews) and its two agent job kinds (questions-kind.ts, answers-kind.ts)',
  },
  {
    key: 'specs.rule_tests',
    description:
      'Test cases for the rules of feature documents, and test runs on the system that runs today (RUL-8). While off, no case says which limit of a rule it tests, no run says which system it tests, a result says nothing of a rule and makes no open point, nothing about tests stands beside a rule, cases cannot be proposed for a feature, no results are read from a file, and Run with agent asks for no confirmation and reads no environments. What was linked, seen and asked stays. Also off while specs.tests is.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.testRuns.importResults', 'specs.testRuns.exportCases', 'specs.testAccounts.environments'] },
    enforcedIn: 'the route gates above, testing/rule-tests.ts (requireRuleTests, for rules.ts and runs.ts), testing/rule-sightings.ts (results and points), testing/agent-run.ts (the confirmation and the environments), specs/feature-rules.ts (beside the rules) and the Specs MCP tool propose_test_cases',
  },
  {
    key: 'specs.ai_features',
    description:
      'Specs for features that use AI (DSI-7): while off, the AI behaviour section, its template and its targets are not offered, the checks say nothing about them, and no test set or result is imported, renamed or counted (403 feature_disabled). Test sets and results that are there can be read, downloaded and deleted, and the test cases that they recorded stay. Test sets are also off while specs.tests is.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.aiTestSets.import', 'specs.aiTestSets.rename', 'specs.aiTestSets.importResult', 'specs.aiTestSets.count'] },
    enforcedIn: 'the route gates above, specs/checks/handlers.ts (the checks, per organisation), specs/specs.ts (the template of a new spec) and the web app (the section, the dialog and the buttons)',
  },
  {
    key: 'specs.old_specs',
    description:
      'All old specs of a folder or a connected source compared with the documents of today (RUL-9): while off, what was found can be read, nobody sorts the files of a place, starts a comparison or goes on with one, or decides about a difference (403 feature_disabled), a plan that runs pauses before its next run, and what a run at work answers then is not used. A plan can still be stopped and deleted. Open points that were made before stay.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    gates: { routes: ['specs.oldSpecs.create', 'specs.oldSpecs.start', 'specs.oldSpecs.decide'] },
    enforcedIn: 'the route gates above, specs/old-specs/service.ts (what the answers let a person do), specs/old-specs/work.ts (each run) and specs/old-specs/kind.ts (the agent job and its answer)',
  },
  {
    key: 'specs.old_specs_from_code',
    description:
      'The rules of the code looked for in the old specs (OLD-4), once all files of a comparison are compared: while off, a comparison ends with its files as before, no rule is looked for, and what an agent at work answers then is not used. What was found stays and is counted, and people can decide about it.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-28',
    enforcedIn: 'specs/old-specs/service.ts (what is left of a comparison), specs/old-specs/work.ts (each run) and specs/old-specs/rules-kind.ts (the agent job and its answer)',
  },
  {
    key: 'specs.code_sorts',
    description:
      'The code of an old system sorted into business and technical (OLD-2): while off, the sortings can be read, nobody has code cut into pieces, starts or goes on with the agents, or says what a piece is (403 feature_disabled), a push is not followed, a sorting that runs pauses before its next agent job, and what an agent at work answers then is not used. A sorting can still be stopped and deleted. Rules are written for all code again, as before.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-28',
    gates: { routes: ['specs.codeSorts.create', 'specs.codeSorts.start', 'specs.codeSorts.decide'] },
    enforcedIn: 'the route gates above, specs/code-sorts/service.ts (what the answers let a person do), specs/code-sorts/read.ts and pushes.ts (the reading), specs/code-sorts/work.ts (each job) and specs/code-sorts/kind.ts (the agent job and its answer)',
  },
  {
    key: 'specs.rule_verdicts',
    description:
      'Each rule read beside its code, and written again when it does not say what the code does (OLD-3): while off, a long recovery run writes documents as before and checks none of their rules, nobody starts a run that checks rules or says which words one keeps (403 feature_disabled), and what an agent at work answers then is not used. What was found can be read.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-28',
    gates: { routes: ['specs.ruleVerdicts.decide'] },
    enforcedIn: 'the route gate above, specs/recovery/service.ts (a run that checks rules), specs/rule-verdicts/work.ts (each job) and specs/rule-verdicts/kind.ts (the agent job and its answer)',
  },
  {
    key: 'specs.rule_samples',
    description:
      'How sure a team can be of the rules of an old system (OLD-5): experts grade rules that the server draws by chance, and the share of right ones is shown with its range. While off, its routes answer 403 feature_disabled, no sample is drawn or graded, and the page of the old system counts what experts confirmed instead. Samples, grades and what came of them stay. Also off while specs.rule_checks or specs.rule_certainty is.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-28',
    gates: { routes: ['specs.ruleSamples.get', 'specs.ruleSamples.plan', 'specs.ruleSamples.create', 'specs.ruleSamples.update', 'specs.ruleSamples.next', 'specs.ruleSamples.grade', 'specs.ruleSamples.rules'] },
    enforcedIn: 'the route gates above, specs/rule-samples/routes.ts (ruleSamplesOn, with the switches of the checks) and specs/old-system/read.ts (the step of the experts)',
  },
  {
    key: 'specs.old_system_files',
    description:
      'What an old system does, published as pages, Excel, PDF and JSON (OLD-7). While off, nobody publishes (403 feature_disabled) and one that waits fails. What was published can still be seen and downloaded until its 30 days are over.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-28',
    gates: { routes: ['specs.oldSystemFiles.publish'] },
    enforcedIn: 'the route gate above, specs/old-system-files/work.ts (makePublication: the job) and specs/old-system-files/routes.ts (what the page offers)',
  },
  {
    key: 'specs.word_changes',
    description:
      'Change a word everywhere (OLD-6): the words of all rules of a project exchanged at once, or the rules written again another way. While off, nobody looks at what a change would do, makes one or writes it into the documents (403 feature_disabled), no agent starts, and what one at work answers then is not used. A change that is there can be read, stopped and taken back.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-28',
    gates: { routes: ['specs.wordChanges.look', 'specs.wordChanges.create', 'specs.wordChanges.make', 'specs.wordChanges.put', 'specs.wordChanges.follow', 'specs.wordChanges.decide'] },
    enforcedIn: 'the route gates above, specs/word-changes/service.ts (what the answers let a person do), specs/word-changes/work.ts (each job), specs/word-changes/kind.ts (the agent job and its answer) and specs/word-changes/put.ts (the writing)',
  },
  {
    key: 'specs.full_depth',
    description:
      'Specs in full depth (#2219): stories and numbered criteria on feature pages, the list of cases, how complete each page is, one run over the whole product from one approval, sources and flags at each sentence, and each automation offered at the moment when it would have helped. Off: pages, runs, offers and the agent work as before; what was written with it stays readable.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-30',
    expires: '2027-06-25',
    gates: { routes: ['specs.requirementCases.put', 'specs.requirementCases.reset', 'specs.orgRequirementCases.put', 'specs.orgRequirementCases.reset', 'specs.caseStates.put', 'specs.features.numbers', 'specs.features.next', 'specs.featureDesigns.place', 'specs.featureDesigns.begin', 'specs.featurePairs.list', 'specs.featurePairs.join', 'specs.featurePairs.takeBack', 'specs.mapFeatures.get', 'specs.mapFeatures.about', 'specs.mapFeatures.place', 'specs.recovery.setModel', 'specs.recovery.tree.change', 'specs.recovery.tree.undo', 'specs.recovery.tree.ask', 'specs.recovery.tree.answer', 'specs.recovery.tree.approve', 'specs.valueChanges.list', 'specs.valueChanges.get', 'specs.valueChanges.change', 'specs.valueChanges.flag', 'specs.valueChanges.other', 'specs.valueChanges.item', 'specs.recovery.work.get', 'specs.recovery.work.pages', 'specs.recovery.report.get', 'specs.recovery.report.decide', 'specs.recovery.report.ask', 'specs.recovery.report.order', 'specs.recovery.report.change', 'specs.recovery.report.weigh', 'specs.automations.answerOffer', 'specs.automations.tryOffer', 'specs.automations.closeOffer', 'specs.pastWork.start', 'specs.pastWork.correct', 'specs.pastWork.takeOver', 'specs.pastWork.makeItems', 'specs.ruleReasons.compare', 'specs.ruleReasons.decide', 'workspaces.line', 'specs.projects.workspaceLine', 'workspaces.line.ask', 'specs.agentChats.changeWaiting', 'specs.pageTakes.create', 'specs.pageTakes.get', 'specs.pageTakes.again', 'specs.pageTakes.undo', 'specs.sentPages.list', 'specs.sentPages.people', 'specs.sentPages.send', 'specs.sentPages.get', 'specs.sentPages.take', 'specs.pagesToTake.ofChat', 'specs.pagesToTake.ofRun', 'specs.pagesToTake.get', 'specs.pagesToTake.getOfRun', 'specs.flags.proposed', 'specs.flags.decide', 'specs.meetings.cases', 'specs.meetings.answer', 'specs.meetings.ask', 'specs.search.everywhere', 'specs.search.code', 'specs.agentChats.attachmentPage'] },
    enforcedIn:
      'the route gates above (DPH-3: the list of cases; EAS-1 and DPH-6: how complete each feature is, also in the tree of the documents, on the home of a project and before an approval; DGN-4: the features on the map; DGN-5: the place of a design that nobody wrote yet, in specs/feature-designs/routes.ts, design-map/routes.ts and folders/spec-tree.ts, and that a design goes with its feature, in specs/project-docs.ts, deleted-documents.ts, retirement/service.ts and product-merges/make.ts; WHL-2: the tree of a run; WHL-4: a run while it works; WHL-5: its report; BIG-2: the pages that wait for a person; BIG-3: taking them over with one press, taking them back, and sending them to somebody; TIM-4: who is busy, asking them, changing a question that waits; SOU-3: a value that changed; SOU-4: what a decision of a meeting needs; DPH-7: what comes next for the page of a feature; EAS-5: the search with a tab for each kind; DPH-8: a page of an attached PDF as a picture), `fullDepthOn` of specs/full-depth.ts, which the pages and the agent ask, specs/templates.ts and specs/project-docs.ts (DPH-2: the template of a feature and what a new one starts with), specs/agent-chat/turns.ts, specs/agent-chat/recovery-turn.ts and mcp/tools/propose.ts (what the agent is told of it, and the form of the page it proposes), mcp/tools/requirement-cases.ts, read-spec-document.ts and list-spec-documents.ts (DPH-6: the cases of a page and how complete it is, for an agent), knowledge/private/service.ts (a page that becomes a feature), specs/recovery/routes.ts and reading.ts (WHL-1: a new run reads the whole product and begins with one tree of its features), specs/recovery/routes.ts and tree-ask.ts (WHL-2: the tree of a run says that nothing may be changed, and an answer of the agent changes nothing any more), specs/recovery/service.ts, notices.ts and report-weigh.ts (WHL-5: the end of a run has its report ordered, and its message says what is in it), specs/agent-chat/service.ts, turns.ts and go-on.ts (TIM-1: a request to write goes on over several parts of its answer), specs/design-map/routes.ts ("Update from the code": the names, the words of the arrows, and arrows between repositories), modules/runners/line/line.ts (TIM-4: requests wait in line for a workspace), mcp/tools/ask-questions.ts, read-frames.ts, view-knowledge-image.ts, read-chat-attachment.ts and specs/taken (DPH-8: what was taken from a picture or notes, a frame by its link, and a model that cannot look at pictures), and SWI-1: automations/offers/service.ts (`offersOn`: nothing is offered) and automations/triggers/index.ts (no moment of a push is noted), and specs/recovery (SOU-1: what a long run reads beside the code), specs/agent-chat/turns.ts (the same order of trust in the chat), and specs/past-work (PAS-1: what the answers let a person do, each repository, each agent job and its answer; PAS-2: it is not corrected and no work item is made of it, and what was made can go back), and specs/rule-reasons (SOU-5: what the answers let a person do, each step of the reading, each agent job and its answer, and what follows by itself), and specs/agent-chat/with-text.ts (BIG-2: Create makes a page with its text), and specs/page-takes (BIG-3: a press that is not through yet stops where it is, and the setting to accept the pages of a spec one by one counts), and specs/recovery/step-models.ts (TIM-3: a run, a second look and the sorting of code take a model for each step), and specs/value-changes/notice.ts, work.ts and kind.ts (SOU-3: no change is noticed, a job stops, no agent is asked), and mcp/tools/propose.ts, specs/agent-chat/service.ts and specs/agent-chat/turns.ts (SOU-2: the flags that go with a proposed page, making them with the page, and what the agent is told of them), and specs/meetings (SOU-4: no agent goes through the cases of a decision, its criteria are neither shown nor taken over with it, and the agent that reads a meeting is asked as before, and specs/agent-chat/models.ts `chatWordsOn` (TIM-2: a chat and a job have a word in place of a model, together with `specs.model_words` and `specs.agent_chat_models`, and the words come with prices), and mcp/tools/search-specs.ts (EAS-5: the search of the agent, which finds the messages of Feedback and the files of Knowledge too)',
  },
  {
    key: 'specs.outside_actions',
    description:
      'One list of what to do in all connected systems (NXT-1): from a meeting, a finished run, a decision or a question an agent writes what has to be made or changed in Jira, Azure DevOps, GitHub, GitLab, Confluence and Feedback, and each entry is done after a person says yes to exactly its words, with their own account there. While off, no agent looks, the lists are not there, nothing that waits is done and nothing is taken back (403 feature_disabled); what was done stays done. Besides the switch an Owner or Admin allows each kind of action for the organisation, and none is allowed at first.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-31',
    expires: '2027-06-25',
    gates: { routes: ['specs.outsideActions.lists', 'specs.outsideActions.look', 'specs.outsideActions.get', 'specs.outsideActions.leaveOut', 'specs.outsideActions.approve', 'specs.outsideActions.change', 'specs.outsideActions.again', 'specs.outsideActions.back', 'specs.outsideActionKinds.get', 'specs.outsideActionKinds.set', 'specs.outsideActionAccounts.list', 'specs.outsideActionAccounts.set'] },
    enforcedIn:
      'the route gates above (a person can take their own account away also while it is off), specs/outside-actions/kind.ts (the agent), specs/outside-actions/do.ts (asked again right before anything is written) and mcp/tools/outside-actions.ts (the tool that starts a look)',
  },
  {
    key: 'specs.several_answers',
    description:
      'Several models answer one hard question in Ask the agent and judge each other (NXT-2), and one of them writes what is left. Off: nobody is offered it, sending such a question and asking one again answer 403 feature_disabled, and one that is at work ends within 30 seconds; what was answered before stays readable.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-31',
    gates: { routes: ['specs.severalAnswers.offer', 'specs.severalAnswers.again'] },
    enforcedIn: 'the route gates above, specs/several-answers/start.ts (each such question that is sent) and the agent job of the kind several_answers (before it starts and while it works)',
  },
  {
    key: 'specs.submodules',
    description:
      'Submodules and large files in Git LFS (RPO-11): while off, a checkout gets no submodule (the ones that are there stay as they are), the status, the code coverage and the agent name none, a code link into a submodule is not checked, and the agent has no tool that fetches a large file; the pointer files of Git LFS are still counted as large files, not read. Runners read the switch with their heartbeat.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-23',
    enforcedIn: 'specs/design-docs/submodules.ts (links and coverage) and apps/cloud-runner/src/github/access.ts (the checkouts and the fetching, from the heartbeat)',
  },
  {
    key: 'specs.gitlab_code',
    description:
      'Reading the files of GitLab repositories (RPO-2.1): while off, the code links that point into them are not checked and keep their last status, the path picker has no files of them, the code coverage says that it is paused for them, and the job that reads their lists of files (specs.trees.read) does nothing. Export, import, drift checks and workspaces of GitLab repositories, and everything about GitHub repositories, go on.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    enforcedIn: 'specs/design-docs/routes.ts (linkCheckEnv, coverageEnv and treeReadDeps) and specs/design-docs/coverage.ts (unreadable)',
  },
  {
    key: 'specs.gitlab_pushes',
    description:
      'Pushes to GitLab repositories (RPO-2.2): while off, a push starts nothing, whether a webhook reports it or the look every 15 minutes would find it: no refresh of the code index, no new check of the code links, no automation of the kind "code push". Merge requests of the same webhooks, the index a workspace refreshes when it starts, "Check again", and every push to a GitHub repository go on. On again: the next look finds what was pushed to the default branch meanwhile, as one push.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-22',
    enforcedIn: 'modules/git/gitlab-webhooks.ts (the gitlab.webhook job) and modules/git/push-look.ts (the look and what it found)',
  },
  {
    key: 'specs.hosted_model',
    description:
      "Nexgile's own model for the Specs agent (ACC-5, docs/adr/0018-hosted-default-model.md): while on for an organisation and a key is configured (PLATFORM_HOSTED_MODEL_API_KEY), an organisation whose AI policy names no default shared connection runs agent jobs and Ask the agent on the platform's Anthropic key, metered as platform usage, unless an owner turned it off in Settings > AI. Off by default: the owner turns it on per organisation once prices exist. Off again: readiness shows the setup card at once, new jobs and chat turns are refused with agent_not_ready, and agent workspaces drop the connection at their next heartbeat.",
    owner: OWNER,
    killSwitch: false,
    // Off for every organisation until the owner sets prices (owner decision of 2026-12-18, ADR 0018)
    defaultOn: false,
    needsAi: true,
    created: '2026-12-19',
    expires: '2027-06-17',
    enforcedIn: 'modules/ai-settings/hosted-model.ts (readiness, the runner AI settings answer, the heartbeat)',
  },
  {
    key: 'specs.knowledge_relay',
    description:
      "Relays in customers' networks (SRC-10): while on for an organisation, its Owners and Admins make a connection of the kind relay, pair the program that runs in their network with a one-time code, copy what it reads there, connect a Jira Data Center that its file names, and publish approved specs to a space of Confluence that it names. Off by default, because it lets a program of a customer's in: it is turned on for one organisation at a time, after its steps on #1104. Off: no relay is made or paired, one that is paired hears feature_disabled and asks again later, and no order is written; what was copied stays, and its files close after 24 hours, because nobody can say any more who may open the originals; tickets stay as they were, and changes to them wait, as approved specs do for a Confluence behind a relay.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-23',
    expires: '2027-06-20',
    enforcedIn: 'relay/service.ts (RelayService: making a code, pairing, every signed request and every order), and knowledge/connections/service.ts (createRelay), per organisation',
  },
  {
    key: 'specs.knowledge_connected_sources',
    description:
      'Choosing a place of a connected document system to copy (SRC-3.2, SRC-4.2): while on for an organisation, its Owners and Admins find a site, a library or a folder, or a space or a page, through a connection, see how many files would be copied, and start the source. Off by default, because the copies are read by everybody who may read the project until SRC-6 (#906) copies who may read each original, and because each kind of connection first needs its run against a real system (#1104). Off again: nothing new can be chosen, counted or started (403 feature_disabled); sources that were started keep syncing (specs.knowledge_sync stops them) and can be removed.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-23',
    expires: '2027-06-20',
    gates: { routes: ['specs.knowledgeConnections.places', 'specs.knowledgeConnections.findPlace', 'specs.knowledgeConnections.createSource', 'specs.knowledgeConnections.recount', 'specs.knowledgeConnections.start'] },
  },
  {
    key: 'specs.knowledge_recordings',
    description:
      "Recorded meetings as knowledge (DRD-14): while on for an organisation, its people may upload a recording (.mp3, .m4a, .wav, .mp4) after they said that everyone in it agreed; speech models on our own servers write it down, and the recording is deleted once its transcript is there. Off by default, because a recording is personal data and the instance that writes it down needs the speech models (docs/adr/0029-recorded-meetings.md): an operator turns it on. Off again: recordings are refused as any unknown type is (415), and those that wait are written down once it is on again, or deleted after 7 days; transcripts, and recordings that are kept, stay.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-23',
    expires: '2027-06-20',
    enforcedIn: 'knowledge/recordings/uploads.ts (checkRecordings, for each upload) and knowledge/recordings/job.ts (a queued run ends, and nothing new is queued)',
  },
  {
    key: 'specs.cowork_connected',
    description:
      "A Cowork workspace knows the spec projects of its repositories by itself (CWK-1): the runner gets the names of those that the person can open and a short access for their sessions' calls. Off: new sessions get neither the source nor the line that names it, a session that runs is refused at its next call (feature_disabled), and everything else of Cowork works on. A source that somebody connected by hand is not touched.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-28',
    enforcedIn: 'cowork/access.ts (what the runner is told, and every call of its access on /mcp), per organisation and person; the runner hears of it with its heartbeat (apps/cloud-runner/src/specs-connection.ts)',
  },
  {
    key: 'specs.run_steps',
    description:
      'The six steps of a cloud run that builds a work item (CWK-2): plan with two agents that only read, build, a second agent checks, tests, tries it out, pull request; and Ask for a change, which gives a run that ended another round. Off: new runs work as before and have no steps, no run shows any, and a change is refused (feature_disabled); runs that work go on.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-28',
    gates: { routes: ['specs.cloudRuns.askForChange'] },
    enforcedIn: 'handoff/ (createCloudRun, which makes the steps of a new run, changes.ts, and the answers of the cloud run routes)',
  },
  {
    key: 'specs.run_check',
    description:
      'A second agent checks the change of a cloud run that builds a work item, without seeing how it was built (CWK-3): what stops the change goes back to the builder, three checks at most, and what is left stands in the pull request. Off: new runs and changes that people ask for have no such step, and work as before it; runs that work go on.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-28',
    gates: {},
    enforcedIn: 'handoff/steps.ts (makeSteps, for each round of a run); the workspace is told with the start request',
  },
  {
    key: 'specs.model_words',
    description:
      'Three words in place of the names of models (CWK-7): Recommended, Strong and Quick, at an item, for a cloud run and in automations, and in the settings which model stands behind each. Off: nobody is asked for a word, what was chosen has no effect, and every run, job and answer takes the model that it took before the words; runs that work go on with theirs.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    needsAi: true,
    created: '2026-12-28',
    gates: { routes: ['specs.modelWords.get'] },
    enforcedIn: 'handoff/models.ts (when a round of a run starts), automations/actions/run.ts and specs/agent-chat/models.ts (the models of jobs and answers); the web app shows no choice',
  },
  {
    key: 'cloud.uploads',
    description: "New uploads through PLT-17's createUpload (403 feature_disabled); downloads keep working.",
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: CREATED,
    // WEB-14's create route is the first route that starts a browser upload; SAG-02, SPC-17, SAG-05 and AGT-4.2 add theirs here.
    gates: { routes: ['fileTransfers.create', 'specs.attachments.create', 'specs.feedback.addAttachment', 'specs.agentChats.createAttachment'] },
    enforcedIn:
      "WEB-14's file transfer create route (the web app shows web.flags.disabled), SPC-17's attachment upload (the editor shows specs.editor.attachments.uploadsPaused), SAG-05's feedback attachment upload and AGT-4.2's chat file upload; downloads keep working",
  },
  {
    key: 'cloud.email',
    description: 'Sending email (PLT-12): messages stay in the outbox and go out when it is back on, mandatory emails included.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: CREATED,
    enforcedIn: "PLT-12's sender (checks isEnabled when it lands)",
  },
  {
    key: 'cloud.desktop_workspaces',
    description:
      'Cloud workspaces opened from the desktop app (HND-05): while off, a token upgrade of the runner gateway answers 403 feature_disabled and open token connections close with 4102 within 30 seconds. Connections of the web app (session cookie) are untouched.',
    owner: OWNER,
    killSwitch: true,
    defaultOn: true,
    created: '2026-12-09',
    enforcedIn: 'modules/gateway/index.ts (the token upgrade, and a 10 s check of open token connections)',
  },
  {
    key: 'cloud.desktop_screen',
    description:
      "A workspace's screen for programs that are no web page (MCH-7): the X server in the runner, the Screen panel beside the Browser panel, and the agent's computer_use tool in cloud chats. Off by default until the owner opens it. While it is off no program finds a screen, and one that runs ends with the programs on it.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-30',
    expires: '2027-06-20',
    gates: { rpcChannels: [C.screen.START, C.screen.TAKEOVER, C.screen.SET_SIZE, C.screen.COPY, C.screen.WATCH, C.screen.INPUT] },
    enforcedIn: 'the runner, through the heartbeat (apps/cloud-runner/src/screen/screen.ts)',
  },
  {
    key: 'cloud.side_services',
    description:
      'PostgreSQL, MySQL and Redis beside a cloud workspace, without Docker (MCH-6): the card in the environment of a workstream, the servers in the runner, the variables that every command gets, and a database of its own for each thread. Off by default until the owner opens it. While it is off no command finds a server; what a workspace had chosen, and its data, stay on its disk.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-31',
    expires: '2027-06-20',
    gates: { rpcChannels: [C.sideServices.SET, C.sideServices.EMPTY, C.sideServices.LOG] },
    enforcedIn: 'the runner, through the heartbeat (apps/cloud-runner/src/side-services/service.ts)',
  },
  {
    key: 'studio.enabled',
    description: 'Studio (STU-1): every Studio route and the Studio area of the web app, where teams of business agents are built. Off by default until the owner opens it; it is turned on for one organisation at a time.',
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    needsAi: true,
    created: '2026-12-25',
    expires: '2027-06-20',
    gates: { routes: STUDIO_ROUTE_IDS },
  },
  {
    key: 'studio.given_projects',
    description:
      "Projects that organisations give to each other (LIB-4): an owner allows it, a version from the organisation's own app store is sent, a program and a person at Nexgile check it, and then every organisation sees it with its maker. It also needs people who check, whom the settings of the installation name (STUDIO_GIVEN_CHECKERS), and studio.gaps.lib. Off by default until the owner of the product opens it. While it is off nobody sends, sees or begins with one; projects that were made from one stay as they are, and the people who check can still take something down.",
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-29',
    expires: '2027-06-20',
    gates: { routes: Object.keys(STUDIO_GIVEN_ROUTES) },
    enforcedIn: 'studio/store/routes.ts (beginning with a given project, and taking a newer version of it)',
  },
  ...STUDIO_GAPS_GROUPS.map((group): FlagDefinition => ({
    key: `studio.gaps.${group}`,
    description: `A new part of Studio (BAS-1). ${STUDIO_GAPS[group].about} Off by default until the owner opens it; it is turned on for one organisation at a time, beside studio.enabled.`,
    owner: OWNER,
    killSwitch: false,
    defaultOn: false,
    created: '2026-12-28',
    expires: '2027-06-20',
    gates: { routes: STUDIO_GAPS[group].routes, ...(STUDIO_GAPS[group].tokenRoutes && { tokenRoutes: STUDIO_GAPS[group].tokenRoutes }) },
    ...(STUDIO_GAPS[group].enforcedIn && { enforcedIn: STUDIO_GAPS[group].enforcedIn }),
  })),
] as const satisfies readonly FlagDefinition[]

export type { FlagKey }

const BY_KEY: ReadonlyMap<string, FlagDefinition> = new Map(FLAGS.map((f) => [f.key, f as FlagDefinition]))

export function flagDefinition(key: string): FlagDefinition | undefined {
  return BY_KEY.get(key)
}

/** The keys in `FLAG_KEYS` order (platform-client), for answers and listings. */
export const REGISTERED_KEYS: readonly FlagKey[] = FLAG_KEYS.filter((k) => BY_KEY.has(k))

/** Route id → the flags that gate it (most routes: none). */
export function routeGates(flags: readonly FlagDefinition[] = FLAGS): ReadonlyMap<string, readonly FlagKey[]> {
  const out = new Map<string, FlagKey[]>()
  for (const f of flags) for (const r of f.gates?.routes ?? []) out.set(r, [...(out.get(r) ?? []), f.key])
  return out
}

/**
 * Routes that answer as soon as one of these flags is on, whatever `routeGates` says. The groups of an organisation came with Studio and belong to all of it: a
 * company that only uses Cowork makes them too (CTL-15). With none of them on, their own gates count, as for every other route.
 */
export const openedBy = (routeId: string): readonly FlagKey[] => (routeId.startsWith('studio.groups.') ? GROUP_FLAGS : [])

/** The first of a route's gates `keys` that is off for somebody, or null when the route answers them. */
export function switchedOff<Who>(flags: { firstDisabled(keys: readonly FlagKey[], who: Who): FlagKey | null }, routeId: string, keys: readonly FlagKey[], who: Who): FlagKey | null {
  const off = flags.firstDisabled(keys, who)
  return off !== null && openedBy(routeId).some((key) => flags.firstDisabled([key], who) === null) ? null : off
}

/** Route id → the flags that gate it for an API token only. */
export function tokenRouteGates(flags: readonly FlagDefinition[] = FLAGS): ReadonlyMap<string, readonly FlagKey[]> {
  const out = new Map<string, FlagKey[]>()
  for (const f of flags) for (const r of f.gates?.tokenRoutes ?? []) out.set(r, [...(out.get(r) ?? []), f.key])
  return out
}

/** RPC channel → the flags that gate it. */
export function channelGates(flags: readonly FlagDefinition[] = FLAGS): ReadonlyMap<string, readonly FlagKey[]> {
  const out = new Map<string, FlagKey[]>()
  for (const f of flags) for (const c of f.gates?.rpcChannels ?? []) out.set(c, [...(out.get(c) ?? []), f.key])
  return out
}

const DAY_MS = 86_400_000
const DATE = /^\d{4}-\d{2}-\d{2}$/

function parseDay(value: string | undefined): number | null {
  if (!value || !DATE.test(value)) return null
  const t = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(t) && new Date(t).toISOString().startsWith(value) ? t : null
}

/** What is wrong with one definition (the hygiene rules of step 7), as sentences; empty when it is fine. */
export function definitionProblems(f: FlagDefinition, known: { routes: ReadonlySet<string>; channels: ReadonlySet<string> }): string[] {
  const out: string[] = []
  if (!FLAG_KEY_PATTERN.test(f.key)) out.push(`${f.key}: the key must start with "cloud.", "specs." or "studio." (decisions D6 and D33)`)
  if (!f.owner || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(f.owner)) out.push(`${f.key}: has no owner (a GitHub handle)`)
  if (!f.description.trim()) out.push(`${f.key}: has no description`)
  const created = parseDay(f.created)
  if (created === null) out.push(`${f.key}: created must be a date (YYYY-MM-DD)`)
  if (f.killSwitch && !f.defaultOn) out.push(`${f.key}: a kill switch defaults on`)
  if (!f.killSwitch) {
    const expires = parseDay(f.expires)
    if (expires === null) out.push(`${f.key}: a flag that is not a kill switch needs expires (YYYY-MM-DD)`)
    else if (created !== null && expires - created > MAX_FLAG_DAYS * DAY_MS) out.push(`${f.key}: expires ${f.expires} is more than ${MAX_FLAG_DAYS} days after created ${f.created}`)
    else if (created !== null && expires <= created) out.push(`${f.key}: expires ${f.expires} is not after created ${f.created}`)
  }
  for (const r of f.gates?.routes ?? []) if (!known.routes.has(r)) out.push(`${f.key}: gates route "${r}", which is not in ROUTES`)
  for (const c of f.gates?.rpcChannels ?? []) if (!known.channels.has(c)) out.push(`${f.key}: gates RPC channel "${c}", which is not in channels.ts`)
  return out
}

/** Flags whose `expires` has passed on `today` (YYYY-MM-DD), for the weekly expiry issue. */
export function expiredFlags(today: string, flags: readonly FlagDefinition[] = FLAGS): FlagDefinition[] {
  const t = parseDay(today)
  if (t === null) throw new Error(`not a date: ${today}`)
  return flags.filter((f) => {
    const e = parseDay(f.expires)
    return e !== null && e < t
  })
}
