/**
 * CTL-13 (#2393): what is looked for in a text before it goes to a model, and what happens then (docs/cloud/message-rules.md), behind `cloud.message_rules`.
 *
 * GET    /api/v1/orgs/:orgId/message-rules                          messageRules.get          rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/message-rules                          messageRules.create       rules.manage   token scope rules:write
 * PATCH  /api/v1/orgs/:orgId/message-rules/:ruleId                  messageRules.update       rules.manage   token scope rules:write
 * DELETE /api/v1/orgs/:orgId/message-rules/:ruleId                  messageRules.delete       rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/message-rules/:ruleId/new-secret       messageRules.newSecret    rules.manage   a person only
 * PUT    /api/v1/orgs/:orgId/message-rules-for-all                  messageRules.forAll       rules.manage   token scope rules:write
 * POST   /api/v1/orgs/:orgId/message-rules-try                      messageRules.try          rules.manage   a person only
 * GET    /api/v1/orgs/:orgId/message-rule-hits                      messageRules.hits         rules.manage   a person only
 *
 * A rule holds for the whole organisation, or only where one of its sets of rules does (`setId`, CTL-6). Where several rules find the same words, the strictest
 * counts. `expectedVersion` is the `version` that the page read: another one answers 409 `conflict` with `details: { reason: 'version_conflict', currentVersion }`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'

export const MESSAGE_RULE_LIMITS = {
  /** Rules of an organisation. */
  rules: 200,
  /** Bytes of what all of them look for: each workspace gets them with the answer that says its rules. */
  allBytes: 2 * 1024 * 1024,
  /** Signs of a name, of what a rule about a subject means, and of whom to ask. */
  name: 200,
  about: 1_000,
  contact: 200,
  /** Words of a rule, and signs of a word. */
  words: 500,
  word: 200,
  /** Names of files of a rule, and signs of one. */
  files: 100,
  fileName: 300,
  pattern: 1_000,
  url: 2_000,
  /** What everybody may read although a rule looks for it. */
  exceptions: 200,
  /** Seconds that an own service has for one text. */
  serviceSeconds: { least: 1, usual: 5, most: 30 },
  /** Signs of an excerpt, and the days that the record and its excerpts are kept. */
  excerpt: 200,
  hitDays: 90,
  excerptDays: 30,
  /** What a person can try: signs of a text, and bytes of a file. */
  tryText: 40_000,
  tryFile: 5 * 1024 * 1024,
} as const

/** The kinds of personal data, in the order of the page. `packages/agent-runtime` finds them (docs/agents/content-checks.md). */
export const MESSAGE_PERSONAL_KINDS = [
  'name', 'birth_date', 'address', 'email', 'phone',
  'iban', 'bank_code', 'card',
  'national_id', 'us_ssn', 'tax_id', 'health_id', 'passport', 'driving_licence', 'number_plate',
  'user_name', 'ip_address', 'mac_address', 'device_number', 'location',
] as const
export type MessagePersonalKind = (typeof MESSAGE_PERSONAL_KINDS)[number]

/**
 * What happens to what a rule finds, from mild to strict.
 *
 * - `note`: it goes on, and the record says so
 * - `hide`: a sign such as `[email 1 kfzqt]` goes on in its place
 * - `ask`: the person says whether it goes on as it is; where nobody is there to ask, it is hidden
 * - `refuse`: a message does not go on; of a file or a result only a sentence does
 */
export const MESSAGE_RULE_ACTIONS = ['note', 'hide', 'ask', 'refuse'] as const
export type MessageRuleAction = (typeof MESSAGE_RULE_ACTIONS)[number]

export const MESSAGE_RULE_KINDS = ['keys', 'personal', 'words', 'pattern', 'subject', 'files', 'service'] as const
export type MessageRuleKind = (typeof MESSAGE_RULE_KINDS)[number]

