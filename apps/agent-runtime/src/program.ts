/**
 * Starts the Runtime from its settings and stops it in order. The order at the start: database, areas, parts, port. At the stop the
 * other way round, so that the port answers as long as something still works.
 */
import { MemoryCalls, MemoryDesk, OwnMemory, ProgramMemories, ProposalDesk, ServiceIdentities, StoredAgentMemory } from '@nexgile/agent-runtime/agent-memory'
import { ClassChanges } from '@nexgile/agent-runtime/classes'
import { KeptDesk } from '@nexgile/agent-runtime/kept-values'
import { RemoteBoxes } from '@nexgile/agent-runtime/box'
import { StoredCalculations } from '@nexgile/agent-runtime/calculations'
import { type ComputersOptions, StoredComputers } from '@nexgile/agent-runtime/computers'
import { StoredChanges, StoredWorkbenches, type WorkbenchesOptions } from '@nexgile/agent-runtime/workbenches'
import { CodeDesk } from '@nexgile/agent-runtime/code'
import type { Benches, Clock, ContentPlace, ModelClient, WhyNotTo } from '@nexgile/agent-runtime/contracts'
import type { AreaChecks, CompanyChecks } from '@nexgile/agent-runtime/company-checks'
import { type ContentPolicy, createContentChecks, forgottenValues, harmDesk, hidesInNames, holdsNotKept, type MeaningFinder, judgedCheck, MOVE_OF_RECORDINGS, processMeaningFinder, rulesOfRelease, StoredPolicies, storedHiddenValues, topicCheck } from '@nexgile/agent-runtime/content-checks'
import { eachOf, machineNow, pause, systemClock } from '@nexgile/agent-runtime/clock'
import { migrateEngine } from '@nexgile/agent-runtime/engine'
import { Identities, tellKeyEnds } from '@nexgile/agent-runtime/identity'
import { checkKeys } from '@nexgile/agent-runtime/keys'
import { PageDesk, StoredPages } from '@nexgile/agent-runtime/knowledge'
import { azureTokens, CostsBesideRuns, CostsByAccount, type CountsCalls } from '@nexgile/agent-runtime/models'
import { type GivenModelKeys, KeptSecrets, localSecrets, ModelKeys, tellSecretsToRenew } from '@nexgile/agent-runtime/secrets'
import { seriesGoesOn } from '@nexgile/agent-runtime/series'
import { SignsOfLife } from '@nexgile/agent-runtime/signs'
import { StoredCaseFiles, tellsOfHarm, tellsOfRules } from '@nexgile/agent-runtime/people'
import { MadeUpPictures, type PictureModels } from '@nexgile/agent-runtime/pictures'
import type { ProtectKeys } from '@nexgile/agent-runtime/protect'
import { BelowEmails } from '@nexgile/agent-runtime/below-emails'
import { MessagesToOne } from '@nexgile/agent-runtime/messages-to-one'
import { SaidNoDesk, SaidNoLook } from '@nexgile/agent-runtime/said-no'
import { StoredStops } from '@nexgile/agent-runtime/stops'
import { Translator } from '@nexgile/agent-runtime/translations'
import { RecheckDesk } from '@nexgile/agent-runtime/rechecks'
import { createRecordVerifier, currentSigner, recordRetry, setRecordDays, signersOf, StoredRunRecord } from '@nexgile/agent-runtime/record'
import { holdRunThatGoesOn, type ReleasesOptions, type StoredReleases } from '@nexgile/agent-runtime/releases'
import { LogSender } from '@nexgile/agent-runtime/telemetry'
import { type ConnectorsParts, lookAtSecret, mayGoOn, tellCertificateEnds } from '@nexgile/agent-runtime/connectors'
import type { FollowTimes } from '@nexgile/agent-runtime/connectors/a2a'
import { ReadyConnections, type RepairTimes } from '@nexgile/agent-runtime/connectors/area'
import { browserInBox } from '@nexgile/agent-runtime/connectors/web'
import { DaysOfReceipt, Appointments, type GatewayParts, GrantsOfAgents, LettersForColleagues, LettersOfOthers, MailboxesOfNobody, PromisedByUs, PromisesConfirmed, Recipients, RightAmounts, SaidAmounts, SeveralRecords, TakenFromTexts, TheirLanguage, WhichDayCounts, writtenHere } from '@nexgile/agent-runtime/gateway'
import type { Functions, InnerRuns } from '@nexgile/agent-runtime/interpreter'
import { StoredOthers } from '@nexgile/agent-runtime/others'
import { StoredObservations } from '@nexgile/agent-runtime/observations'
import { SourceWatch, ToolWatch } from '@nexgile/agent-runtime/watch'
import { type StudioLink, WantedTests } from '@nexgile/agent-runtime/studio-link'
import type { StudioTrust } from '@nexgile/agent-runtime/studio-trust'
import type { CheckerParts } from '@nexgile/agent-runtime/connection-checks'
import type { ProverParts } from '@nexgile/agent-runtime/connection-proofs'
import type { TryTimes } from '@nexgile/agent-runtime/tries'
import { WorkerConnector, WorkerFiles, type WorkerTimes } from '@nexgile/agent-runtime/workers'
import { Installation, isNotOurs, OwnObjects, workedElsewhere } from '@nexgile/agent-runtime/recovery'
import { MailDesigns } from '@nexgile/agent-runtime/mail-designs'
import { whyNotThisCloud, whyNotThisMemory, whyNotThisModel, whyNotThisPlace } from '@nexgile/agent-runtime/organization-rules'
import { closeArea, countTables, isDown, isFull, listAccessKeys, listAreas, listDeletedAreas, loadFile, migrateStore, openingError, openRunsByArea, openStore, putArea, StoreError, usedBy, VISITORS, type ObjectStore, type Store } from '@nexgile/agent-runtime/store'
import { partsFromStart } from '@nexgile/agent-spec/parts'
import { LIBRARY_RELEASES } from '@nexgile/agent-spec/program-libraries'
import { takeAwayLeft } from '@nexgile/file-readers/folders'
import { choicesNow } from './area-settings/connection-choices.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { OrganizationAbove } from './area-settings/memory-services.ts'
import { Asked } from './asked/asked.ts'
import { serverRules } from './area-settings/connections.ts'
import { keyPlaceNow } from './area-settings/model-connections.ts'
import { createBudgets } from './budgets-part.ts'
import { createNightRests } from './night-rest-part.ts'
import { watchStandstill } from './stood-still.ts'
import { createTelephones } from './telephones-part.ts'
import { createRealPeople } from './real-people-part.ts'
import { createSending, type SendingTimes } from './use/sending.ts'
import { createUsage } from './usage-part.ts'
import { createGuard } from './guard-part.ts'
import { type CaseSetTimes, createCaseTests } from './case-tests-part.ts'
import { noteSettingsFiles } from './area-proofs.ts'
import { createAreaSettings } from './area-settings-part.ts'
import { ConsoleBuilds } from './console-builds.ts'
import { CONSOLE_FOLDER, openConsole } from './console.ts'
import { botsOfChannels, channelSecrets, type ChannelsOf, createChannels } from './channels-part.ts'
import { createChecks } from './checks-part.ts'
import { createConversations, createLiveTalks, talksIn } from './conversations-part.ts'
import { ConnectionsNow, connectorsInWorld, createAppEvents, createAreaAccess, createConnectors, createPersonAccess, createSecrets, passwordsOfMirrors, putConnections, setConnections, signInsOfSites } from './connectors-part.ts'
import { countingPart } from './counting.ts'
import { createEngine, enginePart } from './engine-part.ts'
import { createDoor } from './door-part.ts'
import { createToolHandler } from '@nexgile/agent-runtime/ready-tool'
import { DocumentSystemsOfAreas } from './document-systems.ts'
import { type AreaFeature, hasFeature } from './features.ts'
import { createGateway } from './gateway-part.ts'
import { notePeer } from './http/came-from.ts'
import { keyCaller } from './http/caller.ts'
import { EventStreams, type EventStreamTimes } from './http/event-streams.ts'
import type { HelpDoors } from './help-doors.ts'
import { type GrpcServer, openGrpc } from './grpc/server.ts'
import { CertificateProblem, type GrpcSettings } from './grpc/settings.ts'
import { requestHandler } from './http/handler.ts'
import { RouteTable, type Route } from './http/routes.ts'
import { type AlertTimes, createAlerts } from './alerts-part.ts'
import { asksIn } from './inbox/cards/index.ts'
import { createInbox } from './inbox-part.ts'
import { indexesPart } from './indexes-part.ts'
import { connectInterpreter } from './interpreter-part.ts'
import { sayKeyProblem } from './keys-command.ts'
import { keysPart } from './keys-part.ts'
import { cleaning, type Cleans } from './cleaning.ts'
import { type DaysOfArea, daysOfClosed, daysToNote } from './closed-areas.ts'
import { linksOfAreas } from './linked-files.ts'
import { createFiles } from './files-part.ts'
import { pricesOfRole } from './judging-prices.ts'
import { alsoTo, errorWords, programLog, type Log } from './log.ts'
import { MakerDesk } from './maker-desk.ts'
import { McpServers } from './mcp-servers.ts'
import { modelFactsForStudio } from './model-choice.ts'
import { ModelConnections } from './model-connections.ts'
import { OtherAgentPages } from './other-agents-page.ts'
import { SavedAlerts } from './saved-alerts.ts'
import { SavedChannels } from './saved-channels.ts'
import { SavedConnections } from './saved-connections.ts'
import { createSecretDesk, lookOutside, whyNoKey } from './secrets/part.ts'
import { areaForTests } from './area-for-tests.ts'
import { modelEnds } from './model-ends.ts'
import { hasName } from './area-settings/names.ts'
import { namesGoneIn } from './names-gone.ts'
import { createModelVersions } from './model-versions.ts'
import { asksOneModel, asPromised, createModels, createModelTests, createPictures, modelRulesOf, type ModelsBase, openOutside, placeRulesOf, type Environment } from './models-part.ts'
import { createOrganizationRules } from './organization-rules-part.ts'
import { objectsOf } from './objects-part.ts'
import { withOwnParts } from './new-parts/now.ts'
import { onParts } from './new-parts/where-on.ts'
import { needsMeanings } from './package-rules.ts'
import { AREAS_AT_ONCE, startParts, STOP_MS, stopParts, type Part } from './parts.ts'
import { PagePieces, type PiecesReader, type ReadingTestsParts } from '@nexgile/agent-runtime/recognition'
import { createPageReading } from './page-reading/part.ts'
import { PageReaders } from './page-reading/readers.ts'
import { createReadingTests } from './page-reading/tests.ts'
import { createRunFiles } from './run-files-part.ts'
import { createRunQuestions } from './run-questions-part.ts'
import { createQuality, type QualityTimes } from './quality-part.ts'
import { recordPart } from './record-part.ts'
import { createOtherAgents } from './other-agents-part.ts'
import { createRepairs } from './repairs-part.ts'
import { ModelsBefore } from './models-before.ts'
import { PriceDates } from './price-dates.ts'
import { createPrograms } from './programs-part.ts'
import { createPublicAgents, createVisitorProofs, OpenAgents, type PublicAgentsTimes } from './public-agents-part.ts'
import { placeOf } from './place.ts'
import { createRecovery } from './recovery-part.ts'
import { doAgain } from './again-after-restore.ts'
import { createReleases, releasesPart } from './releases-part.ts'
import { DEVELOPMENT_ISSUER, DEVELOPMENT_ROUTES } from './routes/development.ts'
import { readiness } from './routes/health.ts'
import { labelsOfAgents } from './model-labels.ts'
import { ROUTES } from './routes/index.ts'
import type { Runtime } from './runtime.ts'
import { ReplayClock } from './recording/clock.ts'
import { readRecording, Tape, tapeIn } from './recording/tape.ts'
import { SessionChecks } from './sign-in/checks.ts'
import { whyNotThisService } from './sign-in/former.ts'
import { SignInService, type Fetch } from './sign-in/service.ts'
import { sessionCaller, usedSince } from './sign-in/session.ts'
import { settingsFilePart } from './settings-file-part.ts'
import { whyAway } from './database-away.ts'
import { SettingsError, type ObjectSettings, type Settings } from './settings.ts'
import { createSharedTime } from './shared-time.ts'
import { connectionEventSecrets, eventSecrets, eventsToTell, lookAtEventSecrets } from './event-secrets.ts'
import { hashKeysOf, lookAtHashKeys } from './hash-keys.ts'
import { AreaProtectKeys, isKeyOf } from './protect-keys.ts'
import { createStarts } from './starts-part.ts'
import { createStartLists, type StartListTimes } from './start-lists-part.ts'
import { Whole, type WholeOptions } from './whole-part.ts'
import { createSwitches } from './stops-part.ts'
import { createSearch, type SearchOptions } from './search-part.ts'
import { createDocumentRecords } from './document-records-part.ts'
import { createKnowledge } from './knowledge-part.ts'
import { CompanyIndexes } from './company-indexes.ts'
import { IndexDesk } from './index-desk.ts'
import { FactGraphs } from './fact-graphs.ts'
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { GraphDesk } from './graph-desk.ts'
import { createStudio, createStudioRules, studioPart } from './studio-part.ts'
import { createStudioTrust } from './studio-trust-part.ts'
import { createStudioClassifying } from './studio-classifying.ts'
import { StudioImproving } from './studio-improving.ts'
import { createRuleMeasures } from './rule-measures.ts'
import { createStudioJudging } from './studio-judging.ts'
import { createStudioFields } from './studio-fields.ts'
import { createStudioSources } from './studio-sources.ts'
import { createStudioTables } from './studio-tables.ts'
import { TableDesk } from './table-desk/index.ts'
import { OrderPrograms } from './studio-program.ts'
import { createStudioRounds } from './studio-rounds.ts'
import { createStudioText } from './studio-text.ts'
import { createStudioTests } from './studio-tests.ts'
import { telemetryPart } from './telemetry-part.ts'
import { createConnectionChecks } from './connection-checks-part.ts'
import { createConnectionProofs } from './connection-proofs-part.ts'
import { MOST_OF_ANY_BODY } from './http/body.ts'
import { createTries } from './tries-part.ts'
import { TrySystems } from './try-systems.ts'
import { VERSION } from './version.ts'
import { createMemoryHealth } from './memory-health-part.ts'
import { createClasses } from './classes-part.ts'
import { LettersInFiles } from '@nexgile/agent-runtime/letter-files'
import { LettersWithoutFile } from '@nexgile/agent-runtime/not-attached'
import { LettersPassedOn } from '@nexgile/agent-runtime/passed-on'
import { OnlyTheirWord } from '@nexgile/agent-runtime/their-word'
import { HowItStands } from '@nexgile/agent-runtime/how-it-stands'
import { SpokenFor } from '@nexgile/agent-runtime/speaks-for'
import { createDangers } from './danger-part.ts'
import { createLetterAsks, createPersonRequests } from './person-requests-part.ts'
import { createPromises } from './promises-part.ts'
import { createLettersOut, lettersOutPart } from './letters-out-part.ts'
import { memoryPart, memoryRules } from './memory-part.ts'
import { createMemoryServices, MemoryServicePages } from './memory-services.ts'
import { createOutsidePlaces } from './outside-places-part.ts'
import { watchPart } from './watch-part.ts'
import { WhatEnds } from './what-ends.ts'
import { createWorkers } from './workers-part.ts'

