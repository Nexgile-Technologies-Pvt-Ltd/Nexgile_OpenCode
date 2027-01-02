/**
 * The form of each event of a run, by type and version (RTM-8). An event is checked before it is written and after it
 * is read. A form is never changed: a new field or another meaning is a new version beside the old one, because events
 * of years ago have to stay readable.
 *
 * `personal(…)` marks a field that can hold personal data of a case: what was asked, what a system answered, what a
 * person wrote, also as a reason. Such a field is kept encrypted, with the key of the case, and can be made unreadable
 * later. Who decided, when and by which rule is never marked: it stays as long as the record.
 */

import { WAY_ONLY } from '@nexgile/agent-ontology/questions'
import { INFORMATION_CLASSES } from '@nexgile/agent-spec/classes'
import { FILE_EXTRA_RULES, FIT_BY, FIT_RULES, FOLLOWS, SENSELESS, SEVERITIES, TOPIC_FITS } from '@nexgile/agent-spec/content-rules'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { BENCH_IMAGES, CAME_BACK_WHYS, KEPT_HOW, PACKAGE_KINDS, WORKBENCH_DOES, WORKBENCH_ENDS, BOX_LANGUAGES, BOX_LIMITS, BOX_WAYS, CODE_REFUSALS, COMPUTER_DOES, COMPUTER_ENDS, COMPUTER_REASONS, EXCHANGE_MARKS, type Json, type JsonObject, MOST_OBSERVATIONS, type NewerEvent, NOT_ASKED, NOT_ASKED_BEFORE, notJson, PROBLEM_SAID_BY, type RunEvent, type RunEventType } from '../contracts/index.ts'
import { LEFT_OUT } from '../contracts/documents.ts'
import { BESIDE_PAGES, CHECK_SAYS, CONTENT_GAPS, CONTENT_HARMS, CONTENT_MARKS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, HARM_LEVELS, HARM_RULES } from '../contracts/content.ts'

const personalFields = new WeakSet<z.ZodType>()
/** Fields of an older version that hold personal data and that it did not mark. The record keeps them as they are, and shows them like the marked ones. */
const unmarkedFields = new WeakSet<z.ZodType>()

function marks(fields: WeakSet<z.ZodType>) {
  return <T extends z.ZodType>(schema: T): T => {
    // A schema of its own, so that marking one field does not mark every field with the same form.
    const marked = schema.clone() as T
    fields.add(marked)
    return marked
  }
}
const personal = marks(personalFields)
const unmarked = marks(unmarkedFields)

const json = z.custom<Json>((value) => notJson(value) === null, 'is not JSON')
const jsonObject = z.custom<JsonObject>(
  (value) => typeof value === 'object' && value !== null && !Array.isArray(value) && notJson(value) === null,
  'is not a JSON object',
)
/** Names and ids. Long enough for a key of nested loops, short enough that nobody hides a document in one. */
const name = z.string().max(1_000)
const words = z.string().max(20_000)
/** `LONGEST_SAID` of the gateway, and a little for the signs. */
const longText = z.string().max(120_000)
const decimal = z.string().regex(/^-?\d{1,30}(\.\d{1,30})?$/)
const time = z.iso.datetime({ offset: true })
const count = z.int().min(0)
const v1 = z.literal(1)
const v2 = z.literal(2)
const v3 = z.literal(3)
const v4 = z.literal(4)

