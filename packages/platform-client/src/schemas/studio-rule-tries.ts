/**
 * The content rules of the organisation on a text (SAF-2, docs/agents/content-rules.md#try-the-rules): what a model would read of it, what was found,
 * and examples that must stay right when somebody changes the rules.
 *
 * Studio looks at the text with the code of the Runtime. It is kept nowhere: not in a table, a log or an error. Only an example is stored, encrypted
 * like the rules. What only the network of a customer can look for, a connected Runtime does, with the same answer.
 *
 * Under /api/v1/orgs/:orgId/studio/content-rules, all of it behind the switch `studio.gaps.saf`:
 *
 * POST   /try                      studio.contentRules.try             studio.project.view
 * POST   /try/file?name=           studio.contentRules.tryFile         studio.project.view     the text of a file, to try it
 * POST   /try/runtime              studio.contentRules.tryInRuntime    studio.package.edit     waits for a Runtime up to 45 seconds
 * POST   /compare                  studio.contentRules.compare         studio.package.edit     a made-up text, by the services of clouds of a Runtime too (GRD-7)
 * GET    /examples                 studio.contentRules.examples        studio.project.view     their texts for whoever may write or approve
 * POST   /examples                 studio.contentRules.addExample      studio.runtime.manage
 * PUT    /examples/:exampleId      studio.contentRules.changeExample   studio.runtime.manage
 * DELETE /examples/:exampleId      studio.contentRules.deleteExample   studio.runtime.manage
 * POST   /examples/run             studio.contentRules.runExamples     studio.project.view     some at a time
 * POST   /beginnings/:beginning    studio.contentRules.begin           studio.runtime.manage   puts a ready beginning into the draft, with its examples
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { STUDIO_CONTENT_RULES_LIMITS, StudioContentRulesPage, StudioContentRulesSeen } from './studio-content-rules.ts'
import { StudioPerson } from './studio-projects.ts'
import { StudioSeverity } from './studio-releases.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_RULE_TRY_LIMITS = {
  /** Characters of one text: `TRIED_LIMITS` of `@nexgile/agent-spec/content-rules`. */
  chars: 500_000,
  /** Each character of a text can take six bytes. */
  requestBytes: 5 * 1024 * 1024,
  finds: 200,
  fileBytes: 20 * 1024 * 1024,
  /** Characters of what an agent has read: `TRIED_SENTENCES_LIMITS`. */
  readChars: 200_000,
  sentences: 1_000,
  /** Examples of an organisation, and characters of all of them. */
  examples: 1_000,
  examplesChars: 1_000_000,
  /** Characters of one: `EXAMPLE_LIMITS`. */
  exampleChars: 5_000,
  hidden: 100,
  words: 300,
  note: 500,
  /** What was said before a text: messages, and characters of one: `TRIED_LIMITS`. */
  before: 20,
  beforeChars: 4_000,
  /** Examples that one answer runs at most. */
  run: 100,
  /** Seconds that somebody waits for a Runtime. */
  runtimeSeconds: 45,
} as const
const L = STUDIO_RULE_TRY_LIMITS

export const STUDIO_RULE_PLACES = ['input', 'from_outside', 'to_model', 'to_system'] as const
const Place = z.enum(STUDIO_RULE_PLACES)
const Count = z.number().int().min(0)

/** With which rules of the organisation: those that hold now, the version that somebody is writing, or one with this number. */
const Which = z.union([z.enum(['newest', 'draft']), z.number().int().min(1).max(STUDIO_CONTENT_RULES_LIMITS.number)])
export type StudioWhichRules = z.infer<typeof Which>

