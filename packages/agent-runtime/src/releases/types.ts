/** Installed releases and what people do with them (RTM-6). docs/agents/releases.md is the page. */
import type { MailKind } from '@nexgile/agent-spec/mails'
import type { KeyPurpose } from '@nexgile/agent-spec/protect'
import type { ReleaseRefusal, TrustedKey } from '@nexgile/agent-spec/release'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ConnectionChoices } from '../connection-choices/index.ts'
import type { AccountNeed, Clock } from '../contracts/index.ts'
import type { AccessNeed } from '../identity/needs.ts'
import type { Consequences, OtherNeed } from '../others/index.ts'
import type { ModelChoice } from '../models/index.ts'
import type { AreaActor, AreaTx, ReleaseRow, Store } from '../store/index.ts'
import type { StudioTrust } from '../studio-trust/index.ts'
import type { AreaModels, TestsReason } from './tests-of.ts'

/** The bytes of the largest release: a package of 20 MB and a test report of 10 MB, not smaller by the packing, with their names. */
export const LARGEST_RELEASE = 34 * 1024 * 1024

/** Why a file is not installed: a reason of `verifyRelease`, or one of the area. The words are stored, so they never change. */
export type InstallRefusal = ReleaseRefusal | 'version_taken' | 'code_not_allowed'

/** What is wrong in a file of a release that somebody signed all the same. `fix` says how it is repaired, when the check of packages found it. */
export interface ReleaseProblem {
  file: string
  line?: number
  column?: number
  code: string
  message: string
  fix?: string
}

export interface LabelsMissing {
  role: string
  /** Who asks for them. */
  agent: string
  /** What the first model of the role lacks. */
  labels: string[]
}

/** A model that calls no tools, as its maker says, for an agent that has some. */
export interface ToolsMissing {
  role: string
  agent: string
  connection: string
  model: string
}

/** What a release asks for and the area does not have. */
/** Enough for a form to begin with. `actions` and `starts`: of a ready connection, what this release does there and waits for, so that nobody has to allow more. */
export interface MissingSystem {
  connection: string
  kind: string
  /** The system of the catalogue. */
  app?: string
  /** Whose account the package wants: that of the person for whom it works, or one of its own. */
  access?: 'person' | 'itself'
  actions?: string[]
  starts?: string[]
}
export interface Missing {
  /** Names of `connections.yaml` that nobody has set up in the area, or only as another kind. */
  connections: string[]
  /** What each of them is in the package, so that a form for it can begin with that. Not there when none is missing. */
  systems?: MissingSystem[]
  /** Roles of `models.yaml` that agents use and that have no model in the settings of the area. */
  models: string[]
  /** Roles whose models all lack a label that an agent asks for (`model_labels`): none of them would answer for it. */
  labels: LabelsMissing[]
  /** Models that call no tools, where an agent has some. A good test of the area counts more than what the maker says. */
  tools: ToolsMissing[]
  /** Roles that only stand in for a model. Without them it works, and nothing answers when that model is away. */
  reserves: string[]
  /** Keys of the area that its steps `protect` name and that are not there, or not for what they do. Those steps fail until an administrator makes them. */
  keys: string[]
  /** Its agents and workflows that call a system and may not: without access each of these calls is refused. In an area for tests nobody needs it. */
  access: AccessNeed[]
  /** Parts of the Runtime that it uses and that are switched off in the area (`areas.<id>.features`), by their names in the settings. */
  features: string[]
  /** Accounts at business systems that somebody has to connect first, or that may not do what the release does. Its steps with them fail until then. */
  accounts: AccountNeed[]
  /** What the area does not allow of the emails in the words of the package and of the people outside whom it asks. Null: nothing. Without it, people of the area are asked, by an email that only says that something waits. */
  asks: AsksNeed | null
  /** Knowledge bases of the area in which it cannot search. */
  bases: BaseNeed[]
  /** Flows and agents of other packages that it uses and does not get here (docs/agents/other-packages.md). */
  others: OtherNeed[]
}

export interface AsksNeed {
  /** The area does not have this part at all. */
  isOff: boolean
  /** Kinds of values that the package wants to write into emails: `amount`, `person`, `text`. */
  kinds: MailKind[]
  /** Domains of the addresses that stand in the package itself. Those from a case are known only when it asks. */
  domains: string[]
  /** It asks people outside, and the area allows no domain yet. */
  hasNoDomain: boolean
  /** Designs of the organisation that it names and that are not here (STP-3). Its emails have the one that the area has chosen. */
  designs: string[]
}

/** A knowledge base that a package names and cannot use as it wants to. */
export interface BaseNeed {
  base: string
  /** The connections of the package that lead there. */
  connections: string[]
  /**
   * `not_there`: nobody has made it. `not_open`: it does not name this package as one that may search in it. Until then the release is not
   * activated. `not_approved`: the package decides by it, and nobody has approved what stands there now, or the base asks for no approval. Its
   * searches for a decision find nothing that they may use. `not_for_them`: people with `roles` may write to an agent of it, or start a workflow,
   * that searches there with their rights, and they may not search in the base. It works, and answers them from none of its documents.
   * `takes_nothing`: a workflow of the package brings documents there, and the base does not name the package as one whose workflows may.
   * Those steps end with a problem until it does. `no_label`: the package searches in all bases with a label, which stands in `base`, and there is
   * none in which it may search: the release is not activated. `not_in_all`: the base is searched as one with others, and people with `roles` find
   * something in these and nothing in this one. That is right for a base that they shall not read.
   */
  why: 'not_there' | 'not_open' | 'not_approved' | 'not_for_them' | 'not_in_all' | 'takes_nothing' | 'no_label'
  /** With `not_for_them` and `not_in_all` those people. With `not_there` everybody who will need the right to search in it. */
  roles?: string[]
}

