/**
 * `apps/<id>/examples.yaml`: what the system gets and what it answers, for every action and every start. The common list of tests plays the
 * system from this: a made-up service that refuses every request that is not exactly the one written here.
 *
 * In `request`, `${run.key}`, `${run.uuid}`, `${run.uuid4}`, `${run.attempt}`, `${run.version}` and `${run.since}` stand for what the test takes for them.
 * In `renew` and `event` of a start, `${run.address}` is where the events go, and `${run.secret}` is the secret that is only for them.
 * A body or an answer that is no text, such as a workbook, is `base64:UEsDB…`.
 * In a request and in an answer, `{ base64url: "Hello" }` stands for this text as a system wants it: `SGVsbG8`.
 */
import { z } from 'zod'
import { DataSchemaSchema, FieldNameSchema, JsonSchema, text } from '@nexgile/agent-spec/schema'
import { LANGUAGES } from './parts.ts'

const line = text({ max: 2_000, lines: 'one' })
const values = z.record(z.string(), JsonSchema)
/** As it goes over the line. A package writes no number with a point, and a system does. */
const wire = z.json()

const SentSchema = z.strictObject({
  method: z.string(),
  /** Behind the address, decoded in nothing: as it goes over the line. */
  path: line,
  query: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: wire.optional(),
})
export type SentExample = z.infer<typeof SentSchema>

const GoodSchema = z.int().min(200).max(299)
/** 404 for what a function has to know is not there. */
const AskedSchema = z.strictObject({ request: SentSchema, status: z.union([GoodSchema, z.literal(404)]).optional(), headers: z.record(z.string(), z.string()).optional(), answer: wire.optional() })

/** A file whose bytes are this text. */
const FileSchema = z.strictObject({ type: line, text: z.string().max(20_000) })
export type FileExample = z.infer<typeof FileSchema>

/** One request and what comes back. What follows `answer` is only for a function in `code`. */
const EXCHANGE = {
  request: SentSchema,
  status: z.int().min(200).max(499).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  answer: wire.optional(),
  /** Nobody sees anything of this request (`prepares` in the function). */
  prepares: z.literal(true).optional(),
  /** Beside `prepares`: it stands there for everybody already, so when its answer is lost, nobody says that nothing happened (`preparedOnce`). */
  stays: z.literal(true).optional(),
  /** It goes again by itself when no answer comes (`mayRepeat`). */
  repeats: z.literal(true).optional(),
  /** A GET for whose answer the system takes money, so it goes once (`costs`). */
  costs: z.literal(true).optional(),
  /** Refusals that are an answer to it (`takes`). 500: SharePoint says it also to an order that it understands and refuses, and the function reads which one that was. */
  takes: z.array(z.int().min(300).max(500)).min(1).optional(),
  /** It only tidies up after the work, such as the end of a session: whatever comes of it, the action is done. */
  tidies: z.literal(true).optional(),
}
const ExchangeSchema = z.strictObject(EXCHANGE)
export type ExchangeExample = z.infer<typeof ExchangeSchema>

const ActionExampleSchema = z.strictObject({
  title: line.optional(),
  input: values,
  /** For an action with `own_fields`: those that the package wants back. */
  own: z.record(FieldNameSchema, DataSchemaSchema).optional(),
  /** The files that the input names, and in the answer those that came with it. A field with `format: file` has their names here. */
  files: z.record(line, FileSchema).optional(),
  kept: z.record(line, FileSchema).optional(),
  /** The version that was read before the change, where the answer has it in a form that a test cannot choose, such as a number. Null: nobody has read it, as what is made was not there. */
  version: line.nullable().optional(),
  /** What a function in `prepare` asks before the request, and what comes back. */
  before: z.array(AskedSchema).min(1).optional(),
  ...EXCHANGE,
  output: JsonSchema,
  /** For a function: what it sends after the first request, and what comes back. */
  then: z.array(ExchangeSchema).min(1).optional(),
  /** For an action with `shows` that sends what a person has said yes to: exactly that. An example begins after the yes. */
  agreed: values.optional(),
  /** For a function: what it had written down when it was here with the same key before, and what it writes down now. The last one counts. */
  known: values.optional(),
  written: values.optional(),
  /** For a list by a function: how many entries are wanted, and whether there are more. */
  limit: z.int().min(1).optional(),
  more: z.literal(true).optional(),
  /** For `repeat: look`: what the system answers when it is asked for our mark. A function in `code` can ask more than once: `then`. */
  look: z.strictObject({ request: SentSchema, /** 404 for what a deletion took away. */ status: z.union([GoodSchema, z.literal(404)]).optional(), answer: wire.optional(), then: z.array(ExchangeSchema).min(1).optional(), /** What the change had written down before its answer was lost, where that is not "known". */ known: values.optional(), output: JsonSchema }).optional(),
})
export type ActionExample = z.infer<typeof ActionExampleSchema>