const Text = z.string().max(L.chars)
const tryFields = { rules: Which, place: Place, /** The project whose own rules count too. */ projectId: Id.nullable(), text: Text, /** What the agent has read (SAF-5): each sentence of the text is held against it. */ read: z.string().max(L.readChars).optional(), /** What was said before (GRD-5), the oldest first: what a text is about is judged from the whole talk. */ before: z.array(z.strictObject({ by: z.enum(['person', 'agent']), text: z.string().max(L.beforeChars) })).max(L.before).optional(), /** With a project: these two parts of its `content_rules` as somebody has written them and not saved yet (GRD-5). Null: without this part. */ unsaved: z.strictObject({ only_topics: z.unknown(), sense: z.unknown() }).optional() } as const
export const StudioRuleTry = z.strictObject(tryFields)
export type StudioRuleTry = z.infer<typeof StudioRuleTry>

/**
 * `TriedText` of `@nexgile/agent-spec/content-rules`, which says what each field means. The words of kinds, subjects and marks are strings, because a Runtime can be newer
 * than Studio and know more of them.
 */
const Places = z.array(Place).min(1).max(STUDIO_RULE_PLACES.length)
/** How bad it is, and what follows from that, where the rules say it (GRD-4). */
export const STUDIO_RULE_FOLLOWS = ['note', 'warn', 'ask', 'refuse'] as const
const Follow = z.enum(STUDIO_RULE_FOLLOWS)
const howBad = { severity: StudioSeverity.optional(), follows: Follow.optional() }
const Find = z.discriminatedUnion('what', [
  z.strictObject({ what: z.literal('value'), kind: z.string(), rule: z.string().nullable(), server: z.literal(true).optional(), words: z.string(), places: Places, then: z.enum(['let_through', 'note', 'hide', 'ask', 'refuse']), count: Count, ...howBad }),
  z.strictObject({ what: z.literal('mark'), mark: z.string(), words: z.string().nullable(), places: Places, then: z.enum(['note', 'approval']), count: Count, ...howBad }),
  z.strictObject({ what: z.literal('harm'), harm: z.string(), level: z.string(), words: z.string().nullable(), places: Places, then: z.enum(['note', 'ask', 'refuse']), count: Count }),
  z.strictObject({ what: z.literal('topic'), name: z.string(), places: Places, then: z.enum(['note', 'approval', 'refuse']), ...howBad }),
  z.strictObject({ what: z.literal('server'), name: z.string(), says: z.enum(['note', 'ask', 'refuse', 'wait']), reason: z.string().nullable(), isAway: z.boolean(), places: Places }),
])
export type StudioTriedFind = z.infer<typeof Find>
/** `TriedSentences`: whether each sentence rests on what the agent has read (SAF-5). */
const Sentences = z.strictObject({
  claims: Count, held: Count, unknown: Count, percent: Count,
  least: z.string(), below: z.enum(['person', 'say_so', 'try_again']), without: z.string().nullable(),
  pieces: z.array(z.strictObject({ text: z.string(), is: z.enum(['held', 'none', 'nothing', 'unknown']), missing: z.array(z.string()), says: z.string(), by: z.array(Count) })).max(2 * L.sentences + 1),
  passages: z.array(z.strictObject({ title: z.string(), place: z.string(), quote: z.string() })),
})
export type StudioTriedSentences = z.infer<typeof Sentences>
const Share = z.number().min(0).max(1)
const FitRule = z.enum(['note', 'say', 'ask_again', 'refuse'])
/** `TriedFit`: whether an agent works on the text at all, by its topics and by its sense (GRD-5). */
const Fit = z.strictObject({
  agent: z.enum(['all', 'part', 'none', 'wait']),
  sense: z.strictObject({ sure: Share, why: z.string(), least: z.string(), then: FitRule }).nullable(),
  topics: z.strictObject({
    is: z.enum(['talk', 'all', 'part', 'none', 'unknown']), by: z.enum(['program', 'model', 'meaning']).nullable(), sure: Share.nullable(), talk: z.enum(['answer', 'words']).nullable(),
    parts: z.array(z.strictObject({ topics: z.array(z.string()), called: z.string(), sure: Share, is: z.enum(['allowed', 'not_sure', 'foreign']) })), then: FitRule.nullable(), without: z.string().nullable(),
  }).nullable(),
  says: z.string().nullable(),
})
export type StudioTriedFit = z.infer<typeof Fit>
/** `TriedJudged`: what the model of an area has judged by the rules in words (GRD-4). Only a Runtime says it. */
const Judged = z.strictObject({
  rules: z.array(z.strictObject({
    name: z.string(), question: z.string().nullable(), sets: z.array(z.string()), severity: StudioSeverity, then: Follow, sentence: z.string(), words: z.string().nullable(), why: z.string().nullable(), places: Places,
  })).max(L.finds),
  asked: Count,
  without: z.strictObject({ why: z.string(), then: z.enum(['go_on', 'ask', 'wait', 'refuse']) }).nullable(),
  calls: Count,
  costUsd: z.string(),
  tookMs: z.number().min(0),
})
export type StudioTriedJudged = z.infer<typeof Judged>
export const StudioTriedText = z.strictObject({
  verdict: z.enum(['pass', 'ask', 'refuse', 'wait']),
  raises: z.boolean(),
  /** `shown`: what a model may know of a hidden date: another day, or only its year. */
  reads: z.array(z.union([z.string(), z.strictObject({ kind: z.string(), number: z.string(), shown: z.string().optional() })])),
  found: z.array(Find).max(L.finds),
  more: Count,
  gaps: z.array(z.strictObject({ gap: z.enum(['names', 'harm', 'pattern', 'topic', 'server', 'picture', 'rule', 'judged']), name: z.string().optional(), why: z.string().optional() })).max(200),
  tookMs: z.number().min(0),
  /** Only with `read`. From an older Runtime it is missing then, too. */
  sentences: Sentences.optional(),
  /** Only for a text that comes in, and with a rule about topics or sense. From an older Runtime it is missing then, too. */
  fit: Fit.optional(),
  /** Only where a rule in words holds for the text, and only from a Runtime that knows them. */
  judged: Judged.optional(),
})
export type StudioTriedText = z.infer<typeof StudioTriedText>

