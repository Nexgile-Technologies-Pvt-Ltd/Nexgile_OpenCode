/**
 * WIS-4: the organisation's databases for the agents of a workspace (under PLT-15's rules for runner routes; docs/cloud/data-connections.md):
 *
 * POST /internal/v1/runner/data       runner.data      which there are, what is in one, and the columns of a table
 * POST /internal/v1/runner/data/ask   runner.dataAsk   one question, or only how much it would read
 * POST /internal/v1/runner/data/note  runner.dataNote  proposes a note on a table or a word (WIS-5); it counts after a person took it over
 *
 * A workspace never gets the password of a database, its address or its account: the platform asks, and gives rows. `personId` names whom the turn works for.
 * The platform looks at each call again whether that person is in this workspace, may ask databases, and whether the connection is open for them. A turn that
 * works for nobody known, or for several, asks nothing.
 *
 * A database may have to wake up first, so the answer to a question comes as lines of JSON: `wait` every few seconds while it takes, and one last line with
 * the whole answer. A line that breaks before that gave nothing, never a part: the question is stopped then, as when the one who asked goes away.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { BIDI_CONTROLS_MESSAGE, noBidiControls } from '../schemas/common.ts'
import { DATA_LIMITS, DATA_QUESTION_STATES, DATA_REASONS, DATA_SHOWN, DATA_STATES } from '../schemas/data-connections.ts'
import { DATA_NOTE_LIMITS, DATA_NOTE_STATES, DataNoteTerm, DataNoteText } from '../schemas/data-notes.ts'

/** The parts of the routes after `/internal/v1/runner/`. */
export const DATA_ROUTE = 'data'
export const DATA_ASK_ROUTE = 'data/ask'
export const DATA_NOTE_ROUTE = 'data/note'
export const DATA_LINES_TYPE = 'application/x-ndjson'
/** So often a line comes while a question runs. */
export const DATA_WAIT_MS = 5_000
/** After so long without a line there is nobody at the other end. */
export const DATA_SILENCE_MS = 30_000

const Text = (max: number) => z.string().trim().min(1).max(max)
const Connection = Text(DATA_LIMITS.nameChars)

export const RunnerDataRequest = z.discriminatedUnion('what', [
  z.strictObject({ what: z.literal('list'), personId: z.uuid() }),
  /** Without `table` the tables, those that hold the words of `query` when there are some. With it that table, by its name or `schema.name`, and `query` is about its columns. */
  z.strictObject({ what: z.literal('describe'), personId: z.uuid(), connection: Connection, table: Text(600).optional(), query: Text(200).optional() }),
  /** The notes for a question: those that fit first. */
  z.strictObject({ what: z.literal('notes'), personId: z.uuid(), connection: Connection, question: Text(2_000) }),
])
export type RunnerDataRequest = z.infer<typeof RunnerDataRequest>

export const RUNNER_DATA_LIMITS = {
  /** Of a list of tables. */
  tables: 200,
  /** Tables of one name in several schemas. */
  sameName: 5,
  /** Of one answer: those that fit, and others as long as there is room. */
  notes: 40,
} as const

const Count = z.number().min(0)
/** What somebody of the organisation says that a table (`schema.name`) or a word means (WIS-5). */
export const RunnerDataNote = z.object({
  id: z.string().max(64),
  kind: z.enum(['table', 'term']),
  about: z.string().max(700),
  note: z.string().max(DATA_NOTE_LIMITS.noteChars),
  /** Who wrote it, or took it over from an agent. Null: they are gone. */
  by: z.string().max(200).nullable(),
  at: z.string().max(40),
  /** It is about the question or the table that was named. The others are there because there are few. */
  fits: z.boolean(),
  /** CMP-6: no note but what the company map says, as `word/active-customer`. `by` is who is responsible for it then, and `at` when it was approved. */
  entry: z.string().max(200).optional(),
  /** CMP-8: what the company map says about it gives no answer now, and this is why. `note` says it too, for a runner that does not know this yet. */
  stopped: z.string().max(DATA_NOTE_LIMITS.noteChars).optional(),
})
export type RunnerDataNote = z.infer<typeof RunnerDataNote>
export const RunnerDatabase = z.object({
  name: z.string().max(DATA_LIMITS.nameChars),
  about: z.string().max(DATA_LIMITS.aboutChars),
  system: z.string().max(40),
  state: z.enum(DATA_STATES),
  /** Tables that may be asked. */
  tables: Count,
  /** When its tables were read last. */
  readAt: z.string().max(40).nullable(),
  /** Of one question, and of a person in a day with what of it is used. */
  limits: z.object({ seconds: Count, rows: Count, bytes: Count, dayBytes: Count, usedToday: Count }),
})
export type RunnerDatabase = z.infer<typeof RunnerDatabase>
export const RunnerDataTable = z.object({
  schema: z.string().max(300),
  name: z.string().max(300),
  kind: z.enum(['table', 'view']),
  about: z.string().max(2_000).nullable(),
  rows: Count.nullable(),
  columns: Count,
  hidden: Count,
})
export type RunnerDataTable = z.infer<typeof RunnerDataTable>
export const RunnerDataColumns = RunnerDataTable.extend({
  columns: z.array(z.object({ name: z.string().max(300), type: z.string().max(300), about: z.string().max(2_000).nullable(), shown: z.enum(['all', ...DATA_SHOWN]) })).max(DATA_LIMITS.columns),
})
export type RunnerDataColumns = z.infer<typeof RunnerDataColumns>

