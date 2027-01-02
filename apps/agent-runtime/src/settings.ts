/**
 * The settings of one Runtime: a YAML file, and the environment for what is secret. `docs/agents/runtime.md` explains each field to
 * the people who run it.
 *
 * All problems are found at once, each with the name of its field and its line. No message holds a value: a password that somebody
 * wrote into the wrong field would stand in a log.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { ALERT_ID, type AlertRules, alertSchema, MOST_ALERTS } from '@nexgile/agent-runtime/alerts'
import { type AreaSchedules, problemsOfKey, SCHEDULE_KEY, scheduleSchema } from '@nexgile/agent-runtime/schedules'
import { ADDRESS_KEY, addressSchema, type EventAddresses, isOwnAddress, problemsOfAddress } from '@nexgile/agent-runtime/event-addresses'
import { BUDGET_ID, budgetSchema, type OwnBudgets } from '@nexgile/agent-runtime/budgets'
import { CHOICES_KEY, choicesSchema, type ConnectionChoices } from '@nexgile/agent-runtime/connection-choices'
import { LINK_PLACE_KEY, type LinkPlaces, linkPlaceSchema, MOST_LINK_PLACES } from '@nexgile/agent-runtime/files'
import { chosenIn, parseContentPolicy, type ContentPolicy } from '@nexgile/agent-runtime/content-checks'
import { type AreaCheck, type AreaChecks, AWAY_RULES, type CheckServer, FOUND_RULES, isCloudKind, NO_CHECKS, USUAL_PLACES } from '@nexgile/agent-runtime/company-checks'
import { CONTENT_HARMS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, HARM_LEVELS, HARM_RULES, ORDER_MARKS } from '@nexgile/agent-runtime/contracts'
import { NOT_SAID_HOW, type WrittenInArea, writtenSchema } from '@nexgile/agent-runtime/gateway'
import { networkSettings, type NetworkSettings, plainHost } from '@nexgile/agent-runtime/http'
import { connectionsIn, EMBEDDING_ROLE, FACTS_ID, type FactsOfArea, labelProblems, labelsOfModels, modelFacts, modelSettings, type ModelSettings, MOST_FACTS, partOfRole, twiceInFacts } from '@nexgile/agent-runtime/models'
import { DEFAULT_OBSERVATION_DAYS } from '@nexgile/agent-runtime/observations'
import { PLACE_NAMES, type PlaceName } from '@nexgile/agent-runtime/outside-places'
import { QUALITY_ID, type QualityOfArea, type QualityRounds, qualityRoundsSchema, qualitySchema, twiceIn, USUAL_QUALITY_ROUNDS } from '@nexgile/agent-runtime/quality'
import { readRuntimeKeys, type RuntimeKeys } from '@nexgile/agent-runtime/record'
import { azureAccess, azureSignIn, isAKey, KEY_SERVICES, nameIn, MOST_SECRETS, renewDay, SECRET_NAME, secretServicesSettings, secretSetting, type AzureAccess, type SecretServicesSettings, type SecretSettings } from '@nexgile/agent-runtime/secrets'
import { keyOfSecret } from '@nexgile/agent-runtime/triggers'
import { assertAreaId, type FormerService, type Role, ROLES } from '@nexgile/agent-runtime/store'
import { type PageReading, pageReadingSchema, USUAL_PAGE_READING } from '@nexgile/agent-runtime/recognition'
import { type RunQuestionsSetting, runQuestionsSchema, USUAL_RUN_QUESTIONS } from '@nexgile/agent-runtime/run-questions'
import { type TranslationsSetting, translationsSchema, USUAL_TRANSLATIONS } from '@nexgile/agent-runtime/translations'
import { MOST_PLANNED, PLANNED_ID, type PlannedReports, plannedSchema, type UsageRules, usageSchema, USUAL_USAGE } from '@nexgile/agent-runtime/usage'
import { WELL_KNOWN_SERVERS } from '@nexgile/agent-connectors/servers'
import { isPublicKey, type TrustedKey } from '@nexgile/agent-spec/release'
import { ContentSchema, OwnName } from '@nexgile/agent-spec/content-rules'
import { STUDIO_LINK_NUMBERS, STUDIO_LINK_TAKES, type StudioLinkNumber, type StudioLinkTakes, TELLS_USE, type TellsUse } from '@nexgile/agent-spec/studio-link'
import { isMap, isScalar, LineCounter, parseDocument, type Document } from 'yaml'
import { z } from 'zod'
import { alertProblems, problemsOfPlanned, tellProblems } from './alert-problems.ts'
import { isSettingName, SETTINGS_OF_PAGES } from './area-settings/names.ts'
import { channelProblems, type ChannelSettings, channelsSchema, programOf } from './channel-programs.ts'
import { cloudChecks, cloudServer, nemoCheck } from './cloud-check-settings.ts'
import { checkSwitches, CONNECTION_NAME, connectionsSchema, type ConnectionSettings } from './connectors-part.ts'
import { DOOR_REQUESTS_PER_MINUTE } from './door-limit.ts'
import { eventsSchema, type EventSecrets } from './event-secrets.ts'
import { hashKeysSchema, type HashKeySetting } from './hash-keys.ts'
import { type SecretPlaces, secretPlacesSchema } from './secrets/places.ts'
import { isFeature, notAFeature, type AreaFeature, WITH_CHOICES } from './features.ts'
import { type FileSizesInMb, fileSizesSchema, filesSchema, type FilesSettings, fromProblems, USUAL_SIZES_IN_MB } from './files-settings.ts'
import { checkGrpc, type GrpcSettings, grpcSettings } from './grpc/settings.ts'
import { slipIn } from './settings-doubts.ts'
import { namesAt, nearest } from './settings-names.ts'
import { type WorkLook, workSchema } from './work-look.ts'
import { ASKS_NOBODY, type FilePasswords, filePasswordsSchema } from '@nexgile/agent-runtime/locked-files'
import { NO_NIGHT_REST, type NightRest, nightRestSchema } from '@nexgile/agent-runtime/night-rest'
import { NO_TELEPHONES, type TelephonesRule, telephonesSchema } from '@nexgile/agent-runtime/telephones'
import { NOBODY_OUTSIDE, type TestsReach, TestsReachSchema } from '@nexgile/agent-spec/tests-reach'
import { NOTHING_SAID, type WorkingTime, workingTimeSchema } from '@nexgile/agent-runtime/work-time'
import { isUsualFor, type MemoryOfArea, memorySchema } from './memory-part.ts'

export const DEFAULT_PORT = 4150
/** Two weeks: longer than most holidays of an owner, and short enough that a wrong limit is not used for a quarter. */
export const CONFIRM_WITHIN_DAYS = 14
export const TAKE_BACK_SECONDS = 5
/** So long a conversation goes on with the version of an agent with which it began. Then the next message gets the one that is active. */
export const CONVERSATION_DAYS = 30
export const DEFAULT_SETTINGS = '/etc/nexgile-agents/runtime.yaml'

/** Who has a role through the settings: groups of the sign-in service, and people by their address. */
export interface RoleHolders {
  groups: string[]
  people: string[]
}

/** What a page may add beside the connections of the file (docs/agents/mcp.md). */
export interface McpServersSettings {
  /** Which of the list of well-known servers. Null: all of them. */
  offered: string[] | null
  /** Whether also one that is not on the list, by its address. */
  others: boolean
  /** Hosts in the network of the Runtime that may be reached all the same, as `plainHost` writes them. */
  hosts: string[]
}

export interface AreaSettings {
  id: string
  name: string
  timeZone: string
  /** For how many days after its end the record of a run stays. Null: for ever. */
  recordDays: number | null
  /** For how many days the Runtime keeps what an agent has read, to compare it before something is changed. */
  observationDays: number
  /** So many days after the end of its case a file goes. False: with the record of its run. */
  fileDays: number | false
  /** So many MB one file may have that comes from a person, a program or an event, and all files of one start together. Null: nobody counts them. */
  fileSizes: FileSizesInMb
  /** What happens with personal data, keys and hidden orders in texts, and with texts that can hurt people. */
  content: ContentPolicy
  /** Which of the servers of `checks` are asked about its texts and its actions, where, and what follows while one is away. */
  checks: AreaChecks
  /** The business systems that its agents and workflows may call, by the names that packages use. */
  connections: ConnectionSettings[]
  /** Hosts inside the network to which a connection of a page may lead. */
  /** From where people, programs and events hand in links to files, by names (docs/agents/files.md#a-link-to-a-larger-file). */
  linkPlaces: LinkPlaces
  /** Several connections under one name of a package, by `<package>_<connection>`: the start of a run chooses one of them. */
  connectionChoices: ConnectionChoices
  connectionHosts: string[]
  /** Which MCP servers an administrator may add on a page. */
  mcpServers: McpServersSettings
  /** The chat programs in which its agents answer, by their names. They work where the feature `channels` is on. */
  channels: Readonly<Record<string, ChannelSettings>>
  /** With which secret other systems sign the events that start its workflows. */
  events: EventSecrets[]
  /** With which keys its workflows make a hash that nobody else can make, by the names that packages use. */
  hashKeys: HashKeySetting[]
  /** The named secrets of the file, which a page shows and does not change (docs/agents/named-secrets.md). */
  secrets: SecretSettings
  /** Where a page may let such a secret lie, beside the Runtime itself. */
  secretPlaces: SecretPlaces
  /** A folder whose releases are installed by themselves. Null: they come through the API alone. */
  releasesFolder: string | null
  /** Where the texts of the documents lie that rules quote. Null: nobody notices when a quoted sentence is not there any more. */
  documentsFolder: string | null
  /** What has to hold for the connection of each of its models, such as `eu`. A model without it can have no role here. */
  modelLabels: string[]
  /** What the area knows about a model that the list of the program does not say, or says wrongly. It holds where the feature `models` is on. */
  modelFacts: FactsOfArea
  /** For so many days an entry of the map stays in use while its owner is asked whether it is still right. */
  confirmWithinDays: number
  /** So many seconds after a yes or a no in the inbox, whoever said it can take it back, and until then nothing happens. 0: it counts at once. */
  takeBackSeconds: number
  /** So many requests in a minute may one access key of an agent of another kit send through the open door. */
  doorRequestsPerMinute: number
  /** The roles that may say which documents agents may decide with. Empty: nobody may, and an agent that has to decide finds nothing. */
  pageOwners: string[]
  /** The roles whose people and keys may make a schedule that calls a web address and can change something there (STP-6). They look after the settings of the area beside that. Empty: nobody may. */
  callMakers: string[]
  /** When somebody is told that something is wrong, who, and by which way. They work where the feature `alerts` is on. */
  alerts: AlertRules
  /** What the area says about its schedules, by their names: when they start, on which days they do not, and with what. They hold where the feature `schedules` is on. */
  schedules: AreaSchedules
  /** What the area says about the addresses for events, by their names: how a system signs, which events are taken, and what a run gets of them. They hold where the feature `event_addresses` is on. */
  eventAddresses: EventAddresses
  /** The reports of the use that go out by themselves, by their names: what stands in them, when they are due and to whom they go. They go out where the feature `usage` is on. */
  reports: PlannedReports
  /** How much the area, a package, an agent, each person or each access key may use in a day, a week or a month. They count where the feature `budgets` is on. */
  budgets: OwnBudgets
  /** Whose work is judged after it is done, by whom and for how much money. It happens where the feature `quality` is on. */
  quality: QualityOfArea
  /** What the runs that people have judged at once may cost on a day (EVA-4). It counts where the feature `quality` is on. */
  qualityRounds: QualityRounds
  /** Whether people may make a test out of a real case and give it to Studio, once two of them agree. It happens where the feature `quality` is on and `studio` is there. */
  testsFromCases: boolean
  /** Whether Studio may know the name of whoever changed a setting that a rule of a ready set asks for (GRD-1). It happens where `studio` is there. */
  tellsWhoChanged: boolean
  /** Whether Studio may know the databases of the area for the list of sources of the company (CMP-3): how they are called, whether they answer, and the names of their tables. It happens where `studio` is there. */
  tellsSources: boolean
  /** What Studio hears of the use of its agents, for the reports over all Runtimes (SEE-4). Only with the part `usage`. */
  tellsUse: TellsUse
  /** The area for tests in which a change of an agent is tried with what went wrong here (QUA-5). False: what went wrong here is for nobody else. It works where the feature `quality` is on and `studio` is there. */
  improvesIn: string | false
  /**
   * `textsFor`: the roles that may read what people and agents say in their conversations, beside each person their own. Each look stands in the
   * record of the area. `releaseDays`: for so long a conversation keeps the version of the agent with which it began. `messageDays`: for so long
   * a message stays, also while its conversation goes on. `summaryDays`: and what the summary of a long conversation says of it. Null: as long as
   * the conversation.
   */
  conversations: { textsFor: Role[]; releaseDays: number; messageDays: number | null; summaryDays: number | null }
  /** How the pages for employees look. They are there where the feature `chat` is on. */
  work: WorkLook
  /** When people of the area work: days, hours and public holidays. Nothing in it: nobody has said anything about it. */
  workingTime: WorkingTime
  /** When agents may make a telephone ring. Nothing in it: at any hour. */
  nightRest: NightRest
  /** Which telephones agents reach. Nothing in it: all, and a person decides about one that costs more. */
  telephones: TelephonesRule
  /** Who may get something for real from an area for tests, without a person being asked. */
  testsReach: TestsReach
  filePasswords: FilePasswords
  /** How those write who write to this area: which of both 03/04/2027 is, and 1.234. Nothing in it: nobody has said it. */
  writing: WrittenInArea
  /** Which fields of an input name a person who signs in here, and by what, and which memory services of other companies the area may use. It counts where the feature `memory` is on. */
  memory: MemoryOfArea
  /** The places outside of this network in which its code and browsers may run (`outsidePlaces`). Null: each that an administrator connects. Empty: none, only the own boxes. */
  outside: { places: PlaceName[] | null }
  /** How long the sums of what agents cost stay, whether they name people, and the cost centres. It counts where the feature `usage` is on. */
  usage: UsageRules
  /** How much is read on the pages of files that are pictures, who does it, and for how much money (BLD-4). It counts where the feature `files` is on. */
  pageReading: PageReading
  /** Which model answers questions about runs, and what the answers of a day may cost. It counts where the feature `run_questions` is on. */
  runQuestions: RunQuestionsSetting
  /** Which model puts what waits for somebody into their language, and what the texts of a day may cost. It counts where the feature `translations` is on. */
  translations: TranslationsSetting
  /** Who reads an answer to an email of this area: an address of its own, or the one of `mail`. Null: nobody, and every email says so. */
  replyTo: string | null
  /** An area for trying things out: it also takes a release without a test report, and drafts from Studio when `studio.orders` has them. */
  forTests: boolean
  /** The file says so of this area itself. In development each area takes drafts, and no page or email calls the made-up work there a test. */
  isSaidForTests: boolean
  /** Connections that an area for tests goes without: a release that names one becomes active, and a step that calls it says that there is none. */
  connectionsLeftOut: string[]
  /** The new parts that are on here. */
  features: AreaFeature[]
  /** Of the files with which runs begin. They count where the feature `files` is on. */
  files: FilesSettings
  /** Settings that no page of the Console may change here: `content`, or `models.main`. */
  locked: string[]
  /** Settings that always need a second administrator here. Those that need one by themselves are not in it. */
  twoPeople: string[]
  /** Which settings stand in the file, as `content` and `models.main`. For the others, what this program takes by itself holds. */
  written: string[]
  /** By role: one of the five of the Runtime, or a role that a package names. */
  roles: Record<string, RoleHolders>
}