const once = <T>(values: readonly T[]): boolean => new Set(values).size === values.length
const L = MESSAGE_RULE_LIMITS
const line = (most: number) => z.string().trim().min(1).max(most).refine(isOneLine, { message: ONE_LINE_MESSAGE }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
/** A word of one's own. Letters of every script; one sign alone would stand in every text. */
const Word = line(L.word).refine((word) => [...word].length >= 2, { message: 'needs at least 2 characters' })
/** The name of a file, with `*` for any signs of one name, `**` for any folders, and `?` for one sign: `*.pem`, `customers*.csv`, `secrets/**`. */
export const MessageFileName = line(L.fileName).refine((name) => !name.startsWith('!') && !name.startsWith('#') && !/^[*/?.\s]*$/.test(name), { message: 'must be the name of a file such as *.pem or secrets/**' })

/** What a rule looks for. `everywhere`: also in files and results, each of which costs a call; without it only in what people write and attach. */
export const MessageRuleWhat = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('keys') }),
  z.strictObject({ kind: z.literal('personal'), kinds: z.array(z.enum(MESSAGE_PERSONAL_KINDS)).min(1).max(MESSAGE_PERSONAL_KINDS.length).refine(once, { message: 'names something twice' }) }),
  z.strictObject({ kind: z.literal('words'), words: z.array(Word).min(1).max(L.words).refine(once, { message: 'names something twice' }) }),
  z.strictObject({ kind: z.literal('pattern'), pattern: z.string().min(1).max(L.pattern).refine(isOneLine, { message: ONE_LINE_MESSAGE }) }),
  z.strictObject({ kind: z.literal('subject'), about: z.string().trim().min(1).max(L.about).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }), everywhere: z.boolean() }),
  z.strictObject({ kind: z.literal('files'), names: z.array(MessageFileName).min(1).max(L.files).refine(once, { message: 'names something twice' }) }),
  z.strictObject({
    kind: z.literal('service'),
    url: z.string().trim().min(1).max(L.url).refine(isOneLine, { message: ONE_LINE_MESSAGE }),
    seconds: z.number().int().min(L.serviceSeconds.least).max(L.serviceSeconds.most),
    /** When it does not answer in time, or with nonsense: the text goes on, or it does not. */
    away: z.enum(['go_on', 'stop']),
    everywhere: z.boolean(),
  }),
])
export type MessageRuleWhat = z.infer<typeof MessageRuleWhat>

const Version = z.number().int().min(1).max(2_147_483_647)
const PersonName = z.strictObject({ id: Id, name: z.string().max(200) })
/** What a service did in the last seven days. */
const ServiceNumbers = z.strictObject({ calls: z.number().int().min(0), failed: z.number().int().min(0), averageMs: z.number().int().min(0).nullable(), /** The last signs of its secret. */ secretEnds: z.string().max(8) })

export const MessageRule = z.strictObject({
  id: Id,
  name: z.string().max(L.name),
  what: MessageRuleWhat,
  /** Null: the service decides. */
  then: z.enum(MESSAGE_RULE_ACTIONS).nullable(),
  on: z.boolean(),
  /** Only where this set of rules holds. Null: everywhere. */
  set: z.strictObject({ id: Id, name: z.string().max(200) }).nullable(),
  /** How often it found something in the last seven days. */
  week: z.number().int().min(0),
  service: ServiceNumbers.nullable(),
  version: Version,
  createdBy: PersonName.nullable(),
  createdAt: Timestamp,
  updatedBy: PersonName.nullable(),
  updatedAt: Timestamp,
})
export type MessageRule = z.infer<typeof MessageRule>

/** What holds for all rules together. */
export const MessageRulesForAll = z.strictObject({
  /** Whom a person asks who was refused, in the words of the organisation. Empty: its administrators. */
  contact: z.string().max(L.contact),
  /** Names, addresses, mailboxes and numbers that everybody may read, such as `support@example.com` or `example.com`. */
  exceptions: z.array(z.string().max(L.word)).max(L.exceptions),
  /** Whether the record keeps some words around what was found. */
  excerpts: z.boolean(),
  /** 0: nobody has set anything yet. */
  version: z.number().int().min(0).max(2_147_483_647),
})
export type MessageRulesForAll = z.infer<typeof MessageRulesForAll>

/** Workspaces that run and do not hold these rules yet, because their version is too old: they do with their next start. */
const NotHeld = z.strictObject({ count: z.number().int().min(0), first: z.array(z.strictObject({ id: Id, name: z.string().max(200) })).max(5) })

export const MessageRuleList = z.strictObject({
  /** In the order in which they were made. */
  items: z.array(MessageRule).max(L.rules),
  forAll: MessageRulesForAll,
  /** The sets of rules that a rule can belong to, by name; empty where the organisation has none. */
  sets: z.array(z.strictObject({ id: Id, name: z.string().max(200) })).max(200),
  notHeld: NotHeld,
  limit: z.number().int().min(1),
})
export type MessageRuleList = z.infer<typeof MessageRuleList>

const Name = line(L.name)
const Then = z.enum(MESSAGE_RULE_ACTIONS).nullable()
const thenFits = (what: MessageRuleWhat, then: MessageRuleAction | null): boolean => (what.kind === 'service') === (then === null)
const THEN_FITS = { message: 'must say what happens; a service of your own decides that itself, so there it is null', path: ['then'] }

export const CreateMessageRuleBody = z
  .strictObject({ name: Name, what: MessageRuleWhat, then: Then, on: z.boolean().default(true), setId: Id.nullable().default(null) })
  .refine((body) => thenFits(body.what, body.then), THEN_FITS)
