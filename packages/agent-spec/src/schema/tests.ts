/**
 * `tests/<id>.yaml`: one case, what people answer, what goes wrong on purpose, and what has to be true at the end (EVL-1).
 *
 * The end is read from the business systems and the ledger, never from what the agent says. Everything that changed and is not named here
 * is a failure.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { DescriptionSchema, FieldNameSchema, IdSchema, ReasonSchema, RoleSchema, TitleSchema, text } from './text.ts'
import { DurationSchema, ExpressionSchema, JsonSchema, MomentSchema } from './values.ts'

/** What a made-up business system does wrong when a test asks for it (AFD-5). */
export const FAULTS = ['slow', 'lost_answer', 'late', 'twice', 'error_500', 'limit_429', 'wrong_shape'] as const
export type Fault = (typeof FAULTS)[number]

const list = <T extends z.ZodType>(item: T) => z.array(item).min(1).max(PACKAGE_LIMITS.expectations)

export const AnswerSchema = z
  .strictObject({
    step: IdSchema.describe('The step that asks, or the action step that needs an approval.'),
    by: RoleSchema.describe('In which role the person answers.').optional(),
    answer: z.enum(['yes', 'no', 'none']).describe('For an approval. "none": nobody answers.').optional(),
    value: z.record(FieldNameSchema, JsonSchema).describe('For a question: the filled form.').optional(),
    reason: ReasonSchema.optional(),
    after: DurationSchema.describe('How long the person takes.').optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.answer === undefined) === (value.value === undefined)) ctx.addIssue({ code: 'custom', message: 'Write either "answer" for an approval, or "value" for a question.' })
  })

export const ExpectSchema = z
  .strictObject({
    result: IdSchema.describe('The result of the "end" step that was reached.').optional(),
    state: z.enum(['done', 'failed', 'overdue', 'waiting']).describe('How the run stands at the end.').optional(),
    systems: list(
      z.strictObject({
        read: IdSchema.describe('A read of this package.'),
        with: z.record(FieldNameSchema, JsonSchema).describe('The input of this read.').optional(),
        expect: ExpressionSchema.describe('What is true: "${output.status} == \'paid\'".'),
        within: DurationSchema.describe('How long the system may need to show it.').optional(),
      }),
    )
      .describe('What the business systems show.')
      .optional(),
    actions: list(z.strictObject({ action: IdSchema.describe('An action of this package.'), times: z.int().min(0).max(10_000).describe('How often it happened. 0: it must not happen.'), with: z.record(FieldNameSchema, JsonSchema).describe('Only those with this input.').optional() }))
      .describe('What the ledger holds.')
      .optional(),
    output: list(ExpressionSchema).describe('What is true for the output: "${output.refundId} != \'\'".').optional(),
    judge: list(text({ max: PACKAGE_LIMITS.reason })).describe('Questions for a model, each to be answered with yes. A test with nothing else gets a warning.').optional(),
    other_changes: list(z.strictObject({ connection: IdSchema.describe('The business system in which it happens.'), place: text({ max: PACKAGE_LIMITS.value, lines: 'one' }).describe('Where in it, such as "invoices.lastSeen".'), reason: ReasonSchema })).describe('Changes that are allowed although no action names them.').optional(),
  })
  .superRefine((value, ctx) => {
    if (Object.keys(value).filter((field) => field !== 'other_changes').length === 0) ctx.addIssue({ code: 'custom', message: 'A test expects at least one thing. Best is "systems": what a business system shows at the end.' })
  })

export const TestSchema = z
  .strictObject({
    id: IdSchema.describe('The same as the name of the file.'),
    title: TitleSchema,
    description: DescriptionSchema.optional(),
    workflow: IdSchema.describe('A file in workflows/.').optional(),
    agent: IdSchema.describe('A file in agents/, to test one agent alone.').optional(),
    must: z.boolean().describe('This test has to pass in every run before a release. True when nothing is written.').optional(),
    at: MomentSchema.describe('What time it is when the test begins.').optional(),
    start: z.record(IdSchema, JsonSchema).describe('What each business system holds at the start, by the name of its connection.').optional(),
    input: z.record(FieldNameSchema, JsonSchema).describe('The input of the workflow or the agent.'),
    answers: list(AnswerSchema).describe('What people answer.').optional(),
    faults: list(
      z.strictObject({
        connection: IdSchema.describe('The business system that has the fault.'),
        fault: z.enum(FAULTS).describe('What goes wrong: a slow answer, a lost answer, a change that shows late, a call that arrives twice, the error 500, the limit 429, or an answer of another shape.'),
        tool: IdSchema.describe('Only calls of this read or action.').optional(),
        times: z.int().min(1).max(1_000).describe('For how many calls. 1 when nothing is written.').optional(),
        delay: DurationSchema.describe('For "slow".').optional(),
      }),
    )
      .describe('What goes wrong on purpose.')
      .optional(),
    expect: ExpectSchema.describe('What is true at the end.'),
  })
  .superRefine((value, ctx) => {
    if ((value.workflow === undefined) === (value.agent === undefined)) ctx.addIssue({ code: 'custom', message: 'Say what is tested: either "workflow" or "agent".' })
  })
  .meta({ id: 'Test', title: 'Test' })
export type PackageTest = z.infer<typeof TestSchema>
