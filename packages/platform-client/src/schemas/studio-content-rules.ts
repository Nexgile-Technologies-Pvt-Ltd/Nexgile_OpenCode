/**
 * The content rules of the whole organisation (SAF-1, docs/agents/content-rules.md): what no agent of the company may take in or give out.
 * Somebody writes a version, somebody else approves it, and it is signed like a release. Every connected Runtime hears of it over the link that
 * it opens itself, and an area there can be stricter, never looser. For a Runtime without a connection the signed file can be taken.
 *
 * There is one draft at a time. Its number is the one after the newest version, and `revision` counts how often it was changed: whoever saves,
 * asks or approves names the draft and the change of it that they saw, because the number of a draft that was thrown away comes again. A version that was signed never changes. Going back is a new version with the old content.
 *
 * Under /api/v1/orgs/:orgId/studio, all of it behind the switch `studio.gaps.saf`:
 *
 * GET    /content-rules                              studio.contentRules.page        studio.project.view
 * GET    /content-rules/versions                     studio.contentRules.versions    studio.project.view
 * GET    /content-rules/versions/:number             studio.contentRules.version     studio.project.view
 * GET    /content-rules/versions/:number/file        studio.contentRules.file        studio.project.view
 * PUT    /content-rules/draft                        studio.contentRules.save        studio.runtime.manage
 * POST   /content-rules/draft/back                   studio.contentRules.goBack      studio.runtime.manage
 * POST   /content-rules/draft/discard                studio.contentRules.discard     studio.runtime.manage
 * POST   /content-rules/draft/ask                    studio.contentRules.ask         studio.runtime.manage
 * POST   /content-rules/draft/withdraw               studio.contentRules.withdraw    studio.runtime.manage
 * POST   /content-rules/draft/approve                studio.contentRules.approve     studio.release.approve   a second person, signed in lately
 * POST   /content-rules/draft/refuse                 studio.contentRules.refuse      studio.release.approve
 * GET    /content-rules/draft/statement              studio.contentRules.statement   studio.runtime.manage    the bytes to sign, for a key that stays with the customer
 * POST   /content-rules/draft/sign                   studio.contentRules.sign        studio.runtime.manage    signed in lately
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_KEY_HOLDERS, STUDIO_REVIEW_REFUSALS } from './studio-releases.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'
import { STUDIO_RUNTIME_LIMITS, STUDIO_RUNTIME_STATES } from './studio-runtimes.ts'

export const STUDIO_CONTENT_RULES_LIMITS = {
  /** Characters of why a version is as it is, and of what the reviewer says. */
  words: 2_000,
  /** Characters of the rules of a version as JSON: `RULES_MOST` of `@nexgile/agent-spec/content-rules`. */
  rulesChars: 1_000_000,
  requestBytes: 6 * 1024 * 1024,
  /** Versions on one page of the list. */
  page: 50,
  number: 1_000_000_000,
  /** Lines of a difference that one answer names. The rest is counted. */
  changes: 500,
  /** Different people who wrote one version. */
  writers: 50,
  /** Approving and signing need a sign-in that is not older. */
  recentMinutes: 15,
} as const
const L = STUDIO_CONTENT_RULES_LIMITS

const Count = z.number().int().min(0)
const RulesNumber = z.number().int().min(1).max(L.number)
const Revision = z.number().int().min(1)
const Digest = z.string().regex(/^[0-9a-f]{64}$/)
const Words = z.string().trim().min(1).max(L.words).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
const Signature = z.string().min(1).max(88).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'must be base64')
const By = z.strictObject({ by: StudioPerson.nullable(), at: Timestamp })
const ByWithWords = By.extend({ words: z.string() })
/** Of so many examples so many are broken, and of so many nobody could say. */
const ExamplesThen = z.strictObject({ of: Count, broken: Count, notRun: Count })
export type StudioRuleExamplesThen = z.infer<typeof ExamplesThen>

/**
 * The rules as `OrganizationRules` of `@nexgile/agent-spec/content-rules` says them. The service checks them, and says of each that is wrong
 * where it stands. For whoever may only read, a list of words that is marked as secret has `hidden` in place of its words.
 */