export interface SignInSettings {
  issuer: string
  clientId: string
  clientSecret: string | null
  scopes: string[]
  groupsClaim: string
  trustAddresses: boolean
  sessionHours: number
  /** Whoever did nothing for so many minutes signs in again. Null: only after `sessionHours`. */
  idleMinutes: number | null
  /** More parameters for the page of the sign-in service, such as `prompt`. */
  parameters: Record<string, string>
  /** Programs that ask our agents (OPN-4) can come with a token of this service, made for `audience`. Null: only with an access key. */
  programs: { audience: string; scopes: string[] } | null
  /** The sign-in services of before, the newest first, and how their people are found again (docs/agents/change-sign-in.md). Null: nobody has said whether there was one. */
  formerly: FormerService[] | null
}

/** For one person on their own machine: `nexgile-agents dev` writes them. The Runtime then has no sign-in service, and everything is a test. */
export interface DevelopmentSettings {
  /** Who has it comes in as any of the people. */
  key: string
  /** The made-up people who work here, by their addresses, which the roles of an area name. */
  people: Array<{ email: string; name: string }>
  /** The program stops when its standard input ends, so it is not left over when the command that started it is gone, however that ended. */
  endsWithInput: boolean
  /** With this key an action worker comes to the tests of a package (docs/agents/tests.md). Null: none comes. */
  workerKey: string | null
  /** Null: nothing is recorded or played. */
  recording: RecordingSettings | null
}

export interface RecordingSettings {
  /** The folder in which the program writes down what comes from outside while runs work. */
  folder: string
  /** A file with a recording: its answers are given, and no model and no business system is called. Null: they are called and written down. */
  play: string | null
}

export type ObjectSettings =
  | { kind: 'folder'; folder: string }
  | { kind: 's3'; bucket: string; region?: string; endpoint?: string; prefix?: string; access: 'machine' | { accessKeyId: string; secretAccessKey: string } }
  | { kind: 'azure'; address: string; container: string; prefix?: string; access: AzureAccess; signInAddress: string; audience: string }

/** Where the emails of the inbox go: to a mail server, or as files into a folder, for trying the Runtime out. */
export type MailSettings = {
  /** Who reads the answers to these emails, in each area that names nobody else. Null: nobody. */
  replyTo: string | null
} & (
  | { kind: 'smtp'; url: string; from: string; requireTls: boolean }
  /** A mailbox of Microsoft 365, which takes no password: the program signs in as an application of the company. `server`: with its port. */
  | { kind: 'microsoft365'; mailbox: string; from: string; server: string; access: AzureAccess; signInAddress: string; audience: string }
  | { kind: 'folder'; folder: string }
)

/** A system of the customer that the Runtime sends something to. The texts of `tls` are certificates and a key as PEM. */
export interface TargetSettings {
  url: string
  headers: Record<string, string>
  tls: { ca?: string; cert?: string; key?: string }
}

/** What goes to the customer's own systems. Null: nothing. */
export interface TelemetrySettings {
  /** Every new event of the record, as a line. */
  record: { to: { kind: 'https'; target: TargetSettings } | { kind: 'file'; path: string }; personalData: boolean } | null
  /** A collector that speaks OpenTelemetry, and what it gets. */
  openTelemetry: { target: TargetSettings; traces: boolean; metrics: boolean; logs: boolean } | null
}

export interface StudioSettings {
  address: string
  orders: StudioLinkTakes[]
  /** A server on which the tests of a draft get a new database each time. Its two logins are as those of `database`. Null: this Runtime runs no tests. */
  testDatabase: { url: string; ownerUrl: string } | null
  /** Whether versions of the organisation's rules come in from Studio by themselves (SAF-1). Null: an administrator decides it on the page. */
  contentRules: boolean | null
  /** Numbers that never go to Studio (OBS-5). What it had of them before goes there. */
  keepsBack: StudioLinkNumber[]
  /** Studio learns the address of the Console, so that a number on its pages opens the runs behind it. */
  tellsConsole: boolean
  /** Administrators of every area connect this Runtime with Studio on a page, and two of them trust a key of releases there (FIN-6). False: only the command and `releases.keys` do. */
  onPages: boolean
}

/** A service of the installation that is another program: the one that makes sealed boxes for code (`boxes serve`), and the one that opens files of old Office programs (`office serve`). */
export interface ServiceLink {
  address: string
  key: string
}

export interface Settings {
  /** The file itself. Null: the settings came as a text. */
  file: string | null
  /** The SHA-256 of the file as it was read, to notice that somebody has changed it since. Null: the settings came as a text. */
  fileDigest: string | null
  /** Where the file with the settings lies: a file that they name is looked for from here on. */
  folder: string
  /** Where people open this Runtime: `https://tools.example.com/agents`, without a slash at the end. */
  address: { origin: string; path: string; secure: boolean }
  listen: { host: string; port: number }
  /** So many proxies stand in front of it, each of which writes down who has come to it (`X-Forwarded-For`). Null: nobody has said it. */
  proxies: number | null
  /** The header in which the proxy in front of this Runtime hands on the certificate that a sender of events has shown to it. Null: nobody can sign with one. */
  clientCertificateHeader: string | null
  database: { url: string; ownerUrl: string | null; connections: number }
  objects: ObjectSettings
  /** What the database keeps encrypted: new things with the current key, and the others only open old ones. `lost`: the names of those that nobody has any more. */
  encryptionKeys: RuntimeKeys & { lost: readonly string[] }
  /** Where the signed lists of the record are copied to: a place that the administrator of the database cannot change. */
  record: { copies: ObjectSettings | null }
  /** Null in every installation in which others work: also what a run does there counts. */
  development: DevelopmentSettings | null
  /** Null in development alone. */
  signIn: SignInSettings | null
  /** Null: nobody gets an email. The inbox shows everything all the same. */
  mail: MailSettings | null
  /** Nexgile Studio, and what it may order here: the list of releases, one try of a draft, the tests of a draft. Null: the Runtime calls nobody. */
  studio: StudioSettings | null
  /** Null: there are no sealed boxes, and code is refused everywhere. */
  boxes: ServiceLink | null
  /** Null: files of old Office programs, such as `.doc`, are opened by the LibreOffice of this machine, or not at all. */
  office: ServiceLink | null
  /** The keys whose signature makes a release one that may run here, also those that are revoked. */
  releases: { keys: TrustedKey[] }
  telemetry: TelemetrySettings
  /** How every call to the outside goes: the company's proxy, and its own certificate authorities. */
  network: NetworkSettings
  /** The connections to models, and which model each area has for each role that a package names. */
  models: ModelSettings
  /** The key services of the customer, where secrets of connections can lie. */
  secrets: SecretServicesSettings
  /** Servers of the company that check texts and actions. An area asks those that it names. */
  checks: CheckServer[]
  areas: AreaSettings[]
  /** The gRPC interface. Null: there is none, and no port is open for it. */
  grpc: GrpcSettings | null
  /** The days by which secrets that the file names should be renewed, where nobody else knows when they end. */
  renewBy: SecretToRenew[]
}

/** A secret of the settings file that somebody else ends one day, such as the sign-in service of the company. */
export interface SecretToRenew {
  /** Its place in the file, such as `signIn.clientSecret`. */
  setting: string
  /** The day, such as `2028-06-30`. */
  by: string
  /** Null: it is for all areas. */
  area: string | null
}
/** Without it nobody can sign in. */
export const SIGN_IN_SECRET = 'signIn.clientSecret'

/** What is wrong with a field. `line` is missing when it is no matter of a line, such as a file that is not there. */
export interface SettingsProblem {
  field: string
  line?: number
  message: string
}

export class SettingsError extends Error {
  override readonly name = 'SettingsError'
  /** `cause`: what the program met when it tried them, such as a database that is away. */
  constructor(readonly problems: SettingsProblem[], options?: { cause: unknown }) {
    super(problems.map(sayProblem).join('\n'), options)
  }
}

export function sayProblem({ field, line, message }: SettingsProblem): string {
  return `${field}${line === undefined ? '' : ` (line ${line})`}: ${message}`
}

/** Where the settings read from: the folder for paths in them, and the environment for secrets. */
export interface SettingsSource {
  file?: string
  folder: string
  env: Record<string, string | undefined>
}

/** Every name below `localhost` leads to this machine too (RFC 6761, 6.3): browsers go there without asking anybody. */
export const isLoopback = (host: string): boolean => /(?:^|\.)localhost$/.test(host) || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host)

/** An address of the web without a name, a password, a query or a fragment; http only for this machine. */
function webAddress(value: string): URL | null {
  const url = URL.parse(value)
  if (!url || url.username || url.password || /[?#]/.test(value)) return null
  return url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback(url.hostname)) ? url : null
}
const NOT_WEB = 'has to begin with https://, and has no name, password, "?" or "#" in it (http:// only for 127.0.0.1 and localhost)'
export const Web = z.string().max(500).refine((value) => webAddress(value) !== null, NOT_WEB)
/** Who gives the numbers of the people, as a token writes it. */
const Issuer = Web.transform((value) => value.replace(/\/+$/, ''))
/** A sign-in service of before. `until` is the last day on which an address finds somebody. */
const Former = z.discriminatedUnion('people', [
  z.strictObject({ issuer: Issuer, people: z.literal('number') }),
  z.strictObject({ issuer: Issuer, people: z.literal('address'), until: renewDay.transform((day) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000)) }),
], { error: (issue) => (issue.code === 'invalid_union' ? 'says how somebody is found again: "number", when this service gives everybody the number that they had at the one before, or "address", by their email address' : undefined) })