/** `rules`: the version that it was, because somebody can sign or throw away one meanwhile. Null: there is none yet, and what every area looks for by itself was looked for. */
export const StudioRuleTried = z.strictObject({ rules: z.strictObject({ number: z.number().int().min(1), state: z.enum(['draft', 'signed']) }).nullable(), tried: StudioTriedText })
export type StudioRuleTried = z.infer<typeof StudioRuleTried>

/** `Comparison`: what the service of a cloud finds beside our own check, in a made-up text (GRD-7). */
export const StudioCloudCompared = z.discriminatedUnion('isAnswered', [
  z.strictObject({
    isAnswered: z.literal(true),
    compared: z.strictObject({
      name: z.string(), service: z.string(), region: z.string().nullable(), hasNoKey: z.boolean(), least: Share.nullable(), text: z.string(),
      rows: z.array(z.strictObject({
        kind: z.string(), as: z.string().nullable(), words: z.string(), ours: Share.nullable(), theirs: z.strictObject({ sure: Share.nullable(), counts: z.boolean() }).nullable(), then: z.enum(['let_through', 'note', 'hide', 'ask', 'refuse']),
      })).max(200),
      tookMs: z.number().min(0),
    }),
  }),
  z.strictObject({ isAnswered: z.literal(false), name: z.string(), service: z.string(), why: z.string() }),
])
export type StudioCloudCompared = z.infer<typeof StudioCloudCompared>
/** Empty: the settings file of this Runtime names no service of a cloud that finds personal data. */
export const StudioRuleCompared = z.strictObject({ rules: StudioRuleTried.shape.rules, services: z.array(StudioCloudCompared).max(20) })
export type StudioRuleCompared = z.infer<typeof StudioRuleCompared>