export const StudioContentRulesText = z.record(z.string(), z.unknown())
export type StudioContentRulesText = z.infer<typeof StudioContentRulesText>

/** `asked`: it waits for a second person. `approved`: it waits for the signature, because the key is not in Studio. */
export const STUDIO_CONTENT_RULES_STATES = ['draft', 'asked', 'approved', 'signed'] as const
export type StudioContentRulesState = (typeof STUDIO_CONTENT_RULES_STATES)[number]

export const StudioContentRulesVersion = z.strictObject({
  id: Id,
  number: RulesNumber,
  state: z.enum(STUDIO_CONTENT_RULES_STATES),
  revision: Revision,
  /** The older version whose content it began with, when somebody went back. */
  backTo: RulesNumber.nullable(),
  /** Everybody who changed it, the last one first. None of them approves it. */
  writers: z.array(StudioPerson).max(L.writers),
  changed: By,
  /** Why it is as it is, in the words of the person who asked for the approval. */
  asked: ByWithWords.nullable(),
  /** Somebody said no to it since it was changed last. */
  refused: ByWithWords.nullable(),
  /** `examples`: how the examples that must stay right were, when it was approved (SAF-2), and why it was approved with one that is broken. Null: from before them, or there were none. */
  approved: ByWithWords.extend({ examples: ExamplesThen.extend({ words: z.string().nullable() }).nullable() }).nullable(),
  signed: By.extend({ key: z.string(), digest: Digest, bytes: Count }).nullable(),
})
export type StudioContentRulesVersion = z.infer<typeof StudioContentRulesVersion>

/** One line of a difference: `RulesChange` of `@nexgile/agent-spec/content-rules`. */
export const StudioContentRulesChange = z.strictObject({
  part: z.string(),
  what: z.string().optional(),
  place: z.string().optional(),
  level: z.string().optional(),
  before: z.string().nullable(),
  after: z.string().nullable(),
  fields: z.array(z.string()).optional(),
  added: Count.optional(),
  removed: Count.optional(),
})
export type StudioContentRulesChange = z.infer<typeof StudioContentRulesChange>

export const StudioContentRulesAt = z.strictObject({
  version: StudioContentRulesVersion,
  rules: StudioContentRulesText,
  /** Words of a secret list are left out for the person who asks. */
  hasHidden: z.boolean(),
  /** What is different from the version before it (`since`), or from nothing at all. */
  since: RulesNumber.nullable(),
  changes: z.array(StudioContentRulesChange).max(L.changes),
  moreChanges: Count,
})
export type StudioContentRulesAt = z.infer<typeof StudioContentRulesAt>

/**
 * How it stands between the newest version and one connected Runtime.
 *
 * - `holds`: it works there
 * - `coming`: the Runtime is connected and hears of it with its next question
 * - `silent`: the Runtime was not heard for a while
 * - `undecided`: nobody there has said yet whether it takes the rules of Studio
 * - `not_wanted`: somebody there, or its settings file, said no
 * - `refused`: the Runtime did not take it, and `problem` says why
 * - `too_old`: its program does not know rules of an organisation
 */
export const STUDIO_CONTENT_RULES_REACH = ['holds', 'coming', 'silent', 'undecided', 'not_wanted', 'refused', 'too_old'] as const
export type StudioContentRulesReach = (typeof STUDIO_CONTENT_RULES_REACH)[number]

export const StudioContentRulesRuntime = z.strictObject({
  id: Id,
  name: z.string(),
  state: z.enum(STUDIO_RUNTIME_STATES),
  lastSeenAt: Timestamp.nullable(),
  areas: z.array(z.string()).max(200),
  /** The version that works there. Null: none. */
  number: RulesNumber.nullable(),
  reach: z.enum(STUDIO_CONTENT_RULES_REACH),
  problem: z.string().nullable(),
  /** What of the version that works there does not hold, such as a kind of rule that the program does not know. `area`: only there. */
  notHeld: z.array(z.strictObject({ what: z.string(), why: z.string(), area: z.string().optional() })).max(100),
})
export type StudioContentRulesRuntime = z.infer<typeof StudioContentRulesRuntime>