const tool = z.strictObject({ kind: z.enum(['read', 'action']), id: name })
const problem = z.strictObject({ code: name, message: words, details: json.optional() })
/** From version 2 of its events on: the words and the details are personal, each by itself, and the rest stays. */
/** The address of a public page, such as the terms of a system: it comes from a description of ours. */
const page = z.string().max(1_000).regex(/^https:\/\/[!-~]+$/)
/** What one step of a question to documents did (`WayStep`). A text of the question is named by its place among the values. */
const fieldOfMap = z.tuple([name, name])
const wayValue = { text: count.optional(), value: name.optional() }
const wayStep = z.discriminatedUnion('is', [
  z.strictObject({ is: z.enum(['rows', 'beside', 'perhaps_beside']), table: name }),
  z.strictObject({ is: z.literal('only'), field: fieldOfMap, how: z.enum(WAY_ONLY), ...wayValue }),
  z.strictObject({ is: z.literal('one_of'), field: fieldOfMap, values: z.array(z.strictObject(wayValue)).max(10_000) }),
  z.strictObject({ is: z.literal('times'), field: fieldOfMap, spans: z.array(z.tuple([name, name])).max(1_000) }),
  z.strictObject({ is: z.literal('conditions'), count }),
  z.strictObject({ is: z.literal('lines'), by: z.array(z.union([z.strictObject({ field: fieldOfMap, part: name.optional() }), z.strictObject({ is: z.enum(['choice', 'number']) })])).max(1_000) }),
  z.strictObject({ is: z.literal('order'), column: count, isDescending: z.boolean() }),
  z.strictObject({ is: z.literal('first'), count }),
])
const recordedProblem = z.strictObject({ code: name, by: z.enum(PROBLEM_SAID_BY).nullable(), message: personal(words), details: personal(json.optional()) })
/** The policies that allowed an action, and the approval that was given for it. */
const allowedBy = z.array(name).max(1_000)
const model = z.strictObject({ connection: name, model: name, version: name.nullable() })
const usage = z.strictObject({ input: count, output: count, cacheRead: count, cacheWrite: count, estimated: z.boolean() })
const places = z.array(z.string().max(2_000)).max(100)
/** Where the rules of an area say how bad a find is. */
const howBad = { severity: z.enum(SEVERITIES).optional(), follows: z.enum(FOLLOWS).optional() }
const document = z.strictObject({
  page: name,
  title: words,
  address: words,
  version: name,
  changedAt: time.nullable(),
  why: z.enum(LEFT_OUT).nullable(),
  approval: z.strictObject({ owner: name, until: z.iso.date(), holdsFor: z.record(name, z.array(name).max(100)) }).nullable(),
})
/** With the days on which it holds, and its numbers that stand in the answer. */
const datedDocument = document.extend({
  holds: z.strictObject({ spans: z.array(z.strictObject({ from: z.iso.date().nullable(), until: z.iso.date().nullable(), by: z.enum(['owner', 'field', 'opening', 'words']) })).max(1_000), says: z.array(words).max(100) }).optional(),
  on: z.iso.date().optional(),
})
/** A program has at most 256 KB (`MOST_PROGRAM`), and what it prints as much as the service of the boxes allows: 64 MB at most. */
const program = z.string().max(300_000)
const printed = z.string().max(70_000_000)
const codeFiles = z.array(z.strictObject({ name, bytes: count, digest: name })).max(10_000)
const milliseconds = z.number().min(0)
/** Characters of a test that is made of a case: more than a file of a package has. */
const MOST_GIVEN_OUT = 20_000_000
const computerPicture = z.strictObject({
  digest: name, bytes: count, width: count, height: count, covered: count, mark: z.strictObject({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).nullable(),
})
const hosts = z.array(name).max(1_000)
const modelCalled = { step: name, role: name, model: model.nullable(), usage: usage.nullable(), costUsd: decimal.nullable(), failure: name.nullable() }
const passedOver = z.array(z.strictObject({ connection: name, model: name, reason: name, since: time.nullable() })).min(1).max(10)
const levelOfCall = z.enum(['easy', 'hard', 'decides'])
const measured = z.strictObject({
  beganAt: time, ms: milliseconds, sentMs: milliseconds.nullable(), firstPieceMs: milliseconds.nullable(), firstWordMs: milliseconds.nullable(), writingMs: milliseconds.nullable(), words: count,
  thinking: count.nullable(), thinkingUsd: decimal.nullable(), cached: count.nullable(), stopped: z.string().max(100).nullable(),
  tries: z.array(z.strictObject({ connection: name, model: name, failure: name.nullable() })).max(100),
})
const measuredWithSaved = measured.extend({ savedUsd: decimal.nullable() })
const decision = z.strictObject({
  person: name,
  answer: z.enum(['yes', 'no']),
  reason: words.nullable(),
  wanted: jsonObject.nullable(),
  at: time,
})

type FormOf<T extends RunEventType> = { [V in Extract<RunEvent, { type: T }>['v']]: z.ZodType<Extract<RunEvent, { type: T; v: V }>> }

// A version of an event never gets a field or a word that it did not have: a version of the Runtime from before would refuse the event, and nobody could open
// its case there. What is new stands in the next version, and is written only where there is something new, so that the one from before knows all others.
const startedWithHeaders = z.strictObject({
  type: z.literal('run.started'),
  v: v2,
  workflow: name,
  startedBy: z.strictObject({ kind: z.enum(['person', 'schedule', 'event', 'api', 'workflow']), id: name, package: name.optional(), agent: name.optional() }),
  input: personal(json),
  headers: personal(z.record(name, words)),
  connections: z.record(name, name).optional(),
  uses: z.array(z.union([z.strictObject({ package: name, range: name, version: name, digest: name }), z.strictObject({ package: name, range: name, problem: words })])).optional(),
})
const memoryUsed = z.strictObject({
  type: z.literal('memory.used'),
  v: v1,
  step: name,
  does: z.enum(['recall', 'remember']),
  memory: name.nullable(),
  entries: z.array(name).max(1_000),
  programs: z.record(name, name).optional(),
  found: z.strictObject({ words: count, meaning: count, both: count }).optional(),
  only_words: name.optional(),
  model: name.optional(),
  refused: z.enum(['known', 'not_there', 'full', 'hidden', 'harmful', 'marked', 'of_a_person', 'classed', 'changed', 'objected']).nullable(),
  input: personal(jsonObject),
  output: personal(jsonObject),
})
const codeEnded = z.strictObject({
  type: z.literal('code.ended'),
  v: v1,
  step: name,
  requestKey: name,
  result: z.enum(['done', 'failed', 'broke_off', 'lost', 'refused']),
  limit: z.enum(BOX_LIMITS).nullable(),
  refusal: z.enum(CODE_REFUSALS).nullable(),
  way: z.enum(BOX_WAYS).nullable(),
  limits: z.strictObject({ seconds: count, memory: count, processes: count, disk: count, output: count, files: count }).nullable(),
  times: z.strictObject({ waitedMs: milliseconds, startMs: milliseconds, tookMs: milliseconds }).nullable(),
  exit: z.int().nullable(),
  output: personal(printed),
  errors: personal(printed),
  files: personal(codeFiles),
})
const heldSentence = z.strictObject({ field: name, start: count, end: count, is: z.enum(['held', 'none', 'nothing', 'unknown']), missing: z.array(words), by: z.array(count), says: words.optional() })
const heldSource = z.strictObject({
  kind: z.enum(['input', 'file', 'person', 'earlier', 'read', 'action', 'rule', 'calculation', 'memory', 'know_how', 'package']), title: words, tool: name.nullable(), receipt: name.nullable(),
  document: z.strictObject({ page: name, version: name, address: words }).optional(), number: count.optional(),
})
const checkedSentences = z.strictObject({
  texts: z.array(z.strictObject({ field: name, text: z.string() })),
  sentences: z.array(heldSentence),
  passages: z.array(z.strictObject({ source: count, place: words, quote: words, mark: name })),
  sources: z.array(heldSource),
})
const sentencesChecked = z.strictObject({
  type: z.literal('sentences.checked'),
  v: v1,
  step: name,
  answer: count,
  claims: count,
  held: count,
  percent: count,
  least: decimal,
  below: z.enum(['person', 'say_so', 'try_again']),
  became: z.enum(['enough', 'said', 'again', 'asks', 'let_go', 'taken_out', 'stopped']),
  person: name.nullable(),
  without: name.nullable(),
  output: personal(checkedSentences),
})
const sentenceWithDeed = heldSentence.extend({ deed: z.enum(['did', 'will']).optional() })
const DEED_STATES = ['done', 'failed', 'unknown', 'approved', 'refused', 'over', 'withdrawn', 'open', 'comes', 'may_come'] as const
const sentencesCheckedWithDeeds = sentencesChecked.extend({
  v: v2,
  deeds: z.strictObject({ said: count, held: count }).nullable(),
  output: personal(checkedSentences.extend({ sentences: z.array(sentenceWithDeed), sources: z.array(heldSource.extend({ state: z.enum(DEED_STATES).optional() })) })),
})
const withStates = checkedSentences.extend({ sentences: z.array(sentenceWithDeed), sources: z.array(heldSource.extend({ state: z.enum([...DEED_STATES, 'with_it']).optional() })) })

const computerOpened = z.strictObject({ type: z.literal('computer.opened'), v: v1, step: name, times: count, sites: hosts, never: hosts, forms: hosts, ms: milliseconds, place: name.optional() })
/** From version 2 on: the reasons, the sentences and the words of `checks` go with the personal data of the case. */
const contentChecked = z.strictObject({
  type: z.literal('content.checked'),
  v: v2,
  step: name.nullable(),
  requestKey: name.nullable(),
  place: z.enum(CONTENT_PLACES),
  verdict: z.enum(['pass', 'ask', 'refuse']),
  found: z.array(z.strictObject({ kind: z.enum([...CONTENT_SHAPES, 'own']), by: name.optional(), rule: z.enum(CONTENT_RULES), count, paths: places, ...howBad })).max(100),
  harms: z.array(z.strictObject({ harm: z.enum(CONTENT_HARMS), level: z.enum(HARM_LEVELS), rule: z.enum(HARM_RULES), count, paths: places })).max(CONTENT_HARMS.length).optional(),
  // a reason can name somebody, and the sentence is theirs
  checks: z.array(z.strictObject({
    check: name, says: z.enum(CHECK_SAYS), reason: personal(words.nullable()), isAway: z.literal(true).optional(), isForGood: z.literal(true).optional(),
    judged: z.strictObject({ question: name.nullable(), rule: words, sets: z.array(name).max(50), severity: z.enum(SEVERITIES), path: z.string().max(2_000), sentence: personal(words), words: personal(words.nullable()), asks: name.optional() }).optional(),
  })).max(100).optional(),
  judging: z.strictObject({ asked: count, calls: count, costUsd: decimal, tookMs: milliseconds, without: name.nullable() }).optional(),
  marks: z.array(z.strictObject({ kind: z.enum(CONTENT_MARKS), count, paths: places, by: name.optional(), ...howBad })).max(1_000),
  gaps: z.array(z.strictObject({ kind: z.enum(CONTENT_GAPS), count, paths: places, by: name.optional() })).max(1_000),
  raisesApproval: z.boolean(),
})
const databaseAsked = z.strictObject({
  type: z.literal('database.asked'),
  v: v1,
  requestKey: name,
  connection: name,
  system: name,
  sql: personal(longText),
  values: personal(z.array(z.string()).max(10_000)),
  part: name.optional(),
  tables: z.array(name).max(1_000),
  links: z.array(name).max(1_000),
  numbers: z.array(name).max(1_000),
  person: name,
  today: name,
  limits: z.strictObject({ rows: count, bytes: count.nullable() }),
  example: name.optional(),
  partly: z.array(name).max(1_000).optional(),
  brief: longText.optional(),
  way: personal(z.array(wayStep).max(1_000).optional()),
})
const databasePutTogether = z.strictObject({
  type: z.literal('database.put_together'),
  v: v1,
  requestKey: name,
  things: z.array(name).max(1_000),
  sources: z.array(z.strictObject({ id: name, connection: name, title: name, tables: z.array(name).max(1_000), rows: count, bytes: count, readBytes: count.nullable(), times: count, keys: z.strictObject({ count, from: name }).nullable(), ms: count })).max(1_000),
  rows: count.nullable(),
  ms: count,
  together: z.strictObject({ ms: count, memoryBytes: count }).nullable(),
  code: name.nullable(),
})
const partnersFound = z.strictObject({
  kind: z.enum(['lost', 'empty']), of: z.strictObject({ connection: name, object: name, title: name }), partner: z.strictObject({ connection: name, object: name, title: name }), link: name.nullable(),
  rows: count.nullable(), without: count.nullable(), share: z.number().min(0).max(100).nullable(), level: z.enum(['none', 'below', 'beside', 'no_number', 'not_counted']),
})
const databasePutTogetherOverMap = databasePutTogether.extend({
  v: v2,
  map: z.array(z.strictObject({ entry: name, title: name, from: name.nullable() })).max(10_000),
  partners: z.array(partnersFound).max(1_000).nullable(),
})
const caseCameAgain = z.strictObject({
  type: z.literal('case.came_again'), v: v1, number: count, start: name, startedBy: z.strictObject({ kind: z.enum(['person', 'event', 'api']), id: name }), input: personal(jsonObject), changed: z.array(name).max(1_000), waits: z.boolean(),
})
const caseGivenOut = z.strictObject({
  type: z.literal('case.given_out'),
  v: v1,
  test: name,
  askedBy: name,
  agreedBy: name,
  replaced: z.array(z.strictObject({ kind: name, count })).max(100),
  // whoever has the file finds the case by it
  digest: personal(name),
  file: personal(z.string().max(MOST_GIVEN_OUT)),
  note: personal(z.string().max(MOST_GIVEN_OUT).optional()),
})

/** Every form that was ever written. Add a version; never change or remove one. */
const outsideAsked2 = z.strictObject({
  type: z.literal('outside.asked'),
  v: v2,
  outsideId: name,
  about: z.enum(['approval', 'question']),
  askedId: name,
  address: personal(words),
  name: personal(words.nullable()),
  language: name,
  until: time,
  link: count,
  by: name.nullable(),
  refused: z.enum(NOT_ASKED_BEFORE).nullable(),
  group: personal(words.nullable()),
  insteadOf: name.nullable(),
})

export const EVENT_FORMS: { readonly [T in RunEventType]: FormOf<T> } = {
  'run.started': {
    1: z.strictObject({
      type: z.literal('run.started'),
      v: v1,
      workflow: name,
      startedBy: z.strictObject({ kind: z.enum(['person', 'schedule', 'event', 'api', 'workflow']), id: name }),
      input: personal(json),
    }),
    2: startedWithHeaders,
    3: startedWithHeaders.extend({ v: v3, connections: z.record(name, name) }),
  },
  'file.given': {
    1: z.strictObject({
      type: z.literal('file.given'),
      v: v1,
      file: name,
      field: name,
      name: personal(words),
      mediaType: name,
      size: count,
      // whoever has the file finds the case by it
      digest: personal(name),
      lookedBy: name.nullable(),
    }),
    2: z.strictObject({
      type: z.literal('file.given'),
      v: v2,
      file: name,
      field: name,
      name: personal(words),
      mediaType: name,
      size: count,
      digest: personal(name.nullable()),
      lookedBy: name.nullable(),
      // the names of folders say whose papers lie there
      link: z.strictObject({ place: name, title: name, connection: name, path: personal(words), version: name, stays: z.boolean(), looksItself: z.boolean() }).nullable(),
    }),
  },
  'file.came': {
    1: z.strictObject({ type: z.literal('file.came'), v: v1, requestKey: name, connection: name, file: name, field: name, name: personal(words), mediaType: name, size: count, digest: personal(name), lookedBy: name.nullable() }),
  },
  'file.sent': {
    1: z.strictObject({ type: z.literal('file.sent'), v: v1, requestKey: name, connection: name, file: name, name: personal(words), mediaType: name, size: count, digest: personal(name), until: name.optional() }),
  },
  'file.fetched': {
    1: z.strictObject({ type: z.literal('file.fetched'), v: v1, requestKey: name, connection: name, file: name }),
  },
  'file.placed': {
    1: z.strictObject({
      type: z.literal('file.placed'), v: v1, requestKey: name, connection: name, kind: name, file: name,
      // where a file goes is often called like the customer
      there: personal(words), folder: personal(words.nullable()), table: name.nullable(), record: personal(words.nullable()), name: personal(words), address: personal(words.nullable()), isNew: z.boolean(),
    }),
  },
  'file.taken_away': {
    1: z.strictObject({ type: z.literal('file.taken_away'), v: v1, requestKey: name, connection: name, kind: name, there: personal(words) }),
  },
  'file.deleted': {
    1: z.strictObject({
      type: z.literal('file.deleted'), v: v1, file: name, name: personal(words), size: count, because: z.enum(['person', 'time']), reason: personal(words.nullable()), days: count.nullable(), madeFrom: name.nullable(),
    }),
  },
  'file.made': {
    1: z.strictObject({
      type: z.literal('file.made'),
      v: v1,
      step: name,
      requestKey: name,
      file: name,
      name: personal(words),
      mediaType: name,
      size: count,
      digest: personal(name),
      lookedBy: name.nullable(),
      replaces: name.nullable(),
    }),
  },
  'file.written': {
    1: z.strictObject({
      type: z.literal('file.written'),
      v: v1,
      step: name,
      file: name,
      name: personal(words),
      mediaType: name,
      size: count,
      digest: personal(name),
      lookedBy: name.nullable(),
      version: count,
      isNew: z.boolean(),
      template: name.nullable(),
      madeFrom: name.nullable(),
    }),
    2: z.strictObject({
      type: z.literal('file.written'),
      v: v2,
      step: name,
      file: name,
      name: personal(words),
      mediaType: name,
      size: count,
      digest: personal(name),
      lookedBy: name.nullable(),
      version: count,
      isNew: z.boolean(),
      template: name.nullable(),
      madeFrom: name.nullable(),
      drawn: z.strictObject({ connection: name, model: name, width: count, height: count, words: personal(words.nullable()) }).nullable(),
    }),
  },
  'file.not_written': { 1: z.strictObject({ type: z.literal('file.not_written'), v: v1, step: name, file: name, name: personal(words), misfits: count }) },
  'sheet.made': {
    1: z.strictObject({ type: z.literal('sheet.made'), v: v1, step: name, sheet: count, version: count, kind: z.enum(['page', 'chart', 'table', 'document', 'diagram', 'picture', 'code']), basedOn: count.nullable(), size: count, digest: name }),
  },
  'file.read': {
    1: z.strictObject({ type: z.literal('file.read'), v: v1, file: name, pages: count, words: count, unsure: count, unread: count }),
    2: z.strictObject({
      type: z.literal('file.read'),
      v: v2,
      file: name,
      why: name.nullable(),
      holds: z.array(z.strictObject({ what: name, count })).max(20),
      noticed: z.array(z.strictObject({ code: name, count })).max(40),
      recognised: z.strictObject({ pages: count, words: count, unsure: count, unread: count }).nullable(),
    }),
  },
  'file.rows': { 1: z.strictObject({ type: z.literal('file.rows'), v: v1, step: name, file: name, result: name, sheet: name.nullable(), rows: count }) },
  'protect.used': {
    1: z.strictObject({
      type: z.literal('protect.used'), v: v1, step: name, does: z.enum(['encrypt', 'decrypt', 'sign', 'check']), way: name, keys: z.array(name).max(20), signers: z.array(name).max(20).optional(), count: count.nullable(), file: name.nullable(), valid: z.boolean().nullable(), why: name.nullable(),
    }),
  },
  'file.corrected': { 1: z.strictObject({ type: z.literal('file.corrected'), v: v1, file: name, page: count, word: count, was: personal(words), now: personal(words) }) },
  'file.page_read': { 1: z.strictObject({ type: z.literal('file.page_read'), v: v1, file: name, page: count, reader: name, model: name.nullable(), pieces: count, unsure: count, why: name.nullable(), costUsd: decimal }) },
  'file.reading_asked': { 1: z.strictObject({ type: z.literal('file.reading_asked'), v: v1, file: name, level: name.nullable(), page: count.nullable(), pages: count }) },
  'file.piece_corrected': { 1: z.strictObject({ type: z.literal('file.piece_corrected'), v: v1, file: name, page: count, piece: count, kind: name, was: personal(jsonObject), now: personal(jsonObject.nullable()) }) },
  'file.unlocked': { 1: z.strictObject({ type: z.literal('file.unlocked'), v: v1, file: name, name: personal(words), how: z.enum(['own', 'typed', 'read']), named: name.nullable(), step: name.nullable(), isPartly: z.boolean() }) },
  'file.shown': { 1: z.strictObject({ type: z.literal('file.shown'), v: v1, step: name, file: name, pages: z.array(count).max(100), unread: z.array(count).max(100), covered: count }) },
  'lists.sent': {
    1: z.strictObject({
      type: z.literal('lists.sent'),
      v: v1,
      step: name,
      lists: z.array(z.strictObject({ place: z.enum(['input', 'tools', 'knowledge']), source: name, setting: z.enum(['table', 'itself']), rows: count, form: z.enum(['json', 'table']), tokens: count, asJson: count })).max(100),
      of: count,
      tokens: count,
      asJson: count,
      savedUsd: decimal.nullable(),
      order: personal(z.array(z.string().max(200)).max(1_000)),
    }),
  },
  'lists.read': { 1: z.strictObject({ type: z.literal('lists.read'), v: v1, step: name, setting: z.enum(['table', 'itself']), lists: z.array(z.strictObject({ field: name, rows: count })).max(100), isRead: z.boolean() }) },
  'step.started': { 1: z.strictObject({ type: z.literal('step.started'), v: v1, step: name, kind: name }) },
  'step.finished': {
    1: z.strictObject({
      type: z.literal('step.finished'),
      v: v1,
      step: name,
      result: z.enum(['done', 'failed', 'skipped', 'canceled']),
      output: personal(json),
      problem: problem.nullable(),
      observationIds: z.array(name).max(MOST_OBSERVATIONS),
    }),
    2: z.strictObject({
      type: z.literal('step.finished'),
      v: v2,
      step: name,
      result: z.enum(['done', 'failed', 'skipped', 'canceled']),
      output: personal(json),
      problem: recordedProblem.nullable(),
      observationIds: z.array(name).max(MOST_OBSERVATIONS),
    }),
  },
  'helper.asked': {
    1: z.strictObject({ type: z.literal('helper.asked'), v: v1, step: name, helper: name, input: personal(jsonObject), handsOver: z.array(name).max(1_000) }),
  },
  'step.retried': {
    1: z.strictObject({ type: z.literal('step.retried'), v: v1, step: name, person: name, reason: personal(words) }),
  },
  'run.repeated': {
    1: z.strictObject({
      type: z.literal('run.repeated'), v: v1, run: name, as: name, from: z.array(name).min(1).max(10), person: name, reason: personal(words), changed: z.array(name).max(1_000), input: personal(jsonObject.nullable()),
    }),
  },
  'run.settled': {
    1: z.strictObject({ type: z.literal('run.settled'), v: v1, person: name, reason: personal(words) }),
  },
  'run.tried_again': {
    1: z.strictObject({ type: z.literal('run.tried_again'), v: v1, run: name, as: name, from: z.array(name).max(10), number: z.int().min(2).max(1_000) }),
  },
  'steps.taken': {
    1: z.strictObject({
      type: z.literal('steps.taken'), v: v1, run: name, steps: z.array(z.strictObject({ step: name, kind: name, result: z.enum(['done', 'failed', 'skipped']), observationIds: z.array(name).max(MOST_OBSERVATIONS) })).max(1_000_000),
    }),
  },
  'answers.pinned': {
    1: z.strictObject({ type: z.literal('answers.pinned'), v: v1, steps: z.array(name).max(1_000), reads: z.array(name).max(1_000) }),
  },
  'rule.decided': {
    1: z.strictObject({
      type: z.literal('rule.decided'),
      v: v1,
      step: name,
      rule: name,
      by: z.enum(['expressions', 'table', 'person']),
      row: name.nullable(),
      person: name.nullable(),
      input: personal(jsonObject),
      output: personal(jsonObject),
    }),
    2: z.strictObject({
      type: z.literal('rule.decided'),
      v: v2,
      step: name,
      rule: name,
      by: z.literal('table'),
      row: name.nullable(),
      rows: z.array(name).max(PACKAGE_LIMITS.rows),
      gives: personal(z.array(jsonObject).max(PACKAGE_LIMITS.rows).nullable()),
      person: z.null(),
      input: personal(jsonObject),
      output: personal(jsonObject),
    }),
    3: z.strictObject({
      type: z.literal('rule.decided'),
      v: v3,
      step: name,
      rule: name,
      by: z.literal('table'),
      variant: name.nullable(),
      row: name.nullable(),
      // a variant can have rows of its own beside those of the basis
      rows: z.array(name).max(2 * PACKAGE_LIMITS.rows).nullable(),
      gives: personal(z.array(jsonObject).max(2 * PACKAGE_LIMITS.rows).nullable()),
      person: z.null(),
      input: personal(jsonObject),
      output: personal(jsonObject),
    }),
  },
  'answer.scored': {
    1: z.strictObject({
      type: z.literal('answer.scored'),
      v: v1,
      step: name,
      number: count,
      round: count,
      answer: personal(json),
      score: decimal,
      most: decimal.nullable(),
      reason: personal(z.string()),
      judges: personal(z.array(z.strictObject({ judge: name, result: z.number(), least: z.number(), most: z.number(), reason: z.string() })).max(100)),
    }),
  },
  'plan.made': {
    1: z.strictObject({
      type: z.literal('plan.made'),
      v: v1,
      step: name,
      version: count,
      why: personal(words),
      enough: z.boolean(),
      missing: personal(z.array(words).max(1_000)),
      jobs: personal(z.array(z.strictObject({ id: name, title: z.string(), what: z.string(), parts: z.array(z.string()), needs: z.array(name), tools: z.array(name) })).max(1_000)),
    }),
  },
  'job.asked': {
    1: z.strictObject({ type: z.literal('job.asked'), v: v1, step: name, plan: name, version: count, job: name, part: personal(words), tools: z.array(name).max(1_000) }),
  },
  'job.stopped': {
    1: z.strictObject({ type: z.literal('job.stopped'), v: v1, step: name, person: name }),
  },
  'plan.told': {
    1: z.strictObject({ type: z.literal('plan.told'), v: v1, step: name, person: name, words: personal(words) }),
  },
  'plan.ended': {
    1: z.strictObject({
      type: z.literal('plan.ended'),
      v: v1,
      step: name,
      version: count,
      stopped: z.enum(['enough', 'rounds', 'budget', 'time', 'planner']),
      complete: z.boolean(),
      missing: personal(z.array(words).max(1_000)),
    }),
  },
  'memory.used': {
    1: memoryUsed,
    2: memoryUsed.extend({ v: v2, refused: z.literal('classed') }),
  },
  'memory.proposed': {
    1: z.strictObject({
      type: z.literal('memory.proposed'),
      v: v1,
      step: name,
      memory: name.nullable(),
      without: name.nullable(),
      facts: z.array(z.strictObject({ as: z.enum(['waits', 'kept', 'known', 'waited', 'left_out', 'try']), proposal: name.optional(), entry: name.optional(), against: name.optional(), why: name.optional() })).max(10),
      output: personal(jsonObject),
    }),
  },
  'kept.found': {
    1: z.strictObject({ type: z.literal('kept.found'), v: v1, names: z.array(name).max(100), found: z.array(name).max(100), values: personal(jsonObject) }),
  },
  'knowledge.kept': {
    1: z.strictObject({
      type: z.literal('knowledge.kept'),
      v: v1,
      step: name,
      base: name,
      what: z.enum(['put', 'remove']),
      count,
      change: count.nullable(),
      documents: personal(z.array(z.strictObject({ key: words, title: words.nullable(), wasThere: z.boolean() })).max(1_000)),
      isTry: z.literal(true).optional(),
    }),
  },
  'sources.compared': {
    1: z.strictObject({
      type: z.literal('sources.compared'),
      v: v1,
      step: name,
      result: z.enum(['decided', 'not_known', 'conflict', 'not_compared']),
      person: name.nullable(),
      sources: personal(z.array(z.strictObject({ key: name, version: name, title: words, address: words.nullable(), changedAt: time.nullable(), owner: name, until: z.iso.date().nullable(), holdsFor: z.record(name, z.array(name).max(100)) })).max(1_000)),
      fields: personal(z.array(z.strictObject({ field: name, value: json, said: z.array(z.strictObject({ source: name, value: json, quote: words, stands: z.enum(['holds', 'wider', 'other_is_right', 'open']) })).max(1_000) })).max(1_000)),
      notUsed: personal(z.array(z.strictObject({ title: words, address: words, version: name, changedAt: time.nullable(), why: z.enum(LEFT_OUT) })).max(1_000)),
    }),
  },
  'sentences.checked': {
    1: sentencesChecked,
    // what the answer says of its own work was held against what was done
    2: sentencesCheckedWithDeeds,
    // the text of an action was, before it was done
    3: sentencesCheckedWithDeeds.extend({
      v: v3,
      action: z.strictObject({ id: name, requestKey: name }),
      output: personal(withStates),
    }),
    // it was held against what was asked
    4: sentencesChecked.extend({
      v: v4,
      asks: z.strictObject({ asked: count, answered: count }).nullable(),
      deeds: z.strictObject({ said: count, held: count }).nullable().optional(),
      action: z.strictObject({ id: name, requestKey: name }).optional(),
      output: personal(withStates.extend({ asked: z.array(z.strictObject({ quote: words, says: words, is: z.enum(['answered', 'put_off', 'left_out']), by: z.array(count) })) })),
    }),
  },
  'fit.checked': {
    1: z.strictObject({
      type: z.literal('fit.checked'),
      v: v1,
      step: name,
      sense: z.strictObject({ sure: decimal, why: z.enum(SENSELESS), then: z.enum(FIT_RULES) }).nullable(),
      topics: z.strictObject({ is: z.enum(TOPIC_FITS), sure: decimal.nullable(), names: z.array(name), by: z.enum(FIT_BY).nullable(), then: z.enum(FIT_RULES).nullable(), without: name.nullable() }).nullable(),
      became: z.enum(['goes_on', 'part', 'held']),
    }),
  },
  'code.asked': {
    1: z.strictObject({
      type: z.literal('code.asked'),
      v: v1,
      step: name,
      requestKey: name,
      language: z.enum(BOX_LANGUAGES),
      writtenBy: z.enum(['people', 'agent']),
      program: personal(program),
      files: personal(codeFiles),
      sites: z.array(name).max(100),
    }),
  },
  'code.ended': {
    1: codeEnded,
    2: codeEnded.extend({ v: v2, way: z.literal('e2b') }),
  },
  'code.kept': { 1: z.strictObject({ type: z.literal('code.kept'), v: v1, step: name, requestKey: name, receipt: name }) },
  'computer.opened': { 1: computerOpened, 2: computerOpened.extend({ v: v2, place: name }) },
  'computer.acted': {
    1: z.strictObject({
      type: z.literal('computer.acted'), v: v1, step: name, number: count, act: z.enum(COMPUTER_DOES),
      on: personal(words.nullable()), with: personal(words.nullable()), why: personal(words.nullable()),
      end: z.enum(COMPUTER_ENDS), says: personal(words.nullable()), asks: z.enum(COMPUTER_REASONS).nullable(), approvalId: name.nullable(),
      page: personal(z.strictObject({ address: words, title: words, text: z.string().max(200_000) }).nullable()),
      before: computerPicture.nullable(), picture: computerPicture.nullable(),
      refused: hosts, file: name.nullable(), ms: milliseconds,
    }),
  },
  'computer.taken': { 1: z.strictObject({ type: z.literal('computer.taken'), v: v1, step: name, person: name, for: z.enum(['own', 'sign_in', 'code']) }) },
  'computer.given_back': { 1: z.strictObject({ type: z.literal('computer.given_back'), v: v1, step: name, person: name, because: z.enum(['person', 'quiet', 'over']) }) },
  'computer.ended': { 1: z.strictObject({ type: z.literal('computer.ended'), v: v1, step: name, acts: count, times: count }) },
  'workbench.opened': {
    1: z.strictObject({
      type: z.literal('workbench.opened'), v: v1, step: name, times: count, image: z.enum(BENCH_IMAGES), sites: hosts, never: hosts,
      packages: z.array(z.strictObject({ from: z.enum(PACKAGE_KINDS), host: name, only: z.array(name).max(1_000).nullable() })).max(3), entries: count, ms: milliseconds,
    }),
  },
  'workbench.did': {
    1: z.strictObject({
      type: z.literal('workbench.did'), v: v1, step: name, number: count, act: z.enum(WORKBENCH_DOES),
      on: personal(z.string().max(1_100_000).nullable()), with: personal(z.string().max(1_100_000).nullable()), folder: personal(words.nullable()),
      end: z.enum(WORKBENCH_ENDS), code: z.int().nullable(), says: personal(words.nullable()), output: personal(z.string().max(200_000).nullable()), outputBytes: count, receipt: name.nullable(),
      reached: hosts, refused: personal(z.array(z.strictObject({ what: name, why: words })).max(1_000)), loaded: count, files: z.array(name).max(100), approvalId: name.nullable(), entries: count, bytes: count, ms: milliseconds,
    }),
  },
  'workbench.loaded': {
    1: z.strictObject({
      type: z.literal('workbench.loaded'), v: v1, step: name, number: count,
      packages: z.array(z.strictObject({ from: z.enum(PACKAGE_KINDS), name, version: name, digest: name, bytes: count, because: z.enum(['listed', 'needed', 'open']) })).min(1).max(1_000),
    }),
  },
  'workbench.taken': { 1: z.strictObject({ type: z.literal('workbench.taken'), v: v1, step: name, person: name }) },
  'workbench.given_back': { 1: z.strictObject({ type: z.literal('workbench.given_back'), v: v1, step: name, person: name, because: z.enum(['person', 'quiet', 'over']) }) },
  'workbench.ended': { 1: z.strictObject({ type: z.literal('workbench.ended'), v: v1, step: name, acts: count, times: count, entries: count, bytes: count, keptUntil: time.nullable() }) },
  'workbench.folder_deleted': { 1: z.strictObject({ type: z.literal('workbench.folder_deleted'), v: v1, step: name }) },
  'model.called': {
    1: z.strictObject({ type: z.literal('model.called'), v: v1, ...modelCalled }),
    2: z.strictObject({
      type: z.literal('model.called'),
      v: z.literal(2),
      ...modelCalled,
      passedOver,
    }),
    3: z.strictObject({ type: z.literal('model.called'), v: z.literal(3), ...modelCalled, level: levelOfCall, normalUsd: decimal.nullable() }),
    4: z.strictObject({ type: z.literal('model.called'), v: z.literal(4), ...modelCalled, measured, passedOver: passedOver.optional(), level: levelOfCall.optional(), normalUsd: decimal.nullable().optional() }),
    5: z.strictObject({ type: z.literal('model.called'), v: z.literal(5), ...modelCalled, measured: measuredWithSaved, passedOver: passedOver.optional(), level: levelOfCall.optional(), normalUsd: decimal.nullable().optional() }),
  },
  'model.thought': { 1: z.strictObject({ type: z.literal('model.thought'), v: v1, step: name, role: name, text: personal(longText.nullable()), isCut: z.boolean() }) },
  'model.level': {
    1: z.strictObject({
      type: z.literal('model.level'), v: v1, step: name, role: name,
      level: z.enum(['easy', 'normal', 'hard']), by: z.enum(['rule', 'model', 'moved', 'again']), why: name, sure: decimal.nullable(), lostUsd: decimal.nullable(),
    }),
  },
  'action.asked': {
    1: z.strictObject({
      type: z.literal('action.asked'),
      v: v1,
      requestKey: name,
      step: name,
      tool,
      agentId: name.nullable(),
      forPerson: name.nullable(),
      input: personal(jsonObject),
      undoes: name.nullable(),
    }),
  },
  'action.done': {
    1: z.strictObject({
      type: z.literal('action.done'),
      v: v1,
      requestKey: name,
      receipt: name,
      output: personal(json),
      allowedBy,
      saw: personal(words.nullable()),
    }),
    2: z.strictObject({
      type: z.literal('action.done'),
      v: z.literal(2),
      requestKey: name,
      receipt: name,
      output: personal(json),
      allowedBy,
      saw: personal(words.nullable()),
      notes: z.array(words).max(100),
    }),
    3: z.strictObject({
      type: z.literal('action.done'),
      v: z.literal(3),
      requestKey: name,
      receipt: name,
      output: personal(json),
      allowedBy: z.array(name).max(1_000),
      saw: personal(words.nullable()),
      notes: z.array(words).max(100),
      documents: personal(z.array(document).max(1_000)),
    }),
    4: z.strictObject({
      type: z.literal('action.done'),
      v: z.literal(4),
      requestKey: name,
      receipt: name,
      output: personal(json),
      allowedBy: z.array(name).max(1_000),
      saw: personal(words.nullable()),
      notes: z.array(words).max(100),
      documents: personal(z.array(document).max(1_000)),
      used: z.strictObject({ statedBytes: count.nullable(), readBytes: count.nullable(), ms: milliseconds }).nullable(),
    }),
    5: z.strictObject({
      type: z.literal('action.done'),
      v: z.literal(5),
      requestKey: name,
      receipt: name,
      output: personal(json),
      allowedBy: z.array(name).max(1_000),
      saw: personal(words.nullable()),
      notes: z.array(words).max(100),
      documents: personal(z.array(document).max(1_000)),
      used: z.strictObject({ statedBytes: count.nullable(), readBytes: count.nullable(), ms: milliseconds }).nullable(),
      before: z.boolean(),
    }),
    6: z.strictObject({
      type: z.literal('action.done'),
      v: z.literal(6),
      requestKey: name,
      receipt: name,
      output: personal(json),
      allowedBy: z.array(name).max(1_000),
      saw: personal(words.nullable()),
      notes: z.array(words).max(100),
      documents: personal(z.array(document).max(1_000)),
      used: z.strictObject({ statedBytes: count.nullable(), readBytes: count.nullable(), ms: milliseconds, documents: count.optional() }).nullable(),
      before: z.boolean(),
      leaves: z.strictObject({ system: name, docs: page, hours: count, stays: z.array(name).max(20) }).nullable(),
    }),
    7: z.strictObject({
      type: z.literal('action.done'),
      v: z.literal(7),
      requestKey: name,
      receipt: name,
      output: personal(json),
      allowedBy: z.array(name).max(1_000),
      saw: personal(words.nullable()),
      notes: z.array(words).max(100),
      documents: personal(z.array(datedDocument).max(1_000)),
      used: z.strictObject({ statedBytes: count.nullable(), readBytes: count.nullable(), ms: milliseconds, documents: count.optional() }).nullable(),
      before: z.boolean(),
      leaves: z.strictObject({ system: name, docs: page, hours: count, stays: z.array(name).max(20) }).nullable(),
    }),
    8: z.strictObject({
      type: z.literal('action.done'),
      v: z.literal(8),
      requestKey: name,
      receipt: name,
      output: personal(json),
      allowedBy: z.array(name).max(1_000),
      saw: personal(words.nullable()),
      notes: z.array(words).max(100),
      documents: personal(z.array(datedDocument).max(1_000)),
      used: z.strictObject({ statedBytes: count.nullable(), readBytes: count.nullable(), ms: milliseconds, documents: count.optional() }).nullable(),
      before: z.boolean(),
      leaves: z.strictObject({ system: name, docs: page, hours: count, stays: z.array(name).max(20) }).nullable(),
      otherwise: z.array(z.strictObject({ field: name, how: z.enum(KEPT_HOW), by: z.int().nullable(), isForPerson: z.boolean() })).min(1).max(50),
    }),
  },
  'results.left': {
    1: z.strictObject({
      type: z.literal('results.left'),
      v: v1,
      systems: z.array(z.strictObject({ name, docs: page })).max(100),
      answers: count,
      events: z.array(count).max(1_000_000),
      steps: z.array(name).max(1_000_000),
      files: z.array(name).max(10_000),
      stays: personal(z.array(z.strictObject({ receipt: name, values: z.array(words).max(10_000) })).max(100_000)),
    }),
  },
  'action.refused': {
    1: z.strictObject({ type: z.literal('action.refused'), v: v1, requestKey: name, problem }),
    2: z.strictObject({ type: z.literal('action.refused'), v: v2, requestKey: name, problem: recordedProblem, allowedBy }),
  },
  'action.failed': {
    1: z.strictObject({
      type: z.literal('action.failed'),
      v: v1,
      requestKey: name,
      attemptId: name.nullable(),
      problem,
      saw: personal(words.nullable()),
    }),
    2: z.strictObject({
      type: z.literal('action.failed'),
      v: v2,
      requestKey: name,
      attemptId: name.nullable(),
      problem: recordedProblem,
      saw: personal(words.nullable()),
      allowedBy,
    }),
  },
  'action.unknown': {
    1: z.strictObject({ type: z.literal('action.unknown'), v: v1, requestKey: name, attemptId: name, problem }),
    2: z.strictObject({ type: z.literal('action.unknown'), v: v2, requestKey: name, attemptId: name, problem: recordedProblem, allowedBy }),
  },
  'action.looked_for': {
    1: z.strictObject({
      type: z.literal('action.looked_for'),
      v: v1,
      requestKey: name,
      attemptId: name,
      person: name,
      where: personal(words),
      words: personal(words),
    }),
  },
  'action.came_back': {
    1: z.strictObject({
      type: z.literal('action.came_back'),
      v: v1,
      requestKey: name,
      attemptId: name,
      isLate: z.boolean(),
      why: z.enum(CAME_BACK_WHYS),
      at: time,
      who: personal(z.array(words)),
      said: personal(words),
    }),
  },
  'action.put_off': {
    1: z.strictObject({ type: z.literal('action.put_off'), v: v1, requestKey: name, until: time, because: z.enum(['early', 'late', 'day', 'holiday']), clock: name, clocks: z.array(name) }),
  },
  'action.let_out': {
    1: z.strictObject({ type: z.literal('action.let_out'), v: v1, requestKey: name, person: name, reason: personal(words) }),
  },
  'approval.asked': {
    1: z.strictObject({
      type: z.literal('approval.asked'),
      v: v1,
      approvalId: name,
      requestKey: name,
      title: personal(words),
      digest: name,
      role: name,
      deadline: time,
      askedBy: name,
    }),
    2: z.strictObject({
      type: z.literal('approval.asked'),
      v: v2,
      approvalId: name,
      requestKey: name,
      title: personal(words),
      digest: personal(name),
      role: name,
      deadline: time,
      askedBy: name,
    }),
    3: z.strictObject({
      type: z.literal('approval.asked'),
      v: z.literal(3),
      approvalId: name,
      requestKey: name,
      title: personal(words),
      digest: personal(name),
      role: name,
      deadline: time,
      askedBy: name,
      peopleNeeded: count,
    }),
    4: z.strictObject({
      type: z.literal('approval.asked'),
      v: z.literal(4),
      approvalId: name,
      requestKey: name,
      title: personal(words),
      digest: personal(name),
      role: name,
      deadline: time,
      askedBy: name,
      peopleNeeded: count,
      outsideNeeded: count,
    }),
  },
  'approval.said': {
    1: z.strictObject({
      type: z.literal('approval.said'),
      v: v1,
      approvalId: name,
      requestKey: name,
      person: name,
      answer: z.enum(['yes', 'no']),
      role: name,
      moreNeeded: count,
      reason: personal(words.nullable()),
      saw: personal(z.string()),
    }),
    2: z.strictObject({
      type: z.literal('approval.said'),
      v: v2,
      approvalId: name,
      requestKey: name,
      person: name,
      answer: z.enum(['yes', 'no']),
      role: name,
      moreNeeded: count,
      reason: personal(words.nullable()),
      saw: personal(z.string()),
      channel: name.nullable(),
    }),
    3: z.strictObject({
      type: z.literal('approval.said'),
      v: z.literal(3),
      approvalId: name,
      requestKey: name,
      person: name,
      answer: z.enum(['yes', 'no']),
      role: name,
      moreNeeded: count,
      reason: personal(words.nullable()),
      saw: personal(z.string()),
      channel: name.nullable(),
      goesAt: time.nullable(),
    }),
  },
  'approval.taken_back': {
    1: z.strictObject({
      type: z.literal('approval.taken_back'),
      v: v1,
      approvalId: name,
      requestKey: name,
      person: name,
      said: z.enum(['yes', 'no']),
      channel: name.nullable(),
    }),
  },
  'approval.decided': {
    1: z.strictObject({
      type: z.literal('approval.decided'),
      v: v1,
      approvalId: name,
      requestKey: name,
      result: z.enum(['given', 'refused', 'over', 'withdrawn']),
      people: z.array(name).max(100),
      reason: personal(words.nullable()),
      askedBy: name,
      decisions: personal(z.array(decision).max(100)),
      saw: personal(z.string()),
    }),
    2: z.strictObject({
      type: z.literal('approval.decided'),
      v: v2,
      approvalId: name,
      requestKey: name,
      result: z.enum(['given', 'refused', 'over', 'withdrawn']),
      people: z.array(name).max(100),
      reason: personal(words.nullable()),
      askedBy: name,
      decisions: personal(z.array(decision).max(100)),
      saw: personal(z.string()),
    }),
  },
  'question.asked': {
    1: z.strictObject({
      type: z.literal('question.asked'),
      v: v1,
      questionId: name,
      step: name,
      title: personal(words),
      role: name,
      deadline: time,
    }),
  },
  'question.answered': {
    1: z.strictObject({
      type: z.literal('question.answered'),
      v: v1,
      questionId: name,
      result: z.enum(['answered', 'over', 'withdrawn']),
      answer: personal(json),
      person: name.nullable(),
    }),
    2: z.strictObject({
      type: z.literal('question.answered'),
      v: v2,
      questionId: name,
      result: z.enum(['answered', 'over', 'withdrawn']),
      answer: personal(json),
      person: name.nullable(),
      channel: name.nullable(),
    }),
  },
  'outside.asked': {
    1: z.strictObject({
      type: z.literal('outside.asked'),
      v: v1,
      outsideId: name,
      about: z.enum(['approval', 'question']),
      askedId: name,
      address: personal(words),
      name: personal(words.nullable()),
      language: name,
      until: time,
      link: count,
      by: name.nullable(),
      refused: z.enum(NOT_ASKED_BEFORE).nullable(),
    }),
    2: outsideAsked2,
    // somebody has said no to what agents do with them
    3: outsideAsked2.extend({ v: v3, refused: z.enum(NOT_ASKED).nullable() }),
  },
  'outside.sent': {
    1: z.strictObject({
      type: z.literal('outside.sent'),
      v: v1,
      outsideId: name,
      kind: z.enum(['asked', 'remind', 'again', 'taken_back']),
      link: count,
      address: personal(words),
      subject: personal(words),
      text: personal(z.string()),
      unsure: z.literal(true).optional(),
    }),
    2: z.strictObject({
      type: z.literal('outside.sent'),
      v: v2,
      outsideId: name,
      kind: z.enum(['asked', 'remind', 'again', 'taken_back', 'settled']),
      link: count,
      address: personal(words),
      subject: personal(words),
      text: personal(z.string()),
      unsure: z.literal(true).optional(),
      design: z.strictObject({ name, number: count }).nullable(),
    }),
  },
  'outside.opened': { 1: z.strictObject({ type: z.literal('outside.opened'), v: v1, outsideId: name, codeSentAt: time }) },
  'outside.answered': {
    1: z.strictObject({ type: z.literal('outside.answered'), v: v1, outsideId: name, address: personal(words), openedAt: time, saw: personal(z.string()) }),
    2: z.strictObject({
      type: z.literal('outside.answered'),
      v: v2,
      outsideId: name,
      address: personal(words),
      openedAt: time,
      saw: personal(z.string()),
      about: z.enum(['approval', 'question']),
      askedId: name,
      said: z.enum(['yes', 'no']),
      answer: personal(json),
      reason: personal(words.nullable()),
    }),
  },
  'outside.ended': { 1: z.strictObject({ type: z.literal('outside.ended'), v: v1, outsideId: name, result: z.enum(['not_needed', 'taken_back', 'over', 'closed', 'not_delivered', 'not_allowed']), by: name.nullable() }) },
  'database.asked': {
    1: databaseAsked,
    2: databaseAsked.extend({ v: v2, part: name }),
  },
  'database.put_together': {
    1: databasePutTogether,
    2: databasePutTogetherOverMap,
    3: databasePutTogetherOverMap.extend({
      v: v3, partners: z.array(partnersFound.extend({ keys: count.nullable(), why: z.enum(['rights', 'too_large', 'not_possible', 'failed']).nullable() })).max(1_000),
    }),
  },
  'other_agent.told': {
    1: z.strictObject({
      type: z.literal('other_agent.told'),
      v: v1,
      requestKey: name,
      connection: name,
      agent: name,
      host: name,
      skill: name,
      talk: name,
      turn: count,
      text: personal(longText.nullable()),
      data: personal(json),
      isCut: z.literal(true).optional(),
    }),
  },
  'other_agent.answered': {
    1: z.strictObject({
      type: z.literal('other_agent.answered'),
      v: v1,
      requestKey: name,
      connection: name,
      agent: name,
      talk: name,
      turn: count,
      state: name,
      text: personal(longText.nullable()),
      data: personal(z.array(json).max(1_000)),
      files: personal(z.array(name).max(1_000)),
      marks: z.array(z.enum(EXCHANGE_MARKS)).max(EXCHANGE_MARKS.length),
      isCut: z.literal(true).optional(),
    }),
  },
  'content.checked': {
    1: z.strictObject({
      type: z.literal('content.checked'),
      v: v1,
      step: name.nullable(),
      requestKey: name.nullable(),
      place: z.enum(CONTENT_PLACES),
      verdict: z.enum(['pass', 'ask', 'refuse']),
      found: z.array(z.strictObject({ kind: z.enum([...CONTENT_SHAPES, 'own']), by: name.optional(), rule: z.enum(CONTENT_RULES), count, paths: places, ...howBad })).max(100),
      harms: z.array(z.strictObject({ harm: z.enum(CONTENT_HARMS), level: z.enum(HARM_LEVELS), rule: z.enum(HARM_RULES), count, paths: places })).max(CONTENT_HARMS.length).optional(),
      checks: z.array(z.strictObject({
        check: name, says: z.enum(CHECK_SAYS), reason: unmarked(words.nullable()), isAway: z.literal(true).optional(), isForGood: z.literal(true).optional(),
        judged: z.strictObject({ question: name.nullable(), rule: words, sets: z.array(name).max(50), severity: z.enum(SEVERITIES), path: z.string().max(2_000), sentence: unmarked(words), words: unmarked(words.nullable()), asks: name.optional() }).optional(),
      })).max(100).optional(),
      judging: z.strictObject({ asked: count, calls: count, costUsd: decimal, tookMs: milliseconds, without: name.nullable() }).optional(),
      marks: z.array(z.strictObject({ kind: z.enum(CONTENT_MARKS), count, paths: places, by: name.optional(), ...howBad })).max(1_000),
      gaps: z.array(z.strictObject({ kind: z.enum(CONTENT_GAPS), count, paths: places, by: name.optional() })).max(1_000),
      raisesApproval: z.boolean(),
    }),
    2: contentChecked,
    3: contentChecked.extend({ v: v3, beside: z.array(z.strictObject({ what: z.enum(BESIDE_PAGES), rule: z.enum(FILE_EXTRA_RULES), count, paths: places })).min(1).max(BESIDE_PAGES.length) }),
  },
  'conversation.heard': {
    1: z.strictObject({
      type: z.literal('conversation.heard'),
      v: v1,
      step: name,
      turn: count,
      from: count,
      summary: z.strictObject({ number: count.nullable(), digest: name.nullable(), upTo: count, isCorrected: z.boolean(), isNew: z.boolean() }).nullable(),
      leftOut: z.strictObject({ from: count, to: count }).nullable(),
      noSummary: name.nullable(),
    }),
  },
  'case.came_again': { 1: caseCameAgain, 2: caseCameAgain.extend({ v: v2, waits: z.literal(false) }), 3: caseCameAgain.extend({ v: v3, waits: z.literal(false) }) },
  'case.looked_at': { 1: z.strictObject({ type: z.literal('case.looked_at'), v: v1, person: name, upTo: count }) },
  'case.given_out': {
    1: caseGivenOut,
    2: caseGivenOut.extend({ v: v2, note: personal(z.string().max(MOST_GIVEN_OUT)) }),
  },
  'case.kept_back': { 1: z.strictObject({ type: z.literal('case.kept_back'), v: v1, test: name, mayHaveLeft: z.boolean() }) },
  'case.classed': {
    1: z.strictObject({
      type: z.literal('case.classed'), v: v1, class: z.enum(INFORMATION_CLASSES), before: z.enum(INFORMATION_CLASSES).nullable(),
      because: z.enum(['text', 'file', 'not_read', 'document', 'workflow', 'person', 'run', 'kept']), source: name.nullable(),
    }),
  },
  'case.class_asked': {
    1: z.strictObject({ type: z.literal('case.class_asked'), v: v1, change: name, file: name.nullable(), before: z.enum(INFORMATION_CLASSES), class: z.enum(INFORMATION_CLASSES).nullable(), person: name, reason: personal(words) }),
  },
  'case.class_decided': {
    1: z.strictObject({
      type: z.literal('case.class_decided'), v: v1, change: name, file: name.nullable(), before: z.enum(INFORMATION_CLASSES), class: z.enum(INFORMATION_CLASSES).nullable(),
      decision: z.enum(['approved', 'rejected', 'withdrawn', 'outdated']), askedBy: name, person: name.nullable(), note: personal(words.nullable()),
    }),
  },
  'text.translated': {
    1: z.strictObject({
      type: z.literal('text.translated'), v: v1, approvalId: name.nullable(), questionId: name.nullable(), person: name, language: name, model: name.nullable(), costUsd: decimal, leftOut: count,
      texts: personal(z.array(z.strictObject({
        text: z.string(), from: name, pieces: z.array(z.strictObject({ text: z.string(), said: z.string().nullable() })),
        differs: z.strictObject({ missing: z.array(z.string()), added: z.array(z.string()), isShort: z.boolean() }),
      }))),
    }),
  },
  'run.stopped': {
    1: z.strictObject({ type: z.literal('run.stopped'), v: v1, stopId: name, form: z.enum(['pause', 'end']), person: name, reason: personal(words) }),
    2: z.strictObject({ type: z.literal('run.stopped'), v: v2, stopId: name, form: z.literal('pause'), person: name, reason: personal(words), until: z.iso.datetime(), planned: z.boolean() }),
  },
  'run.continued': {
    1: z.strictObject({ type: z.literal('run.continued'), v: v1, stopId: name, person: name, reason: personal(words) }),
  },
  'run.finished': {
    1: z.strictObject({
      type: z.literal('run.finished'),
      v: v1,
      result: z.enum(['done', 'failed', 'canceled', 'overdue']),
      output: personal(json),
      problem: problem.nullable(),
      costUsd: decimal,
    }),
    2: z.strictObject({
      type: z.literal('run.finished'),
      v: v2,
      result: z.enum(['done', 'failed', 'canceled', 'overdue']),
      output: personal(json),
      problem: recordedProblem.nullable(),
      costUsd: decimal,
    }),
  },
}

/** An event does not have the form of its type and version. The message names the field and never its value. */
export class BadEvent extends Error {
  override readonly name = 'BadEvent'
}

function findForm(type: string, v: number): z.ZodObject | undefined {
  const versions = Object.hasOwn(EVENT_FORMS, type) ? (EVENT_FORMS as Record<string, Record<number, z.ZodType>>)[type] : undefined
  return versions && Object.hasOwn(versions, v) ? (versions[v] as z.ZodObject) : undefined
}

/** False: a newer version of the Runtime wrote this event. */
export const isKnownForm = ({ type, v }: { type: string; v: number }): boolean => findForm(type, v) !== undefined

function formOf(type: string, v: number): z.ZodObject {
  const form = findForm(type, v)
  if (!form) throw new BadEvent(`This version of the Runtime does not know version ${v} of the event ${JSON.stringify(type)}`)
  return form
}

/** `event` itself, when it has the form of its type and version. */
export function checkEvent(event: { type: string; v: number }): RunEvent {
  const result = formOf(event.type, event.v).safeParse(event)
  if (result.success) return event as RunEvent
  const problems = result.error.issues.slice(0, 5).map((issue) => `${issue.path.map(String).join('.') || 'the event'}: ${issue.message}`)
  throw new BadEvent(`The event ${JSON.stringify(event.type)} does not have its form: ${problems.join('; ')}`)
}

const inside = (schema: z.ZodType): z.ZodType => (schema instanceof z.ZodNullable || schema instanceof z.ZodOptional ? inside(schema.unwrap() as z.ZodType) : schema)

/** A field with a mark. `steps`: the way to it, with `[]` for each one of a list. */
interface Marked {
  way: string
  steps: string[]
  schema: z.ZodType
}

function* markedIn(schema: z.ZodType, fields: WeakSet<z.ZodType>, steps: string[] = []): Generator<Marked> {
  const parts = inside(schema)
  if (fields.has(schema)) yield { way: steps.join('.').replaceAll('.[]', '[]'), steps, schema }
  else if (parts instanceof z.ZodObject) for (const [part, one] of Object.entries(parts.shape)) yield* markedIn(one as z.ZodType, fields, [...steps, part])
  else if (parts instanceof z.ZodArray) yield* markedIn(parts.element as z.ZodType, fields, [...steps, '[]'])
}

const found = new Map<z.ZodType, { personal: Marked[]; unmarked: Marked[] }>()
function markedOf(type: string, v: number): { personal: Marked[]; unmarked: Marked[] } {
  const form = formOf(type, v)
  let known = found.get(form)
  if (!known) found.set(form, (known = { personal: [...markedIn(form, personalFields)], unmarked: [...markedIn(form, unmarkedFields)] }))
  return known
}

/** The fields of an event that can hold personal data, such as `output`, `problem.message` for a part of another one, and `checks[].reason` for a part of each one of a list. */
export const personalFieldsOf = (type: string, v: number): string[] => markedOf(type, v).personal.map(({ way }) => way)

const asObject = (value: Json | undefined): JsonObject | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null)