/** One of the five roles, or one that a package names, as `role:finance-lead` without `role:`. */
export const ROLE = /^[a-z0-9][a-z0-9-]{0,63}$/
const LISTEN = /^(\[[0-9a-f:.]+\]|[a-z0-9][a-z0-9.-]*):(\d{1,5})$/i
const EMAIL = /^[^\s@]+@[^\s@]+$/

/** Three, because who starts a run may not approve what it does, and an action can need the yes of two. */
const DEVELOPERS = { 'developer@localhost': 'Developer', 'colleague@localhost': 'Colleague', 'second-colleague@localhost': 'Second colleague' }

/** `agents@example.com`, or `Agents <agents@example.com>`. */
const SENDER = /^(?:[^<>"\r\n]*[^<>"\s] <[^\s@<>"]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*>|[^\s@<>"]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*)$/i

/** One address without a name: it stands in the words of an email too. */
const REPLY_TO = /^[^\s@<>"(),;:]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*$/i

const isMailServer = (text: string): boolean => {
  const url = URL.parse(text)
  return url !== null && /^smtps?:$/.test(url.protocol) && url.hostname !== ''
}

const isAreaId = (id: string): boolean => {
  try {
    return assertAreaId(id) === id
  } catch {
    return false
  }
}

function isTimeZone(zone: string): boolean {
  // a fixed shift such as +01:00 has no summer time, so "per day" would be wrong half of the year
  if (zone !== 'UTC' && !/^[A-Za-z_]+\/[A-Za-z0-9_+\-/]+$/.test(zone)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

const OWNER_URL = 'NEXGILE_AGENTS_DATABASE_OWNER_URL'

/**
 * `sslmode` with one meaning for both drivers, the store's and the engine's: with `require` one of them would take every certificate, and
 * the other one only a trusted one, so the program would get half of the way. A certificate that nobody checks also keeps nobody out.
 */
const withOneMeaning = (url: string): string => url.replace(/([?&]sslmode=)(?:prefer|require|verify-ca)(?=&|$)/, '$1verify-full')

/** What keeps an address of a database from being one, without a word of it: a password is in it. */
function wrongDatabaseAddress(text: string): string | null {
  if (!/^postgres(?:ql)?:\/\//i.test(text)) return 'is not an address that begins with postgres://'
  const url = URL.parse(text)
  if (text.split(/[/?#]/, 3)[2]!.split('@').at(-1)!.includes(',')) return 'names more than one machine. This program goes to one: name the one that takes changes, or an address that always leads to it'
  if (!url) return 'is not an address. Write a character such as "#", "/" or "?" in the password as "%23", "%2F" or "%3F"'
  if ([url.username, url.password, url.pathname].some((part) => !isEncoded(part))) return 'has a "%" in it that stands for no character. Write a "%" of the password as "%25"'
  const mode = url.searchParams.get('sslmode')
  return mode === null || SSL_MODES.has(mode) ? null : 'has an "sslmode" that there is not. Write sslmode=verify-full'
}
const SSL_MODES: ReadonlySet<string> = new Set(['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'])
const isEncoded = (part: string): boolean => {
  try {
    decodeURIComponent(part)
    return true
  } catch {
    return false
  }
}

/** Reads `{ env: NAME }` or `{ file: path }`; its text. */
export function secretsFrom({ folder, env }: Pick<SettingsSource, 'folder' | 'env'>) {
  const at = (path: string) => (isAbsolute(path) ? path : resolve(folder, path))
  return (check?: (text: string) => string | null) =>
    z
      .custom<string | { env: string } | { file: string }>()
      .transform((value, ctx): string => {
        const refuse = (message: string) => {
          ctx.addIssue({ code: 'custom', message, input: undefined })
          return z.NEVER
        }
        if (value === undefined || value === null) return refuse('is missing')
        const place = z.union([z.strictObject({ env: z.string().min(1) }), z.strictObject({ file: z.string().min(1) })]).safeParse(value)
        if (!place.success) return refuse('is a secret, so it does not stand in this file: write { env: NAME } for a variable of the environment, or { file: /path } for a file')
        let text: string | undefined
        if ('env' in place.data) {
          // a secret that somebody has made with "echo" ends with a line break, in a variable as in a file
          text = env[place.data.env]?.replace(/\r?\n$/, '')
          if (!text) return refuse(`the variable ${JSON.stringify(place.data.env)} is not set in the environment`)
        } else {
          try {
            text = readFileSync(at(place.data.file), 'utf8').replace(/\r?\n$/, '')
          } catch (err) {
            return refuse(`the file ${JSON.stringify(place.data.file)} cannot be read (${(err as NodeJS.ErrnoException).code ?? 'unknown error'})`)
          }
          if (!text) return refuse(`the file ${JSON.stringify(place.data.file)} is empty`)
        }
        const wrong = check?.(text)
        const slip = wrong ? slipIn(text) : null
        return wrong ? refuse(slip ? `${wrong}. What is there ${slip}` : wrong) : text
      })
}

/** Where a program listens. In a container it is `0.0.0.0` with this port. */
export const listenAt = (port: number, usual = '') =>
  z
    .string()
    .refine((v) => Number(LISTEN.exec(v)?.[2] ?? -1) <= 65_535 && LISTEN.test(v), `is not an address with a port, such as 0.0.0.0:${port}`)
    .prefault(usual || `127.0.0.1:${port}`)
    .transform((v) => {
      const [, host, port] = LISTEN.exec(v)!
      return { host: host!.replace(/^\[|\]$/g, ''), port: Number(port) }
    })

/** What the Runtime sends to another program of the same installation, and what that one compares it with. */
export const serviceKey = (secret: ReturnType<typeof secretsFrom>) => secret((key) => (/^[\x21-\x7e]{32,500}$/.test(key) ? null : 'is not at least 32 random characters: make it with "openssl rand -hex 32"'))
/** With `requireTls: false` also plain http to another machine, such as a collector in the same closed network. */
const isAddress = ({ url, requireTls }: { url?: string; requireTls: boolean }) => url === undefined || webAddress(requireTls ? url : url.replace(/^http:/i, 'https:')) !== null
const NO_WEB_TARGET = `${NOT_WEB}. With "requireTls: false" it may be http:// to a machine in the same closed network`
const serviceLink = (secret: ReturnType<typeof secretsFrom>) =>
  z
    .strictObject({ address: z.string().max(500), key: serviceKey(secret), requireTls: z.boolean().default(true) })
    .refine(({ address, requireTls }) => isAddress({ url: address, requireTls }), { path: ['address'], message: NO_WEB_TARGET })
    .transform(({ address, key }): ServiceLink => ({ address: address.replace(/\/+$/, ''), key }))
    .nullish()
    .transform((v) => v ?? null)

/** What happens with personal data, keys and hidden orders in texts, and with texts that can hurt people. */
export const contentSchema = ContentSchema.nullish().transform((given) => parseContentPolicy(given))

const CHECK_ID = /^[a-z0-9][a-z0-9-]{0,62}$/
const NO_CHECK_ID = 'is not the id of a check: small letters, digits and "-", at most 63'
const MOST_CHECKS = 50

/** The fields of an area that a page of the Console can change too: each reads what the file has, and what comes from a page. */
/** Without a word of the area, whoever looks after its settings may make each call. */
export const CALL_MAKERS: readonly string[] = ['administrator']

export const AREA_VALUES = {
  observationDays: z.int().min(1).max(36_500),
  fileDays: z.union([z.literal(false), z.int().min(1).max(36_500)], { error: 'is not a number of days from 1 to 36500, and not false' }),
  fileSizes: fileSizesSchema,
  pageOwners: z.array(z.string().regex(ROLE, 'is not a role: small letters, digits and "-", at most 64')).max(100).transform((roles) => [...new Set(roles)]),
  callMakers: z.array(z.string().regex(ROLE, 'is not a role: small letters, digits and "-", at most 64')).max(100).transform((roles) => [...new Set(roles)]),
  confirmWithinDays: z.int().min(1).max(365),
  takeBackSeconds: z.int().min(0).max(600),
  doorRequestsPerMinute: z.int().min(1).max(100_000),
  testsFromCases: z.boolean(),
  tellsWhoChanged: z.boolean(),
  tellsSources: z.boolean(),
  tellsUse: z.enum(TELLS_USE, { error: `is one of ${TELLS_USE.join(', ')}` }),
  improvesIn: z.union([z.literal(false), z.string().regex(/^[a-z][a-z0-9-]{0,62}$/, 'is not the id of an area')], { error: 'is not the id of an area, and not false' }),
  usage: usageSchema,
  runQuestions: runQuestionsSchema,
  translations: translationsSchema,
  qualityRounds: qualityRoundsSchema,
  alerts: z.record(z.string().regex(ALERT_ID, 'is not a name: small letters, digits and "-", at most 64'), alertSchema).refine((all) => Object.keys(all).length <= MOST_ALERTS, `has more than ${MOST_ALERTS}`),
  schedules: z.record(z.string().regex(SCHEDULE_KEY, 'is no name of a schedule: "refunds_refund_nightly" is the package, the workflow and the start in its file, and one of the area ends in "__" and 8 letters and digits'), scheduleSchema).superRefine((all, ctx) => {
    for (const [key, schedule] of Object.entries(all)) for (const { path, message } of problemsOfKey(key, schedule)) ctx.addIssue({ code: 'custom', path: [key, ...path], message })
  }),
  eventAddresses: z.record(z.string().regex(ADDRESS_KEY, 'is no name of an address: "refunds_refund_order-returned" is the package, the workflow and the start in its file, and one of the area ends in "__" and 8 letters and digits'), addressSchema).superRefine((all, ctx) => {
    for (const [key, address] of Object.entries(all)) for (const { path, message } of problemsOfAddress(isOwnAddress(key), address)) ctx.addIssue({ code: 'custom', path: [key, ...path], message })
  }),
  reports: z.record(z.string().regex(PLANNED_ID, 'is not a name: small letters, digits and "-", at most 64'), plannedSchema).refine((all) => Object.keys(all).length <= MOST_PLANNED, `has more than ${MOST_PLANNED}`),
  budgets: z.record(z.string().regex(BUDGET_ID, 'is not a name: small letters, digits and "-", at most 64'), budgetSchema),
  quality: z.record(z.string().regex(QUALITY_ID, 'is not a name: small letters, digits and "-", at most 64'), qualitySchema).superRefine((all, ctx) => {
    for (const { key, other } of twiceIn(all)) ctx.addIssue({ code: 'custom', message: `is about the same agent as "${other}"`, path: [key] })
  }),
  connectionChoices: z.record(z.string().regex(CHOICES_KEY, 'is no name of choices: "finance_supplier" is the package, and its connection'), choicesSchema),
  linkPlaces: z.record(z.string().regex(LINK_PLACE_KEY, 'is not a name: small letters, digits, "-" and "_", at most 64'), linkPlaceSchema).refine((all) => Object.keys(all).length <= MOST_LINK_PLACES, `has more than ${MOST_LINK_PLACES}`),
  modelFacts: z.record(z.string().regex(FACTS_ID, 'is not a name: small letters, digits and "-", at most 64'), modelFacts).refine((all) => Object.keys(all).length <= MOST_FACTS, `has more than ${MOST_FACTS}`).superRefine((all, ctx) => {
    for (const { key, other } of twiceInFacts(all)) ctx.addIssue({ code: 'custom', message: `is about the same model as "${other}"`, path: [key] })
  }),
  pageReading: pageReadingSchema,
  work: workSchema,
  workingTime: workingTimeSchema,
  nightRest: nightRestSchema,
  telephones: telephonesSchema,
  testsReach: TestsReachSchema,
  filePasswords: filePasswordsSchema,
  writing: writtenSchema,
  checks: z
    .record(
      z.string().regex(CHECK_ID, NO_CHECK_ID),
      z
        .strictObject({
          places: z.array(z.enum(CONTENT_PLACES)).refine((places) => places.length > 0, 'names no place').refine((places) => new Set(places).size === places.length, 'names a place twice').optional(),
          away: z.enum(AWAY_RULES).default('stop'),
          found: z.enum(FOUND_RULES).optional(),
        })
        .nullable()
        .transform((check): AreaCheck => ({ places: CONTENT_PLACES.filter((place) => (check?.places ?? USUAL_PLACES).includes(place)), away: check?.away ?? 'stop', ...(check?.found && { found: check.found }) })),
    )
    .refine((checks) => Object.keys(checks).length <= MOST_CHECKS, `has more than ${MOST_CHECKS}`),
}

export function schemas({ folder, env }: SettingsSource) {
  const at = (path: string) => (isAbsolute(path) ? path : resolve(folder, path))
  const secret = secretsFrom({ folder, env })

  const databaseUrl = secret(wrongDatabaseAddress).transform(withOneMeaning)
  const mailUrl = secret((text) => (isMailServer(text) ? null : 'is not an address that begins with smtps:// or smtp://. Write a character such as "#", "/" or "@" in the password as "%23", "%2F" or "%40"'))
  const text = (max = 300) => z.string().trim().min(1).max(max)
  const list = (item: z.ZodType<string>) => z.array(item).max(200).default([])
  const holders = z.strictObject({ groups: list(text()), people: list(z.string().max(320).regex(EMAIL, 'is not an email address')) }).refine((v) => v.groups.length + v.people.length > 0, 'names nobody: write "groups", "people" or both')

  const prefix = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*\/?$/, 'is not a folder in it, such as nexgile/agents').optional()
  /** A folder, a bucket of S3 or a container of Azure. */
  const place = z
    .strictObject({
      folder: text(1000).transform(at).optional(),
      s3: z
        .strictObject({
          bucket: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/, 'is not the name of a bucket'),
          region: z.string().regex(/^[A-Za-z0-9-]{1,100}$/, 'is not the name of a region, such as eu-central-1').optional(),
          endpoint: Web.optional(),
          prefix,
          access: z.literal('machine', { error: 'has to be machine, for the role that the machine, the container or the pod has. For a key, write accessKeyId and secretAccessKey in its place' }).optional(),
          accessKeyId: secret().optional(),
          secretAccessKey: secret().optional(),
        })
        .transform(({ access, accessKeyId, secretAccessKey, ...v }, ctx) => {
          const refuse = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message, input: undefined })
          if (access && (accessKeyId || secretAccessKey)) refuse('access', 'is there beside a key: one of the two is enough')
          if (!access && !accessKeyId) refuse('accessKeyId', 'is missing. Or write "access: machine" for the role that the machine, the container or the pod has')
          if (!access && accessKeyId && !secretAccessKey) refuse('secretAccessKey', 'is missing')
          if (!v.region && (access || !v.endpoint)) refuse('region', 'is missing: Amazon has one address for each region')
          return { ...v, access: access ?? { accessKeyId: accessKeyId!, secretAccessKey: secretAccessKey! } }
        })
        .optional(),
      azure: z
        .strictObject({
          address: Web,
          container: z.string().regex(/^(?=.{3,63}$)[a-z0-9]+(?:-[a-z0-9]+)*$/, 'is not the name of a container: 3 to 63 small letters, digits and "-"'),
          prefix,
          access: azureAccess,
          // other clouds of Azure have others
          signInAddress: azureSignIn,
          audience: Web.default('https://storage.azure.com'),
        })
        .optional(),
    })
    .transform((v): ObjectSettings => (v.s3 ? { kind: 's3', ...v.s3 } : v.azure ? { kind: 'azure', ...v.azure } : { kind: 'folder', folder: v.folder! }))

  const pem = (label: RegExp, words: string) => secret((value) => (label.test(value) ? null : `is not ${words} in the form PEM, which begins with "-----BEGIN"`)).optional()
  const target = {
    url: z.string().max(2000).optional(),
    requireTls: z.boolean().default(true),
    headers: z.record(z.string().regex(/^[A-Za-z0-9-]{1,100}$/, 'is not the name of a header'), secret((value) => (/^[\x20-\x7e\x80-\xff]*$/.test(value) ? null : 'has a character that a header cannot have'))).default({}),
    ca: pem(/-----BEGIN CERTIFICATE-----/, 'a certificate'),
    certificate: pem(/-----BEGIN CERTIFICATE-----/, 'a certificate'),
    key: pem(/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/, 'a key'),
  }
  type Target = { url?: string; requireTls: boolean; headers: Record<string, string>; ca?: string; certificate?: string; key?: string }
  const targetOf = ({ url, headers, ca, certificate, key }: Target): TargetSettings => ({ url: url!, headers, tls: { ...(ca ? { ca } : {}), ...(certificate ? { cert: certificate } : {}), ...(key ? { key } : {}) } })
  const isPair = (v: object) => {
    const { certificate, key }: Partial<Target> = v
    return (certificate === undefined) === (key === undefined)
  }
  const NO_PAIR = 'needs "certificate" and "key" together'
  const recordStream = z
    .strictObject({ ...target, file: text(1000).transform(at).optional(), personalData: z.boolean().default(false) })
    .refine((v) => (v.url === undefined) !== (v.file === undefined), 'needs "url" or "file", and not both')
    .refine(isAddress, { path: ['url'], message: NO_WEB_TARGET })
    .refine(isPair, NO_PAIR)
    .transform((v) => ({ to: v.file === undefined ? { kind: 'https' as const, target: targetOf(v) } : { kind: 'file' as const, path: v.file }, personalData: v.personalData }))

  const openTelemetry = z
    .strictObject({ ...target, url: target.url.unwrap(), traces: z.boolean().default(true), metrics: z.boolean().default(true), logs: z.boolean().default(true) })
    .refine(isAddress, { path: ['url'], message: NO_WEB_TARGET })
    .refine(isPair, NO_PAIR)
    .transform((v) => ({ target: targetOf(v), traces: v.traces, metrics: v.metrics, logs: v.logs }))

  const seconds = z.number().min(0.1).max(30).default(3)
  const checkServer = z
    .discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('http'), name: OwnName.optional(), ...target, url: target.url.unwrap(), seconds, secret: secret((value) => (keyOfSecret(value) ? null : 'has fewer than 24 bytes: make it with "openssl rand -hex 32"')) }),
      z.strictObject({
        kind: z.literal('opa'), name: OwnName.optional(), ...target, url: target.url.unwrap(), seconds,
        path: z.string().max(500).regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/, 'is not the path of a rule, such as nexgile/agents/decision for the rule "decision" of the package nexgile.agents'),
        /** For an OPA that wants to know who asks: `--authentication=token`. */
        token: secret((value) => (/^[\x21-\x7e]+$/.test(value) ? null : 'has a character that a header cannot have')).optional(),
      }),
      z.strictObject({ kind: z.literal('nemo-guardrails'), name: OwnName.optional(), ...target, url: target.url.unwrap(), seconds, ...nemoCheck }),
      ...cloudChecks({ web: Web, common: { name: OwnName.optional(), seconds } }),
    ], { error: (issue) => (issue.code === 'invalid_union' ? '"kind" has to be http for a server of your own, opa for an Open Policy Agent, or the service of a cloud: azure-content-safety, azure-ai-language, bedrock-guardrail, model-armor or nemo-guardrails' : undefined) })
    // the address of a cloud is looked at above: it is never without encryption
    .refine((server) => !('requireTls' in server) || isAddress(server), { path: ['url'], message: NO_WEB_TARGET })
    .refine(isPair, NO_PAIR)
  const checks = z
    .record(z.string().regex(CHECK_ID, NO_CHECK_ID), checkServer)
    .refine((servers) => Object.keys(servers).length <= MOST_CHECKS, `has more than ${MOST_CHECKS}`)
    .nullish()
    .refine((servers) => new Set(Object.entries(servers ?? {}).map(([id, { name = id }]) => name)).size === Object.keys(servers ?? {}).length, 'has two servers with the same name')
    .transform((servers): CheckServer[] =>
      Object.entries(servers ?? {}).map(([id, server]) => {
        const named = { id, name: server.name ?? id, timeoutMs: Math.round(server.seconds * 1000) }
        if (!('requireTls' in server)) return cloudServer(server, named)
        const all = { ...named, target: targetOf(server) }
        if (server.kind === 'http') return { kind: 'http', ...all, key: keyOfSecret(server.secret)! }
        if (server.kind === 'nemo-guardrails') return { kind: 'nemo-guardrails', ...all, config: server.config, model: server.model, access: server.access }
        return { kind: 'opa', ...all, target: { ...all.target, headers: { ...all.target.headers, ...(server.token && { authorization: `Bearer ${server.token}` }) } }, path: server.path }
      }),
    )

  const publicKey = z
    .union([z.string(), z.strictObject({ file: z.string().min(1) })], { error: (issue) => (issue.input === undefined ? 'is missing' : 'is the text of a public key, or { file: /path }') })
    .transform((value, ctx): string => {
      const refuse = (message: string) => {
        ctx.addIssue({ code: 'custom', message, input: undefined })
        return z.NEVER
      }
      let key = typeof value === 'string' ? value : ''
      if (typeof value !== 'string') {
        try {
          key = readFileSync(at(value.file), 'utf8')
        } catch (err) {
          return refuse(`the file ${JSON.stringify(value.file)} cannot be read (${(err as NodeJS.ErrnoException).code ?? 'unknown error'})`)
        }
      }
      if (/PRIVATE KEY/.test(key)) return refuse('is a private key. Who has it can sign, so it stays with whoever signs. Write the public one, which begins with "-----BEGIN PUBLIC KEY-----"')
      return isPublicKey(key) ? key : refuse('is no public Ed25519 key, which begins with "-----BEGIN PUBLIC KEY-----"')
    })
  const moment = z.iso.datetime({ offset: true, error: 'is not a day and a time with its zone, such as "2027-01-31T00:00:00Z"' }).optional()
  const trustedKey = z
    .strictObject({ name: text(200), publicKey, state: z.enum(['active', 'revoked'], { error: 'is "active" or "revoked"' }).default('active'), validFrom: moment, validUntil: moment })
    .transform(({ name, publicKey: key, state, validFrom, validUntil }): TrustedKey => ({ name, public_key: key, state, ...(validFrom === undefined ? {} : { valid_from: validFrom }), ...(validUntil === undefined ? {} : { valid_until: validUntil }) }))

  const settingNames = z
    .array(z.string().max(200).refine(isSettingName, `is no setting that a page can change. Possible are ${Object.keys(SETTINGS_OF_PAGES).join(', ')}, and one of many such as "models.main"`))
    .max(200)
    .nullish()
    .transform((v) => [...new Set(v ?? [])])
  const replyTo = text(320).regex(REPLY_TO, 'is not one email address without a name, such as service@example.com')
  const known = WELL_KNOWN_SERVERS.map(({ id }) => id)
  const host = z
    .string()
    .max(253)
    .refine((value) => (value.startsWith('[') || !value.includes(':')) && !/[\s/@?#%\\]/.test(value) && URL.canParse(`https://${value}/`), 'is the name of a host, without "https:" and without a port, such as tools.internal.example.com')
    .transform((value) => plainHost(value))
  const mcpServers = z
    .strictObject({
      offered: z.array(z.enum(known, { error: `is none of the list: ${known.join(', ')}` })).max(200).nullish().transform((v) => v ?? null),
      others: z.boolean().default(true),
      hosts: z.array(host).max(200).default([]),
    })
    .nullish()
    .transform((v): McpServersSettings => v ?? { offered: null, others: true, hosts: [] })
  const area = z.strictObject({
    name: text(200),
    timeZone: z.string().refine(isTimeZone, 'is not a time zone such as Europe/Berlin or UTC'),
    recordDays: z.int().min(1).max(36_500).nullish().transform((v) => v ?? null),
    fileDays: AREA_VALUES.fileDays.nullish().transform((v) => v ?? false),
    fileSizes: AREA_VALUES.fileSizes.nullish().transform((v): FileSizesInMb => v ?? USUAL_SIZES_IN_MB),
    observationDays: AREA_VALUES.observationDays.nullish().transform((v) => v ?? DEFAULT_OBSERVATION_DAYS),
    content: contentSchema,
    checks: AREA_VALUES.checks.nullish().transform((v): AreaChecks => v ?? NO_CHECKS),
    connections: connectionsSchema,
    connectionChoices: AREA_VALUES.connectionChoices.nullish().transform((v): ConnectionChoices => v ?? {}),
    linkPlaces: AREA_VALUES.linkPlaces.nullish().transform((v): LinkPlaces => v ?? {}),
    connectionHosts: z.array(host).max(200).nullish().transform((v) => v ?? []),
    mcpServers,
    channels: channelsSchema,
    events: eventsSchema,
    hashKeys: hashKeysSchema,
    secrets: z.record(z.string().regex(SECRET_NAME, 'is not the name of a secret: small letters, digits and "-", at most 63'), secretSetting).refine((all) => Object.keys(all).length <= MOST_SECRETS, `has more than ${MOST_SECRETS} secrets`).nullish().transform((v): SecretSettings => v ?? {}),
    secretPlaces: secretPlacesSchema,
    releasesFolder: text(1000).transform(at).nullish().transform((v) => v ?? null),
    documentsFolder: text(1000).transform(at).nullish().transform((v) => v ?? null),
    modelLabels: labelsOfModels.nullish().transform((v) => v ?? []),
    modelFacts: AREA_VALUES.modelFacts.nullish().transform((v): FactsOfArea => v ?? {}),
    pageOwners: AREA_VALUES.pageOwners.nullish().transform((v) => v ?? []),
    callMakers: AREA_VALUES.callMakers.nullish().transform((v) => v ?? [...CALL_MAKERS]),
    confirmWithinDays: AREA_VALUES.confirmWithinDays.nullish().transform((v) => v ?? CONFIRM_WITHIN_DAYS),
    takeBackSeconds: AREA_VALUES.takeBackSeconds.nullish().transform((v) => v ?? TAKE_BACK_SECONDS),
    doorRequestsPerMinute: AREA_VALUES.doorRequestsPerMinute.nullish().transform((v) => v ?? DOOR_REQUESTS_PER_MINUTE),
    alerts: AREA_VALUES.alerts.nullish().transform((v): AlertRules => v ?? {}),
    schedules: AREA_VALUES.schedules.nullish().transform((v): AreaSchedules => v ?? {}),
    eventAddresses: AREA_VALUES.eventAddresses.nullish().transform((v): EventAddresses => v ?? {}),
    reports: AREA_VALUES.reports.nullish().transform((v): PlannedReports => v ?? {}),
    budgets: AREA_VALUES.budgets.nullish().transform((v) => v ?? {}),
    quality: AREA_VALUES.quality.nullish().transform((v) => v ?? {}),
    qualityRounds: AREA_VALUES.qualityRounds.nullish().transform((v): QualityRounds => v ?? USUAL_QUALITY_ROUNDS),
    testsFromCases: AREA_VALUES.testsFromCases.nullish().transform((v) => v ?? true),
    tellsWhoChanged: AREA_VALUES.tellsWhoChanged.nullish().transform((v) => v ?? false),
    tellsSources: AREA_VALUES.tellsSources.nullish().transform((v) => v ?? false),
    tellsUse: AREA_VALUES.tellsUse.nullish().transform((v) => v ?? 'no'),
    improvesIn: AREA_VALUES.improvesIn.nullish().transform((v): string | false => v ?? false),
    work: AREA_VALUES.work.nullish().transform((v) => v ?? {}),
    workingTime: AREA_VALUES.workingTime.nullish().transform((v): WorkingTime => v ?? NOTHING_SAID),
    nightRest: AREA_VALUES.nightRest.nullish().transform((v): NightRest => v ?? NO_NIGHT_REST),
    telephones: AREA_VALUES.telephones.nullish().transform((v): TelephonesRule => v ?? NO_TELEPHONES),
    testsReach: AREA_VALUES.testsReach.nullish().transform((v): TestsReach => v ?? NOBODY_OUTSIDE),
    filePasswords: AREA_VALUES.filePasswords.nullish().transform((v): FilePasswords => v ?? ASKS_NOBODY),
    writing: AREA_VALUES.writing.nullish().transform((v): WrittenInArea => v ?? NOT_SAID_HOW),
    memory: memorySchema,
    outside: z.strictObject({ places: z.array(z.enum(PLACE_NAMES, { error: `is one of ${PLACE_NAMES.join(', ')}` })).max(PLACE_NAMES.length).refine((names) => new Set(names).size === names.length, 'names a place twice').nullish().transform((v) => v ?? null) }).nullish().transform((v) => v ?? { places: null }),
    usage: AREA_VALUES.usage.nullish().transform((v): UsageRules => v ?? USUAL_USAGE),
    pageReading: AREA_VALUES.pageReading.nullish().transform((v): PageReading => v ?? USUAL_PAGE_READING),
    runQuestions: AREA_VALUES.runQuestions.nullish().transform((v): RunQuestionsSetting => v ?? USUAL_RUN_QUESTIONS),
    translations: AREA_VALUES.translations.nullish().transform((v): TranslationsSetting => v ?? USUAL_TRANSLATIONS),
    conversations: z
      .strictObject({
        textsFor: z.array(z.enum(ROLES, { error: `is not one of ${ROLES.join(', ')}` })).nullish().transform((v): Role[] => ROLES.filter((role) => v?.includes(role))),
        releaseDays: z.int().min(1).max(365).default(CONVERSATION_DAYS),
        messageDays: z.int().min(1).max(36_500).nullish().transform((v) => v ?? null),
        summaryDays: z.int().min(1).max(36_500).nullish().transform((v) => v ?? null),
      })
      .superRefine(({ messageDays, summaryDays }, ctx) => {
        const wrong = (message: string): void => ctx.addIssue({ code: 'custom', path: ['summaryDays'], message })
        if (summaryDays !== null && messageDays === null) wrong('needs "messageDays" beside it: without it, messages stay as long as their conversation, and a summary of them too')
        else if (summaryDays !== null && summaryDays < messageDays!) wrong(`is shorter than "messageDays" (${messageDays}). A summary would go before the messages that are in it`)
      })
      .nullish()
      // without days of its own, a summary goes with its messages
      .transform((v) => (v ? { ...v, summaryDays: v.summaryDays ?? v.messageDays } : { textsFor: [], releaseDays: CONVERSATION_DAYS, messageDays: null, summaryDays: null })),
    replyTo: replyTo.nullish().transform((v) => v ?? null),
    forTests: z.boolean().default(false),
    connectionsLeftOut: z.array(z.string().regex(CONNECTION_NAME, 'is not the name of a connection')).max(200).nullish().transform((v) => v ?? []),
    features: z
      .array(z.string().transform((name, ctx) => (isFeature(name) ? name : (ctx.addIssue({ code: 'custom', message: notAFeature(name), input: undefined }), z.NEVER))))
      .refine((names) => new Set(names).size === names.length, 'has the same name twice')
      .nullish()
      .transform((v): AreaFeature[] => (v ?? []).toSorted()),
    files: filesSchema(at),
    locked: settingNames,
    twoPeople: settingNames,
    roles: z.record(z.string(), holders),
  }).superRefine(checkSwitches).superRefine(({ features, forTests, testsReach, connections, connectionChoices, connectionsLeftOut, secrets, secretPlaces }, ctx) => {
    if (Object.keys(connectionChoices).length > 0 && !WITH_CHOICES.some((name) => features.includes(name))) ctx.addIssue({ code: 'custom', path: ['connectionChoices'], message: 'is about several connections under one name, which are off in this area. Write "features: [connections]" beside it to switch them on' })
    for (const [field, value] of Object.entries({ secrets, secretPlaces })) if (Object.keys(value).length > 0 && !features.includes('connections')) ctx.addIssue({ code: 'custom', path: [field], message: `is about secrets with a name of their own, which are off in this area. Write "features: [connections]" beside "${field}" to switch them on` })
    if (connectionsLeftOut.length > 0 && !forTests) ctx.addIssue({ code: 'custom', path: ['connectionsLeftOut'], message: 'is only for an area with "forTests: true": in real work, a step without its system is a mistake' })
    if (testsReach !== NOBODY_OUTSIDE && !forTests) ctx.addIssue({ code: 'custom', path: ['testsReach'], message: 'is only for an area with "forTests: true": in real work, nobody is asked because somebody outside gets it' })
    for (const [i, name] of connectionsLeftOut.entries()) if (connections.some((one) => one.name === name)) ctx.addIssue({ code: 'custom', path: ['connectionsLeftOut', i], message: 'is also under "connections"' })
  })

  return {
    address: Web.transform((value) => {
      const url = webAddress(value)!
      return { origin: url.origin, path: url.pathname.replace(/\/+$/, ''), secure: url.protocol === 'https:' }
    }),
    // the image names another one: in a container, nobody outside reaches this one
    listen: listenAt(DEFAULT_PORT, env.NEXGILE_AGENTS_LISTEN),
    proxies: z.int().min(0).max(10).nullish().transform((v) => v ?? null),
    clientCertificateHeader: z.string().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,99}$/, 'is not the name of a header, such as "client-cert"').nullish().transform((v) => v ?? null),
    // from the variable when the file names none: the task that migrates then has the same settings as the program, which does not get the login
    database: z.strictObject({ url: databaseUrl, ownerUrl: env[OWNER_URL] ? databaseUrl.prefault({ env: OWNER_URL }) : databaseUrl.optional(), connections: z.int().min(2).max(200).default(10) }).transform((v) => ({ ...v, ownerUrl: v.ownerUrl ?? null })),
    objects: place,
    record: z.strictObject({ copies: place.optional() }).nullish().transform((v) => ({ copies: v?.copies ?? null })),
    encryptionKeys: z
      .array(
        z
          .strictObject({
            id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'is not a name: small letters, digits and "-", at most 63'),
            key: secret((key) => (/^[A-Za-z0-9+/]{43}=$/.test(key) ? null : 'is not 32 random bytes as base64: make it with "openssl rand -base64 32"')).optional(),
            lost: z.literal(true, 'can only be "true": nobody has the key any more').optional(),
          })
          .superRefine(({ key, lost }, ctx) => {
            if (key === undefined && !lost) ctx.addIssue({ code: 'custom', path: ['key'], message: 'is missing' })
            if (key !== undefined && lost) ctx.addIssue({ code: 'custom', path: ['lost'], message: 'says that nobody has the key, and here it is. Take one of the two away' })
          }),
      )
      .max(20)
      .refine((keys) => keys.length > 0, 'needs at least one key')
      .refine((keys) => keys.length === 0 || !keys[0]!.lost || keys[0]!.key !== undefined, 'begins with a key that is lost, and the first one encrypts what is new')
      .refine((keys) => new Set(keys.map(({ id }) => id)).size === keys.length, 'has two keys with the same id')
      .transform((keys) => ({ ...readRuntimeKeys(keys.flatMap(({ id, key }) => (key === undefined ? [] : [{ id, key }]))), lost: keys.flatMap(({ id, lost }) => (lost ? [id] : [])) })),
    development: z
      .strictObject({
        key: secret((key) => (/^[A-Za-z0-9_-]{32,200}$/.test(key) ? null : 'is not 32 to 200 random letters, digits, "-" and "_"')),
        people: z.record(z.string().max(320).regex(EMAIL, 'is not an email address'), text(200)).refine((people) => Object.keys(people).length > 0, 'names nobody').default(DEVELOPERS),
        endsWithInput: z.boolean().default(false),
        workerKey: secret((key) => (/^nxr_[A-Za-z0-9_-]{43}$/.test(key) ? null : 'is not like an access key: "nxr_" and 43 random letters, digits, "-" and "_"')).nullish().transform((v) => v ?? null),
        recording: z.strictObject({ folder: text(1000).transform(at), play: text(1000).transform(at).nullish().transform((v) => v ?? null) }).nullish().transform((v) => v ?? null),
      })
      .nullish()
      .transform((v): DevelopmentSettings | null => (v ? { ...v, people: Object.entries(v.people).map(([email, name]) => ({ email, name })) } : null)),
    signIn: z
      .strictObject({
        issuer: Issuer,
        clientId: text(),
        /** Missing for a client without one, which then proves itself by PKCE alone. */
        clientSecret: secret().optional(),
        scopes: z.array(z.string().regex(/^[\x21\x23-\x5b\x5d-\x7e]+$/, 'is not a scope')).max(30).default(['openid', 'profile', 'email', 'offline_access']).refine((v) => v.includes('openid'), 'needs "openid"'),
        groupsClaim: text(200).default('groups'),
        trustAddresses: z.boolean().default(false),
        sessionHours: z.int().min(1).max(168).default(12),
        /** Five at least: the time when somebody was last here is written once a minute. */
        idleMinutes: z.int().min(5).max(10_080).nullish(),
        parameters: z.record(z.string().regex(/^(?!(?:response_type|client_id|redirect_uri|scope|state|nonce|code_challenge|code_challenge_method)$)[a-z_]{1,100}$/), z.string().max(500)).default({}),
        programs: z
          .strictObject({
            audience: text(500),
            /** What the card of an agent tells a program to ask the service for. */
            scopes: z.array(z.string().max(500).regex(/^[\x21\x23-\x5b\x5d-\x7e]+$/, 'is not a scope')).max(30).default([]),
          })
          .nullish(),
        formerly: z.array(Former).max(10).nullish(),
      })
      .superRefine(({ issuer, formerly }, ctx) => {
        for (const [index, one] of (formerly ?? []).entries()) {
          if (one.issuer === issuer) ctx.addIssue({ code: 'custom', path: ['formerly', index, 'issuer'], message: 'is the sign-in service of today. Name the one of before' })
          else if (formerly!.findIndex((other) => other.issuer === one.issuer) < index) ctx.addIssue({ code: 'custom', path: ['formerly', index, 'issuer'], message: 'stands here twice' })
        }
      })
      .transform((v): SignInSettings => ({ ...v, clientSecret: v.clientSecret ?? null, idleMinutes: v.idleMinutes ?? null, programs: v.programs ?? null, formerly: v.formerly ?? null })),
    mail: z
      .strictObject({
        smtp: z.strictObject({ url: mailUrl, from: text().regex(SENDER, 'is not a sender such as agents@example.com or "Agents <agents@example.com>"'), requireTls: z.boolean().default(true) }).optional(),
        microsoft365: z
          .strictObject({
            mailbox: text(320).regex(EMAIL, 'is not an email address'),
            from: text().regex(SENDER, 'is not a sender such as agents@example.com or "Agents <agents@example.com>"').optional(),
            access: azureAccess,
            // other clouds of Microsoft have others
            server: text(255).refine((v) => /^[a-z0-9.-]+(?::\d+)?$/i.test(v) && URL.canParse(`smtp://${v}`), 'is not the name of a mail server, such as smtp.office365.com').default('smtp.office365.com'),
            signInAddress: azureSignIn,
            audience: Web.default('https://outlook.office365.com'),
          })
          .optional(),
        folder: text(1000).transform(at).optional(),
        replyTo: replyTo.nullish(),
      })
      .nullish()
      .transform((v): MailSettings | null => {
        if (!v) return null
        const replyTo = v.replyTo ?? null
        if (v.smtp) return { kind: 'smtp', ...v.smtp, replyTo }
        const { microsoft365: m } = v
        return m ? { kind: 'microsoft365', ...m, from: m.from ?? m.mailbox, server: /:\d+$/.test(m.server) ? m.server : `${m.server}:587`, replyTo } : { kind: 'folder', folder: v.folder!, replyTo }
      }),
    studio: z
      .strictObject({
        address: Web.transform((v) => v.replace(/\/+$/, '')),
        orders: z.array(z.enum(STUDIO_LINK_TAKES, { error: `is no order of Studio. Possible are ${STUDIO_LINK_TAKES.join(', ')}` })).max(10).default(['releases']).transform((orders) => [...new Set(orders)]),
        testDatabase: z.strictObject({ url: databaseUrl, ownerUrl: databaseUrl }).nullish().transform((v) => v ?? null),
        contentRules: z.boolean().nullish().transform((v) => v ?? null),
        keepsBack: z.array(z.enum(STUDIO_LINK_NUMBERS, { error: `is no number that Studio gets. Possible are ${STUDIO_LINK_NUMBERS.join(', ')}` })).max(20).nullish().transform((numbers) => [...new Set(numbers ?? [])]),
        tellsConsole: z.boolean().default(false),
        onPages: z.boolean().default(false),
      })
      .nullish()
      .transform((v): StudioSettings | null => v ?? null),
    boxes: serviceLink(secret),
    office: serviceLink(secret),
    releases: z
      .strictObject({ keys: z.array(trustedKey).max(100).default([]).refine((keys) => new Set(keys.map(({ name }) => name)).size === keys.length, 'has two keys with the same name') })
      .nullish()
      .transform((v) => v ?? { keys: [] }),
    telemetry: z.strictObject({ record: recordStream.nullish(), openTelemetry: openTelemetry.nullish() }).nullish().transform((v): TelemetrySettings => ({ record: v?.record ?? null, openTelemetry: v?.openTelemetry ?? null })),
    network: networkSettings.nullish().transform((v) => v ?? networkSettings.parse({})),
    models: modelSettings.nullish().transform((v): ModelSettings => v ?? modelSettings.parse({ connections: {}, areas: {} })),
    secrets: secretServicesSettings.nullish().transform((v): SecretServicesSettings => v ?? {}),
    checks,
    grpc: grpcSettings({ folder, listenAt }),
    renewBy: z
      .record(z.string().min(1).max(500), renewDay)
      .nullish()
      .transform((all) => Object.entries(all ?? {}).map(([setting, by]): SecretToRenew => ({ setting, by, area: /^areas\.([^.]+)\./.exec(setting)?.[1] ?? null }))),
    areas: z.record(z.string(), area).transform((areas) => Object.entries(areas).map(([id, v]): Omit<AreaSettings, 'written' | 'isSaidForTests'> => ({ id, ...v }))),
  }
}

