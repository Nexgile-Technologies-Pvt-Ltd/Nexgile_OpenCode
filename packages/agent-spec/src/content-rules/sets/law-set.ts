/**
 * What a ready set of rules for a law is made of (SAF-8, docs/agents/rules-for-laws.md). A set says for each rule where it stands in the law, what
 * it switches on, what only a person can answer, and what in the record of a Runtime proves it. The words are in the text files of Studio,
 * under `studio.contentRules.sets.of.<set>`.
 */
import type { RuleExample } from '../examples.ts'
import type { OrganizationRules } from '../rules.ts'
import type { MarkRule, OrderMark } from '../words.ts'

/** The ids are stored in the rules of organisations and stand in signed files, so they never change. */
export const LAW_SET_IDS = ['eu-ai-act', 'gdpr', 'hipaa', 'finance', 'fair'] as const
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
  /** Texts in which the content checks found something. */
  texts: ['content.checked'],
  /** An action that is not sent twice after a fault, and work that was tried again. */
  faults: ['action.looked_for', 'step.retried'],
  /** Releases that came into use, each with its tests and who approved it. */
  releases: ['release.activated'],
  /** Who got a role and who lost it. */
  roles: ['role.given', 'role.taken'],
  /** What was deleted for a person who asked for it. */
  deleted: ['case.forgotten'],
  lists: [],
} as const satisfies Record<string, readonly string[]>
export type ProofId = keyof typeof PROOFS
/** What stands in the record of a run, and goes with it when the time of the record is over. The others stay. */
export const GONE_WITH_RUNS: ReadonlySet<ProofId> = new Set<ProofId>(['runs', 'approvals', 'answers', 'decisions', 'stops', 'texts', 'faults'])
export const PROOF_IDS = Object.keys(PROOFS) as ProofId[]
/** By these the runs of an area are found (`proof` of `runs.list`): whoever reads that something was found in 12 texts goes on to their cases. */
export const PROOFS_OF_RUNS = ['texts', 'approvals', 'answers', 'decisions', 'stops', 'faults'] as const satisfies readonly ProofId[]
export type ProofOfRuns = (typeof PROOFS_OF_RUNS)[number]

/** Who can say whether a rule is kept. */
export type RuleHeldBy =
  /** The rules for texts: what the set switches on holds, or something stricter. */
  | { by: 'texts'; adds: OrganizationRules; /** Sentences that show it, looked at with the real checks. */ examples: readonly RuleExample[] }
  /** The program, for every agent. Nobody can switch it off. */
  | { by: 'program' }
  /** Only a person can answer. */
  | { by: 'person' }
  /** Each area says for how many days its record stays. `least`: as long as the law wants it. `ends`: it does not stay for ever. */
  | { by: 'days'; least: number }
  | { by: 'days'; ends: true }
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
}

/** The same test shows of every question that nobody counts it as kept before a person has answered. */
export const ASKED_TEST = { file: 'packages/agent-spec/src/content-rules/__tests__/sets.test.ts', name: 'a question that nobody has answered is never counted as kept' } as const

/** What looks like a hidden order makes the next change of the case wait for a person. */
export const NO_ORDERS: Record<OrderMark, MarkRule> = { speaks_to_model: 'approval', invisible_characters: 'approval', unseen_text: 'approval', coded_part: 'approval', foreign_sign: 'approval' }