/** Each place to which these steps lead: `output`, `problem.message`, `checks[0].reason`. Undefined: nothing stands there. None leads to a part of something that is not there. */
function* placesIn(value: Json | undefined, [step, ...rest]: readonly string[], way = ''): Generator<{ way: string; value: Json | undefined }> {
  if (step === undefined) yield { way, value }
  else if (step === '[]') {
    if (Array.isArray(value)) for (const [at, one] of value.entries()) yield* placesIn(one, rest, `${way}[${at}]`)
  } else if (asObject(value)) yield* placesIn(asObject(value)![step], rest, way === '' ? step : `${way}.${step}`)
}
const isAnywhere = (event: object, marked: readonly Marked[]): boolean => marked.some(({ steps }) => !placesIn(event as JsonObject, steps).next().done)

/** Whether a part of this event goes with the personal data of its case. One whose only such fields are in a list has none when the list is empty or not there. `event`: the whole one, or the half that stays. */
export function hasPersonalPart(event: { type: string; v: number }): boolean {
  const { personal } = markedOf(event.type, event.v)
  return personal.some(({ steps }) => !steps.includes('[]')) || isAnywhere(event, personal)
}
/** Whether an older version has left such a value in the half that stays. */
export const hasUnmarked = (event: { type: string; v: number }): boolean => isAnywhere(event, markedOf(event.type, event.v).unmarked)
/** One of the two: who has no right to the values of the case does not read all of this event. */
export const hasPersonal = (event: { type: string; v: number }): boolean => hasPersonalPart(event) || hasUnmarked(event)