const KINDS: Record<string, string> = { string: 'a text', number: 'a number', int: 'a whole number', boolean: 'true or false', array: 'a list', object: 'a group of settings', record: 'a group of settings' }

/** Zod's issue in our words. Never with the value. */
function wordsOf(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'invalid_type':
      return issue.message.startsWith('Invalid input') ? `has to be ${KINDS[issue.expected] ?? issue.expected}` : issue.message
    case 'too_small':
      return issue.origin === 'string' ? 'is empty' : `has to be ${String(issue.minimum)} or more`
    case 'too_big':
      return issue.origin === 'string' ? `is longer than ${String(issue.maximum)} characters` : issue.origin === 'array' ? `has more than ${String(issue.maximum)} entries` : `has to be ${String(issue.maximum)} or less`
    case 'invalid_key':
      // Zod's own words begin with "Invalid", ours with "is"
      return issue.issues.find(({ message }) => message.startsWith('is '))?.message ?? 'is not a name that can stand here'
    case 'invalid_value':
      return issue.message.startsWith('Invalid ') ? `has to be ${issue.values.length === 1 ? '' : 'one of '}${issue.values.map((value) => JSON.stringify(value)).join(', ')}` : issue.message
    default:
      return issue.message
  }
}
const missing = (issue: { code?: string; input?: unknown; expected?: unknown }): string | undefined => {
  if (issue.code !== 'invalid_type') return undefined
  if (issue.input === undefined) return 'is missing'
  return issue.input === null ? `has nothing behind it, and has to be ${KINDS[String(issue.expected)] ?? String(issue.expected)}` : undefined
}