/** The line in the log about work that asks for a second connection to the database while it holds one. */
export const CALL_INSIDE = 'store_call_inside_another'
export const WAIT_FOR_DATABASE_MS = 60_000

export interface ProgramOptions {
  log?: Log
  /** With which parts an area begins that is made now, in place of `partsFromStart` of the list of all parts (packages/agent-spec/src/parts/by-default.ts). */
  partsFromStart?(area: string): readonly AreaFeature[]
  /** The clock of this machine. A test that brings its own means the time of everybody with it: then the database is not asked for its time. */
  clock?: Clock
  /** The time that all Runtimes of this database share: that of the database. */
  sharedTime?: () => Promise<Date>
  /** How long the start waits for a database that does not answer yet: with containers, everything starts at once. `WAIT_FOR_DATABASE_MS` without it. */
  waitForDatabaseMs?: number
  /** How long work waits for a connection to the database while all of them are in use. Without it, as long as a person waits for a page (`ACQUIRE_TIMEOUT_MS`). */
  waitForConnectionMs?: number
  /** How the sign-in service is reached: the way of all other calls, with the proxy of the settings. */
  fetch?: Fetch
  /** Calls the programs of webhooks (OPN-2). A test answers in their place. */
  callsWith?: Parameters<typeof createPrograms>[0]['network']['fetch']
  /** Asks the servers that check content (SAF-7, SAF-6), and signs in at their cloud. A test answers in their place. */
  checksWith?: Parameters<typeof createChecks>[0]['network']['fetch']
  /** Where the names of variables in the settings are looked for, each time that one is needed. */
  env?: Environment
  /** Ends the wait for the database. */
  signal?: AbortSignal
  /** How long running work may go on after the program was told to stop. */
  stopMs?: number
  /** How long it at least goes on to answer after it was told to stop, so that whoever keeps a connection hears that it ends. */
  goodbyeMs?: number
  /** Other parts and routes, for tests. Without the part `engine`, several programs can run in one process: its library allows one engine. */
  parts?: (base: PartsBase) => Part[]
  routes?: readonly Route[]
  /** `database`: whoever starts the program writes the connections into the database, such as the tests of a package, in which each test has systems of its own. */
  connectionsIn?: 'settings' | 'database'
  /** Answers in place of Microsoft: in the tests of a package, the documents stand in the test. */
  documentsFetch?: ConnectorsParts['documentsFetch']
  /** In the tests of a package, the web that stands in the test. */
  web?: ConnectorsParts['web']
  /** In the tests of a package, the repositories that stand in the test. */
  git?: ConnectorsParts['git']
  /** Stands in place of a connector: in the tests of a package, its files lie in the test. */
  insteadOf?: ConnectorsParts['insteadOf']
  /** Stands around each call to a business system, unless a recording does. */
  aroundCalls?: GatewayParts['aroundCalls']
  /** The address is given by whoever runs the program, and may be another one at each start: nobody is asked whether the Runtime has moved. */
  mayMove?: boolean
  /** Where a made-up system reaches this program, when it is not at its address in the settings. */
  addressNow?: () => string
  /** The same for the functions of workers that a step calls. */
  aroundFunctions?: (functions: Functions) => Functions
  /** What stands around the runs that steps and agents start, such as the answers of a test in place of another package. */
  aroundRuns?: (runs: InnerRuns) => InnerRuns
  /** The same for the computers on which its agents work. */
  computers?: ComputersOptions['computers']
  /** And for their workbenches. */
  benches?: WorkbenchesOptions['benches']
  /** Around those of the service of the boxes: in the tests of a package, no command reaches a site. */
  aroundBenches?: (benches: Benches) => Benches
  /** The same for the calls to models. */
  aroundModels?: (client: ModelClient) => ModelClient
  /** Who makes the pictures for agents in place of the models of the settings: the tests of a package ask no vendor for one. */
  pictureModels?: PictureModels
  /** With what the steps "protect" encrypt and sign (STP-1). A test never uses the keys of an area. Without it, those are what they get. */
  protectKeys?: ProtectKeys
  /** The keys of connections to models that say `stored`, in place of those in the database: a package is tested with the models of a Runtime that has another one. */
  modelKeys?: GivenModelKeys
  /** The secrets of connections that another Runtime lends to the tests of a draft, by the names that the settings give as `{ env: … }`. */
  lentSecrets?: Readonly<Record<string, string>>
  /** Finds names and addresses in place of the process that does it. */
  meanings?: MeaningFinder
  /** What the runs of an area take instead of the package that is installed there. All tests of a package install the same release, and each adds its start. */
  inTest?: ReleasesOptions['inTest']
  /** Shorter times for the lost workers of a test. */
  workerTimes?: Partial<WorkerTimes>
  /** The same for the tasks of agents of other platforms. */
  followTimes?: Partial<FollowTimes>
  /** The same for looking after connections whose sign-in is refused. */
  repairTimes?: Partial<RepairTimes>
  /** Other times for the checks of ready connections in a test, and other answers of a copy than it gives. */
  connectionChecks?: Pick<CheckerParts, 'heldMs' | 'copyOf'>
  connectionProofs?: Pick<ProverParts, 'heldMs' | 'patienceMs'>
  /** Shorter times for the tries of drafts in a test. */
  tryTimes?: Partial<TryTimes>
  /** The same for those who judge real work. */
  qualityTimes?: QualityTimes
  caseSetTimes?: CaseSetTimes
  startListTimes?: StartListTimes
  /** How often a program looks whether a system is to be asked about what was sent. */
  letterTimes?: { everyMs?: number }
  /** How often the alerts are looked at (OBS-4). A test does not wait. */
  alertTimes?: Partial<AlertTimes>
  /** How often a question about runs is looked for that another program has left (OBS-6). */
  runQuestionTimes?: Parameters<typeof createRunQuestions>[1]
  /** How the lists of runs that people save are made. */
  publicAgentsTimes?: Partial<PublicAgentsTimes>
  runFileTimes?: Parameters<typeof createRunFiles>[1]
  pageReadingTimes?: Parameters<typeof createPageReading>[1]
  /** For a test: other made-up pages, whose words nobody has to recognise, and shorter waits. */
  readingTests?: Partial<Pick<ReadingTestsParts, 'againAfterMs' | 'draw' | 'leaseMs' | 'words'>>
  /** In place of the small models that read a page on this machine. */
  readsHere?: (folder: string) => PiecesReader
  /** How often names are looked for that have to go, and how long the program breathes between two pieces of an old record. */
  usageTimes?: Parameters<typeof createUsage>[1]
  guardTimes?: Parameters<typeof createGuard>[1]
  /** How often a report is looked for that has to go out by itself (SEE-4). */
  reportTimes?: Partial<SendingTimes>
  /** Other models for the search by meaning, for tests. */
  search?: SearchOptions
  /** Shorter times for the answers that stay open, in a test. */
  streamTimes?: Partial<EventStreamTimes>
  /** Chat programs and conversations in place of those of the settings, for tests. */
  channels?: ChannelsOf
  /** Where the built Console lies. */
  consoleFolder?: string
  /** Whether the code of the Console goes into the object store too, for the pages of other versions: of a program that may be one of several, and of no test bench. */
  keepsConsole?: boolean
  /** Whether the log says when this process stood still (`stood-still.ts`): of a process that does nothing else, and of no test bench. */
  tellsStandstill?: boolean
  /** Another release, with other libraries at the registries, for tests. */
  release?: Runtime['release']
  /** What the whole Runtime may take at most (RDY-8): of one that somebody runs for others. */
  whole?: WholeOptions
  /** The doors of the support of those who run it for others (RDY-8). */
  help?: HelpDoors
  /** Whoever runs it for others sees each file that is written, or lets it read others (RDY-7). */
  aroundObjects?: (objects: ObjectStore) => ObjectStore
  /** The address to which the sign-in service sends people back, when that is another one than that of this program (RDY-7). */
  signInBack?: string
  /** What was done outside after the moment that the database has, when whoever runs it for others brought it back to that one and still had the one of before (RDY-7). */
  doneSince?: Runtime['doneSince']
  /** People only look into it: a copy beside the Runtime (RDY-7). */
  isLook?: boolean
}

