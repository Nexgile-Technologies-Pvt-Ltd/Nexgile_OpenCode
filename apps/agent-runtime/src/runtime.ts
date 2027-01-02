/** What the routes and the parts of the program share. */
import type { ClassChanges, ClassDesk } from '@nexgile/agent-runtime/classes'
import type { KindDesk, MemoryCalls, MemoryDesk, MemoryRepairs, OwnMemory, ProgramMemories, ProposalDesk, StoredAgentMemory } from '@nexgile/agent-runtime/agent-memory'
import type { KeptDesk } from '@nexgile/agent-runtime/kept-values'
import type { DangerDesk } from '@nexgile/agent-runtime/danger'
import type { AskDesk, RequestDesk } from '@nexgile/agent-runtime/person-requests'
import type { MorningWaits, NightRests } from '@nexgile/agent-runtime/night-rest'
import type { Telephones } from '@nexgile/agent-runtime/telephones'
import type { LettersDesk } from '@nexgile/agent-runtime/letters-out'
import type { PromiseDesk } from '@nexgile/agent-runtime/promises'
import type { SaidNoDesk } from '@nexgile/agent-runtime/said-no'
import type { RemoteBoxes } from '@nexgile/agent-runtime/box'
import type { AlertDesk } from '@nexgile/agent-runtime/alerts'
import type { SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import type { BudgetDesk } from '@nexgile/agent-runtime/budgets'
import type { CaseSetDesk, CaseTestDesk } from '@nexgile/agent-runtime/case-tests'
import type { ChannelDesk } from '@nexgile/agent-runtime/channels'
import type { StoredCalculations } from '@nexgile/agent-runtime/calculations'
import type { StoredComputers } from '@nexgile/agent-runtime/computers'
import type { StoredWorkbenches } from '@nexgile/agent-runtime/workbenches'
import type { CodeDesk } from '@nexgile/agent-runtime/code'
import type { CompanyChecks } from '@nexgile/agent-runtime/company-checks'
import type { AppEvents } from '@nexgile/agent-runtime/connectors/app'
import type { Connectors } from '@nexgile/agent-runtime/connectors'
import type { TaskFollower } from '@nexgile/agent-runtime/connectors/a2a'
import type { MeaningFinder } from '@nexgile/agent-runtime/content-checks'
import type { AreaAccess, ConnectionRepairs, ReadyConnections } from '@nexgile/agent-runtime/connectors/area'
import type { PersonAccess } from '@nexgile/agent-runtime/connectors/person'
import type { Clock, ContentChecks, ModelClient } from '@nexgile/agent-runtime/contracts'
import type { Conversations, LiveTalks } from '@nexgile/agent-runtime/conversations'
import type { PostgresEngine } from '@nexgile/agent-runtime/engine'
import type { Gateway } from '@nexgile/agent-runtime/gateway'
import type { PostgresLedger } from '@nexgile/agent-runtime/ledger'
import type { PageDesk } from '@nexgile/agent-runtime/knowledge'
import type { Identities } from '@nexgile/agent-runtime/identity'
import type { Network } from '@nexgile/agent-runtime/http'
import type { MailDesigns } from '@nexgile/agent-runtime/mail-designs'
import type { ModelTests } from '@nexgile/agent-runtime/models'
import type { BaseSearching, GroupDesk, GroupMeasurements, GroupSearching, KnowledgeBases, KnownQuestions, Measurements, WholeBases } from '@nexgile/agent-runtime/knowledge-bases'
import type { RecordDesk } from '@nexgile/agent-runtime/document-records'
import type { FactGraphDesk, KnowledgeFacts } from '@nexgile/agent-runtime/knowledge-facts'
import type { KnowledgeSources, NoticeDoor } from '@nexgile/agent-runtime/knowledge-sources'
import type { DoorHandler } from '@nexgile/agent-runtime/open-door'
import type { ToolHandler } from '@nexgile/agent-runtime/ready-tool'
import type { OrganizationRules } from '@nexgile/agent-runtime/organization-rules'
import type { FileLinks, PostgresApprovals, PostgresQuestions } from '@nexgile/agent-runtime/people'
import type { PictureModels } from '@nexgile/agent-runtime/pictures'
import type { PlanDesk } from '@nexgile/agent-runtime/plans'
import type { QualityDesk, RoundDesk } from '@nexgile/agent-runtime/quality'
import type { RecheckDesk } from '@nexgile/agent-runtime/rechecks'
import type { StartListDesk } from '@nexgile/agent-runtime/start-lists'
import type { RunFileDesk } from '@nexgile/agent-runtime/run-files'
import type { ReadingTests } from '@nexgile/agent-runtime/recognition'
import type { RingPages } from './page-reading/part.ts'
import type { PageReaders } from './page-reading/readers.ts'
import type { RunQuestionDesk } from '@nexgile/agent-runtime/run-questions'
import type { Translator } from '@nexgile/agent-runtime/translations'
import type { CheckOptions, StoredRunRecord } from '@nexgile/agent-runtime/record'
import type { ChangesSince, Done, Installation, Recoveries } from '@nexgile/agent-runtime/recovery'
import type { Repeats } from '@nexgile/agent-runtime/repeats'
import type { RunSeries } from '@nexgile/agent-runtime/series'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import type { AreaSecrets, KeptSecrets } from '@nexgile/agent-runtime/secrets'
import type { HeldCases, PausePlans, StopSwitches, StoredStops } from '@nexgile/agent-runtime/stops'
import type { AddressDesk, AddressDoor } from '@nexgile/agent-runtime/event-addresses'
import type { ConnectionChecks } from '@nexgile/agent-runtime/connection-checks'
import type { ConnectionProofs } from '@nexgile/agent-runtime/connection-proofs'
import type { Tries } from '@nexgile/agent-runtime/tries'
import type { AppAsker, AppEventDoor, EventDoor, ScheduleDesk, SenderDesk, Starts } from '@nexgile/agent-runtime/triggers'
import type { Store } from '@nexgile/agent-runtime/store'
import type { StudioTrust } from '@nexgile/agent-runtime/studio-trust'
import type { ReportSender, UsageDesk } from '@nexgile/agent-runtime/usage'
import type { StudioLink, StudioRules, WantedTests } from '@nexgile/agent-runtime/studio-link'
import type { WorkerExchange, WorkerFiles } from '@nexgile/agent-runtime/workers'
import type { LibraryRelease } from '@nexgile/agent-spec/program-libraries'
import type { DocumentSystemsOfAreas } from './document-systems.ts'
import type { PartsInProgram } from './area-settings-part.ts'
import type { VisitorPages } from './console.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { Asked } from './asked/asked.ts'
import type { FileDesk } from './files-part.ts'
import type { GrpcServer } from './grpc/server.ts'
import type { HelpDoors } from './help-doors.ts'
import type { GuardInProgram } from './guard-part.ts'
import type { EventStreams } from './http/event-streams.ts'
import type { Outside } from './inbox-part.ts'
import type { Workflows } from './interpreter-part.ts'
import type { Log } from './log.ts'
import type { MakerDesk } from './maker-desk.ts'
import type { McpServers } from './mcp-servers.ts'
import type { ModelConnections } from './model-connections.ts'
import type { OtherAgentPages } from './other-agents-page.ts'
import type { RuleMeasures } from './rule-measures.ts'
import type { SavedAlerts } from './saved-alerts.ts'
import type { SavedChannels } from './saved-channels.ts'
import type { SavedConnections } from './saved-connections.ts'
import type { SecretDesk } from './secrets/desk.ts'
import type { GraphDesk } from './graph-desk.ts'
import type { TableDesk } from './table-desk/index.ts'
import type { IndexDesk } from './index-desk.ts'
import type { Part } from './parts.ts'
import type { ModelsBefore } from './models-before.ts'
import type { PriceDates } from './price-dates.ts'
import type { NamesGone } from './names-gone.ts'
import type { Programs } from './programs-part.ts'
import type { PublicAgents } from './public-agents-part.ts'
import type { MemoryServicePages, MemoryServicesInProgram } from './memory-services.ts'
import type { OrganizationAbove } from './area-settings/memory-services.ts'
import type { OutsidePlaces } from '@nexgile/agent-runtime/outside-places'
import type { SearchInProgram } from './search-part.ts'
import type { ReplayClock } from './recording/clock.ts'
import type { Tape } from './recording/tape.ts'
import type { Settings } from './settings.ts'
import type { SessionChecks } from './sign-in/checks.ts'
import type { SignInService } from './sign-in/service.ts'
import type { UseReports } from './use/reports.ts'
import type { Whole } from './whole-part.ts'

export interface Runtime {
  readonly settings: Settings
  /** PROTECTED and the other classes of information: who may see a case, and where its texts may go. */
  readonly classes: ClassDesk
  /** What people say about the class of a case: one gives a higher one, two agree to a lower one. */
  readonly classChanges: ClassChanges
  /** What the whole Runtime may take at most. Null: it has no such limits. */
  readonly whole: Whole | null
  /** Who of those who run this Runtime for its customer may look inside, and for how long. Null: nobody runs it for others. */
  readonly help: HelpDoors | null
  /** After a restore: the actions of an area that went out after the moment of the copy, the oldest first. Null: nobody knows. */
  doneSince(areaId: string, restore: { id: string; beganAt: Date }): Promise<{ count: number; actions: readonly Done[] } | null>
  /** It is a copy beside the Runtime that people only look into: nothing in it works, and nothing can be changed. */
  readonly isLook: boolean
  /** The settings of an area that people may change in the Console, as they hold now. Whoever needs one of them asks here and not `settings`. */
  readonly areaSettings: AreaSettingsNow
  /** Where administrators change them. */
  readonly settingsDesk: SettingsDesk
  /** What of an area names an agent that is not there any more, or would not be there with another release. */
  readonly namesGone: Pick<NamesGone, 'soon' | 'would'>
  /** The parts of the areas that go on and off (RDY-1): what the settings file names, what each one needs, and what stands still without it. */
  readonly newParts: PartsInProgram
  /** The rules of the whole organisation (SAF-1). `areaSettings` has them in its answers already. */
  readonly organizationRules: OrganizationRules
  /** How the emails of the organisation look (STP-3). */
  readonly mailDesigns: MailDesigns
  /** With whom in Studio this Runtime is connected, and the keys of releases that people trust on a page (FIN-6). */
  readonly studioTrust: StudioTrust
  readonly store: Store
  readonly record: StoredRunRecord
  /** What checking the record needs: the public keys, and the copies of the signed lists in the other place. */
  readonly recordCheck: CheckOptions
  /** Open once its part has started. */
  readonly engine: PostgresEngine
  /** The secrets of each area, for whoever has to sign in to a system at this moment. */
  readonly secrets: AreaSecrets
  /** Those of them that administrators give to the Runtime itself. It shows who gave one, and never the value. */
  readonly keptSecrets: KeptSecrets
  /** The connections of each area to its business systems. For runs, only the gateway calls them. */
  readonly connectors: Connectors
  /** Where an administrator looks at an MCP server and saves a connection to it. */
  readonly mcpServers: McpServers
  /** Connections that an administrator sets up on a page, with their secrets. */
  readonly otherAgents: OtherAgentPages
  readonly savedConnections: SavedConnections
  /** The named secrets of the areas (TOL-1). */
  readonly secretDesk: SecretDesk
  /** Where each knowledge base is searched, for the page that says it (KBS-7). */
  readonly indexDesk: IndexDesk
  /** Where the facts of each knowledge base lie, for the page that says it (KNW-4). */
  readonly graphDesk: GraphDesk
  /** What people can ask the databases of the area in plain language, for the page that says it (KNW-6). */
  readonly tableDesk: TableDesk
  /** Where the owners of documents say which of them agents may decide with. */
  readonly pages: PageDesk
  /** What agents remember, for the people who look after it. */
  readonly memory: MemoryDesk
  /** Where it is kept: in this database, or in a service of another company (MEM-3). */
  readonly memoryServices: MemoryServicesInProgram
  /** The own service that makes sealed boxes, computers and workbenches. Null: the settings name none. */
  readonly boxes: Pick<RemoteBoxes, 'state' | 'look'> | null
  /** Where code and browsers of the areas run outside of this network (APP-4). */
  readonly outsidePlaces: OutsidePlaces
  /** What the rules of the organisation say of such a place. */
  readonly outsideAbove: OrganizationAbove
  readonly memoryServicePages: MemoryServicePages
  /** What the nightly look has found in it, and what people do about that (REM-3). */
  readonly memoryRepairs: MemoryRepairs
  /** Entries from before the area had kinds get one. */
  readonly memoryKinds: KindDesk
  /** What was done with it lately, and what an agent would get from it (REM-3). */
  readonly memoryCalls: MemoryCalls
  readonly agentMemory: Pick<StoredAgentMemory, 'tryOut'>
  /** What was found worth keeping in cases, and waits for a person. */
  readonly memoryProposals: ProposalDesk
  /** The part of it that is about whoever is signed in, for themselves. */
  readonly ownMemory: OwnMemory
  readonly programMemories: ProgramMemories
  /** What workflows keep between their runs, for the same people. */
  readonly kept: KeptDesk
  /** What people ask about their own data, from the day it came to the day it was done (GRD-2). */
  readonly personRequests: RequestDesk
  /** What somebody may have asked about their own data in the middle of a letter. */
  readonly personAsks: AskDesk
  /** What agents have promised in letters and answers, for whoever sees to it. */
  readonly promises: PromiseDesk
  /** Mails of agents that came back as undeliverable. */
  readonly lettersOut: LettersDesk
  /** Letters that may say that somebody was hurt, or can be. */
  readonly dangers: DangerDesk
  /** Who has said no to what agents do with them. */
  readonly saidNo: SaidNoDesk
  /** Whether an agent may make a telephone ring at this hour. */
  readonly nightRests: NightRests
  readonly telephones: Telephones
  /** Messages that wait for the morning: somebody lets one of them out before. */
  readonly morningWaits: MorningWaits
  /** Whether code may run in an area, and the only way for it to run: in a sealed box. */
  readonly code: CodeDesk
  /** What is kept of the programs that agents have written. */
  readonly calculations: Pick<StoredCalculations, 'again'>
  /** The computers on which agents work, for the people who watch, stop and take over. */
  readonly computers: Pick<StoredComputers, 'look' | 'picture' | 'take' | 'giveBack' | 'hand'>
  /** The same for their workbenches, and the folders of those. */
  readonly workbenches: Pick<StoredWorkbenches, 'changeOf' | 'pictureOfChange' | 'look' | 'take' | 'giveBack' | 'hand' | 'mayWatch' | 'folder' | 'file' | 'cleanUp'>
  /** Whether a page of the web can be opened in a browser, which runs in such a box (CNX-10). */
  hasBrowser?(): Promise<boolean>
  /** The accounts of people in these systems, for what is done in their name. */
  readonly personAccess: PersonAccess
  /** The accounts to which an administrator agreed for a whole area. */
  readonly areaAccess: AreaAccess
  /** How the systems of the catalogue stand that an area has connected. */
  readonly readyConnections: ReadyConnections
  /** One action of such a system that a person tries on its page. */
  readonly tries: Pick<Tries, 'start' | 'look' | 'say'>
  /** All of them, one after the other, with the account that the connection has (RDY-3). */
  readonly connectionChecks: ConnectionChecks
  readonly connectionProofs: ConnectionProofs
  /** Runs that wait for a broken connection. */
  readonly repairs: ConnectionRepairs
  /** The only way to a business system, for runs (`act`) and for an operator who takes something back (`undo`). */
  readonly gateway: Gateway
  /** What was done in business systems, and what became of it. */
  readonly ledger: PostgresLedger
  /** What a run asks people for, and what they decide and answer. */
  readonly approvals: PostgresApprovals
  readonly questions: PostgresQuestions
  /** What a person says to a plan that goes on, and the worker that they stop. */
  readonly plans: PlanDesk
  /** People outside the company who answer: their page, and what the areas allow. */
  readonly outside: Outside
  /** Looks at every text before it goes on, with the rules of its area. */
  readonly content: ContentChecks
  readonly meanings: MeaningFinder
  /** Which stop holds for something that is about to begin. */
  readonly stops: StoredStops
  /** Sets a stop and takes it away. */
  readonly switches: StopSwitches
  /** The pauses that are planned, and begin and end by themselves. */
  readonly pausePlans: PausePlans
  /** The cases that wait at a stop, and how they go on. */
  readonly heldCases: HeldCases
  /** Whether this database is an older copy of another one, and what waits for an operator then. */
  readonly installation: Installation
  readonly recoveries: Recoveries
  /** What people have changed, beside the database too: for the time after a restore. */
  readonly changesSince: ChangesSince
  /** Who acts in each area, who answers for them, and which connections they may use. */
  readonly identities: Identities
  /** What is installed: for people who install and activate, and for everything that needs the package of a run. */
  readonly releases: StoredReleases
  /** The way to the outside, with the company's proxy and certificates: for every call that leaves the program. */
  readonly network: Network
  /** The models that the settings give each area. */
  readonly models: ModelClient
  /** Those of them that make pictures for agents. */
  readonly pictureModels: PictureModels
  /** Whether each model of a list can do the work, before anybody needs it. */
  readonly modelTests: ModelTests
  /** Since when a price that people wrote down counts (CNX-2). */
  readonly priceDates: PriceDates
  readonly modelsBefore: ModelsBefore
  /** The tests of releases that somebody wants again, because the area has other models now (CNX-2). */
  readonly wantedTests: WantedTests
  /** The connections to models that an administrator sets up on a page, with their keys. */
  readonly modelConnections: ModelConnections
  /** What a maker of models has, before somebody saves a connection to it (BLD-1). */
  readonly makers: MakerDesk
  /** The servers that check texts and actions for the company: how long they take, and a try. */
  readonly companyChecks: Pick<CompanyChecks, 'compare' | 'msOf' | 'test'>
  /** How often the model that judges is right about the rules in words (GRD-4). */
  readonly ruleMeasures: RuleMeasures
  /** Who reads everything on a page that is a picture, area by area (BLD-4). */
  readonly pageReaders: PageReaders
  /** A person has asked for pages of a file: they are read now, and not with the next look. */
  readonly readPagesNext: RingPages
  /** How well the pages of an area are read, measured with made-up ones. `ring`: somebody has begun one, and it does not wait for the next look. */
  readonly readingTests: { tests: ReadingTests; ring(areaId: string): void }
  /** What people and programs hand in to begin a run with. */
  readonly files: FileDesk
  /** The only way in which a run begins, unless a step of another run starts it or somebody repeats one. */
  readonly starts: Starts
  /** What one sender has sent very often, and that waits until a person has looked. */
  readonly senders: SenderDesk
  /** The schedules of an area: what comes next, what became of each start, and the buttons of the page. */
  readonly schedules: ScheduleDesk
  /** Where events come in whose address the area can set up, and the page about these addresses: who sent what, and what came of it. */
  readonly addressDoor: AddressDoor
  readonly eventAddresses: AddressDesk
  /** Where an operator repeats a run from one of its steps. */
  readonly repeats: Repeats
  /** The runs that failed and are tried again as a whole. */
  readonly series: RunSeries
  /** Where events of other systems show who sent them, and start runs. */
  readonly eventDoor: EventDoor
  /** What happens in the ready connections and starts runs: who asks, where events come in, and whether they could be proven. */
  readonly appAsker: AppAsker
  readonly appEventDoor: AppEventDoor
  readonly appEvents: AppEvents
  /** What reaches the runs of workflows from outside: events, and the end by a person. */
  readonly workflows: Workflows
  /** Where runs and action workers meet: the programs of the customer that run own functions. */
  readonly workers: WorkerExchange
  /** The files of the calls that workers have. */
  readonly workerFiles: Pick<WorkerFiles, 'give' | 'take'>
  /** Links with which a system fetches one file by itself. */
  readonly fileLinks: Pick<FileLinks, 'open'>
  /** Follows the tasks that agents of other platforms have taken. */
  readonly tasks: TaskFollower
  /** Where agents of other kits come in: each of their calls goes through the gateway. */
  readonly door: DoorHandler
  /** One workflow or one agent as a tool over MCP, for whoever may use it (TLK-3). */
  readonly readyTool: ToolHandler
  readonly budgets: BudgetDesk
  /** What agents cost, by the month and kept for years. */
  readonly usage: UsageDesk
  /** Makes the reports of the use for any days. */
  readonly useReports: UseReports
  /** Sends those that go out by themselves. */
  readonly reportSender: ReportSender
  /** The checks for programs with a model of their own. */
  readonly guard: GuardInProgram
  readonly quality: QualityDesk
  /** The runs that people have judged at once (EVA-4). */
  readonly qualityRounds: RoundDesk
  readonly rechecks: RecheckDesk
  /** Real cases that become tests in Studio, once two people agree (QUA-3). */
  readonly caseTests: CaseTestDesk
  /** Many of them in one go (EVA-6). */
  readonly caseSets: CaseSetDesk
  /** A run for each line of a table. */
  readonly startLists: StartListDesk
  /** What people say to agents, and what these answer. */
  readonly conversations: Conversations
  /** Brings what is said there to the windows of people while it is written. */
  readonly live: LiveTalks
  /** The answers that stay open and tell a page what happens. */
  readonly streams: EventStreams
  /** What agents of other platforms need who ask ours. */
  readonly asked: Asked
  /** For other programs: what happens in the runs, and the addresses that are called for it. */
  readonly programs: Programs
  /** Agents that people talk with without an account. */
  readonly publicAgents: PublicAgents
  /** What they open. Null: nobody has built the Console. */
  readonly visitorPages: VisitorPages | null
  /** Where people talk with agents in the chat program that they use anyway. */
  readonly channels: ChannelDesk
  /** Where an administrator sets them up. */
  readonly savedChannels: SavedChannels
  /** What tells people that something is wrong (OBS-4), and where an administrator sets it up. */
  readonly alerts: AlertDesk
  readonly savedAlerts: SavedAlerts
  /** Questions about runs in plain language (OBS-6). */
  readonly runQuestions: RunQuestionDesk
  readonly translator: Pick<Translator, 'translate'>
  /** The lists of runs that people save as files (SEE-2). */
  readonly runFiles: RunFileDesk
  /** The search by meaning in the documents that agents read. */
  readonly search: SearchInProgram
  /** The knowledge bases of the areas, for people and for programs with a key. Agents search in them through the gateway. */
  readonly bases: KnowledgeBases
  /** How each of them is searched, and the search in them for people and programs. */
  readonly searching: BaseSearching
  /** Their questions whose answer is known, and how many of them find it. */
  readonly questionsOfBases: KnownQuestions
  /** One of them as a file, to take it along. */
  readonly wholeBases: WholeBases
  readonly measurements: Measurements
  /** Several knowledge bases that are searched as one: which there are, the search in them for people, and how well it finds the right base. */
  readonly basesAsOne: { desk: GroupDesk; searching: GroupSearching; measurements: GroupMeasurements }
  readonly facts: KnowledgeFacts
  /** Which customers and orders of the business map the documents of a base name (USE-11). */
  readonly recordsInDocuments: RecordDesk
  /** What somebody has changed in a Neo4j where facts lie, for whoever takes it over or puts it back. */
  readonly factsChangedThere: FactGraphDesk
  /** The websites and the places in document systems that they read again by themselves. */
  readonly sourcesOfBases: KnowledgeSources
  /** Where document systems say that something was changed in what a source reads (KNW-7). */
  readonly notices: NoticeDoor
  /** SharePoint, Google Drive, Confluence and Notion, with the accounts of the connections. */
  readonly documentSystems: Pick<DocumentSystemsOfAreas, 'connectionsOf'>
  /** The connection with Nexgile Studio. Null: the settings name none. */
  readonly studio: StudioLink | null
  /** What the units there say about the agents here. Undefined: this Runtime takes no rules (`studio.orders`). */
  readonly studioRules: StudioRules | undefined
  /** The company's sign-in service, and the part that asks it again about people who are signed in. Null in development, which has none. */
  readonly signIn: { readonly service: SignInService; readonly checks: SessionChecks } | null
  /** In development: what is written down or played while runs work. `clock`: only when something is played. */
  readonly recording: { readonly tape: Tape; readonly clock: ReplayClock | null } | null
  readonly clock: Clock
  readonly log: Log
  readonly version: string
  /** Which release this is, and which libraries for programs its page may name (RDY-5). */
  readonly release: () => { version: string; releases: readonly LibraryRelease[] }
  /** The parts that work by themselves, in the order in which they start. */
  readonly parts: readonly Part[]
  /** The port of the gRPC interface. Null: the settings open none. */
  grpc: GrpcServer | null
  /** True from the moment the program was told to stop. */
  stopping: boolean
}