export const StudioContentRulesPage = z.strictObject({
  /** The newest version that was signed. Null: there is none yet. */
  newest: StudioContentRulesAt.nullable(),
  /** The version that somebody is writing, that waits for a second person, or for its signature. */
  draft: StudioContentRulesAt.nullable(),
  runtimes: z.array(StudioContentRulesRuntime).max(STUDIO_RUNTIME_LIMITS.runtimes),
  /** The key that signs now, and who holds it. Null: there is none yet, and nobody can approve. */
  key: z.strictObject({ id: Id, name: z.string(), heldBy: z.enum(STUDIO_KEY_HOLDERS) }).nullable(),
  /** How many people could approve the draft: they have the right, and wrote nothing in it. */
  approvers: Count,
  /** Why the person who asks cannot approve the draft. Null: they can, or there is none. */
  mayNotReview: z.enum(STUDIO_REVIEW_REFUSALS).nullable(),
  /** In a personal space there is no second person, so no version can be approved. */
  isPersonal: z.boolean(),
  /** Whether the person who asks may write, and take the steps of whoever writes. */
  mayWrite: z.boolean(),
})
export type StudioContentRulesPage = z.infer<typeof StudioContentRulesPage>

export const StudioContentRulesList = z.strictObject({ versions: z.array(StudioContentRulesVersion).max(L.page), next: RulesNumber.nullable() })
export type StudioContentRulesList = z.infer<typeof StudioContentRulesList>

/** The draft and the change of it that somebody had before them. */
const seen = { id: Id, revision: Revision } as const
const SeenDraft = z.strictObject(seen)

/** What somebody saw before they changed the rules. */
export const StudioContentRulesSeen = z.strictObject({
  /** The draft that the person changed, as they saw it. Null: they began one from the newest version. */
  draft: SeenDraft.nullable(),
  /** The newest version that the person saw. Null: there was none. */
  newest: RulesNumber.nullable(),
})
export type StudioContentRulesSeen = z.infer<typeof StudioContentRulesSeen>
export const StudioContentRulesSave = StudioContentRulesSeen.extend({ rules: StudioContentRulesText })
export type StudioContentRulesSave = z.infer<typeof StudioContentRulesSave>

/** 409 of a step, `details.reason`. */
export const STUDIO_CONTENT_RULES_REFUSALS = [
  /** Somebody changed the draft meanwhile, or it is gone. `details.draft`: how it is now, or null. */
  'changed',
  /** There is a draft already, so nobody begins another one. */
  'has_draft',
  /** It waits for a second person or for its signature, and cannot be changed now. */
  'is_asked',
  /** It is not in the state for this step. */
  'not_open',
  /** It says the same as the newest version. */
  'no_change',
  /** Nobody else could approve it. */
  'nobody_else',
  'no_key', 'key_changed', 'signature',
  /** An example does not stay right, or nobody could say so of one (SAF-2). `details.examples`: how many. It needs a reason (`despite`). */
  'examples_broken',
] as const
export type StudioContentRulesRefusal = (typeof STUDIO_CONTENT_RULES_REFUSALS)[number]
export const StudioContentRulesConflict = z.strictObject({ reason: z.enum(STUDIO_CONTENT_RULES_REFUSALS), draft: StudioContentRulesVersion.nullable().optional(), examples: ExamplesThen.optional() })
export type StudioContentRulesConflict = z.infer<typeof StudioContentRulesConflict>

/** What has to be signed with Ed25519, as bytes and not a hash of them, when the key stays with the customer. */
export const StudioContentRulesStatement = z.strictObject({ id: Id, keyId: Id, key: z.string(), toSign: z.string(), /** What these bytes say, for a person. */ statement: z.string() })
export type StudioContentRulesStatement = z.infer<typeof StudioContentRulesStatement>

const RULES = '/api/v1/orgs/:orgId/studio/content-rules'
const DRAFT = `${RULES}/draft`
const ofOrg = z.strictObject({ orgId: Id })
const ofVersion = z.strictObject({ orgId: Id, number: z.coerce.number().int().min(1).max(L.number) })
const step = { params: ofOrg, response: StudioContentRulesPage } as const