export type PartsBase = Pick<Runtime, 'settings' | 'classes' | 'areaSettings' | 'store' | 'record' | 'engine' | 'approvals' | 'questions' | 'content' | 'stops' | 'releases' | 'network' | 'models' | 'workflows' | 'studio' | 'log' | 'clock'> & {
  env: Environment
  areaSettingsPart: Part
  workbenches: StoredWorkbenches
  /** Null: this Runtime takes no rules from Studio. */
  studioRulesPart: Part | null
  /** Brings in new versions of the rules of the organisation (SAF-1). */
  organizationRulesPart: Part
  studioTrust: StudioTrust
  studioTrustPart: Part
  inbox: Part
  recordKeeper: Part
  recovery: Part
  actions: Part
  stopKeeper: Part
  startKeeper: Part
  tries: Part
  connectionChecks: Part
  connectionProofs: Part
  watch: Part
  workers: Part
  otherAgents: Part
  repairs: Part
  door: Part
  budgets: Part
  nightRest: Part
  usage: Part
  guard: Part
  quality: Part
  /** Makes tests out of many real cases at once. */
  caseSets: Part
  /** Begins a run for each line of a table. */
  startLists: Part
  /** Asks later whether what was sent has arrived. */
  lettersOut: Part
  channels: Part
  conversations: Part
  programs: Part
  publicAgents: Part
  alerts: Part
  /** Sends the reports of the use that go out by themselves. */
  reports: Part
  runQuestions: Part
  runFiles: Part
  pageReading: Part
  /** Measures how well the pages are read. */
  readingTests: Part
  files: Part
  /** Null while no area has it switched on. */
  search: Part
  memoryServices: Part
  /** Ends what is left over at the places outside in which code and browsers run. */
  outsidePlaces: Part
  /** Looks every night for what is wrong in the memory. */
  memoryHealth: Part
  classesPart: Part
  personRequests: Part
  knowledge: Part
  documentRecords: Part
  cleans: Cleans
  /** Which of several programs with one database this is. */
  programId: string
}

/**
 * What works by itself, in the order in which it starts. The systems that hear of events come before anything that makes one. The releases
 * come before the engine, which lets open runs go on: by then it is known whose key is trusted no more. Right after it, a new first key of the
 * settings begins to encrypt, if every program has it. Before anything can act, it is known
 * whether the database came back from a backup. A replay looks at no system, and has every answer of a search already.
 */
export function partsOf(base: PartsBase): Part[] {
  const telemetry = telemetryPart(base)
  return [telemetry, base.studioTrustPart, base.organizationRulesPart, base.areaSettingsPart, ...(base.studioRulesPart ? [base.studioRulesPart] : []), base.recovery, base.outsidePlaces, releasesPart(base), base.actions, base.workers, base.door, enginePart(base.engine, base.clock), keysPart(base), base.inbox, base.stopKeeper, base.otherAgents, base.repairs, base.files, base.startKeeper, base.budgets, base.nightRest, base.usage, base.reports, base.guard, base.classesPart, base.conversations, base.publicAgents, base.programs, base.alerts, base.runQuestions, base.runFiles, base.pageReading, base.readingTests, base.channels, base.recordKeeper, base.tries, base.connectionChecks, base.connectionProofs, ...(base.studio ? [studioPart(base.studio, telemetry)] : []), ...(base.settings.development?.recording?.play ? [] : [base.watch, base.quality, base.caseSets, base.startLists, base.lettersOut, base.knowledge, base.documentRecords, base.search, base.memoryServices, base.memoryHealth]), base.personRequests, countingPart(base), memoryPart(base), cleaning(base), ...(base.settings.file === null ? [] : [settingsFilePart({ settings: base.settings, log: base.log, env: base.env })])]
}

export interface Program {
  readonly runtime: Runtime
  /** Where it listens, `http://127.0.0.1:4150`. */
  readonly url: string
  /** Stops it. Returns the names of the parts that did not come to their end in time. Can be called again. */
  stop(): Promise<string[]>
}

/** Which field of the settings a problem of the store belongs to. */
function asSettingsProblem(err: unknown, field: string): unknown {
  return isDown(err) || (err instanceof StoreError && ['wrong_login', 'wrong_encryption', 'shared_connections', 'wrong_letters'].includes(err.code)) ? new SettingsError([{ field, message: err.message }], { cause: err }) : err
}

/** How often `migrateDatabase` says that it is not done yet. */
const STILL_AT_IT_MS = 10_000

/**
 * Brings the tables of the store and of the engine up to date, with the login of the database's owner. Returns the migrations that it ran.
 * `onWait` hears again and again that it takes long: a large index is made, or it waits for the lock that another program holds, which can be
 * one whose machine is gone and that the server has not missed yet. `onNote` hears what came of the indexes for the search by meaning,
 * whether some are left, because they take long, and `onAgain` each time a migration begins again because the programs that still work were in its way.
 * `onLetters` hears that a database which is in use was made for other letters than the Runtime needs: an empty one like that is refused.
 * `onCounted` hears of how many tables PostgreSQL knew nothing, or why it still does not.
 */
export async function migrateDatabase(ownerUrl: string, programUrl: string, { onWait = () => {}, onNote = () => {}, onAgain = () => {}, onLetters = () => {}, onCounted = () => {}, everyMs = STILL_AT_IT_MS }: { onWait?: () => void; onNote?: (note: string, about: { left: boolean }) => void; onAgain?: (note: string) => void; onLetters?: (problem: string) => void; onCounted?: (tables: number, problem: string | null) => void; everyMs?: number } = {}): Promise<string[]> {
  const told = setInterval(onWait, everyMs)
  try {
    const applied = await migrateStore({
      url: ownerUrl, programUrl, version: VERSION,
      report({ event, msg }) {
        if (event === 'migration_waits') onAgain(msg)
        else if (event === 'database_letters') onLetters(msg)
        else if (event.startsWith('vector_')) onNote(msg, { left: event === 'vector_index_left' })
      },
    })
    await migrateEngine({ databaseUrl: ownerUrl }).catch((err: unknown) => {
      throw openingError(err, 'the tables of the engine')
    })
    const { tables, problem } = await countTables(ownerUrl)
    if (tables > 0 || problem !== null) onCounted(tables, problem)
    return applied
  } finally {
    clearInterval(told)
  }
}

/** In development the Runtime takes only a database of its own: it changes the tables, and closes every area that its settings do not name. */
async function assertOwnDatabase(ownerUrl: string): Promise<void> {
  const { others, areas } = await usedBy(ownerUrl)
  const refuse = (why: string) => new SettingsError([{ field: 'database', message: `${why}. In development the Runtime takes an empty database, or one that it made itself` }])
  if (others) throw refuse('has tables of another program')
  const foreign = areas.find((area) => !isDevelopment(area.settings))
  if (foreign) throw refuse(`belongs to a Runtime that people work with (its area ${JSON.stringify(foreign.id)})`)
}
/** What `putAreas` writes into an area in development. */
const isDevelopment = (settings: unknown): boolean => (settings as { development?: unknown } | null)?.development === true

/** The owner has brought its tables up to date a moment ago, so they are in the database of that address. */
const isOther = (err: unknown, ownerUrl: string | null, url: string): boolean => {
  const [owners, own] = [ownerUrl, url].map((text) => (text === null ? null : URL.parse(text)))
  return err instanceof StoreError && err.code === 'older_database' && Boolean(owners && own) && (owners!.host !== own!.host || owners!.pathname !== own!.pathname)
}

async function openDatabase(settings: Settings, connectionsNow: ConnectionsNow, objects: ObjectStore, waitMs: number, log: Log, clock: Clock, { signal, connectionsIn = 'settings', waitForConnectionMs }: Pick<ProgramOptions, 'signal' | 'connectionsIn' | 'waitForConnectionMs'>): Promise<Store> {
  const { url, ownerUrl, connections } = settings.database
  const end = clock.now().getTime() + waitMs
  let field = 'database.url'
  for (;;) {
    try {
      if (ownerUrl) {
        field = 'database.ownerUrl'
        if (settings.development) await assertOwnDatabase(ownerUrl)
        const applied = await migrateDatabase(ownerUrl, url, { onWait: () => log.warn('database_still_changing', { waits: true }), onAgain: (note) => log.info('database_change_again', { note }), onLetters: (problem) => log.warn('database_letters', { problem }), onNote: (note, { left }) => !left && settings.areas.some(({ id }) => hasFeature(settings, id, 'knowledge')) && log.info('database_search', { note }), onCounted: (tables, problem) => (problem === null ? log.info('database_counted', { tables }) : log.warn('database_not_counted', { problem })) })
        if (applied.length > 0) log.info('database_migrated', { migrations: applied.join(', ') })
      }
      field = 'database.url'
      return await openStore({
        url, objects, connections, onNewer: ({ version, migrations }) => log.warn('database_is_newer', { version, migrations: migrations.join(', ') }),
        ...(connectionsIn === 'settings' && { setConnections: setConnections(connectionsNow, log) }), ...(waitForConnectionMs !== undefined && { acquireTimeoutMs: waitForConnectionMs }),
        // a defect of ours: it goes on, and stands still only when as many of them come together as there are connections
        onInside: ({ outer, inner }) => log.warn(CALL_INSIDE, { outer, inner }),
      })
    } catch (err) {
      if (isOther(err, ownerUrl, url)) throw new SettingsError([{ field: 'database.url', message: 'leads to another database than "ownerUrl": that one has the tables of the Runtime, and this one has none' }])
      const away = isDown(err) && err.code === 'unreachable' ? await whyAway(field === 'database.url' ? url : ownerUrl!) : null
      if (!isDown(err) || clock.now().getTime() >= end) throw asSettingsProblem(away ? new StoreError('unreachable', `The database does not answer at ${away.host}:${away.port}. ${away.says}`, { cause: err }) : err, field)
      log.warn('database_does_not_answer', { waits: true, code: err.code, ...away })
      await pause(clock, 1000, signal)
    }
  }
}

/** Without a key that something needs, people would meet it much later: in a case that cannot be read. So the program does not start, and the one before it goes on. */
async function checkOwnKeys({ encryptionKeys: keys }: Settings, store: Store, log: Log): Promise<void> {
  const problems = await checkKeys({ store, keys })
  if (problems.length > 0) throw new SettingsError(problems.map((problem) => ({ field: 'encryptionKeys', message: sayKeyProblem(problem) })))
  if (keys.lost.length > 0) log.warn('keys_lost', { keys: keys.lost.join(', '), why: 'what they have encrypted cannot be read' })
}

/** With another object store, every value of every case would be missing, and the cases would end for it. So the program does not start, and nothing is changed. */
async function checkOwnObjects({ objects }: Settings, store: Store, clock: Clock): Promise<void> {
  await new Installation({ store, clock }).assertOurs().catch((err: unknown) => {
    throw isNotOurs(err) ? new SettingsError([{ field: `objects.${objects.kind}`, message: NOT_OURS }]) : asSettingsProblem(err, `objects.${objects.kind}`)
  })
}
const NOT_OURS =
  'is not the object store of this database: the mark of the Runtime, installation/mark.json, is not there. A disk that is not mounted looks like this, and a bucket with another name or prefix. Name the one of before. Nothing was changed. Are its bytes lost for good, say so with the command "recovery restored --back-to <time>" (docs/agents/restore.md)'

/**
 * A copy of the database has the keys, the schedules and the open work of the first Runtime. Started beside it, it would do all of it a second time. The two cannot
 * have one address, so a program that finds another one in its database does not start before somebody has said whether this is the same Runtime.
 */
async function checkOwnAddress(settings: Settings, store: Store): Promise<void> {
  const before = await workedElsewhere(store, placeOf(settings))
  if (before) throw new SettingsError([{ field: 'address', message: sayWorkedElsewhere(before) }])
}
const sayWorkedElsewhere = ({ address, until }: { address: string; until: Date }): string =>
  `is not the address at which this Runtime has worked: that was ${address}, until ${until.toISOString().slice(0, 16).replace('T', ' ')} UTC. Nothing was changed. Is this the same Runtime at a new address, say so with the command "recovery moved". Is it a copy, for example to try something, say so with "recovery apart --from ${address}": it takes away every key and everything else with which a copy would do the work of the first one a second time (docs/agents/copies.md)`

/** With another sign-in service everybody would be somebody new, so the program does not start before somebody has said whether they are the same people. */
async function checkOwnPeople({ signIn }: Settings, store: Store, clock: Clock, log: Log, mayMove: boolean): Promise<void> {
  const why = signIn && (await whyNotThisService({ store, clock }, signIn, [DEVELOPMENT_ISSUER, VISITORS, 'nexgile']))
  if (!why) return
  if (!mayMove) throw new SettingsError([{ field: 'signIn.issuer', message: why }])
  log.warn('people_of_another_sign_in_service', { why })
}

