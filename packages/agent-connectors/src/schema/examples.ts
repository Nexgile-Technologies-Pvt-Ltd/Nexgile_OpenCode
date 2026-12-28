/**
 * `apps/<id>/examples.yaml`: what the system gets and what it answers, for every action and every start. The common list of tests plays the
 * system from this: a made-up service that refuses every request that is not exactly the one written here.
 *
 * In `request`, `${run.key}`, `${run.uuid}`, `${run.attempt}`, `${run.version}` and `${run.since}` stand for what the test takes for them.
 */
import { z } from 'zod'
import { JsonSchema, text } from '@nexgile/agent-spec/schema'
import { LANGUAGES } from './app.ts'

const line = text({ max: 2_000, lines: 'one' })
const values = z.record(z.string(), JsonSchema)

const SentSchema = z.strictObject({
  method: z.string(),
  /** Behind the address, decoded in nothing: as it goes over the line. */
  path: line,
  query: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: JsonSchema.optional(),
})
export type SentExample = z.infer<typeof SentSchema>

const ActionExampleSchema = z.strictObject({
  title: line.optional(),
  input: values,
  request: SentSchema,
  status: z.int().min(200).max(299).optional(),
  answer: JsonSchema.optional(),
  output: JsonSchema,
  /** For `repeat: look`: what the system answers when it is asked for our mark. */
  look: z.strictObject({ request: SentSchema, answer: JsonSchema, output: JsonSchema }).optional(),
})
export type ActionExample = z.infer<typeof ActionExampleSchema>

const StartExampleSchema = z.strictObject({
  input: values,
  event: z.strictObject({ headers: z.record(z.string(), z.string()).optional(), body: JsonSchema }).optional(),
  ask: z.strictObject({ request: SentSchema, answer: JsonSchema }),
  output: values,
})
export type StartExample = z.infer<typeof StartExampleSchema>

export const ExamplesSchema = z.strictObject({
  settings: z.record(z.string(), z.string()).optional(),
  account: z.strictObject({ request: SentSchema, answer: JsonSchema, name: line, id: line }),
  actions: z.record(z.string(), z.array(ActionExampleSchema).min(1)),
  starts: z.record(z.string(), z.array(StartExampleSchema).min(1)).optional(),
  /** Tasks as a person would write them, and the action that does each. The test of the search asks them all. */
  tasks: z.array(z.strictObject({ language: z.enum(LANGUAGES), text: line, finds: line })).min(2),
})
export type Examples = z.infer<typeof ExamplesSchema>