/** The address of the signed file, for a link that a browser loads by itself. */
export const studioContentRulesFilePath = ({ orgId, number }: z.infer<typeof ofVersion>): string => `${RULES}/versions/${number}/file`.replace(':orgId', encodeURIComponent(orgId))

export const STUDIO_CONTENT_RULES_ROUTES = {
  'studio.contentRules.page': defineRoute({ id: 'studio.contentRules.page', method: 'GET', path: RULES, ...step, ...studioRead }),
  'studio.contentRules.versions': defineRoute({
    id: 'studio.contentRules.versions', method: 'GET', path: `${RULES}/versions`, params: ofOrg, ...studioRead,
    query: z.strictObject({ before: z.coerce.number().int().min(1).max(L.number).optional(), limit: z.coerce.number().int().min(1).max(L.page).default(L.page) }), response: StudioContentRulesList,
  }),
  'studio.contentRules.version': defineRoute({ id: 'studio.contentRules.version', method: 'GET', path: `${RULES}/versions/:number`, params: ofVersion, response: StudioContentRulesAt, ...studioRead }),
  /** The file holds every word of every list, so it is for those who may write or approve the rules. */
  'studio.contentRules.file': defineRoute({ id: 'studio.contentRules.file', method: 'GET', path: `${RULES}/versions/:number/file`, params: ofVersion, response: { kind: 'stream', contentTypes: ['application/json'] }, ...studioPeople('settings') }),
  'studio.contentRules.save': defineRoute({ id: 'studio.contentRules.save', method: 'PUT', repeatable: true, path: DRAFT, body: StudioContentRulesSave, ...step, maxBodyBytes: L.requestBytes, ...studioPeople('settings') }),
  'studio.contentRules.goBack': defineRoute({ id: 'studio.contentRules.goBack', method: 'POST', repeatable: true, path: `${DRAFT}/back`, body: z.strictObject({ to: RulesNumber }), ...step, ...studioPeople('settings') }),
  'studio.contentRules.discard': defineRoute({ id: 'studio.contentRules.discard', method: 'POST', repeatable: true, path: `${DRAFT}/discard`, body: SeenDraft, ...step, ...studioPeople('settings') }),
  'studio.contentRules.ask': defineRoute({ id: 'studio.contentRules.ask', method: 'POST', repeatable: true, path: `${DRAFT}/ask`, body: z.strictObject({ ...seen, words: Words }), ...step, ...studioPeople('settings') }),
  'studio.contentRules.withdraw': defineRoute({ id: 'studio.contentRules.withdraw', method: 'POST', repeatable: true, path: `${DRAFT}/withdraw`, body: SeenDraft, ...step, ...studioPeople('settings') }),
  'studio.contentRules.approve': defineRoute({ id: 'studio.contentRules.approve', method: 'POST', repeatable: true, path: `${DRAFT}/approve`,
    /** `despite`: why it holds though an example is broken. */
    body: z.strictObject({ ...seen, words: Words, despite: Words.optional() }), ...step, answerSeconds: 100, ...studioPeople('approve_release'),
  }),
  'studio.contentRules.refuse': defineRoute({ id: 'studio.contentRules.refuse', method: 'POST', repeatable: true, path: `${DRAFT}/refuse`, body: z.strictObject({ ...seen, words: Words }), ...step, ...studioPeople('approve_release') }),
  'studio.contentRules.statement': defineRoute({ id: 'studio.contentRules.statement', method: 'GET', path: `${DRAFT}/statement`, params: ofOrg, response: StudioContentRulesStatement, ...studioPeople('approve_release') }),
  'studio.contentRules.sign': defineRoute({
    id: 'studio.contentRules.sign', method: 'POST', repeatable: true, path: `${DRAFT}/sign`,
    /** `id`: the version. `keyId`: the key that the person saw. `signature`: 64 bytes, only for a key that stays with the customer. */
    body: z.strictObject({ id: Id, keyId: Id, signature: Signature.optional() }), ...step, ...studioPeople('approve_release'),
  }),
} as const