/** What a rule looks for changes together with what it does, so that the two always fit. */
export const UpdateMessageRuleBody = z
  .strictObject({ expectedVersion: Version, name: Name.optional(), looks: z.strictObject({ what: MessageRuleWhat, then: Then }).refine((l) => thenFits(l.what, l.then), THEN_FITS).optional(), on: z.boolean().optional(), setId: Id.nullable().optional() })
  .refine((b) => b.name !== undefined || b.looks !== undefined || b.on !== undefined || b.setId !== undefined, { message: 'needs name, looks, on or setId' })
export const DeleteMessageRuleQuery = z.strictObject({ expectedVersion: z.coerce.number().int().min(1).max(2_147_483_647) })
/** `secret`: of a service, shown this once. */
export const MessageRuleMade = z.strictObject({ rule: MessageRule, secret: z.string().max(100).nullable() })
export type MessageRuleMade = z.infer<typeof MessageRuleMade>

const Exception = Word
export const SetMessageRulesForAllBody = z.strictObject({
  /** 0: nobody has set anything yet. */
  expectedVersion: z.number().int().min(0).max(2_147_483_647),
  contact: z.string().trim().max(L.contact).refine(isOneLine, { message: ONE_LINE_MESSAGE }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  exceptions: z.array(Exception).max(L.exceptions).refine(once, { message: 'names something twice' }),
  excerpts: z.boolean(),
})

// ── what a text came to ─────────────────────────────────────────────────────

/** What was found: a kind of personal data, `secret` for a key or a password, `own` for words and patterns, `subject`, `file` for its name, `service`. */
export const MESSAGE_FOUND_KINDS = [...MESSAGE_PERSONAL_KINDS, 'secret', 'own', 'subject', 'file', 'service'] as const
export type MessageFoundKind = (typeof MESSAGE_FOUND_KINDS)[number]

/** What a rule did with a text, as the person sees it: never what was found. */
export const MessageFound = z.strictObject({
  rule: z.strictObject({ id: Id, name: z.string().max(L.name) }),
  kind: z.enum(MESSAGE_FOUND_KINDS),
  did: z.enum(MESSAGE_RULE_ACTIONS),
  /** How many different values: one that stands there twice counts once. */
  count: z.number().int().min(1).max(1_000_000),
})
export type MessageFound = z.infer<typeof MessageFound>

/** What was not looked at, so that nobody thinks it was. */
export const MESSAGE_GAPS = ['picture', 'too_large', 'not_readable', 'subject', 'service', 'pattern', 'names'] as const
export type MessageGap = (typeof MESSAGE_GAPS)[number]

/** The text as the model would get it, in pieces: what stands there, and what was hidden. */
const Piece = z.union([z.string(), z.strictObject({ kind: z.enum(MESSAGE_FOUND_KINDS), number: z.string().max(20) })])

export const TryMessageBody = z
  .strictObject({
    text: z.string().max(L.tryText).default(''),
    file: z.strictObject({ name: line(L.fileName), /** Base64. */ content: z.string().max(Math.ceil((L.tryFile * 4) / 3) + 4).regex(/^[A-Za-z0-9+/]*={0,2}$/, 'must be base64') }).optional(),
    /** Whose rules: those of the whole organisation, and those of this set beside them. */
    setId: Id.nullable().default(null),
  })
  .refine((body) => body.text.trim() !== '' || body.file !== undefined, { message: 'needs a text or a file', path: ['text'] })
export const TriedMessage = z.strictObject({
  /** The strictest of all: what would happen with a message like this one. */
  then: z.enum(['pass', 'hide', 'ask', 'refuse']),
  text: z.array(Piece).max(20_000),
  /** The beginning of the file as the model would get it; null without a file, and for one that a model gets no text of. */
  file: z.strictObject({ name: z.string().max(L.fileName), text: z.array(Piece).max(20_000).nullable(), more: z.boolean() }).nullable(),
  found: z.array(MessageFound).max(1_000),
  gaps: z.array(z.strictObject({ gap: z.enum(MESSAGE_GAPS), rule: z.string().max(L.name).nullable() })).max(200),
  /** What each service said to it. */
  services: z.array(z.strictObject({ rule: z.string().max(L.name), said: z.enum(['yes', 'no', 'changed', 'away']), ms: z.number().int().min(0), /** Why it did not count as an answer. */ problem: z.string().max(300).nullable() })).max(L.rules),
  tookMs: z.number().min(0),
})
export type TriedMessage = z.infer<typeof TriedMessage>

// ── the record ──────────────────────────────────────────────────────────────

/** Where a text stood that a rule found something in. `quick_chat`: the chat that needs no workspace. `other`: what the agent brings along itself, such as its notes. */
export const MESSAGE_PLACES = ['message', 'attachment', 'file', 'command', 'source', 'quick_chat', 'platform', 'other'] as const
export type MessagePlace = (typeof MESSAGE_PLACES)[number]
/** What came of it. `let_through`: the person was asked and said that it goes on as it is; `hidden_asked`: they said no, or nobody was there. */
export const MESSAGE_OUTCOMES = ['noted', 'hidden', 'let_through', 'hidden_asked', 'refused'] as const
export type MessageOutcome = (typeof MESSAGE_OUTCOMES)[number]

export const MessageRuleHit = z.strictObject({
  id: Id,
  at: Timestamp,
  /** The name as it is now; of a rule that was deleted, as it was. */
  rule: z.strictObject({ id: Id.nullable(), name: z.string().max(L.name) }),
  kind: z.enum(MESSAGE_FOUND_KINDS),
  /** How many different values: one that stands there twice counts once. */
  count: z.number().int().min(1),
  outcome: z.enum(MESSAGE_OUTCOMES),
  place: z.enum(MESSAGE_PLACES),
  /** Whose work it was; null where nobody asked for it, and of a person who left. */
  person: PersonName.nullable(),
  workspace: z.strictObject({ id: Id, name: z.string().max(200) }).nullable(),
  /** Some words around it, where the organisation keeps them. */
  excerpt: z.string().max(L.excerpt * 2).nullable(),
})
export type MessageRuleHit = z.infer<typeof MessageRuleHit>

const Org = z.strictObject({ orgId: Id })
const One = z.strictObject({ orgId: Id, ruleId: Id })
const token = { auth: 'session_or_token', scope: 'org', scopes: ['rules:write'] } as const
const person = { auth: 'session', scope: 'org' } as const
/** 500 words of 200 signs, each with four bytes. */
const RULE_BODY = 512 * 1024

export const MESSAGE_RULE_ROUTES = {
  'messageRules.get': defineRoute({ id: 'messageRules.get', method: 'GET', path: '/api/v1/orgs/:orgId/message-rules', params: Org, response: MessageRuleList, ...token }),
  'messageRules.create': defineRoute({
    id: 'messageRules.create', method: 'POST', path: '/api/v1/orgs/:orgId/message-rules', params: Org, body: CreateMessageRuleBody, response: MessageRuleMade, status: 201, idempotency: { refuse: 'the answer holds the secret of a service, which is shown once; a name can be used once' }, maxBodyBytes: RULE_BODY, ...token,
  }),
  'messageRules.update': defineRoute({ id: 'messageRules.update', method: 'PATCH', path: '/api/v1/orgs/:orgId/message-rules/:ruleId', params: One, body: UpdateMessageRuleBody, response: MessageRuleMade, maxBodyBytes: RULE_BODY, ...token }),
  'messageRules.delete': defineRoute({ id: 'messageRules.delete', method: 'DELETE', path: '/api/v1/orgs/:orgId/message-rules/:ruleId', params: One, query: DeleteMessageRuleQuery, response: z.undefined(), status: 204, ...token }),
  'messageRules.newSecret': defineRoute({ id: 'messageRules.newSecret', method: 'POST', path: '/api/v1/orgs/:orgId/message-rules/:ruleId/new-secret', params: One, body: z.strictObject({ expectedVersion: Version }), response: MessageRuleMade, ...person }),
  'messageRules.forAll': defineRoute({ id: 'messageRules.forAll', method: 'PUT', path: '/api/v1/orgs/:orgId/message-rules-for-all', params: Org, body: SetMessageRulesForAllBody, response: MessageRulesForAll, maxBodyBytes: RULE_BODY, ...token, idempotency: 'supported' }),
  'messageRules.try': defineRoute({
    id: 'messageRules.try', method: 'POST', path: '/api/v1/orgs/:orgId/message-rules-try', params: Org, body: TryMessageBody, response: TriedMessage, maxBodyBytes: Math.ceil((L.tryFile * 4) / 3) + 256 * 1024, ...person,
  }),
  'messageRules.hits': defineRoute({
    id: 'messageRules.hits',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/message-rule-hits',
    params: Org,
    query: z.strictObject({
      ruleId: Id.optional(),
      /** Part of the name of a rule, a person or a workspace. */
      q: z.string().trim().max(200).optional(),
      days: z.coerce.number().int().min(1).max(L.hitDays).default(7),
      cursor: z.string().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(25),
    }),
    response: z.strictObject({ items: z.array(MessageRuleHit), nextCursor: z.string().nullable(), total: z.number().int().min(0) }),
    ...person,
  }),
} as const