/**
 * The areas as the settings name them. One that they no longer name is closed: nothing new starts there, and its record stays. While it has
 * open cases the program does not start: nobody could see them or answer for them, and what they need stood in the settings that are gone.
 */
async function putAreas(settings: Settings, fromStart: (area: string) => readonly string[], store: Store, log: Log, clock: Clock): Promise<ReadonlyMap<string, DaysOfArea>> {
  const at = clock.now()
  const { closed, made, last } = await store.asAdministrator(async (tx) => {
    const deleted = (await listDeletedAreas(tx)).filter(({ id }) => settings.areas.some((area) => area.id === id))
    if (deleted.length > 0) throw new SettingsError(deleted.map(({ id, at: when, by }) => ({ field: `areas.${id}`, message: `was deleted on ${when.toISOString().slice(0, 10)} by ${by}. Copies of its record and systems outside know it by this name, so no other area gets it: take another one` })))
    const there = await listAreas(tx)
    if (!settings.development && there.some((area) => isDevelopment(area.settings))) throw new SettingsError([{ field: 'database', message: 'belongs to a Runtime in development, with made-up people and runs. Take another one' }])
    const gone = there.filter((area) => area.closedAt === null && !settings.areas.some(({ id }) => id === area.id))
    const open = gone.length === 0 ? null : await openRunsByArea(tx)
    const held = gone.flatMap(({ id }) => (open?.has(id) ? [{ field: `areas.${id}`, message: sayStillOpen(open.get(id)!) }] : []))
    if (held.length > 0) throw new SettingsError(held)
    // where the settings file lets no page turn a part, it alone says whether the area has it
    const begins = new Map(settings.areas.map(({ id, locked }) => [id, fromStart(id).filter((part) => !hasName(locked, `parts.${part}`))]))
    for (const area of settings.areas) await putArea(tx, { id: area.id, name: area.name, timeZone: area.timeZone, partsFromStart: begins.get(area.id)!, settings: { ...daysToNote(area), observationDays: area.observationDays, ...(settings.development ? { development: true } : {}), ...(area.isSaidForTests && { forTests: true }), ...(area.replyTo !== null && { replyTo: area.replyTo }) }, at })
    for (const { id } of gone) await closeArea(tx, id, at)
    return { last: daysOfClosed(await listAreas(tx)), closed: gone.map(({ id }) => id), made: [...begins].filter(([id, parts]) => parts.length > 0 && !there.some((area) => area.id === id)) }
  }, 'areas')
  for (const [area, parts] of made) log.info('area_made', { area, parts_from_start: parts.join(', ') })
  if (closed.length > 0) log.warn('areas_closed', { areas: closed.join(', ') })
  await eachOf(settings.areas, AREAS_AT_ONCE, async ({ id, recordDays }) => {
    if (await setRecordDays({ store, clock }, id, recordDays)) log.info('record_days_set', { area: id, days: recordDays ?? 'for ever' })
  })
  return last
}

const sayStillOpen = (count: number): string =>
  `is missing, and ${count === 1 ? 'one of its runs is' : `${count} of its runs are`} not over. Put it back: an area keeps its id, and only its "name" can change. To close it, end its runs first with a stop of the whole area, and take it out then. Nothing was changed`

/**
 * An area that hides names or addresses, or looks for hate and threats, takes nothing in while they cannot be looked for: with too little memory. The others go on, and this
 * one does as soon as there is room again, without a new start.
 */
async function lookAtMeanings(areas: readonly string[], areaSettings: AreaSettingsNow, meanings: MeaningFinder, log: Log): Promise<void> {
  await sayMeaningsAway(areas.filter((area) => needsMeanings(areaSettings.of(area, 'content'))), meanings, log)
}

/** The same for an area where only a package asks for it. Its runs wait, and those of the other packages go on. */
async function lookAtPackage(area: string, releases: Pick<StoredReleases, 'activeReleases'>, policies: StoredPolicies, areaSettings: AreaSettingsNow, meanings: MeaningFinder, log: Log): Promise<void> {
  if (needsMeanings(areaSettings.of(area, 'content'))) return
  for (const { digest, pkg } of await releases.activeReleases(area)) {
    if (!rulesOfRelease(pkg) || !needsMeanings(await policies.of(area, { release: digest }))) continue
    return sayMeaningsAway([area], meanings, log)
  }
}

async function sayMeaningsAway(asking: readonly string[], meanings: MeaningFinder, log: Log): Promise<void> {
  const why = asking.length === 0 ? null : await meanings.whyNot()
  if (why !== null) log.error('names_not_possible_here', { areas: asking.join(', '), why, needs: 'the area takes nothing in until 200 MB of memory are free' })
}

