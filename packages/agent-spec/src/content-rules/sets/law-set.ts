/**
 * What a ready set of rules for a law or a standard is made of (SAF-8, GRD-1, docs/agents/rules-for-laws.md). A set says for each rule where it stands
 * in the law, what it switches on, which setting it needs, what only a person can answer, and what in the record of a Runtime proves it. The words are
 * in the text files of Studio, under `studio.contentRules.sets.of.<set>`, and those of the abilities that several standards share under
 * `studio.contentRules.sets.can.<ability>`.
 */
import type { RuleExample } from '../examples.ts'
import type { OrganizationRules } from '../rules.ts'
import type { MarkRule, OrderMark } from '../words.ts'
import type { AreaFactId, Bound } from './facts.ts'

/** The ids are stored in the rules of organisations and stand in signed files, so they never change. They stand here in the order of the page. */
export const LAW_SET_IDS = ['soc2', 'iso-27001', 'pci-dss', 'ccpa', 'fedramp', 'mas', 'pdpa-sg', 'privacy-au', 'ism', 'pspf', 'irap', 'eu-ai-act', 'gdpr', 'hipaa', 'finance', 'fair'] as const
export type LawSetId = (typeof LAW_SET_IDS)[number]
export const isLawSetId = (id: string): id is LawSetId => LAW_SET_IDS.some((one) => one === id)

/**
 * What in the record of an area proves a rule: how many events of these types stand there, with the time of the first and of the last one. `lists`: the
 * signed lists over the record itself. The words go over the link from a Runtime, so they never change.
 */
export const PROOFS = {
  /** What each run did: every model that was asked, and every action. */
  runs: ['run.started', 'model.called', 'action.asked'],
  /** Each yes and each no of a person, with their name. */
  approvals: ['approval.said'],
  /** What people answered. */
  answers: ['question.answered'],
  /** Which rule decided, and why. */
  decisions: ['rule.decided'],
  /** Runs, agents and areas that somebody stopped. */
  stops: ['run.stopped', 'stop.set'],
  /** A class of information, such as PROTECTED, that a case got, and each question about a lower one that somebody has decided. */
  classes: ['case.classed', 'case.class_decided'],
  /** Texts in which the content checks found something. */
  texts: ['content.checked'],
  /** An action of which nobody knew whether it had happened, one that was looked for so that it is not sent twice, a mail that came back, and work that was tried again. */
  faults: ['action.unknown', 'action.looked_for', 'action.came_back', 'step.retried'],
  /** Releases that came into use, each with its tests and who approved it. */
  releases: ['release.activated'],
  /** Who got a role and who lost it. */
  roles: ['role.given', 'role.taken'],
  /** What was deleted for a person who asked for it. */
  deleted: ['case.forgotten'],
  /** What people asked about their own data, what they were answered, and that somebody has said no to agents or taken it back: never who they are. */
  requests: ['request.received', 'request.answered', 'no.said', 'no.ended'],
  /** Each setting that somebody changed, with who, when and why, and each start of the program with another settings file. */
  settings: ['setting.changed', 'settings_file.changed'],
  /** Keys and passwords that were made, renewed or ended: of programs, of everything that is connected, and the one that encrypts. */
  keys: [
    'key.created', 'key.revoked', 'connection.secret_stored', 'connection.old_secret_ended', 'connection.secret_removed', 'model_connection.key_stored', 'model_connection.key_removed', 'channel.secret_stored', 'channel.secret_removed',
    'memory.service_key_stored', 'memory.service_key_removed', 'webhook.secret_renewed', 'event_address.secret_made', 'event_address.old_secret_ended', 'alert.secret_stored', 'alert.secrets_removed',
    'encryption_key.changed',
  ],
  lists: [],
  /** Each time that somebody signed in. They stand in a table of their own, and not in the record. */
  sign_ins: [],
} as const satisfies Record<string, readonly string[]>
export type ProofId = keyof typeof PROOFS
/** Under this word a Runtime counts the sign-ins of the people of an area among its events, because they are none of the record. */
export const SIGN_IN = 'person.signed_in'
/** What a Runtime counts for a kind of proof. */
export const typesOfProof = (kind: ProofId): readonly string[] => (kind === 'sign_ins' ? [SIGN_IN] : PROOFS[kind])
/** What stands in the record of a run, and goes with it when the time of the record is over. The others stay. */
export const GONE_WITH_RUNS: ReadonlySet<ProofId> = new Set<ProofId>(['runs', 'approvals', 'answers', 'decisions', 'stops', 'classes', 'texts', 'faults'])
export const PROOF_IDS = Object.keys(PROOFS) as ProofId[]
/** By these the runs of an area are found (`proof` of `runs.list`): whoever reads that something was found in 12 texts goes on to their cases. */
export const PROOFS_OF_RUNS = ['texts', 'approvals', 'answers', 'decisions', 'stops', 'classes', 'faults'] as const satisfies readonly ProofId[]
export type ProofOfRuns = (typeof PROOFS_OF_RUNS)[number]