export const RunnerData = z.object({
  /** All that this person may ask, or the one that was named. Empty: there is none, or none for them, which is the same. */
  databases: z.array(RunnerDatabase).max(200),
  /** Null: nobody asked for its tables. */
  tables: z.object({ schemas: z.array(z.object({ name: z.string().max(300), tables: Count })).max(DATA_LIMITS.schemas), items: z.array(RunnerDataTable).max(RUNNER_DATA_LIMITS.tables), isMore: z.boolean() }).nullable(),
  /** The table that was named, or those of this name. Null: nobody named one. */
  named: z.array(RunnerDataColumns).max(RUNNER_DATA_LIMITS.sameName).nullable(),
  /** For a question, or on the table that was named. `isMore`: there are more than these. A platform from before WIS-5 says nothing. */
  notes: z.object({ items: z.array(RunnerDataNote).max(RUNNER_DATA_LIMITS.notes), isMore: z.boolean() }).nullable().default(null),
  /** ACR-3: the company map has tables that this person may ask about (data-across.ts). Said with `list`. Null: it has none for them, or the platform does not know a map. */
  map: z.object({ tables: Count }).nullable().default(null),
})
export type RunnerData = z.infer<typeof RunnerData>

export const RunnerDataAsk = z.strictObject({
  personId: z.uuid(),
  /** Made by the runner, so that a question that is sent twice is asked once. */
  id: z.uuid(),
  sessionId: Text(200),
  /** ACR-5: the chat for which this session works, when it is not the chat itself. */
  chatId: Text(200).optional(),
  /** ACR-5: where the work comes from when that is outside of the app (`door:slack`), because its answer can go back there. ACR-9: `start:service`, a program began it for this person. */
  from: z.array(Text(60)).max(20).optional(),
  connection: Connection,
  /** What it asks, in a few words. */
  title: Text(DATA_LIMITS.titleChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).optional(),
  statement: z.string().min(1).max(DATA_LIMITS.statementChars),
  /** Only how much it would read. */
  isEstimate: z.boolean(),
})
export type RunnerDataAsk = z.infer<typeof RunnerDataAsk>

const Bytes = Count.nullable()
export const RunnerDataAnswer = z.object({
  id: z.string().max(64),
  state: z.enum(DATA_QUESTION_STATES),
  reason: z.enum(DATA_REASONS).nullable(),
  message: z.string().max(2_000).nullable(),
  statedBytes: Bytes,
  readBytes: Bytes,
  usd: Count.nullable(),
  ms: Count.nullable(),
  at: z.string().max(40),
  /** Null: there are none, because of `reason`. */
  rows: z
    .object({
      columns: z.array(z.object({ name: z.string().max(1_000), kind: z.string().max(40) })).max(DATA_LIMITS.columns),
      rows: z.array(z.array(z.string().nullable())),
      isCut: z.boolean(),
      notes: z.array(z.string().max(1_000)).max(50),
    })
    .nullable(),
  /** The tables that it asked (WIS-5), for the card of an answer. */
  tables: z.array(z.string().max(600)).max(200).default([]),
  /** What people say about these tables, and about words in its title. */
  notes: z.array(RunnerDataNote).max(RUNNER_DATA_LIMITS.notes).default([]),
})
export type RunnerDataAnswer = z.infer<typeof RunnerDataAnswer>

export const RunnerDataLine = z.discriminatedUnion('line', [
  z.object({ line: z.literal('wait') }),
  z.object({ line: z.literal('answer'), answer: RunnerDataAnswer }),
  z.object({ line: z.literal('estimate'), estimate: z.object({ reason: z.enum(DATA_REASONS).nullable(), message: z.string().max(2_000).nullable(), statedBytes: Bytes, usd: Count.nullable(), tables: z.array(z.string().max(600)).max(200) }) }),
  /** No such connection for this person, or they may not ask any. */
  z.object({ line: z.literal('no'), why: z.enum(['no_connection', 'no_right', 'off', 'failed']) }),
])
export type RunnerDataLine = z.infer<typeof RunnerDataLine>

/** An agent proposes a note, for the person that its turn works for. */
export const RunnerDataPropose = z.strictObject({
  personId: z.uuid(),
  sessionId: Text(200),
  connection: Connection,
  /** `table`: by its name or `schema.name`. */
  about: z.union([z.strictObject({ table: Text(600) }), z.strictObject({ term: DataNoteTerm })]),
  note: DataNoteText,
})
export type RunnerDataPropose = z.infer<typeof RunnerDataPropose>
/** `there`: the same note is kept or proposed already. */
export const RunnerDataProposed = z.object({ result: z.enum(['proposed', 'there', 'no_right', 'no_connection', 'no_table', 'several_tables', 'full', 'off']), state: z.enum(DATA_NOTE_STATES).nullable().default(null) })
export type RunnerDataProposed = z.infer<typeof RunnerDataProposed>