/** `value` with another one at this place, or without it: undefined. A part of something that is not there stays away. */
function withAt(value: Json, [step, ...rest]: readonly string[], put: Json | undefined): Json {
  if (Array.isArray(value)) return value.map((one, at) => (String(at) === step ? withAt(one, rest, put) : one))
  const parts = asObject(value)
  if (parts === null || step === undefined) return value
  const { [step]: before, ...others } = parts
  if (rest.length > 0) return before === undefined ? value : { ...parts, [step]: withAt(before, rest, put) }
  return put === undefined ? others : { ...parts, [step]: put }
}
const stepsTo = (way: string): string[] => way.match(/[^.[\]]+/g)!

/** The two halves of an event: what stays as long as the record, and what goes with the personal data of its case, by its places: `output`, `problem.message`, `checks[0].reason`. */
export function splitPersonal(event: RunEvent): { clear: JsonObject; personal: JsonObject } {
  let clear = { ...event } as unknown as JsonObject
  const personal: JsonObject = {}
  for (const { steps } of markedOf(event.type, event.v).personal) {
    for (const { way, value } of placesIn(clear, steps)) {
      // such as a problem without details
      if (value === undefined) continue
      personal[way] = value
      clear = withAt(clear, stepsTo(way), undefined) as JsonObject
    }
  }
  return { clear, personal }
}