const StartExampleSchema = z.strictObject({
  input: values,
  event: z.strictObject({ headers: z.record(z.string(), z.string()).optional(), body: wire }).optional(),
  /**
   * `before`, `then` and `nothing` are for a function: what it has to know before it can ask what is new, what it sends after that first request, and
   * what that one gives while nothing is new. `first`: what the very first look asks instead, which only takes the mark from which on things are new.
   */
  ask: z.strictObject({ before: z.array(AskedSchema).min(1).optional(), request: SentSchema, answer: wire, then: z.array(ExchangeSchema).min(1).optional(), nothing: wire.optional(), first: AskedSchema.optional() }),
  /** For a function that keeps something from look to look (`ask.remembers`): what it had kept before this question, and what it keeps after it. */
  remembered: values.optional(),
  remember: values.optional(),
  /** What it keeps when nothing was new (`ask.nothing`), where that is not `remembered` itself, such as the time of the look. */
  still: values.optional(),
  /** What is sent so that the system tells what is new (`event.renew`). For a function: its first request, and what it sends after that. */
  renew: z.strictObject({ ...EXCHANGE, then: z.array(ExchangeSchema).min(1).optional() }).optional(),
  /** What the function in `prepare` has made, when a place in `fields` names it. */
  made: z.record(z.string(), line).optional(),
  output: values,
})
export type StartExample = z.infer<typeof StartExampleSchema>

const ChoiceSchema = z.strictObject({ value: line, title: line, about: line.optional() })

export const ExamplesSchema = z.strictObject({
  settings: z.record(z.string(), z.string()).optional(),
  /** For `fields_of`: what is asked to find out the kinds of records, and the fields of one kind, and what comes of the answers. */
  fields_of: z
    .strictObject({
      kinds: z.strictObject({ asks: z.array(AskedSchema).min(1), gives: z.array(z.strictObject({ kind: line, title: line })), /** What there is all the same when the system answers 403: the kinds that every account has. */ refused: z.array(z.strictObject({ kind: line, title: line })).min(1).optional() }).optional(),
      kind: line,
      asks: z.array(AskedSchema).min(1),
      gives: z.array(z.record(z.string(), wire)).min(1),
      /** What the reader says of the kind itself: which field is its number, which its name, and what its page is called. */
      names: z.strictObject({ number: line, called: line, page: line, at: line }).partial().optional(),
      /** The same questions for other kinds, for the actions that write or read their fields. */
      others: z.array(AskedSchema).optional(),
    })
    .optional(),
  /** For `choices`, each of them: what is asked for it, within which others, and what comes of the answers. */
  choices: z
    .record(
      line,
      z.array(z.strictObject({ within: z.record(line, line).optional(), asks: z.array(AskedSchema).min(1), gives: z.array(ChoiceSchema), /** What can be chosen all the same when the system answers 403. */ refused: z.array(ChoiceSchema).min(1).optional() })).min(1),
    )
    .optional(),
  /** `name` and `id` are not there where nobody signs in. */
  account: z.strictObject({ request: SentSchema, answer: wire, name: line.optional(), id: line.optional() }),
  actions: z.record(z.string(), z.array(ActionExampleSchema).min(1)),
  starts: z.record(z.string(), z.array(StartExampleSchema).min(1)).optional(),
  /** Tasks as a person would write them, and the action that does each. The test of the search asks them all. */
  tasks: z.array(z.strictObject({ language: z.enum(LANGUAGES), text: line, finds: line })).min(2),
})
export type Examples = z.infer<typeof ExamplesSchema>