/** `reportInput`: whether a group has nothing in it. No message says more of it. */
const READ = { error: missing, reportInput: true } as const
const NO_SETTING = 'is not a setting'
const problemsIn = (issues: readonly z.core.$ZodIssue[]): Array<{ path: Array<string | number>; message: string }> =>
  issues.flatMap((issue) => {
    const path = issue.path.map((part) => (typeof part === 'symbol' ? String(part) : part))
    // one thing or a list of them, or one of several ways: what is wrong in the way that was meant says more than that none fits. Where the
    // schema has words of its own for that, the way that was meant is the one whose names are all there
    const isOwn = issue.code === 'invalid_union' && issue.message !== 'Invalid input'
    const isEmpty = isGroup(issue.input) && Object.keys(issue.input).length === 0
    const meant = issue.code === 'invalid_union' && !(isOwn && isEmpty) ? issue.errors.filter((errors) => !errors.some((one) => one.path.length === 0 && (isOwn || one.code === 'invalid_type'))) : []
    if (meant.length === 1) {
      const inner = problemsIn(meant[0]!)
      // Zod's own words about a pattern say nothing to an operator
      if (!isOwn || inner.every(({ message }) => !message.startsWith('Invalid '))) return inner.map((one) => ({ path: [...path, ...one.path], message: one.message }))
    }
    return issue.code === 'unrecognized_keys' ? issue.keys.map((key) => ({ path: [...path, key], message: NO_SETTING })) : [{ path, message: wordsOf(issue) }]
  })