/** 409 of a try in a Runtime, `details.reason`, beside those of every order (`docs/agents/try-a-draft.md`). `too_slow`: no answer in time. */
export const STUDIO_RULE_TRY_REFUSALS = ['too_slow', 'not_answered'] as const

// ── examples ─────────────────────────────────────────────────────────────────

/** `RuleExample` of `@nexgile/agent-spec/content-rules`. The service checks it, and says of each field that is wrong where it stands. */
export const StudioRuleExampleText = z.strictObject({
  place: Place,
  text: z.string().min(1).max(L.exampleChars),
  then: z.enum(['pass', 'ask', 'refuse']),
  waits: z.boolean(),
  hidden: z.array(z.string().max(L.words)).max(L.hidden),
  /** What the agent does with it. Left out: the example says nothing about topics and sense. */
  agent: z.enum(['all', 'part', 'none']).optional(),
  note: z.string().max(L.note),
})
export type StudioRuleExampleText = z.infer<typeof StudioRuleExampleText>

const Revision = z.number().int().min(1)
export const StudioRuleExample = z.strictObject({
  id: Id,
  revision: Revision,
  /** Null: whoever asks may not see it, because words of a secret list can stand in it. */
  example: StudioRuleExampleText.nullable(),
  /** The ready beginning with which it came. */
  beginning: z.string().nullable(),
  changed: z.strictObject({ by: StudioPerson.nullable(), at: Timestamp }),
})
export type StudioRuleExample = z.infer<typeof StudioRuleExample>
export const StudioRuleExamples = z.strictObject({ examples: z.array(StudioRuleExample).max(L.examples), mayWrite: z.boolean() })
export type StudioRuleExamples = z.infer<typeof StudioRuleExamples>

/** 409 of a step with an example, `details.reason`. `example`: the one that is there now. */
export const STUDIO_RULE_EXAMPLE_REFUSALS = [
  /** The same text for the same place is an example already, which wants something else. */
  'example_there',
  /** Somebody changed it meanwhile. */
  'example_changed',
] as const
export const StudioRuleExampleConflict = z.strictObject({ reason: z.enum(STUDIO_RULE_EXAMPLE_REFUSALS), example: StudioRuleExample })
export type StudioRuleExampleConflict = z.infer<typeof StudioRuleExampleConflict>

const Fault = z.discriminatedUnion('what', [
  z.strictObject({ what: z.literal('hidden'), words: z.string() }),
  z.strictObject({ what: z.literal('readable'), words: z.string() }),
  z.strictObject({ what: z.literal('then'), is: z.enum(['pass', 'ask', 'refuse']) }),
  z.strictObject({ what: z.literal('waits'), is: z.boolean() }),
  z.strictObject({ what: z.literal('agent'), is: z.enum(['all', 'part', 'none']) }),
])
export type StudioRuleExampleFault = z.infer<typeof Fault>
export const StudioRuleExampleRun = z.strictObject({
  id: Id,
  revision: Revision,
  /** `not_run`: the small models are away, so nobody can say. */
  state: z.enum(['right', 'broken', 'not_run']),
  /** Empty too for whoever may not see the examples. */
  faults: z.array(Fault),
})
export type StudioRuleExampleRun = z.infer<typeof StudioRuleExampleRun>

/** The first ones after `after`, as many as one answer has time for. `next`: where the next question goes on. Null: these were the last ones. */
export const StudioRuleExampleRuns = z.strictObject({ rules: StudioRuleTried.shape.rules, results: z.array(StudioRuleExampleRun).max(L.run), of: Count, next: Id.nullable() })
export type StudioRuleExampleRuns = z.infer<typeof StudioRuleExampleRuns>

const RULES = '/api/v1/orgs/:orgId/studio/content-rules'
const ofOrg = z.strictObject({ orgId: Id })
const ofExample = z.strictObject({ orgId: Id, exampleId: Id })