export async function startProgram(given: Settings, options: ProgramOptions = {}): Promise<Program> {
  // its parts go on and off while it works
  const settings = withOwnParts(given)
  const { log: ownLog = programLog(), clock: ownClock = systemClock, waitForDatabaseMs = WAIT_FOR_DATABASE_MS, stopMs = STOP_MS, goodbyeMs = 0, env = process.env } = options
  const recording = settings.development?.recording ?? null
  const play = recording?.play ? readRecording(recording.play) : null
  const replayClock = play && new ReplayClock(new Date(play.runs[0]!.at), ownClock)
  // for signatures, tokens and the log. Whatever is about a case follows `clock`, the time that all share
  const machineClock = replayClock ?? ownClock
  let clockOfAll: Clock = machineClock
  const programId = crypto.randomUUID()
  const { openTelemetry } = settings.telemetry
  const logSender = openTelemetry?.logs ? new LogSender({ target: openTelemetry.target, service: { version: VERSION, instance: programId }, clock: machineClock }) : null
  const log = logSender ? alsoTo(ownLog, (line) => logSender.add({ at: machineClock.now(), ...line })) : ownLog
  const table = new RouteTable(options.routes ?? (settings.development ? [...ROUTES, ...DEVELOPMENT_ROUTES] : ROUTES))
  const network = await openOutside(settings, env)
  const { values: ownValues, copies } = objectsOf(settings, { network, env, now: () => machineNow(machineClock) })
  const values = options.aroundObjects?.(ownValues) ?? ownValues
  const whole = options.whole ? new Whole(options.whole, { store: () => store, clock: () => clockOfAll, log }) : null
  const objects = new OwnObjects(whole ? whole.counted(values) : values)
  await objects.check().catch((err: unknown) => {
    // a program that does not start shows nothing any more, and everything could be read
    if (isFull(err)) return log.warn('object_store_is_full', errorWords(err))
    throw asSettingsProblem(err, `objects.${settings.objects.kind}`)
  })
  const connectionsNow = new ConnectionsNow(settings)
  const store = await openDatabase(settings, connectionsNow, objects, waitForDatabaseMs, log, machineClock, options)
  logSender?.start(network.fetch)
  const closing = new AbortController()
  const meanings = options.meanings ?? processMeaningFinder({ log })
  try {
    // a developer has one program and one machine
    const time = await createSharedTime(machineClock, options.clock || replayClock || settings.development ? null : options.sharedTime ?? (() => store.time()), log)
    const { clock } = time
    clockOfAll = clock
    await checkOwnKeys(settings, store, log)
    await checkOwnObjects(settings, store, clock)
    // whoever gives it its address knows that it moves, and a developer has one of each
    if (!settings.development && !options.mayMove) await checkOwnAddress(settings, store)
    await checkOwnPeople(settings, store, clock, log, Boolean(options.mayMove))
    const closedAreas = await putAreas(settings, options.partsFromStart ?? (() => partsFromStart()), store, log, clock)
    // what stands in for the way out in a test (`callsWith`) knows the made-up hosts, as a company's proxy does; what lies inside is refused all the same
    const rules = serverRules(settings, undefined, (host) => options.callsWith !== undefined || network.proxyOf(host) !== null)
    const { studioRules, part: studioRulesPart } = (await createStudioRules({ settings, store, clock, log })) ?? { studioRules: undefined, part: null }
    const { studioTrust, part: studioTrustPart } = await createStudioTrust({ settings, store, clock, log })
    const { organizationRules, connect: connectRules } = await createOrganizationRules({ settings, store, clock, pageKeys: studioTrust, log })
    const memoryAbove: OrganizationAbove = (service) => whyNotThisMemory(organizationRules.held?.memory ?? null, service)
    const outsideAbove: OrganizationAbove = (place) => whyNotThisPlace(organizationRules.held?.outside ?? null, place)
    const cloudAbove: OrganizationAbove = (id) => whyNotThisCloud(organizationRules.held, id)
    const { areaSettings, settingsDesk, secretUses, newParts, part: areaSettingsPart } = await createAreaSettings({ settings, store, clock, log, serverRules: rules, studioRules, organizationAbove: { memory: memoryAbove, outside: outsideAbove, cloud: cloudAbove }, above: (name, value) => organizationRules.above(name, value), connections: { needsOf: (area) => releases.connectionNeeds(area), activeReleases: (area) => releases.activeReleases(area), keys: async (area) => new Set((await store.inArea(area, (tx) => listAccessKeys(tx, { workingAt: clock.now(), limit: 1_000 }), 'settings.keys')).map(({ id }) => id)), modelRules: modelRulesOf(settings, () => organizationRules.held?.models ?? null), placeRules: placeRulesOf(settings, () => organizationRules.held?.models ?? null), bring: (area, name, after) => savedConnections.bring(area, name, after), look: (...args) => lookOutside({ secrets, uses: secretUses, areaSettings, folder: settings.folder })(...args), isKey: (...args) => whyNoKey(secrets)(...args) }, schedules: { look: async (area, name, value) => (await schedules.look(area, name, value)).problems, callMakers: (area) => areaSettings.of(area, 'callMakers') }, eventAddresses: { look: (area, name, value) => eventAddresses.problems(area, name, value) }, aroundParts: { boxes: async () => (await boxes?.state()) ?? null, inUse: (area) => releases.inUseWithState(area) } })
    // now it is known which areas have a part because a page turned it on
    await noteSettingsFiles({ settings, inFile: (area) => newParts.inFile(area), store, clock, log })
    const organizationRulesPart = connectRules(areaSettings)
    connectionsNow.andSaved(areaSettings)
    await putConnections(connectionsNow, settings, store, log, clock.now())
    const policyOf = (area: string): ContentPolicy => areaSettings.of(area, 'content')
    const harm = harmDesk(policyOf)
    const record = new StoredRunRecord({ store, clock, keys: settings.encryptionKeys, tell: async (...told) => { await tellsOfHarm(harm)(...told); await tellsOfRules(...told) } })
    const engine = createEngine({ settings, objects, log, clock, awayWhileOpeningMs: Math.max(waitForDatabaseMs, 5_000), onRetry: (retry) => recordRetry({ store, record, clock, beforeItGoesOn: (tx, release) => holdRunThatGoesOn(tx, clock, release), whenItGoesOn: (tx, runId) => seriesGoesOn(tx, runId, clock.now()) }, retry) })
    // the models come later, and nobody asks one before the Runtime is ready
    const askModel: ModelClient['call'] = (...args) => models.call(...args)
    // what is no run costs money too, and the page Cost says how much
    const beside = new CostsBesideRuns({ store, clock, keepMonths: (area) => areaSettings.of(area, 'usage').months, onLost: (err, lost) => log.warn('cost_beside_runs_not_counted', { ...lost, ...errorWords(err) }) })
    const byAccount = new CostsByAccount({ store, keepMonths: (area) => areaSettings.of(area, 'usage').months, onLost: (err, lost) => log.warn('cost_by_account_not_counted', { ...lost, ...errorWords(err) }) })
    /** The models of a search belong to no run: an index asks them, and a question asks them before its run knows what it has found. */
    const ofSearch: CountsCalls = (call) => {
      byAccount.count(call)
      beside.count(call.areaId, 'search', call)
    }
    const askForCheck = beside.of({ call: askModel }, 'checks')
    const secrets = createSecrets({ settings, store, network, env: options.lentSecrets ? { ...env, ...options.lentSecrets } : env, clock: machineClock, log, isKey: (area, name) => isKeyOf(areaSettings.of(area, 'secrets'), name) })
    // PROTECTED and the other classes of information (GRD-3): each way out of a case asks here
    const { classes, ring: lookAtDocuments, part: classesPart } = createClasses({ settings, areaSettings, store, clock, log })
    const whyNotTo: WhyNotTo = (...asked) => classes.whyNoSystem(...asked)
    const checksWith = (checksOf: (area: string) => AreaChecks): CompanyChecks => createChecks({ settings, checksOf, whyNotTo, store, secrets, network: options.checksWith ? { fetch: options.checksWith } : network, env, whyNot: cloudAbove, clock: machineClock, log })
    const companyChecks = checksWith((area) => areaSettings.of(area, 'checks'))
    // what the package of a case asks for holds beside the rules of the area
    const policies = new StoredPolicies({ store, ofArea: policyOf, holdsChosen: (area) => hasFeature(settings, area, 'organization_rules'), load: (...args) => releases.load(...args) })
    const topics = topicCheck({ models: askForCheck, labelsOf: (area) => labelsOfAgents(releases)(area) })
    // the rules in words (GRD-4)
    const judges = { models: askForCheck, isOn: (area: string) => hasFeature(settings, area, 'organization_rules'), labelsOf: (area: string) => labelsOfAgents(releases)(area), pricesOf: pricesOfRole(areaSettings) }
    const ruleMeasures = createRuleMeasures({ ...judges, store, areaSettings, clock, log })
    const judged = judgedCheck({ ...judges, onJudged: (what) => log.info('text_judged', what) })
    const contentRules = { policyOf: (...args: Parameters<StoredPolicies['of']>) => policies.of(...args), outside: [topics, judged, ...companyChecks.outside], meanings, holdsSentences: (area: string) => hasFeature(settings, area, 'answer_sources'), holdsTopics: (area: string) => hasFeature(settings, area, 'organization_rules') }
    /** For a text that belongs to no case. */
    const rulesOutside = { ...contentRules, policyOf: (area: string, { release }: { release?: string }) => policies.of(area, release === undefined ? {} : { release }) }
    const content = createContentChecks({ ...contentRules, classes, values: storedHiddenValues({ store, keys: settings.encryptionKeys, now: () => clock.now(), ...(recording && { moveOf: () => MOVE_OF_RECORDINGS }) }) })
    const hidesInName = hidesInNames(contentRules.policyOf, meanings)
    await lookAtMeanings(settings.areas.map(({ id }) => id), areaSettings, meanings, log)
    areaSettings.onChange(({ areaId, names }) => void (names.includes('content') && lookAtMeanings([areaId], areaSettings, meanings, log)))
    organizationRules.onChange(() => void lookAtMeanings(settings.areas.map(({ id }) => id), areaSettings, meanings, log))
    const lookAtActive = (area: string): void => void lookAtPackage(area, releases, policies, areaSettings, meanings, log).catch((err: unknown) => log.warn('package_rules_not_looked_at', { area, ...errorWords(err) }))
    const companyLooks = (area: string, place: ContentPlace): boolean => companyChecks.outside.some((one) => one.isFor?.(area, place, policyOf(area)))
    const stops = new StoredStops({ store, record, clock })
    const isStoppedArea = async (areaId: string): Promise<boolean> => (await stops.covering({ areaId })) !== null
    // everything on a page that is a picture (BLD-4): the files need it, and it draws the pages as they do
    const pageReaders = new PageReaders({
      settings, areaSettings, content, contentOutside: createContentChecks({ ...rulesOutside, values: forgottenValues }), policyOf: contentRules.policyOf, companyLooks, labelsOf: (area) => labelsOfAgents(releases)(area),
      models: beside.of({ call: askModel, highestCost: (...args) => models.highestCost(...args), takesPictures: async (...args) => (await models.takesPictures?.(...args)) ?? null }, 'pages'), shower: { show: (...args) => files.shower.show(...args) },
      secrets, network, clock, classes, identities: new ServiceIdentities({ fetch: network.fetch, clock: machineClock, env }),
      ...(options.readsHere && { here: options.readsHere }),
    })
    const pieces = new PagePieces({ store, clock, record, keys: settings.encryptionKeys, planOf: (area, wished) => pageReaders.planOf(area, wished), isStopped: isStoppedArea })
    const { part: filesPart, files } = createFiles({ settings, areaSettings, engine, store, record, clock, log, policyOf: contentRules.policyOf, companyLooks, classes, pieces, fetchFile: (...args) => connectors.fetchFile(...args), links: linksOfAreas({ areaSettings, stops, systems: () => connectors.linked }), fetch: network.fetch, room: whole ?? undefined, secrets, questions: () => questions, isInTests: options.inTest !== undefined })
    const mailDesigns = new MailDesigns({ store, clock, trusted: settings.releases.keys, pageKeys: studioTrust, log })
    const belowEmails = new BelowEmails({ policyOf: (...args) => policies.of(...args), isOn: (area) => hasFeature(settings, area, 'organization_rules') })
    const { part: inbox, approvals, questions, plans, outside, mailer } = createInbox({ settings, areaSettings, store, record, engine, content, classes, belowEmails, harm, files, designs: mailDesigns, isInTests: options.inTest !== undefined, signsInWith: { fetch: network.fetch, now: () => machineNow(machineClock), env }, log, clock })
    const { part: pageReadingPart, ring: readPagesNext } = createPageReading({
      settings, store, pieces, files, readers: pageReaders, stops, clock, log,
    }, options.pageReadingTimes)
    const readingTests = createReadingTests({
      settings, store, clock, log, readers: pageReaders, planOf: (area) => pageReaders.planOfTest(area), words: files.words, languagesOf: files.languagesOf,
      isStopped: isStoppedArea, ...options.readingTests,
    }, options.pageReadingTimes)
    const boxes = settings.boxes && new RemoteBoxes({ ...settings.boxes, fetch: network.fetch })
    const browser = boxes && browserInBox(boxes)
    const { outsidePlaces, part: outsidePlacesPart } = createOutsidePlaces({ settings, areaSettings, above: outsideAbove, secrets, store, clock, network, boxes, log })
    const code = new CodeDesk({ store, clock, record, content, stops, boxes, whyNotTo, outside: outsidePlaces, isHere: (area) => hasFeature(settings, area, 'sealed_box') })
    const releases = createReleases({ settings, areaSettings, store, clock, pageKeys: studioTrust, code, inTest: options.inTest, onChange: (area) => {
      search.ring(area)
      lookAtActive(area)
      namesGone.soon(area)
    }, accounts: (tx, pkg) => readyConnections.needsIn(tx, pkg) }, closing.signal)
    const namesGone = namesGoneIn({ settings, areaSettings, releases, store, clock, log })
    const tape = recording && new Tape({ store, files, log, path: tapeIn(recording.folder), play })
    const modelKeys = new ModelKeys({ store, clock, keys: settings.encryptionKeys, secrets, placeNow: keyPlaceNow(areaSettings) })
    const modelSecrets = (options.modelKeys ?? modelKeys).beside(localSecrets(env, settings.folder))
    // one for all, so that an identity is asked for a token once
    const azure = azureTokens({ fetch: network.fetch, own: modelSecrets, now: () => machineNow(machineClock), env })
    const whyNot: ModelsBase['whyNot'] = (names, connection, { areaId, name }) => whyNotThisModel(organizationRules.held?.models ?? null, names, asPromised(settings, areaId, name, connection))
    const modelVersions = createModelVersions({ areaSettings, store, clock, releases, log })
    const ofModels: ModelsBase & { beside: CostsBesideRuns } = { settings, areaSettings, secrets: modelSecrets, network, azure, store, stops, releases, rules: studioRules, whyNot, classes, versions: modelVersions, clock, machineClock, log, counts: byAccount.count, beside }
    const vendors = await createModels(ofModels)
    const pictureModels = options.pictureModels ?? (play ? new MadeUpPictures() : createPictures(ofModels))
    const modelTests = createModelTests({ settings, areaSettings, secrets: modelSecrets, network, azure, store, stops, whyNot, versions: modelVersions, clock, machineClock, log, counts: byAccount.count, beside })
    const models = tape?.models(vendors) ?? options.aroundModels?.(vendors) ?? vendors
    const memoryServices = createMemoryServices({ settings, areaSettings, organizationRules, above: memoryAbove, secrets, network, store, stops, policyOf: rulesOutside.policyOf, meanings, whyNotTo, classes, outside: companyChecks.outside, clock, machineClock, env, log })
    const search = createSearch({ settings, areaSettings, secrets: modelSecrets, network, azure, store, releases, stops, policyOf: rulesOutside.policyOf, whyNot, meanings, labelsOf: labelsOfAgents(releases), classes, memoryServices: memoryServices.services, rules: studioRules, outside: companyChecks.outside, ownIndexes: { nearest: (...asked) => indexes.own.nearest(...asked) }, isElsewhere: (area, base) => Boolean(indexes.whereIs(area, base)?.index), onVectors: () => knowledge.ownIndexes.ring(), counts: ofSearch, clock, machineClock, log }, options.search)
    // whoever compares meanings reads it now, and it goes to the service of the area
    const memoryWritten = (area: string): void => {
      search.memoryWritten(area)
      memoryServices.ring(area)
    }
    const memoryHealth = createMemoryHealth({ settings, areaSettings, store, clock, content, search, models: beside.of(tape ? vendors : models, 'memory'), labelsOf: labelsOfAgents(releases), releases, stops, classes, log })
    const indexes = new CompanyIndexes({ settings, now: connectionsNow, store, network, secrets, env, search, stops, classes, clock, log })
    const graphs = new FactGraphs({ settings, now: connectionsNow, store, network, secrets, env, search, stops, classes, clock, log })
    const systems = new DocumentSystemsOfAreas({ settings, now: connectionsNow, store, network, secrets, stops, clock, log })
    const knowledge = createKnowledge({ settings, areaSettings, newParts, store, files, search, indexes, graphs, onGraphTaken: (...asked) => graphDesk.taken(...asked), systems, models: beside.of(tape ? vendors : models, 'knowledge'), labelsOf: labelsOfAgents(releases), releases, stops, engine, isInTests: options.inTest !== undefined, network, boxes, signInOf: (...args) => connectors.signInOfSite(...args), classes, onDocuments: () => (lookAtDocuments(), documentRecords.ring()), clock, log })
    const personAccess = createPersonAccess({ settings, store, network, secrets, questions, clock })
    const areaAccess = createAreaAccess({ settings, store, network, secrets, clock })
    const { workers, part: workersPart } = createWorkers({ settings, store, engine, secrets, stops, clock, log }, options.workerTimes)
    const worker = new WorkerConnector(workers, undefined, (area) => files.isOn(area))
    const toolChanged: ConnectorsParts['toolChanged'] = ({ areaId, connection, tool, seen }) => tools.sawAtCall(areaId, connection, tool, seen)
    const secretsOfConnection = connectionEventSecrets(connectionsNow, settings, secrets)
    // what agents have prepared for a push: the workbench writes it, and the gateway sends exactly that
    const changes = new StoredChanges({ store, objects, keys: settings.encryptionKeys })
    const connectors = await createConnectors({ git: { changes, ...options.git }, eventsOf: eventsToTell(settings, secretsOfConnection), office: files.office, now: connectionsNow, botOf: botsOfChannels({ settings, areaSettings, store, secrets }, options.channels), basesOf: knowledge.connectorOf, testIndex: (asked) => indexes.test(asked), testGraph: (asked) => graphs.test(asked), testDocuments: (asked) => systems.test(asked), documentSession: (...asked) => systems.session(...asked), settings, store, network, secrets, worker: tape?.worker(worker) ?? worker, people: personAccess, accounts: areaAccess, log, toolChanged, documentsFetch: options.documentsFetch, web: { ...(browser && { browserFor: () => browser }), ...options.web }, insteadOf: options.insteadOf, clock })
    const readyConnections = new ReadyConnections({ store, clock, accounts: areaAccess, accountOf: connectors.accountOf, packagesOf: (area) => releases.inUse(area), isOn: (area) => hasFeature(settings, area, 'connections') })
    const trySystems = new TrySystems({ settings, store, clock, fetch: network.fetch, log, connect: (ways) => connectorsInWorld({ settings, store, network, secrets, toolChanged, clock, office: files.office, browser }, ways) }, options.tryTimes?.systemsMs)
    const tools = new ToolWatch({ store, clock, choices: choicesNow(settings, areaSettings), packagesOf: (area) => releases.inUse(area), look: (area, connection, signal, prompts) => connectors.lookAtTools(area, connection, signal, prompts), log })
    const sources = new SourceWatch({
      store, clock, packagesOf: (area) => releases.inUse(area), settingsOf: (area) => ({ documentsFolder: settings.areas.find(({ id }) => id === area)!.documentsFolder, confirmWithinDays: areaSettings.of(area, 'confirmWithinDays') }), log,
      lookAtDatabase: (area, connection, questions, signal) => connectors.lookAtDatabase(area, connection, questions, signal),
      descriptionOf: (area, connection, signal) => connectors.descriptionOf(area, connection, signal),
    })
    const { part: recovery, installation, recoveries, doneSince, changesSince, afterRestore } = createRecovery({ isDevelopment: settings.development !== null, place: placeOf(settings), store, objects, questions, keys: settings.encryptionKeys, copies, clock, log })
    const whyNotApp = studioRules && ((pkg: string, app: string) => studioRules.whyNotApp(pkg, app))
    const observations = new StoredObservations({ store, keys: settings.encryptionKeys, daysOf: (area) => areaSettings.of(area, 'observationDays') })
    const ownData = createLetterAsks({ settings, store, clock })
    const { promises, wanted, desk: promiseDesk } = createPromises({ settings, areaSettings, store, clock, content })
    const { lettersOut, desk: lettersDesk } = createLettersOut({ settings, store, clock })
    const { dangers, desk: dangerDesk } = createDangers({ settings, store, clock })
    const saidAmounts = new SaidAmounts({ store, keys: settings.encryptionKeys, observations, files: new StoredCaseFiles({ store, keys: settings.encryptionKeys, pictures: files }) })
    const saidNo = new SaidNoLook({ store, keys: settings.encryptionKeys, content, observations })
    const messagesToOne = new MessagesToOne({ store, keys: settings.encryptionKeys, content, policyOf: (...args) => policies.of(...args), isOn: (area) => hasFeature(settings, area, 'organization_rules') })
    const calculations = new StoredCalculations({ desk: code, store, keys: settings.encryptionKeys, clock, files, observations })
    const { repairs, part: repairsPart } = createRepairs({ settings, store, clock, engine, connectors, secrets, accounts: areaAccess, stops, isMadeUp: Boolean(tape) || options.inTest !== undefined, log }, options.repairTimes)
    const openAgents: OpenAgents = new OpenAgents((id) => streams.endOfAgent(id))
    const visitorProofs = createVisitorProofs({ settings, areaSettings, store, clock, releases, mailer, designs: mailDesigns, log })
    const { nightRests, morningWaits, part: nightRestPart } = createNightRests({ settings, areaSettings, store, engine, record, content, isInTests: options.inTest !== undefined, log })
    const grants = new GrantsOfAgents({ store, keys: settings.encryptionKeys, approvals, said: saidAmounts })
    const passedOn = new LettersPassedOn({ store, content })
    const theirWord = new OnlyTheirWord({ store, keys: settings.encryptionKeys, approvals, said: saidAmounts, files: new StoredCaseFiles({ store, keys: settings.encryptionKeys, pictures: files }) })
    const howItStands = new HowItStands({ store, keys: settings.encryptionKeys, approvals, said: saidAmounts })
    const notAttached = new LettersWithoutFile({ store, keys: settings.encryptionKeys, said: saidAmounts })
    const speaksFor = new SpokenFor({ store, keys: settings.encryptionKeys, approvals, observations, said: saidAmounts })
    const confirmed = new PromisesConfirmed({ store, keys: settings.encryptionKeys, approvals, said: saidAmounts, kept: promises })
    const telephones = createTelephones({ settings, areaSettings })
    // a test of a package comes out the same in every area
    const inTests = options.inTest !== undefined
    const recipients = new Recipients({ store, said: saidAmounts })
    const { part: actions, gateway, facts, ledger, filesToSend, caseFiles, fileLinks, cameAlong } = await createGateway({ settings, ownData, promises, lettersOut, dangers, wanted, store, releases, record, approvals, content, companyChecks, whyNotTo, classes, stops, observations, saidAmounts, taken: new TakenFromTexts({ store, clock, approvals, said: saidAmounts, writtenIn: (areaId) => areaSettings.of(areaId, 'writing') }), recipients, theirLanguage: new TheirLanguage({ store, said: saidAmounts, approvals }), several: new SeveralRecords({ store, keys: settings.encryptionKeys, approvals, observations, said: saidAmounts }), ofOthers: new LettersOfOthers({ store, keys: settings.encryptionKeys, observations, said: saidAmounts }), forColleagues: new LettersForColleagues({ store, keys: settings.encryptionKeys, observations, said: saidAmounts, clock }), rightAmounts: new RightAmounts({ store, keys: settings.encryptionKeys, said: saidAmounts }), nightRest: nightRests, telephones: inTests ? undefined : telephones, realPeople: inTests || play !== null ? undefined : createRealPeople({ settings, areaSettings, recipients }), promised: new PromisedByUs({ store, keys: settings.encryptionKeys, approvals, said: saidAmounts }), confirmed, grants, theirWord, howItStands, notAttached, speaksFor, whichDay: new WhichDayCounts({ store, keys: settings.encryptionKeys, said: saidAmounts }), cameIn: new DaysOfReceipt({ store, keys: settings.encryptionKeys, approvals, said: saidAmounts }), appointments: new Appointments({ store, keys: settings.encryptionKeys, clock, workingTime: (areaId) => areaSettings.of(areaId, 'workingTime') }), nobodyReads: new MailboxesOfNobody({ store, keys: settings.encryptionKeys, approvals, said: saidAmounts, content }), passedOn, saidNo, messagesToOne, belowEmails, connectors, trySystems, aroundCalls: tape?.aroundCalls ?? options.aroundCalls, addressNow: options.addressNow, personAccess: tape?.people(personAccess) ?? personAccess, questions, repairs, operators: recoveries, whyNotApp, documents: search.documents, files, visitors: visitorProofs, isReplay: play !== null, log, time })
    const lettersOutRound = lettersOutPart({ settings, areaSettings, store, clock, record, ledger, gateway, log }, options.letterTimes)
    const documentRecords = createDocumentRecords({ settings, areaSettings, store, seals: knowledge.recordSeals, there: knowledge.there, outside: indexes, gateway, releases, stops, clock, log })
    const computers = new StoredComputers({
      store, objects, clock, keys: settings.encryptionKeys, record, content, whyNotTo, stops, approvals, questions, operators: recoveries, engine, shower: files.shower, cameAlong, filesToSend, computers: options.computers ?? boxes?.computers ?? null, outside: outsidePlaces, isHere: (area) => hasFeature(settings, area, 'computers'), signInOf: signInsOfSites(connectionsNow, secrets),
    })
    const workbenches = new StoredWorkbenches({
      store, objects, clock, keys: settings.encryptionKeys, record, content, whyNotTo, stops, approvals, operators: recoveries, engine, files, filesToSend, observations, benches: options.benches ?? (boxes && (options.aroundBenches?.(boxes.benches) ?? boxes.benches)), isHere: (area) => hasFeature(settings, area, 'workbench') && hasFeature(settings, area, 'sealed_box'),
      passwordOf: passwordsOfMirrors(connectionsNow, secrets), git: { repositories: connectors.repositories, changes, facts },
    })
    const { tasks, part: otherAgentsPart } = createOtherAgents({ store, clock, engine, stops, agents: connectors.agents, trySystems, log }, options.followTimes)
    const approvedPages = new StoredPages({ store, clock })
    const pages = new PageDesk({ store, clock, connectors, stops, pages: approvedPages, ownersOf: (area) => areaSettings.of(area, 'pageOwners') })
    const live = createLiveTalks({ settings, areaSettings, store, content, log })
    const others = new StoredOthers({ store, releases })
    const { budgets, part: budgetsPart } = await createBudgets({ settings, areaSettings, store, releases, others, engine, clock, log, studioRules, onShort: () => studio?.hurry(), ofVisitors: (area) => openAgents.budgetsOf(area), onMore: () => line.onWaits() })
    const workflows = connectInterpreter({ settings, ownData, promises, dangers, letters: new LettersInFiles({ store, clock, content, observations, dangers, ownData, wanted }), confirmed, grants, theirWord, howItStands, notAttached, writtenHere: (areaId) => writtenHere(areaSettings.of(areaId, 'writing')), passedOn, choices: choicesNow(settings, areaSettings), store, observations, others, budgetDesk: budgets, record, engine, gateway, approvals, questions, content, harm, models, pictureModels, stops, releases, facts, workers, cameAlong, code, calculations, computers, workbenches, hashKeys: hashKeysOf(settings, secrets), protectKeys: options.protectKeys ?? new AreaProtectKeys({ settingsOf: (area) => areaSettings.of(area, 'secrets'), secrets, isDevelopment: settings.development !== null }), live, files, caseFiles, telephones: inTests ? undefined : telephones, filesToSend, bases: knowledge.steps, search, memoryServices: memoryServices.services, classes, memoryWritten, memoryRules: memoryRules(settings), clock, log, ...(tape ? { around: tape } : options.aroundFunctions || options.aroundRuns ? { around: { functions: options.aroundFunctions ?? ((functions: Functions) => functions), ...(options.aroundRuns && { runs: options.aroundRuns }) } } : {}) })
    const { part: stopKeeper, switches, pausePlans, heldCases } = createSwitches({ store, record, engine, workflows, workbenches, repeats: { takeOver: (asked) => repeats.takeOver(asked) }, talks: { answerAnew: (...asked) => conversations.answerAnew(...asked) }, clock, log })
    const secretsOf = eventSecrets(settings, secrets)
    const { usage, useReports, part: usagePart } = createUsage({ settings, areaSettings, store, clock, log }, options.usageTimes)
    const { guard, part: guardPart } = createGuard({
      settings, areaSettings, store, clock, stops, models: beside.of(models, 'guard'), meanings, byMeaning: search.topics, labelsOf: labelsOfAgents(releases), log,
      outsideWith: (paid) => [topicCheck({ models: paid, labelsOf: labelsOfAgents(releases) }), judgedCheck({ models: paid, labelsOf: labelsOfAgents(releases), pricesOf: pricesOfRole(areaSettings) }), ...companyChecks.outside],
    }, options.guardTimes)
    // the open door for agents of other kits (ADK-7): they act through the same gateway
    const { door, part: doorPart } = createDoor({ settings, areaSettings, store, record, gateway, approvals, releases, hidesInName, budgets, classes, room: whole ?? undefined, clock, log })
    await lookAtEventSecrets(settings, secretsOf, secretsOfConnection, log)
    await lookAtHashKeys(settings, secrets, log)
    const appEvents = createAppEvents({ store, network, secrets, eventSecretsOf: secretsOfConnection, readyConnections, clock, look: connectionsNow.look })
    const { part: startKeeper, starts, senders, schedules, repeats, series, line, eventDoor, addressDoor, eventAddresses, appAsker, appEventDoor } = createStarts({ settings, ownData, dangers, wanted, areaSettings, newParts, connectionsNow, store, classes, record, releases, content, hidesInName, holdsNotKept: holdsNotKept(contentRules.policyOf, meanings), harm, engine, workflows, stops, files, secretsOf, secrets, apps: { happened: connectors.happened, lookAtAccount: (...args) => readyConnections.look(...args), read: (...args) => appEvents.read(...args), answerTo: (...args) => appEvents.answerTo(...args), whyNotApp }, asks: !options.inTest && !play, budgets, whole, others, clock, log, ...(tape ? { onNew: (run) => tape.started(run) } : {}) })
    const { part: connectionChecksPart, connectionChecks } = createConnectionChecks({ settings, store, gateway, stops, readyConnections, personAccess, accountOf: connectors.accountOf, clock, log }, options.connectionChecks)
    const { part: connectionProofsPart, connectionProofs } = createConnectionProofs({ settings, areaSettings, store, clock, gateway, stops, connectors, indexes, companyChecks, askModel: asksOneModel(ofModels), modelTests, network, machineClock, log }, options.connectionProofs)
    const { part: triesPart, tries } = createTries({ settings, areaSettings, store, keys: settings.encryptionKeys, record, releases, engine, content, harm, rules: policies, approvals, questions, files, workflows, systems: trySystems, budgets, whyNotTo, classes, clock, log }, options.tryTimes)
    const wantedTests = new WantedTests({ store, clock, ask: async (wanted) => (studio ? await studio.askTests(wanted) : null) })
    const orderPrograms = OrderPrograms.of({ settings, env, log, areaNow: (area, withModelsOf) => areaForTests({ settings, areaSettings, now: connectionsNow, keys: modelKeys, secrets, accounts: areaAccess }, area, withModelsOf) })
    const inPrograms = orderPrograms && { tests: createStudioTests({ programs: orderPrograms, log, wanted: wantedTests, showsRuns: settings.studio?.orders.includes('try') ?? false, fileOf: (release, signal) => studio!.fileForOrder(release, signal) }), simulate: createStudioRounds({ programs: orderPrograms, log }) }
    const improving = new StudioImproving({ settings, areaSettings, store, record, releases, files: new StoredCaseFiles({ store, keys: settings.encryptionKeys, pictures: files }), content, policyOf: contentRules.policyOf, meanings, models: beside.of(models, 'findings'), stops, programs: orderPrograms, clock, log })
    const { caseTests, caseSets, part: caseSetsPart } = createCaseTests({ settings, areaSettings, store, record, releases, files, classes, content, policyOf: contentRules.policyOf, meanings, stops, clock, log, programId }, options.caseSetTimes)
    const { startLists, part: startListsPart } = createStartLists({ settings, areaSettings, store, clock, starts, classes, programId, log }, options.startListTimes)
    // an area of whoever runs this Runtime is no work of the customer
    const ofCustomer = { ...settings, areas: settings.areas.filter(({ id }) => !options.whole?.without.includes(id)) }
    const studio: StudioLink | null = createStudio({
      settings: ofCustomer, connectionsNow, areaSettings, store, network, releases, budgets, code, contentRules: organizationRules, mailDesigns, trust: studioTrust, caseTests, caseSets, ruleMeasures, factsOfModels: modelFactsForStudio(() => runtime), sources: createStudioSources({ settings: ofCustomer, areaSettings, store, connectors, stops, clock, log }), clock, log, classes, runners: { try: tries.run, ...inPrograms, groups: improving.groups, ...(orderPrograms && { improve: improving.improve }), judge: createStudioJudging({ areaSettings, models, content: rulesOutside, code, log }), classify: createStudioClassifying({ areaSettings, models, content: rulesOutside, log }), tables: createStudioTables({ settings, areaSettings, connectors, models, content: rulesOutside, clock, log }), fields: createStudioFields({ settings, now: connectionsNow, connectors, log }), text: createStudioText({ settings, areaSettings, meanings, topics, judged: judgedCheck({ ...judges, remembers: false }), measures: ruleMeasures, clouds: companyChecks, byMeaning: search.topics, outsideWith: (checks) => checksWith(() => checks).outside, models, labelsOf: labelsOfAgents(releases), log }) },
      async health() {
        const { ready, parts: states } = await readiness(runtime)
        return { ready, parts: Object.entries(states).filter(([, state]) => state !== 'ok').map(([name]) => name) }
      },
    })
    const signs = new SignsOfLife({ store, clock, models: beside.of(models, 'signs'), stops, content, releasesOf: (area) => releases.activeReleases(area), log })
    const { quality, rounds: qualityRounds, part: qualityPart } = createQuality({ settings, areaSettings, store, record, releases, stops, content, classes, models: beside.of(models, 'quality'), code, files, programId, clock, log }, options.qualityTimes)
    const { conversations, part: conversationsPart } = createConversations({ settings, ownData, dangers, wanted, closedAreas, areaSettings, connectionsNow, store, releases, content, harm, engine, workflows, line, clock, files, live, budgets, room: whole ?? undefined, outside: memoryServices.talks, log, runtime: () => runtime })
    const { part: channelsPart, channels, setAsking } = createChannels({ settings, areaSettings, newParts, store, secrets, network, talks: talksIn(settings, conversations, files), asks: (there) => asksIn(() => runtime, there), classes, clock, machineClock, log }, options.channels)
    const callsOver = options.callsWith ? { ...network, fetch: options.callsWith, isOverProxy: () => true } : network
    const { part: programsPart, programs } = createPrograms({ settings, areaSettings, newParts, store, record, secrets, network: callsOver, clock, log, runtime: () => runtime })
    const { publicAgents, part: publicAgentsPart } = createPublicAgents({ settings, areaSettings, store, clock, releases, log, proofs: visitorProofs, open: openAgents, conversations, live, starts, budgets, meanings, hasMail: mailer !== null }, options.publicAgentsTimes)
    const { alerts, part: alertsPart } = createAlerts({ settings, areaSettings, store, budgets, stops, repairs, mailer, network: callsOver, isMadeUp: Boolean(tape) || options.inTest !== undefined, clock, log }, options.alertTimes)
    const { reportSender, part: reportsPart } = createSending({ settings, areaSettings, store, useReports, secrets, mailer, network: callsOver, isMadeUp: Boolean(tape) || options.inTest !== undefined, clock, log, runtime: () => runtime }, options.reportTimes)
    const { runQuestions, part: runQuestionsPart } = createRunQuestions({ settings, areaSettings, store, releases, models: beside.of(models, 'questions'), classes, stops, labelsOf: labelsOfAgents(releases), rules: rulesOutside, programId, clock, log }, options.runQuestionTimes)
    const translator = new Translator({
      store, clock, stops, models: beside.of(models, 'translations'), labelsOf: labelsOfAgents(releases), checksWith: (values) => createContentChecks({ ...rulesOutside, values }),
      settingOf: (area) => (hasFeature(settings, area, 'translations') ? areaSettings.of(area, 'translations') : null),
    })
    const { runFiles, part: runFilesPart } = createRunFiles({ settings, areaSettings, store, clock, conversations, releases, log, programId }, options.runFileTimes)
    const identities = new Identities({ store, clock, switches })
    const { origin, path } = settings.address
    const service = settings.signIn && new SignInService(settings.signIn, { clock: machineClock, fetch: options.fetch ?? network.fetch, redirectUri: options.signInBack ?? `${origin}${path}/sign-in/callback` })
    const signIn = service && { service, checks: new SessionChecks({ settings, store, clock, log, service }) }
    const recordKeeper = recordPart({ settings, store, engine, conversations, log, clock }, copies)
    const whatEnds = new WhatEnds({ settings, areaSettings, store, channelSecret: channelSecrets({ settings, store, secrets }), keys: modelSecrets, authorities: network.authorities, clock, log })
    const secretEnds = {
      async round(area: string) {
        // also where the part was switched off after somebody let one go on
        await keptSecrets.endOldOnes(area)
        await tellSecretsToRenew({ store, clock, settingsOf: (of) => (hasFeature(settings, of, 'connections') ? areaSettings.of(of, 'secrets') : {}) }, area)
        if (hasFeature(settings, area, 'connections') || hasFeature(settings, area, 'a2a')) await tellCertificateEnds({ store, clock, secretOf: (of, name) => secrets.read(of, name) }, area)
        await whatEnds.round(area)
      },
    }
    const recordCheck = { store, verifier: createRecordVerifier(signersOf(settings.encryptionKeys).map(({ publicKey }) => publicKey)), ...(copies ? { copies } : {}) }
    const kept = new KeptDesk({
      store, clock, content, keys: settings.encryptionKeys, shapeOf: async (area, { package: name, workflow, name: of }) => {
        const active = await releases.activeRelease(area, name)
        const shape = active?.pkg.workflows[workflow]?.kept?.[of]
        return shape ? { shape, release: active!.digest } : null
      },
    })
    // looks for people and deletes what somebody has said, wherever the Runtime keeps something
    const personRequests = createPersonRequests({ settings, areaSettings, connectionsNow, store, clock, content, kept, bases: knowledge.bases, engine, log })
    const cleans: Cleans = {
      alerts: (area) => alerts.clean(area), reports: (area) => reportSender.clean(area), budgets: (area) => budgets.clean(area), programs: (area) => programs.news.clean(area), channels: (area) => channels.clean(area),
      run_questions: (area) => runQuestions.clean(area), translations: (area) => translator.clean(area), models: (area) => modelTests.clean(area), person_access: (area) => personAccess.round(area), start_lists: (area) => startLists.clean(area),
    }
    const parts = [...(options.parts ?? partsOf)({ settings, env, classes, classesPart, areaSettings, areaSettingsPart, workbenches, organizationRulesPart, studioTrust, studioTrustPart, studioRulesPart, store, record, engine, approvals, questions, content, stops, releases, network, models, workflows, studio, inbox, recordKeeper, recovery, actions, stopKeeper, startKeeper, tries: triesPart, connectionChecks: connectionChecksPart, connectionProofs: connectionProofsPart, workers: workersPart, otherAgents: otherAgentsPart, repairs: repairsPart, door: doorPart, budgets: budgetsPart, nightRest: nightRestPart, guard: guardPart, usage: usagePart, quality: qualityPart, caseSets: caseSetsPart, startLists: startListsPart, lettersOut: lettersOutRound, channels: channelsPart, conversations: conversationsPart, programs: programsPart, publicAgents: publicAgentsPart, alerts: alertsPart, reports: reportsPart, runQuestions: runQuestionsPart, runFiles: runFilesPart, pageReading: pageReadingPart, readingTests: readingTests.part, files: filesPart, search: search.part, memoryServices: memoryServices.part, outsidePlaces: outsidePlacesPart, memoryHealth: memoryHealth.part, personRequests: personRequests.part, knowledge: knowledge.part, documentRecords: documentRecords.part, watch: watchPart({ settings, identities, accessKeys: { round: (area) => tellKeyEnds({ store, clock }, area) }, secretEnds, pages: approvedPages, personAccess, readyConnections, tools, sources, signs, modelTests, modelEnds: modelEnds({ settings, areaSettings, store, clock, log }), namesGone, clock, log }), cleans, programId, log, clock }), ...(signIn ? [signIn.checks] : []), ...(whole ? [whole.part] : []), ...(settings.database.ownerUrl !== null && search.part ? [indexesPart({ ownerUrl: settings.database.ownerUrl, log, clock: machineClock })] : [])]
    const keptSecrets = new KeptSecrets({
      store, clock, keys: settings.encryptionKeys,
      async look(connection, value) {
        const look = await lookAtSecret(connection, value, clock.now())
        return look.ok ? { problem: null, endsAt: look.certificate?.until ?? null } : { problem: look.message }
      },
      mayGoOn,
    })
    const savedConnections = new SavedConnections({ now: connectionsNow, store, desk: settingsDesk, secrets, folder: settings.folder, kept: keptSecrets, connectors, clock })
    const indexDesk = new IndexDesk({ indexes, writer: knowledge.ownIndexes, saved: savedConnections, desk: settingsDesk, store, clock })
    const graphDesk = new GraphDesk({ graphs, writer: knowledge.factGraphs, saved: savedConnections, desk: settingsDesk, store, clock, log })
    const tableDesk = new TableDesk({ releases, store, connectors, clock, log, dayIn: (area) => dayOf(clock.now(), settings.areas.find(({ id }) => id === area)?.timeZone ?? 'UTC') })
    const otherAgents = new OtherAgentPages({ settings, now: connectionsNow, rules, connectors, kept: keptSecrets, clock })
    const savedAlerts = new SavedAlerts({ settings, areaSettings, store, desk: settingsDesk, alerts, clock })
    const savedChannels = new SavedChannels({ settings, areaSettings, store, desk: settingsDesk, secrets, channels, setAsking, clock })
    const modelConnections = new ModelConnections({ settings, areaSettings, desk: settingsDesk, store, keys: modelKeys, azure, clock })
    const makers = new MakerDesk({ settings, areaSettings, desk: settingsDesk, rules: { look: () => organizationRules.look(), now: () => organizationRules.held?.models ?? null }, secrets: modelSecrets, network, ask: asksOneModel(ofModels), clock })
    const mcpServers = new McpServers({ settings, now: connectionsNow, rules, connectors, desk: settingsDesk, secrets, kept: keptSecrets, people: personAccess, fetch: network.fetch, clock, log })
    const memory = new MemoryDesk({ store, clock, content, keys: settings.encryptionKeys, search: search.memory, onWritten: memoryWritten, rulesOf: memoryRules(settings) })
    const memoryServicePages = new MemoryServicePages({ ...memoryServices, above: memoryAbove, settings, areaSettings, settingsDesk, secrets, network, store, stops, clock, machineClock })
    const secretDesk = createSecretDesk({
      settings, areaSettings, store, stops, search, network, env, secrets, now: connectionsNow, desk: settingsDesk, uses: secretUses, activeReleases: (area) => releases.activeReleases(area), savedConnections, modelKeys, memory: memoryServicePages, pages: pageReaders, outsidePlaces, eventAddresses, whyNot, whyNotCloud: cloudAbove, clock, machineClock, office: files.office, documentsFetch: options.documentsFetch, web: { ...(browser && { browserFor: () => browser }), ...options.web }, channelsMadeUp: options.channels?.madeUp, log,
    })
    const workerFiles = new WorkerFiles({ exchange: workers, filesToSend, content, record, cameAlong, isOn: (area) => files.isOn(area) })
    const streams = new EventStreams({ store, clock, log, usedSince: (now) => usedSince(settings, now) }, options.streamTimes)
    onParts(areaSettings, () => streams.endWhereOff())
    const consoleBuilds = options.keepsConsole ? new ConsoleBuilds({ objects, keys: settings.encryptionKeys, log }) : null
    const consoleFiles = openConsole(options.consoleFolder ?? CONSOLE_FOLDER, { basePath: settings.address.path, version: VERSION, builds: consoleBuilds })
    if (consoleFiles === null) log.warn('no_console', { why: 'it is not built: cd apps/agent-console && bun run build' })
    const runtime: Runtime = { whole, classes, namesGone, nightRests, telephones, morningWaits, classChanges: new ClassChanges({ store, clock, record, classes }), visitorPages: consoleFiles?.visitors ?? null, help: options.help ?? null, doneSince: options.doneSince ?? doneSince, changesSince, isLook: options.isLook ?? false, workerFiles, fileLinks, settings, areaSettings, newParts, modelsBefore: new ModelsBefore(areaSettings, (area) => settings.models.areas[area] ?? {}), priceDates: new PriceDates(areaSettings, (area) => ({ choices: settings.models.areas[area] ?? {}, facts: settings.areas.find(({ id }) => id === area)?.modelFacts ?? {} })), settingsDesk, organizationRules, mailDesigns, studioTrust, store, pages, memory, memoryServices, memoryServicePages, boxes, outsidePlaces, outsideAbove, memoryRepairs: memoryHealth.repairs, memoryKinds: memoryHealth.kinds, memoryCalls: new MemoryCalls({ store, clock, rulesOf: memoryRules(settings) }), agentMemory: new StoredAgentMemory({ store, clock, content, keys: settings.encryptionKeys, search: search.memory, services: memoryServices.services, rulesOf: memoryRules(settings) }), memoryProposals: new ProposalDesk({ store, clock, content, keys: settings.encryptionKeys, onWritten: memoryWritten, rulesOf: memoryRules(settings) }), ownMemory: new OwnMemory({ store, clock, content, keys: settings.encryptionKeys, desk: memory, peopleOf: (area) => settings.areas.find(({ id }) => id === area)?.memory.people ?? {}, rulesOf: memoryRules(settings) }), programMemories: new ProgramMemories({ store, clock, content, keys: settings.encryptionKeys, search: search.memory, onWritten: memoryWritten, rulesOf: (area) => settings.areas.find(({ id }) => id === area)!.memory }), kept, personRequests: personRequests.desk, personAsks: personRequests.asks, promises: promiseDesk, lettersOut: lettersDesk, dangers: dangerDesk, saidNo: new SaidNoDesk({ store, clock, keys: settings.encryptionKeys }), code, calculations, computers, workbenches, record, recordCheck, engine, secrets, keptSecrets, connectors, makers, mcpServers, savedChannels, alerts, savedAlerts, runQuestions, translator, runFiles, otherAgents, savedConnections, secretDesk, indexDesk, graphDesk, tableDesk, documentSystems: systems, personAccess, areaAccess, readyConnections, tries, connectionChecks, connectionProofs, repairs, gateway, ledger, approvals, questions: tape?.questions(questions) ?? questions, plans, outside, content, meanings, stops, switches, pausePlans, heldCases, installation, recoveries, identities, releases, network, models, pictureModels, modelConnections, modelTests, wantedTests, companyChecks, ruleMeasures, files, pageReaders, readPagesNext, readingTests, starts, senders, schedules, repeats, series, eventDoor, addressDoor, eventAddresses, appAsker, appEventDoor, appEvents, workflows, workers, tasks, door, readyTool: createToolHandler({ version: VERSION, onError: (err) => log.warn('ready_tool_error', errorWords(err)) }), budgets, usage, useReports, reportSender, guard, quality, qualityRounds, caseTests, caseSets, startLists, conversations, live, streams, asked: new Asked({ store, clock, log, keys: settings.encryptionKeys }), channels, programs, publicAgents, search, bases: knowledge.bases, searching: knowledge.searching, questionsOfBases: knowledge.questions, wholeBases: knowledge.whole, measurements: knowledge.measurements, basesAsOne: knowledge.asOne, facts: knowledge.facts, recordsInDocuments: documentRecords.desk, factsChangedThere: knowledge.changedThere, sourcesOfBases: knowledge.sources, notices: knowledge.notices, ...(browser && { hasBrowser: () => browser.isThere() }), studio, studioRules, signIn, recording: tape && { tape, clock: replayClock }, clock, log, version: VERSION, release: options.release ?? (() => ({ version: VERSION, releases: LIBRARY_RELEASES })), parts, grpc: null, stopping: false, rechecks: new RecheckDesk({ store, keys: settings.encryptionKeys, clock }) }
    // whoever only looks into a copy sees the day of the copy, as it was
    if (!runtime.isLook) afterRestore.again = (when) => doAgain(runtime, when)
    await startParts(runtime.parts, log, clock)
    if (consoleFiles) await consoleBuilds?.keep(consoleFiles.build, consoleFiles.code)

    let running = 0
    const answer = requestHandler(runtime, table, async (request) => (await keyCaller(runtime, request.headers.get('authorization'))) ?? (await sessionCaller(runtime, request)) ?? { kind: 'nobody' }, consoleFiles)
    let server: ReturnType<typeof Bun.serve>
    try {
      server = Bun.serve({
        hostname: settings.listen.host,
        port: settings.listen.port,
        // else Bun lets a second program listen at the same port, and each gets a part of the requests
        reusePort: false,
        development: false,
        // Longer than what stands in front keeps a connection that nobody uses: 60 seconds at nginx and the load balancer of Amazon, 90 at
        // Traefik. Else the Runtime closes one while the next request is on its way, and that request is lost (#1551)
        idleTimeout: 120,
        maxRequestBodySize: MOST_OF_ANY_BODY,
        async fetch(request, server) {
          notePeer(request, server.requestIP(request)?.address)
          running++
          let isOnItsWay = false
          try {
            const response = runtime.stopping ? lastOne(await answer(request)) : await answer(request)
            // An answer that is written piece by piece is on its way until its last piece. The open door answers a client of an older
            // version of its protocol so, and a stop of the program must not cut that answer off while it waits for the others
            if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) return response
            isOnItsWay = true
            return new Response(untilOver(response.body, () => running--), response)
          } finally {
            if (!isOnItsWay) running--
          }
        },
      })
    } catch (err) {
      await stopParts(runtime.parts, clock.now(), log, clock)
      const code = (err as { code?: unknown }).code
      throw new SettingsError([{ field: 'listen', message: code === 'EADDRINUSE' ? `the port ${settings.listen.port} is taken by another program` : `the program cannot listen there (${String(code ?? 'unknown error')})` }])
    }
    let byGrpc: GrpcServer | null = null
    try {
      if (settings.grpc) byGrpc = runtime.grpc = await openGrpc(runtime, settings.grpc, { clock, closing: closing.signal })
    } catch (err) {
      await server.stop(true)
      await stopParts(runtime.parts, clock.now(), log, clock)
      throw grpcProblem(err, settings.grpc!)
    }
    log.info('listening', { host: settings.listen.host, port: server.port, version: VERSION, areas: settings.areas.length })
    const lookNoMore = takeAwayLeft()
    const watchNoMore = options.tellsStandstill ? watchStandstill({ tell: ({ why, ...numbers }) => log.warn('stood_still', { why, ...numbers }) }) : undefined

    let stopped: Promise<string[]> | undefined
    const stop = async (): Promise<string[]> => {
      const goodbye = performance.now() + goodbyeMs
      const deadline = new Date(clock.now().getTime() + stopMs)
      runtime.stopping = true
      lookNoMore()
      watchNoMore?.()
      log.info('stopping', { deadline: deadline.toISOString() })
      closing.abort()
      // the port goes on to answer in the meantime: /health/ready says no, and people see the end of what they do
      const late = await stopParts(runtime.parts, deadline, log, clock)
      await Bun.sleep(Math.max(0, goodbye - performance.now()))
      await live.stop()
      const grpcOver = byGrpc?.stop(5000)
      void server.stop(false)
      const end = performance.now() + 5000
      while (running > 0 && performance.now() < end) await Bun.sleep(20)
      await server.stop(true)
      await grpcOver
      await Promise.all([connectors.close(), indexes.close(), graphs.close(), trySystems.stop(), meanings.close()])
      // what was counted a moment ago. A database that is away keeps nobody here
      await Promise.race([Promise.all([byAccount.settled(), beside.settled()]), Bun.sleep(5000)])
      await store.close()
      log.info('stopped', { late: late.join(', ') || null })
      await logSender?.stop()
      return late
    }
    return { runtime, url: `http://${settings.listen.host.includes(':') ? `[${settings.listen.host}]` : settings.listen.host}:${server.port}`, stop: () => (stopped ??= stop()) }
  } catch (err) {
    log.error('start_failed', errorWords(err))
    await meanings.close()
    await store.close()
    await logSender?.stop()
    throw err
  }
}