/** The line of a field; for one that is missing, the line of the group that it belongs to. */
function lineOf(doc: Document, lines: LineCounter, path: ReadonlyArray<PropertyKey>): number | undefined {
  for (let length = path.length; length > 0; length--) {
    let node: unknown = doc.contents
    let start: number | undefined
    for (const [index, name] of path.slice(0, length).entries()) {
      if (isMap(node)) {
        const pair = node.items.find((item) => isScalar(item.key) && String(item.key.value) === String(name))
        start = pair && isScalar(pair.key) ? pair.key.range?.[0] : undefined
        node = pair?.value
      } else {
        node = doc.getIn(path.slice(0, index + 1), true)
        start = (node as { range?: [number, number, number] } | undefined)?.range?.[0]
      }
      if (start === undefined) break
    }
    if (start !== undefined) return lines.linePos(start).line
  }
  return undefined
}

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const placeOf = (place: ObjectSettings): string =>
  (place.kind === 'folder' ? place.folder : place.kind === 's3' ? `${place.endpoint ?? ''} ${place.bucket}/${place.prefix ?? ''}` : `${place.address} ${place.container}/${place.prefix ?? ''}`).replace(/\/+$/, '')
/** Of a group of settings for objects. */
const isOnePlace = (group: Record<string, unknown>): boolean => ['folder', 's3', 'azure'].filter((kind) => kind in group).length === 1

/** Which texts leave the network for the service of a cloud, an area has to say itself. */
export const withoutPlaces = (checks: unknown, kindOf: (id: string) => string | null): Array<{ path: string[]; message: string }> =>
  Object.entries(isGroup(checks) ? checks : {}).flatMap(([id, check]) => (isCloudKind(kindOf(id) ?? '') && !(isGroup(check) && 'places' in check) ? [{ path: [id, 'places'], message: 'is missing: say which texts go to this service, such as [input, to_system]' }] : []))

/** What an area names has to be a server of the file, and only one that is asked about texts has places. `kindOf`: null for no such server. */
export function problemsOfChecks(checks: Readonly<Record<string, unknown>>, kindOf: (id: string) => string | null): Array<{ path: string[]; message: string }> {
  return Object.entries(checks).flatMap(([id, check]) => {
    const kind = kindOf(id)
    if (kind === null) return [{ path: [id], message: 'is no server of "checks", beside "areas" in the settings file' }]
    const of = isGroup(check) ? check : {}
    return [
      ...(kind === 'opa' && 'places' in of ? [{ path: [id, 'places'], message: 'cannot be chosen: an OPA server is asked about every read and every action' }] : []),
      ...(!isCloudKind(kind) && 'found' in of ? [{ path: [id, 'found'], message: 'goes with the service of a cloud alone: this server says itself what follows' }] : []),
    ]
  })
}

/** What stands at a place of the file that is written with dots. The name of a start has dots itself. */
function settingAt(group: unknown, place: string): unknown {
  if (!isGroup(group)) return undefined
  if (Object.hasOwn(group, place)) return group[place]
  const names = Object.keys(group).filter((name) => place.startsWith(`${name}.`))
  return names.map((name) => settingAt(group[name], place.slice(name.length + 1))).find((found) => found !== undefined)
}
/** Why nobody can say here when this has to be renewed. */
function notToRenew(place: unknown): string | null {
  if (place === undefined) return 'names nothing in this file. Write where the secret stands, such as "signIn.clientSecret"'
  if (place === 'stored') return 'is given on a page of the Console, and its last day is said there'
  if (isGroup(place) && nameIn(place) !== null) return 'is a secret of the area with a name of its own: its day stands there, as "renewBy" of that secret'
  return isGroup(place) && ['env', 'file', ...KEY_SERVICES].some((where) => where in place) ? null : 'is no secret: a secret is written as the place where it lies, such as { env: NAME }'
}