export const STUDIO_RULE_TRY_ROUTES = {
  'studio.contentRules.try': defineRoute({ id: 'studio.contentRules.try', method: 'POST', repeatable: true, path: `${RULES}/try`, params: ofOrg, body: StudioRuleTry, response: StudioRuleTried, maxBodyBytes: L.requestBytes, answerSeconds: 60, ...studioRead }),
  'studio.contentRules.tryFile': defineRoute({
    id: 'studio.contentRules.tryFile', method: 'POST', path: `${RULES}/try/file`, params: ofOrg, query: z.strictObject({ name: z.string().min(1).max(300), /** Says in `starts` where each page begins. */ pages: z.literal('true').optional() }),
    response: z.strictObject({ name: z.string(), text: Text, starts: z.array(Count).optional() }),
    // its name says the kind, and nothing of it is stored
    rawBody: { contentTypes: ['application/octet-stream'], timeoutSeconds: 100 }, maxBodyBytes: L.fileBytes, ...studioRead,
  }),
  'studio.contentRules.tryInRuntime': defineRoute({
    id: 'studio.contentRules.tryInRuntime', method: 'POST', path: `${RULES}/try/runtime`, params: ofOrg, body: z.strictObject({ ...tryFields, projectId: Id, runtimeId: Id, area: z.string().min(1).max(100) }), response: StudioRuleTried,
    maxBodyBytes: L.requestBytes, answerSeconds: L.runtimeSeconds + 15, ...studioWrite,
  }),
  'studio.contentRules.compare': defineRoute({
    id: 'studio.contentRules.compare', method: 'POST', path: `${RULES}/compare`, params: ofOrg,
    body: z.strictObject({ rules: Which, /** The project for which the Runtime takes the order. None of its own rules count. */ projectId: Id, runtimeId: Id, area: z.string().min(1).max(100), /** Of the made-up text. */ language: z.enum(['en', 'de']) }),
    response: StudioRuleCompared, answerSeconds: L.runtimeSeconds + 15, ...studioWrite,
  }),
  'studio.contentRules.examples': defineRoute({ id: 'studio.contentRules.examples', method: 'GET', path: `${RULES}/examples`, params: ofOrg, response: StudioRuleExamples, ...studioRead }),
  'studio.contentRules.addExample': defineRoute({
    id: 'studio.contentRules.addExample', method: 'POST', repeatable: true, path: `${RULES}/examples`, params: ofOrg, body: StudioRuleExampleText, response: StudioRuleExample, status: 201,
    idempotency: { refuse: 'the same text for the same place is there once: the second request answers with the first example' }, ...studioPeople('settings'),
  }),
  'studio.contentRules.changeExample': defineRoute({
    id: 'studio.contentRules.changeExample', method: 'PUT', repeatable: true, path: `${RULES}/examples/:exampleId`, params: ofExample, body: z.strictObject({ revision: Revision, example: StudioRuleExampleText }), response: StudioRuleExample, ...studioPeople('settings'),
  }),
  'studio.contentRules.deleteExample': defineRoute({ id: 'studio.contentRules.deleteExample', method: 'DELETE', repeatable: true, path: `${RULES}/examples/:exampleId`, params: ofExample, response: z.strictObject({}), ...studioPeople('settings') }),
  'studio.contentRules.runExamples': defineRoute({
    id: 'studio.contentRules.runExamples', method: 'POST', repeatable: true, path: `${RULES}/examples/run`, params: ofOrg, body: z.strictObject({ rules: Which, after: Id.nullable() }), response: StudioRuleExampleRuns, answerSeconds: 60, ...studioRead,
  }),
  'studio.contentRules.begin': defineRoute({
    id: 'studio.contentRules.begin', method: 'POST', repeatable: true, path: `${RULES}/beginnings/:beginning`, params: z.strictObject({ orgId: Id, beginning: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/) }), body: StudioContentRulesSeen, response: StudioContentRulesPage,
    ...studioPeople('settings'),
  }),
} as const