/** Without these a release is not activated. */
export const STOPS_BASE: ReadonlySet<BaseNeed['why']> = new Set(['not_there', 'not_open', 'no_label'])

export type InstallResult =
  /** `isNew: false`: exactly this release was there already. */
  | { kind: 'installed'; isNew: boolean; release: ReleaseRow; missing: Missing }
  | { kind: 'refused'; reason: InstallRefusal; message: string; file?: string; problems?: readonly ReleaseProblem[] }

export type ChangeRefusal =
  | 'not_found'
  | 'reason_unusable'
  /** Nobody trusts the key any more that signed it. */
  | 'release_revoked'
  | 'missing_connections'
  | 'missing_models'
  | 'missing_labels'
  | 'missing_tools'
  | 'missing_features'
  | 'missing_bases'
  /** A flow or an agent of another package that it uses is not as it expects. `about` says which, and why. */
  | 'missing_packages'
  /** It uses packages of which no release is active here that it takes. With `isConfirmed` it is activated all the same: they can come later. */
  | 'packages_later'
  /** Other packages use this one, and would not get what they expect any more. `about` has them. */
  | 'breaks_others'
  /** Other packages use this release, and would get none. `about` has them. With `isConfirmed` it is retired all the same. */
  | 'used_by_others'
  /** It has scripts, and no code runs in this area. */
  | 'code_not_allowed'
  /** Its tests did not pass, or they are no proof in this area. `reasons` says why. */
  | 'tests_not_passed'
  /** Somebody else was faster. `active` says which release is active now. */
  | 'another_is_active'
  /** It cannot be read any more. */
  | 'release_unusable'
  /** Runs of it are kept, or it is active. */
  | 'in_use'

export type Refused = {
  kind: 'refused'
  reason: ChangeRefusal
  message: string
  /** The connections, roles, parts or knowledge bases that are missing. */
  names?: string[]
  /** Other packages, each with a sentence about it. */
  about?: Array<{ package: string; message: string }>
  reasons?: TestsReason[]
  active?: ReleaseRow | null
}
export type ActivateResult = { kind: 'active'; release: ReleaseRow; before: ReleaseRow | null; missing: Missing; /** What an operator who steps back should know about its tests. */ warnings: TestsReason[]; /** Packages that go on with an older release of this one. */ stay: Consequences['stay'] } | Refused
export type RetireResult = { kind: 'retired'; release: ReleaseRow; openRuns: number } | Refused
export type RemoveResult = { kind: 'removed' } | Refused

/** Whoever does it: a person, a program with an access key, or the Runtime itself for the watched folder. */
export interface By {
  actor: AreaActor
  /** Why, in the words of a person. It stays in the record of the area. */
  reason: string
}

/** Somebody has read which packages use this one, or which it lacks, and wants it all the same. */
export interface Confirmed {
  isConfirmed?: boolean
}

export interface ReleasesOptions {
  store: Store
  clock: Clock
  /** The keys of the settings, the revoked ones too. */
  keys: readonly TrustedKey[]
  /** The keys that people trust on a page (FIN-6). They can be others with each call. Left out: only those of the settings count. */
  pageKeys?: Pick<StudioTrust, 'trusted' | 'known' | 'seen' | 'look'>
  /** The model that does the work of each role in the area. */
  models(areaId: string): AreaModels
  /** What the model of this role lacks of these labels, the first one of a list. Without it, nobody looks. */
  lacksLabels?(areaId: string, role: string, labels: readonly string[]): readonly string[]
  /** The models of this role that call no tools, as their maker says. Without it, nobody looks. */
  withoutTools?(tx: AreaTx, role: string): Promise<ReadonlyArray<Pick<ModelChoice, 'connection' | 'model'>>>
  /** What one unit of a currency is worth, by the settings. Without it, nobody looks for the currencies of the budgets. */
  dollarsFor?(currency: string): string | null
  /** The parts that are switched on in the area. Without it, nobody looks for those that a package needs, and no area has emails in own words (`flows`). */
  features?(areaId: string): readonly string[]
  /** Why no code runs in this area, or null. Without it, nobody asks: the tests of a package have an area of their own, and a script without a box fails there by itself. */
  whyNoCode?(areaId: string): Promise<string | null>
  /** What of the accounts at business systems is missing for this package. Without it, nobody looks. */
  accounts?(tx: AreaTx, pkg: AgentPackage): Promise<AccountNeed[]>
  /** Hears that a release was installed, activated, retired or deleted here. */
  onChange?(areaId: string): void
  /** In an area for tests, a release without a test report is installed and activated too, and nobody looks at one that is there. */
  isForTests(areaId: string): boolean
  /** Connections that an area for tests goes without: a release that names one is activated all the same. */
  leftOut?(areaId: string): readonly string[]
  /** Several connections under one name of a package. Then the name itself does not have to be there: each choice has to. */
  choices?(areaId: string): ConnectionChoices
  /** Whether an area has a key with this name for steps that encrypt or sign. Without it, nobody looks. */
  hasKey?(areaId: string, name: string, purpose: KeyPurpose): boolean
  /** Only for the tests of a package: what the runs of this area take instead of the package. All tests install the same release, and each adds its start. */
  inTest?(areaId: string, pkg: AgentPackage): AgentPackage
  /** Aborted when the program ends: whoever waits for a release is let go. */
  closing?: AbortSignal
}