/** An event from its two halves. Null: its personal data was deleted or is not shown, and each personal field has the emptiest value that its form allows. */
export function joinPersonal(clear: JsonObject, personal: JsonObject | null): RunEvent {
  return checkEvent(joined(clear, personal ?? emptied(clear, 'personal')) as unknown as RunEvent)
}

const joined = (clear: JsonObject, personal: JsonObject): JsonObject => Object.entries(personal).reduce((event, [way, value]) => withAt(event, stepsTo(way), value) as JsonObject, { ...clear })

/** The two halves of an event whose form this version does not know. */
export function newerEvent({ type, v, ...fields }: JsonObject, personal: JsonObject | null): NewerEvent {
  return { type: 'newer', v: 0, wrote: { type: type as string, v: v as number }, fields, personal }
}

/** An event as the version wrote it that knows its form, with the personal fields that were opened. */
export const asWritten = (event: RunEvent | NewerEvent): JsonObject =>
  event.type === 'newer' ? joined({ ...event.wrote, ...event.fields }, event.personal ?? {}) : (event as unknown as JsonObject)

const EMPTY: readonly Json[] = [null, '', [], {}, { texts: [], sentences: [], passages: [], sources: [] }, { texts: [], sentences: [], passages: [], sources: [], asked: [] }]

/** Each of these fields that the event has room for, with its emptiest value. One that may be missing is left out. */
function emptied(clear: JsonObject, which: 'personal' | 'unmarked'): JsonObject {
  const { type, v } = clear as { type: string; v: number }
  return Object.fromEntries(
    markedOf(type, v)[which].flatMap(({ way, steps, schema }) => {
      if (schema.safeParse(undefined).success) return []
      const value = EMPTY.find((empty) => schema.safeParse(empty).success)
      if (value === undefined) throw new TypeError(`The personal field ${way} of ${type} has no empty value`)
      return [...placesIn(clear, steps)].map((place) => [place.way, value])
    }),
  )
}

/** The event for somebody who has no right to the data of the case: every personal field has its emptiest value, and the rest is as it was. */
export function withoutPersonal(event: RunEvent): RunEvent {
  const { clear } = splitPersonal(event)
  return joinPersonal(hasUnmarked(event) ? joined(clear, emptied(clear, 'unmarked')) : clear, null)
}