/** What the schemas cannot say beside other mistakes: the names that somebody chose, and fields that belong together. */
function checkNames(given: Record<string, unknown>, problem: (path: string[], message: string) => void): void {
  const { objects, record, mail, models, secrets, checks, areas, renewBy } = given
  const ONE_PLACE = 'needs one of "folder", "s3" and "azure"'
  if (isGroup(objects) && !isOnePlace(objects)) problem(['objects'], ONE_PLACE)
  if (isGroup(record) && isGroup(record.copies) && !isOnePlace(record.copies)) problem(['record', 'copies'], ONE_PLACE)
  if (isGroup(mail) && ['smtp', 'microsoft365', 'folder'].filter((one) => one in mail).length !== 1) problem(['mail'], 'needs one of "smtp", "microsoft365" and "folder"')
  const needsKeyService = (path: string[], place: unknown) => {
    for (const service of KEY_SERVICES) if (isGroup(place) && service in place && !(isGroup(secrets) && service in secrets)) problem([...path, service], `needs "secrets.${service}" beside "areas": where this key service is, and how the Runtime gets in`)
  }
  for (const [id, check] of Object.entries(isGroup(checks) ? checks : {})) {
    const access = isGroup(check) && isCloudKind(String(check.kind)) && isGroup(check.access) ? check.access : {}
    for (const [name, place] of Object.entries(access)) needsKeyService(['checks', id, 'access', name], place)
  }
  for (const setting of Object.keys(isGroup(renewBy) ? renewBy : {})) {
    const message = notToRenew(settingAt(given, setting))
    if (message) problem(['renewBy', setting], message)
  }
  if (!isGroup(areas)) return
  if (Object.keys(areas).length === 0) problem(['areas'], 'needs at least one area')
  for (const field of ['areas', 'areaConnections']) if (isGroup(models) && isGroup(models[field])) for (const id of Object.keys(models[field])) if (!Object.hasOwn(areas, id)) problem(['models', field, id], 'is no area of "areas"')
  for (const [id, area] of Object.entries(areas)) {
    if (!isAreaId(id)) problem(['areas', id], 'is not the id of an area: it begins with a small letter and has small letters, digits and "-", at most 63')
    if (!isGroup(area)) continue
    if (isGroup(area.files)) for (const [index, message] of fromProblems(area.files.from, area.connections)) problem(['areas', id, 'files', 'from', index], message)
    const places = [
      ...Object.entries(isGroup(area.connections) ? area.connections : {}).flatMap(([name, connection]) => {
        const ownSecrets = isGroup(connection) && isGroup(connection.secrets) ? Object.entries(connection.secrets) : []
        const events = isGroup(connection) && isGroup(connection.events) ? connection.events : {}
        const ofEvents = ['secret', 'oldSecret'].map((field) => ({ path: ['connections', name, 'events', field], place: events[field] ?? null }))
        return [{ path: ['connections', name, 'secret'], place: isGroup(connection) ? connection.secret : null }, ...ofEvents, ...ownSecrets.map(([secret, place]) => ({ path: ['connections', name, 'secrets', secret], place }))]
      }),
      ...Object.entries(isGroup(area.events) ? area.events : {}).flatMap(([trigger, event]) => ['secret', 'oldSecret'].map((field) => ({ path: ['events', trigger, field], place: isGroup(event) ? event[field] : null }))),
      ...Object.entries(isGroup(area.hashKeys) ? area.hashKeys : {}).map(([name, place]) => ({ path: ['hashKeys', name], place })),
      ...Object.entries(isGroup(area.secrets) ? area.secrets : {}).map(([name, secret]) => ({ path: ['secrets', name, 'place'], place: isGroup(secret) ? secret.place : null })),
      { path: ['secretPlaces'], place: area.secretPlaces },
      ...Object.entries(isGroup(area.channels) ? area.channels : {}).flatMap(([kind, channel]) => Object.keys(programOf(kind)?.secrets ?? {}).map((name) => ({ path: ['channels', kind, name], place: isGroup(channel) ? channel[name] : null }))),
    ]
    for (const { path, place } of places) {
      needsKeyService(['areas', id, ...path], place)
      const named = isGroup(place) ? nameIn(place) : null
      const secret = named !== null && isGroup(area.secrets) && Object.hasOwn(area.secrets, named) ? area.secrets[named] : null
      if (isGroup(secret) && secret.purposes !== undefined && secret.purposes !== null) problem(['areas', id, ...path], isAKey(named!, Array.isArray(secret.purposes) && secret.purposes.includes('files') ? 'files' : true))
    }
    const topics = isGroup(area.content) ? area.content.topics : undefined
    const roles = isGroup(models) && isGroup(models.areas) ? models.areas[id] : undefined
    if (Array.isArray(topics) && topics.length > 0 && !(isGroup(roles) && 'judge' in roles)) problem(['areas', id, 'content', 'topics'], `needs a model that says whether a text is about them: "models.areas.${id}.judge"`)
    const only = isGroup(area.content) ? area.content.onlyTopics : undefined
    if ((isGroup(only) || (Array.isArray(only) && only.length > 0)) && !(isGroup(roles) && ('judge' in roles || EMBEDDING_ROLE in roles))) problem(['areas', id, 'content', 'onlyTopics'], NEEDS_TOPICS_SORTED)
    const judged = isGroup(area.content) ? area.content.judged : undefined
    const judges = (Array.isArray(judged) ? judged : [judged]).filter(isGroup)
    const role = judges.map(({ model }) => model).find((model) => typeof model === 'string') ?? JUDGE
    if (judges.length > 0 && !(isGroup(roles) && String(role) in roles)) problem(['areas', id, 'content', 'judged'], `${NEEDS_A_JUDGE}: "models.areas.${id}.${role}"`)
    const kindOf = (check: string) => (isGroup(checks) && isGroup(checks[check]) ? String(checks[check].kind) : null)
    for (const { path, message } of [...problemsOfChecks(isGroup(area.checks) ? area.checks : {}, kindOf), ...withoutPlaces(area.checks, kindOf)]) problem(['areas', id, 'checks', ...path], message)
    if (!isGroup(area.roles)) continue
    for (const role of Object.keys(area.roles)) if (!ROLE.test(role)) problem(['areas', id, 'roles', role], 'is not a role: small letters, digits and "-", at most 64')
    if (!('administrator' in area.roles)) problem(['areas', id, 'roles', 'administrator'], 'is missing: without an administrator nobody could give a role in this area')
  }
}

/** In development nobody but the person at this machine reaches the Runtime. So it starts with no setting that lets others in. */
function checkDevelopment(given: Record<string, unknown>, found: Partial<Settings>, problem: (path: string[], message: string) => void): void {
  if (given.development === undefined || given.development === null) return
  const { listen, address, database } = found
  if (listen && !isLoopback(listen.host.includes(':') ? `[${listen.host}]` : listen.host)) problem(['listen'], 'is not an address of this machine alone. In development the Runtime listens on 127.0.0.1 and nowhere else')
  if (address && !isLoopback(new URL(address.origin).hostname)) problem(['address'], 'is not an address of this machine alone. In development it begins with http://127.0.0.1 or http://localhost')
  if (given.signIn !== undefined && given.signIn !== null) problem(['signIn'], 'does not go together with "development", in which people come in with its key')
  if (database && database.ownerUrl === null) problem(['database', 'ownerUrl'], 'is missing: in development each start brings the tables up to date')
}

const databaseOf = (url: string): string => {
  const { hostname, port, pathname } = new URL(url)
  return `${hostname}:${port || '5432'}${pathname}`
}
/** Tests of drafts run beside the real work, and never in its database. */
function checkStudio({ studio, database }: Partial<Settings>, problem: (path: string[], message: string) => void): void {
  if (!studio) return
  if (!studio.testDatabase) {
    if (studio.orders.includes('tests')) problem(['studio', 'testDatabase'], 'is missing: for the order "tests", each run of the tests gets a new database on this server')
  } else if (database && databaseOf(studio.testDatabase.url) === databaseOf(database.url)) problem(['studio', 'testDatabase', 'url'], 'is the database of this Runtime. Tests take another one')
}

/** What the roles of an area say about their models, and the area does not allow. */
function checkModels({ models, areas = [] }: Partial<Settings>, problem: (path: string[], message: string) => void): void {
  if (!models) return
  for (const { id, features, modelLabels, modelFacts: facts, content } of areas) {
    const connections = connectionsIn(models, id)
    // a name that is written wrong keeps such a text from every model, and nobody would know why
    content.classes.forEach(({ rules }, at) => rules.forEach(({ models: may }, i) => may?.connections?.forEach((name, n) => {
      if (!Object.hasOwn(connections, name)) problem(['areas', id, 'content', 'classes', ...(content.classes.length > 1 ? [String(at)] : []), 'rules', String(i), 'models', 'connections', String(n)], `there is no connection "${name}" of a model in the settings file`)
    })))
    if (Object.keys(facts).length > 0 && !features.includes('models')) problem(['areas', id, 'modelFacts'], `is a new part of the models, which is off in this area. Write "features: [models]" in "areas.${id}" to switch it on`)
    for (const [name, { connection }] of Object.entries(facts)) if (!Object.hasOwn(connections, connection)) problem(['areas', id, 'modelFacts', name, 'connection'], `there is no connection "${connection}" in the settings file`)
    const [own] = Object.keys(models.areaConnections?.[id] ?? {})
    if (own !== undefined && !features.includes('models')) problem(['models', 'areaConnections', id, own], `is a new part of the models, which is off in this area. Write "features: [models]" in "areas.${id}" to switch it on`)
    for (const [role, chosen] of Object.entries(models.areas[id] ?? {})) {
      const at = (path: ReadonlyArray<string | number>) => ['models', 'areas', id, role, ...path.map(String)]
      const part = features.includes('models') ? null : partOfRole(connections, chosen, { isFile: true })
      if (part) problem(at(part.path), `${part.message}, which is off in this area. Write "features: [models]" in "areas.${id}" to switch it on`)
      for (const { path, message } of labelProblems(connections, chosen, modelLabels)) problem(at(path), message)
    }
  }
}

/** Of the rule about what an answer says of its own work. */
export const WORK_NEEDS_ANSWER_SOURCES = 'needs "answer_sources" under "features" of the area: this part holds what an answer says was done against what was really done'
/** Of the rule about what was asked. */
export const QUESTIONS_NEED_ANSWER_SOURCES = 'needs "answer_sources" under "features" of the area: this part holds an answer against what was asked'
export const NEEDS_ANSWER_SOURCES = 'needs "answer_sources" under "features" of the area: this part holds the sentences of an answer against what was read'
export const NEEDS_ORGANIZATION_RULES = 'needs "organization_rules" under "features" of the area: this part looks at what a text says before an agent is asked'
export const BELOW_EMAILS_NEEDS_ORGANIZATION_RULES = 'needs "organization_rules" under "features" of the area: this part writes it below each email'
export const MESSAGES_NEED_ORGANIZATION_RULES = 'needs "organization_rules" under "features" of the area: this part counts what one person gets from all agents'
export const CLASSES_NEED_ORGANIZATION_RULES = 'needs "organization_rules" under "features" of the area: this part keeps a text with a class from models, systems and people'
export const CHOSEN_NEEDS_ORGANIZATION_RULES = 'needs "organization_rules" under "features" of the area: this part finds links, dates, times, ages and the numbers of devices'
const JUDGE = 'judge'
export const NEEDS_A_JUDGE = 'needs a model that judges'
/** The role of the model that judges the rules in words. Null: there is one, or nobody asks for it. */
export const judgeMissing = ({ judged }: Pick<ContentPolicy, 'judged'>, models: object): string | null => {
  const role = judged?.model ?? JUDGE
  return judged === null || role in models ? null : role
}
export const NEEDS_TOPICS_SORTED = 'needs a model that says what a text is about: "models.judge", or "models.embedding", which is less exact'
/** Which rules of an area about its texts wait for the part `organization_rules`. */
export const fitRulesOf = ({ onlyTopics, sense, judged }: Pick<ContentPolicy, 'onlyTopics' | 'sense' | 'judged'>): Array<'onlyTopics' | 'sense' | 'judged'> => [...(onlyTopics.length > 0 ? ['onlyTopics' as const] : []), ...(sense ? ['sense' as const] : []), ...(judged ? ['judged' as const] : [])]
/** The same, with the kinds of values that this part finds, and why each is refused without it. The paths are those of `content`. */
export const waitingRules = (content: ContentPolicy): Array<{ path: string[]; message: string }> => [
  ...fitRulesOf(content).map((rule) => ({ path: [rule], message: NEEDS_ORGANIZATION_RULES })),
  ...(content.belowEmails ? [{ path: ['belowEmails'], message: BELOW_EMAILS_NEEDS_ORGANIZATION_RULES }] : []),
  ...(content.messagesToOne ? [{ path: ['messagesToOne'], message: MESSAGES_NEED_ORGANIZATION_RULES }] : []),
  ...chosenIn(content).map((path) => ({ path, message: path[0] === 'classes' ? CLASSES_NEED_ORGANIZATION_RULES : CHOSEN_NEEDS_ORGANIZATION_RULES })),
]
/** A rule that nobody holds would be a promise. */
function checkParts({ areas = [] }: Partial<Settings>, problem: (path: string[], message: string) => void): void {
  for (const { id, features, content } of areas) {
    if (content.sources && !features.includes('answer_sources')) problem(['areas', id, 'content', 'sources'], NEEDS_ANSWER_SOURCES)
    if (content.whatWasDone && !features.includes('answer_sources')) problem(['areas', id, 'content', 'whatWasDone'], WORK_NEEDS_ANSWER_SOURCES)
    if (content.everyQuestion && !features.includes('answer_sources')) problem(['areas', id, 'content', 'everyQuestion'], QUESTIONS_NEED_ANSWER_SOURCES)
    if (!features.includes('organization_rules')) for (const { path, message } of waitingRules(content)) problem(['areas', id, 'content', ...path], message)
  }
}