/**
 * What counts as an exception among them: an event that shows that something did not work as the rule says. For the others nothing in the record could be
 * one, and a report says so instead of "0".
 *
 * - `texts`: a check could not look at all of a text, or a server was away, and the text went on
 * - `approvals`: an action that needed a yes was done without one
 * - `faults`: nobody knows whether an action has happened
 * - `releases`: one came into use without a report of its tests
 * - `settings`: it was changed in the settings file, so the record cannot name a person
 * - `lists`: the check of the record found something that does not fit
 * - `sign_ins`: somebody came in whose account was closed
 */
export const PROOFS_WITH_EXCEPTIONS = ['texts', 'approvals', 'faults', 'releases', 'settings', 'lists', 'sign_ins'] as const satisfies readonly ProofId[]
export type ProofWithExceptions = (typeof PROOFS_WITH_EXCEPTIONS)[number]
export const hasExceptions = (kind: ProofId): kind is ProofWithExceptions => PROOFS_WITH_EXCEPTIONS.some((one) => one === kind)

/** Who can say whether a rule is kept. */
export type RuleHeldBy =
  /** The rules for texts: what the set switches on holds, or something stricter. */
  | { by: 'texts'; adds: OrganizationRules; /** Sentences that show it, looked at with the real checks. */ examples: readonly RuleExample[] }
  /** The program, for every agent. Nobody can switch it off. */
  | { by: 'program' }
  /** Only a person can answer. `again`: after so many days the answer is old, and somebody has to look once more. */
  | { by: 'person'; again?: number }
  /**
   * Each area says for how many days its record stays. `least`: as long as the law wants it. `ends`: it does not stay for ever. `own`: the standard names
   * no number, so an organisation may write one of its own in place of this one.
   */
  | { by: 'days'; least: number; own?: true }
  | { by: 'days'; ends: true }
  /** Something else of an area that its Runtime tells as a number: a setting, its people, its keys. */
  | ({ by: 'fact'; fact: AreaFactId; own?: true } & Bound)
  /** Each project with a release has a test that compares groups, and finds none that is treated differently. Of the others a person says that they decide nothing about people. */
  | { by: 'groups' }

export interface LawRule {
  /** A word that never changes: the answers of people are stored beside it. */
  id: string
  /** Where it stands, as the law counts: "Article 14(4)(e)". */
  place: string
  /** The page of the law itself. */
  url: string
  held: RuleHeldBy
  proof: readonly ProofId[]
  /** Of a standard: the points that it meets, as the standard counts them. `place` is all of them in one line. */
  points?: readonly string[]
  /** The words are those of an ability that several standards share, and the id of the rule is its name. */
  isShared?: true
  /** The test of Nexgile OpenCode that shows it: the file in the repository, and the name of the test. */
  test: { file: string; name: string }
}

export interface LawSet {
  id: LawSetId
  /** It grows by one when a rule is added or another one than before. What an organisation has approved does not change by it. */
  edition: number
  /** The law as the set was written after it, a day: a law that changed later may ask for more. */
  asOf: string
  rules: readonly LawRule[]
  /** Something that nobody may overlook stands above its rules: what the set does not say. The words are under `studio.contentRules.sets.of.<set>.note`. */
  hasNote?: true
  /** Of a standard: every point of it, so that nobody has to ask what became of one. */
  points?: StandardPoints
}

export interface StandardPoints {
  /** The edition of the standard, in its own words, such as "4.0.1, June 2024". */
  edition: string
  /** Every point, in the order of the standard. */
  all: readonly string[]
  /** Those that have nothing to do with agents and with this product, such as the doors of a building. */
  notTouched: ReadonlySet<string>
}

/** The same test shows of every question that nobody counts it as kept before a person has answered. */
export const ASKED_TEST = { file: 'packages/agent-spec/src/content-rules/__tests__/sets.test.ts', name: 'a question that nobody has answered is never counted as kept' } as const

/** What looks like a hidden order makes the next change of the case wait for a person. */
export const NO_ORDERS: Record<OrderMark, MarkRule> = { speaks_to_model: 'approval', invisible_characters: 'approval', unseen_text: 'approval', coded_part: 'approval', foreign_sign: 'approval' }