/** Why the port of the gRPC interface did not open, with the name of the setting. */
function grpcProblem(err: unknown, { listen, health }: GrpcSettings): unknown {
  if (err instanceof CertificateProblem) return new SettingsError([{ field: err.field, message: err.message }])
  const isHealth = (err as { isHealth?: true }).isHealth === true
  const words = String((err as Error).cause ?? err)
  const { port } = isHealth ? health! : listen
  return new SettingsError([{ field: isHealth ? 'grpc.health' : 'grpc.listen', message: /EADDRINUSE|in use/i.test(words) ? `the port ${port} is taken by another program` : 'the program cannot listen there' }])
}

/**
 * The last answer on its connection. A proxy keeps connections and sends the next request on one of them. When the program closes them all at
 * its end, a request that is just on its way is lost (#1844), and a proxy sends an order no second time by itself.
 */
function lastOne(response: Response): Response {
  const headers = new Headers(response.headers)
  headers.set('connection', 'close')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

/** The same body, and `over` is called once when its last piece was read, when its reader went away, or when it broke. */
function untilOver(body: ReadableStream<Uint8Array>, over: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  let isOver = false
  const end = (): void => {
    if (!isOver) over()
    isOver = true
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (!done) return controller.enqueue(value)
        end()
        controller.close()
      } catch (err) {
        end()
        controller.error(err)
      }
    },
    async cancel(reason) {
      end()
      await reader.cancel(reason)
    },
  })
}