/** Whoever names the people waits for their page, and whoever says something about programs waits for their entries. */
function checkMemory({ areas = [] }: Partial<Settings>, problem: (path: string[], message: string) => void): void {
  for (const { id, features, memory } of areas) {
    if (features.includes('memory')) continue
    const said = [...(Object.keys(memory.people).length > 0 ? ['people'] : []), ...(isUsualFor('owners', memory) ? [] : ['owners']), ...(isUsualFor('kinds', memory) && isUsualFor('ofKind', memory) ? [] : ['kinds']), ...(['usualKinds', 'weight', 'programs', 'health'] as const).filter((name) => !isUsualFor(name, memory))]
    for (const name of said) problem(['areas', id, 'memory', name], `is a new part of the memory of agents, which is off in this area. Write "features: [memory]" in "areas.${id}" to switch it on`)
  }
}

/** An agent answers in a chat program with a conversation, so both parts have to be there. */
function checkChannels({ areas = [], signIn, development }: Partial<Settings>, problem: (path: string[], message: string) => void): void {
  for (const { id, features, forTests, channels } of areas) {
    const missing = (['channels', 'chat'] as const).filter((feature) => !features.includes(feature))
    for (const [kind, settings] of Object.entries(channels)) {
      if (missing.length > 0) problem(['areas', id, 'channels', kind], `needs ${missing.map((feature) => `"${feature}"`).join(' and ')} under "features" of the area`)
      for (const { path, message } of channelProblems(kind, settings, { issuer: signIn?.issuer ?? null, forTests: forTests || Boolean(development) })) problem(['areas', id, 'channels', kind, ...path], message)
    }
  }
}

/** What is wrong with an area in which agents of this one are improved. Null: nothing. */
export function problemOfImproving(areas: ReadonlyArray<Pick<AreaSettings, 'id' | 'forTests'>>, id: string, improvesIn: string | false): string | null {
  if (improvesIn === false) return null
  if (improvesIn === id) return 'names this area itself. A change is only tried in another one, which is for tests'
  const other = areas.find((area) => area.id === improvesIn)
  return other ? (other.forTests ? null : `"${improvesIn}" is for real work. A change is only tried in an area with "forTests"`) : `there is no area "${improvesIn}"`
}

function checkImproving({ areas = [], studio }: Partial<Settings>, problem: (path: string[], message: string) => void): void {
  for (const { id, features, forTests, improvesIn } of areas) {
    if (improvesIn === false) continue
    const wrong = (forTests ? 'has no work of its own: this area is for tests itself' : problemOfImproving(areas, id, improvesIn)) ?? (features.includes('quality') ? null : 'needs "quality" under "features" of the area') ?? (studio ? null : 'needs "studio": nobody else asks for it')
    if (wrong) problem(['areas', id, 'improvesIn'], wrong)
  }
}

/** An alert that asks about a part which is off would never come, and nobody would know why. */
function checkAlerts({ areas = [], development }: Partial<Settings>, problem: (path: string[], message: string) => void): void {
  for (const { id, features, alerts, budgets } of areas) {
    for (const [name, budget] of Object.entries(budgets)) for (const { path, message } of tellProblems(budget, features)) problem(['areas', id, 'budgets', name, ...path.map(String)], message)
    for (const [name, rule] of Object.entries(alerts)) {
      if (!features.includes('alerts')) problem(['areas', id, 'alerts', name], 'needs "alerts" under "features" of the area')
      for (const { path, message } of alertProblems(rule, features, { plain: Boolean(development) })) problem(['areas', id, 'alerts', name, ...path.map(String)], message)
    }
  }
}

/** A report that nobody makes would never come, and nobody would know why. */
function checkReports({ areas = [], development }: Partial<Settings>, problem: (path: string[], message: string) => void): void {
  for (const { id, features, reports } of areas) {
    for (const [name, planned] of Object.entries(reports)) {
      if (!features.includes('usage')) problem(['areas', id, 'reports', name], 'needs "usage" under "features" of the area')
      for (const { path, message } of problemsOfPlanned(planned, { plain: Boolean(development) })) problem(['areas', id, 'reports', name, ...path.map(String)], message)
    }
  }
}

/** A schedule that nobody looks after would go on as its package says, and nobody would know why. */
function checkSchedules({ areas = [] }: Partial<Settings>, problem: (path: string[], message: string) => void): void {
  for (const { id, features, schedules } of areas) {
    if (!features.includes('schedules')) for (const name of Object.keys(schedules)) problem(['areas', id, 'schedules', name], 'needs "schedules" under "features" of the area')
  }
}

/** Events that come to an address of which nobody here knows would be refused, and nobody would know why. */
function checkEventAddresses({ areas = [], clientCertificateHeader }: Partial<Settings>, problem: (path: string[], message: string) => void): void {
  for (const { id, features, eventAddresses } of areas) {
    for (const [name, { sign }] of Object.entries(eventAddresses)) {
      if (!features.includes('event_addresses')) problem(['areas', id, 'eventAddresses', name], 'needs "event_addresses" under "features" of the area')
      if ('certificate' in sign ? sign.certificate : sign.form === 'certificate') if (!clientCertificateHeader) problem(['areas', id, 'eventAddresses', name, 'sign'], 'needs "clientCertificateHeader": the header in which your proxy hands on the certificate of the sender')
    }
  }
}

/** Of the text of a settings file. */
export const digestOfSettings = (text: string): string => createHash('sha256').update(text).digest('hex')

interface ReadGroups {
  /** As it stands in the file. */
  given: Record<string, unknown>
  /** The groups without a mistake. */
  found: Record<string, unknown>
  problems: SettingsProblem[]
  problem(path: ReadonlyArray<PropertyKey>, message: string): void
}

/** Reads the text of a settings file, group by group. Throws when it is no file of settings at all; everything else that is wrong is in `problems`. */
export function readGroups(text: string, known: Record<string, z.ZodType>): ReadGroups {
  const lines = new LineCounter()
  // YAML 1.2: "no" and "off" stay words, and a key that is there twice is an error
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false })
  if (doc.errors.length > 0) {
    // the parser's own message can quote the text
    throw new SettingsError(doc.errors.slice(0, 20).map((err) => ({ field: 'the file', line: lines.linePos(err.pos[0]).line, message: err.code === 'DUPLICATE_KEY' ? 'has the same setting twice' : `is not valid YAML (${err.code.toLowerCase().replaceAll('_', ' ')})` })))
  }
  let value: unknown
  try {
    value = doc.toJS({ maxAliasCount: 100 })
  } catch {
    throw new SettingsError([{ field: 'the file', message: 'is not valid YAML (its aliases do not end)' }])
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new SettingsError([{ field: 'the file', message: 'has no settings' }])

  const given = value as Record<string, unknown>
  const problems: SettingsProblem[] = []
  const problem = (path: ReadonlyArray<PropertyKey>, message: string) => void problems.push({ field: path.map(String).join('.'), line: lineOf(doc, lines, path), message })
  for (const name of Object.keys(given)) {
    if (name in known) continue
    const meant = nearest(name, Object.keys(known))
    problem([name], meant === null ? NO_SETTING : `${NO_SETTING}. Do you mean ${JSON.stringify(meant)}?`)
  }

  // each part for itself, so that a mistake in one does not hide those in another
  const found: Record<string, unknown> = {}
  for (const [name, schema] of Object.entries(known)) {
    if (name === 'signIn' && (given.development ?? null) !== null) {
      found.signIn = null
      continue
    }
    const read = schema.safeParse(given[name], READ)
    if (read.success) found[name] = read.data
    else
      for (const { path, message } of problemsIn(read.error.issues)) {
        const meant = message === NO_SETTING ? nearest(String(path.at(-1)), namesAt(schema, path.slice(0, -1), given[name])) : null
        problem([name, ...path], meant === null ? message : `${message}. Do you mean ${JSON.stringify(meant)}?`)
      }
  }
  return { given, found, problems, problem }
}

/** The settings that the file has for an area, without those that it only names, such as `content:` with nothing behind it. */
function writtenOf(given: Record<string, unknown>, id: string): string[] {
  const { areas, models } = given
  const area = isGroup(areas) && isGroup(areas[id]) ? areas[id] : {}
  const roles = isGroup(models) && isGroup(models.areas) && isGroup(models.areas[id]) ? models.areas[id] : {}
  const names = (group: Record<string, unknown>) => Object.keys(group).filter((name) => (group[name] ?? null) !== null)
  return [...names(area), ...names(roles).map((role) => `models.${role}`)]
}

/** Reads one value as the settings file has it, for whoever gets one from another place. No problem repeats the value. */
export function readValue<Value>(schema: z.ZodType<Value>, value: unknown): { ok: true; value: Value } | { ok: false; problems: Array<{ path: Array<string | number>; message: string }> } {
  const read = schema.safeParse(value, READ)
  return read.success ? { ok: true, value: read.data } : { ok: false, problems: problemsIn(read.error.issues) }
}

/** Reads the text of a settings file. Throws a `SettingsError` with everything that is wrong. */
export function parseSettings(text: string, source: SettingsSource): Settings {
  const { given, found, problems, problem } = readGroups(text, schemas(source))
  checkNames(given, problem)
  const settings = { file: source.file ?? null, fileDigest: source.file === undefined ? null : digestOfSettings(text), folder: source.folder, ...found } as unknown as Settings
  checkDevelopment(given, settings, problem)
  checkStudio(settings, problem)
  checkModels(settings, problem)
  checkMemory(settings, problem)
  checkParts(settings, problem)
  checkChannels(settings, problem)
  checkAlerts(settings, problem)
  checkReports(settings, problem)
  checkImproving(settings, problem)
  checkSchedules(settings, problem)
  checkEventAddresses(settings, problem)
  checkGrpc(settings, problem)
  if (problems.length === 0 && settings.record.copies && placeOf(settings.record.copies) === placeOf(settings.objects)) {
    problem(['record', 'copies'], 'is the same place as "objects": it has to be another one, which the administrator of the database cannot change')
  }
  if (problems.length > 0) throw new SettingsError(problems)
  settings.areas = settings.areas.map((area) => ({ ...area, isSaidForTests: area.forTests, replyTo: area.replyTo ?? settings.mail?.replyTo ?? null, written: writtenOf(given, area.id) }))
  return settings.development ? { ...settings, areas: settings.areas.map((area) => ({ ...area, forTests: true, connections: area.connections.map((one) => ({ ...one, forTests: true })) })) } : settings
}

/** The text of a file with settings. */
export function settingsText(path: string): string {
  let bytes: Buffer
  try {
    bytes = readFileSync(path)
  } catch (err) {
    throw new SettingsError([{ field: path, message: `cannot be read (${(err as NodeJS.ErrnoException).code ?? 'unknown error'})` }])
  }
  // as some editors and a shell of Windows write a file: read as UTF-8 it would only have "no settings"
  if (bytes.subarray(0, 4).includes(0) || ['fffe', 'feff'].includes(bytes.toString('hex', 0, 2))) throw new SettingsError([{ field: 'the file', message: 'is written in UTF-16: save it as UTF-8' }])
  return bytes.toString('utf8')
}

export function readSettings(path: string, env: Record<string, string | undefined>): Settings {
  return parseSettings(settingsText(path), { file: resolve(path), folder: dirname(resolve(path)), env })
}
