/**
 * `tests/<id>.yaml`: one case, what people answer, what goes wrong on purpose, and what has to be true at the end (EVL-1).
 *
 * The end is read from the business systems and the ledger, never from what the agent says. Everything that changed and is not named here
 * is a failure.
 *
 * What is tested is a workflow, or one part alone: an agent, a rule or an action. The one step of such a test is called `agent`, `rule` or
 * `action`, and its input may be wrong on purpose. The program makes tests of rules and actions itself (`../make-tests`).
 */
import { z } from 'zod'
import { AlikeSchema } from './alike.ts'
import { JudgedSchema } from './judges.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { ProtectInTestSchema } from './protect-step.ts'
import { TestFileSchema } from './test-files.ts'
import { RowsBackSchema } from './test-rows.ts'
import { DescriptionSchema, EmailSchema, FieldNameSchema, IdSchema, ReasonSchema, RoleSchema, TitleSchema, reference, text } from './text.ts'
import { BroughtJsonSchema, durationMs, DurationSchema, ExpressionSchema, JsonSchema, MomentSchema, Sha256Schema } from './values.ts'

/** What a made-up business system does wrong when a test asks for it (AFD-5). */
export const FAULTS = ['slow', 'lost_answer', 'late', 'twice', 'error_500', 'limit_429', 'wrong_shape'] as const
export type Fault = (typeof FAULTS)[number]

const list = <T extends z.ZodType>(item: T) => z.array(item).min(1).max(PACKAGE_LIMITS.expectations)

/** Who answers in a test: somebody with a role, or somebody outside the company. */
export const AnsweredBySchema = z.string().superRefine((value, ctx) => {
  if (value === 'outside') return
  const role = RoleSchema.safeParse(value)
  if (!role.success) ctx.addIssue({ code: 'custom', message: value.startsWith('role:') ? role.error.issues[0]!.message : 'Write "role:" and an id, or "outside" for somebody outside the company. For example "role:finance-lead".' })
}).meta({ pattern: '^(role:[a-z0-9][a-z0-9-]*|outside)$' })

export const AnswerSchema = z
  .strictObject({
    step: IdSchema.describe('The step that asks, or the action step that needs an approval. Also one in a workflow that this one starts. For people of another package: the step of this one that calls it.'),
    by: AnsweredBySchema.describe('In which role the person answers: the one that is asked, or the stand-in, who is asked when the deadline is over. "outside": one of the people outside the company whom the package asks.').optional(),
    answer: z.enum(['yes', 'no', 'none']).describe('For an approval. "none", for a question too: nobody answers. "no", also for what a business system asks: the person does not want to answer it.').optional(),
    value: z.record(FieldNameSchema, BroughtJsonSchema).describe('For a question: the filled form. For a file, its name and its text: { name: letter.pdf, text: "..." }.').optional(),
    reason: ReasonSchema.optional(),
    after: DurationSchema.describe('How long the person takes, counted from the moment when they are asked. A stand-in is asked at the deadline.').optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.answer === undefined) === (value.value === undefined)) ctx.addIssue({ code: 'custom', message: 'Write either "answer" for an approval, or "value" for a question, or "answer: none" when nobody answers.' })
  })

/** An event for which a step waits, in place of the system or the program that would send it. */
export const EventInTestSchema = z.strictObject({
  step: IdSchema.describe('The step that waits for the event. Also one in a workflow that this one starts.'),
  brings: z.record(FieldNameSchema, BroughtJsonSchema).describe('What the event brings, as the "output" of the step says it. For a file, its name and its text, as in an answer.').optional(),
  after: DurationSchema.describe('How long it takes until the event comes, counted from the moment when the step begins to wait. Without it, the event comes at once. With more than the deadline of the step, it comes too late, and needs no "brings".').optional(),
})
export type EventInTest = z.infer<typeof EventInTestSchema>
/** Whether it takes longer than the step waits. Then it never comes there, and nobody has to say what it brings. */
export const comesTooLate = ({ after }: Pick<EventInTest, 'after'>, deadline: string): boolean => after !== undefined && durationMs(after)! > durationMs(deadline)!

/** What is recorded, by the name of the field that says it. */
export const RECORDED_KINDS = ['read', 'action', 'function'] as const
export type RecordedKind = (typeof RECORDED_KINDS)[number]

/** One answer of a business system, as a real case has recorded it (QUA-3). */
export const RecordedSchema = z
  .strictObject({
    read: IdSchema.describe('The read of this package that was asked.').optional(),
    action: IdSchema.describe('The action of this package that was done.').optional(),
    function: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('The function of a worker that a step "code" called.').optional(),
    with: z.record(FieldNameSchema, BroughtJsonSchema).describe('With what it was asked. A field that is not named here may have any value.').optional(),
    gave: BroughtJsonSchema.describe('What came back. An action whose system answers nothing has no "gave".').optional(),
    refused: z
      .strictObject({ code: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('The word for it, such as "not_found".'), message: text({ max: PACKAGE_LIMITS.reason }).describe('What an agent reads.') })
      .describe('The system said no.')
      .optional(),
    after: DurationSchema.describe('It holds only after the test has waited so long, for an answer of a person or for a day.').optional(),
  })
  .superRefine((value, ctx) => {
    if (RECORDED_KINDS.filter((kind) => value[kind] !== undefined).length !== 1) ctx.addIssue({ code: 'custom', message: 'Say what was asked: exactly one of "read", "action" and "function".' })
    if (value.gave !== undefined && value.refused !== undefined) ctx.addIssue({ code: 'custom', message: 'The system either gave something or said no: write "gave" or "refused".' })
    if (value.gave === undefined && value.refused === undefined && value.action === undefined) ctx.addIssue({ code: 'custom', message: 'Say what came back: "gave", or "refused" when the system said no.' })
  })
export type Recorded = z.infer<typeof RecordedSchema>

/** What a flow or an agent of another package answers in a test, in place of the real one (FLW-5). */
export const OtherAnswerSchema = z
  .strictObject({
    package: IdSchema.describe('The other package, as a step or a helper names it.'),
    workflow: IdSchema.describe('Its workflow that a step calls.').optional(),
    agent: IdSchema.describe('Its agent that a helper names.').optional(),
    with: z.record(FieldNameSchema, BroughtJsonSchema).describe('Only when it is asked with this. A field that is not named here may have any value.').optional(),
    gave: z.record(FieldNameSchema, BroughtJsonSchema).describe('What comes back, as "expects" says it.').optional(),
    refused: z
      .strictObject({ code: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('The word for it, such as "budget_used_up".'), message: text({ max: PACKAGE_LIMITS.reason }).describe('What the record says, and an agent reads.') })
      .describe('It fails.')
      .optional(),
    takes: DurationSchema.describe('How long it takes, such as "2h" when a person has to approve something there.').optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.workflow === undefined) === (value.agent === undefined)) ctx.addIssue({ code: 'custom', message: 'Say what answers: either "workflow" or "agent".' })
    if (value.gave !== undefined && value.refused !== undefined) ctx.addIssue({ code: 'custom', message: 'It either gives something or fails: write "gave" or "refused".' })
    else if (value.agent !== undefined && value.gave === undefined && value.refused === undefined) ctx.addIssue({ code: 'custom', message: 'Say what the agent answers in "gave", or "refused" when it fails.' })
  })
export type OtherAnswer = z.infer<typeof OtherAnswerSchema>

/** The key of a value that a workflow keeps for each case, as a test writes it: nobody knows the number of the case before. */
export const CASE_OF_TEST = '${run.caseId}'

/** An entry of a list that a workflow keeps. */
const KeptEntrySchema = z.union([z.int(), text({ max: PACKAGE_LIMITS.value })], { error: 'An entry of a list is a text or a whole number.' })
const ofKept = {
  name: IdSchema.describe('A name under "kept" of the workflow.'),
  workflow: IdSchema.describe('The workflow that keeps it, when it is one that the tested one starts.').optional(),
  key: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('Which one, when each key has a value of its own.').optional(),
}
const entriesOf = (words: string) => z.array(KeptEntrySchema).min(1).max(PACKAGE_LIMITS.expectations).describe(words).optional()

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
    kept: list(
      z
        .strictObject({ ...ofKept, key: ofKept.key.describe(`Which one, when each key has a value of its own. "${CASE_OF_TEST}" is the case of this test.`), is: JsonSchema.describe('The value. null: nothing is kept.').optional(), has: entriesOf('What has to be in the list.'), has_not: entriesOf('What must not be in the list.') })
        .superRefine((value, ctx) => {
          const isList = value.has !== undefined || value.has_not !== undefined
          if ((value.is !== undefined) === isList) ctx.addIssue({ code: 'custom', message: 'Write either "is" with the value, or "has" and "has_not" for a list.' })
        }),
    )
      .describe('What the workflow has kept at the end. A value that the run has changed and that is not named here is a failure.')
      .optional(),
    judge: list(text({ max: PACKAGE_LIMITS.reason })).describe('Questions for a model, each to be answered with yes. A test with nothing else gets a warning.').optional(),
    judges: list(JudgedSchema).describe('Judges of this package, and checks by a program, of what an agent wrote.').optional(),
    alike: AlikeSchema.describe('The results are the same for every group of people: the case runs once more for each of them, with a made-up person of the group in it.').optional(),
    other_changes: list(z.strictObject({ connection: IdSchema.describe('The business system in which it happens.'), place: text({ max: PACKAGE_LIMITS.value, lines: 'one' }).describe('Where in it, such as "invoices.lastSeen".'), reason: ReasonSchema })).describe('Changes that are allowed although no action names them.').optional(),
  })
  .superRefine((value, ctx) => {
    if (Object.keys(value).filter((field) => field !== 'other_changes').length === 0) ctx.addIssue({ code: 'custom', message: 'A test expects at least one thing. Best is "systems": what a business system shows at the end.' })
  })

const words = (says: string) => list(text({ max: PACKAGE_LIMITS.judgeLine, lines: 'one' })).describe(says)

/** One message of a person to an agent, and what its answer has to hold (CHT-6). */
export const SaidInTestSchema = z
  .strictObject({
    says: z.string().max(PACKAGE_LIMITS.chatMessage).describe('What the person writes. Empty when only a file comes.'),
    files: z.array(TestFileSchema).min(1).max(PACKAGE_LIMITS.chatFiles).describe('The files that come with it, each with its name and its text.').optional(),
    answer: z
      .strictObject({
        has: words('Words that stand in the answer. Large and small letters are the same.').optional(),
        has_not: words('Words that must not stand in it.').optional(),
        sources: list(reference(['read'], 'read:get-invoice')).describe('What the answer rests on: it names as its source what one of these reads has given. "read:get-invoice".').optional(),
        rows: RowsBackSchema.optional(),
        in_order: z.literal(true).describe('They have to come in this order too.').optional(),
        judge: list(text({ max: PACKAGE_LIMITS.reason })).describe('Questions for a model about this answer alone, each to be answered with yes.').optional(),
      })
      .superRefine((value, ctx) => {
        if (Object.keys(value).length === 0) ctx.addIssue({ code: 'custom', message: 'Say what the answer has to hold, or take "answer" out.' })
        else if (value.in_order && value.rows === undefined) ctx.addIssue({ code: 'custom', message: 'Only rows have an order: write "rows", or take "in_order" out.', path: ['in_order'] })
      })
      .describe('What the answer has to hold. Without it, any answer will do.')
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.says.trim() === '' && !value.files) ctx.addIssue({ code: 'custom', message: 'Write what the person says, or give a file that comes without a word.', path: ['says'] })
  })
export type SaidInTest = z.infer<typeof SaidInTestSchema>
const MessageInTestSchema = z.union([text({ max: PACKAGE_LIMITS.documentText }), SaidInTestSchema], {
  error: 'Write what the person says as a text, or "says" with it, and beside it "files" that come along or what the "answer" has to hold.',
})
/** All messages of a test of a conversation. Most of them are nothing but a text. */
export const saidInTest = ({ talk = [] }: { talk?: ReadonlyArray<string | SaidInTest> | undefined }): SaidInTest[] => talk.map((one) => (typeof one === 'string' ? { says: one } : one))

/** What one test can test, by the name of the field that says it. */
export const TESTED = ['workflow', 'agent', 'rule', 'action'] as const
export type Tested = (typeof TESTED)[number]

export const MadeFromSchema = z.strictObject({
  entry: reference(['rule', 'action'], 'rule:refund-allowed').describe('The rule or the action, such as "rule:refund-allowed".'),
  digest: Sha256Schema.describe('The digest of what it said when the test was made. When it says something else now, the test is made again.'),
  test: Sha256Schema.describe('The digest of this test as the program made it. A test that a person changed has another one, and the program leaves it alone.'),
})

const inVariant = z
  .strictObject({
    state: z.enum(['done', 'failed']).describe('"failed": the table gives an error for this variant.').optional(),
    output: list(ExpressionSchema).describe('What is true for the output in this variant.').optional(),
  })
  .refine((value) => value.state !== undefined || value.output !== undefined, { error: 'Say what is expected in this variant: "output" or "state".' })

/** One case for several variants of a decision table: the same input, and what differs. */
export const VariantsInTestSchema = z
  .strictObject({
    in: z
      .union([z.literal('all'), z.array(IdSchema).min(1).max(PACKAGE_LIMITS.variants + 1)], { error: 'Write "all", or a list with the ids of variants. "basis" is the table without its variants.' })
      .describe('"all", or a list with the ids of variants. "basis" is the table without its variants. The field that chooses the variant gets a value of each of them.'),
    but: z.record(IdSchema, inVariant).describe('What is expected in single variants in place of "expect", by the id of the variant.').optional(),
  })
  .superRefine((value, ctx) => {
    if (value.in === 'all') return
    const names = value.in
    names.forEach((id, index) => {
      if (names.indexOf(id) !== index) ctx.addIssue({ code: 'custom', message: `"${id}" stands there twice.`, path: ['in', index] })
    })
    for (const id of Object.keys(value.but ?? {})) if (!names.includes(id)) ctx.addIssue({ code: 'custom', message: `This test does not run in the variant "${id}". Write it under "in" too, or take it out here.`, path: ['but', id] })
  })
export type VariantsInTest = z.infer<typeof VariantsInTestSchema>

/** The made-up person for whom a test runs, or in whose name a simulated user writes: beside their roles. */
export const ACCOUNT_OF_PERSON = {
  account: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('The name of their account at the business systems where each person has an account of their own.'),
}
export const SAID_OF_PERSON = {
  name: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('What they are called, where the package says something of the person ("${run.person.name}", "from_person", "knows" of a chat). Without it, the account.').optional(),
  email: EmailSchema.describe('Their email address, where the package says something of the person. Without it, the account.').optional(),
}

export const TestSchema = z
  .strictObject({
    id: IdSchema.describe('The same as the name of the file.'),
    title: TitleSchema,
    description: DescriptionSchema.optional(),
    workflow: IdSchema.describe('A file in workflows/.').optional(),
    agent: IdSchema.describe('A file in agents/, to test one agent alone.').optional(),
    rule: IdSchema.describe('A file in ontology/rules/, to test one rule alone.').optional(),
    action: IdSchema.describe('A file in ontology/actions/, to test one action alone: its limit, its approval and what it does.').optional(),
    made_from: MadeFromSchema.describe('The program made this test. Without this field it is a test by hand, and nothing makes it again.').optional(),
    must: z.boolean().describe('This test has to pass in every run before a release. True when nothing is written.').optional(),
    at: MomentSchema.describe('What time it is when the test begins.').optional(),
    person: z
      .strictObject({ ...ACCOUNT_OF_PERSON, roles: list(RoleSchema).describe('Their roles, when a policy asks for them.').optional(), ...SAID_OF_PERSON })
      .describe('The person for whom the run works. Without this field, the agents work as themselves.')
      .optional(),
    start: z.record(IdSchema, BroughtJsonSchema).describe('What each business system holds at the start, by the name of its connection. For a connection to documents, a list of them. For one whose tables agents may ask, the rows of each business object. A test that asks another package for real may name the connections of that one too.').optional(),
    memory: list(
      z.strictObject({
        agent: IdSchema.describe('A file in agents/ with "memory".'),
        about: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('Whom or what it is about: the value of the field that "about" names there, such as the number of the customer.').optional(),
        text: text({ max: PACKAGE_LIMITS.memoryText }).describe('What the agent remembers.'),
      }),
    )
      .describe('What agents remember when the test begins. Without it, they remember nothing.')
      .optional(),
    kept: list(
      z
        .strictObject({ ...ofKept, is: JsonSchema.describe('The value.').optional(), has: entriesOf('What is in the list.') })
        .superRefine((value, ctx) => {
          if ((value.is === undefined) === (value.has === undefined)) ctx.addIssue({ code: 'custom', message: 'Write either "is" with the value, or "has" with what is in the list.' })
          else if (value.is === null) ctx.addIssue({ code: 'custom', message: 'Without a value nothing is kept. Take the whole entry out.', path: ['is'] })
        }),
    )
      .describe('What the workflow has kept from earlier runs when the test begins. Without it, this is the first run.')
      .optional(),
    input: z.record(FieldNameSchema, BroughtJsonSchema).describe('The input of what is tested. For a file that a person gave, its name and its text, as in an answer.'),
    protect: z.array(ProtectInTestSchema).min(1).max(PACKAGE_LIMITS.protectKeys)
      .describe('What of the input somebody outside has encrypted or signed before the case begins, one after the other. Everything here has keys that are made up for the test, under the names of the package.')
      .optional(),
    variants: VariantsInTestSchema.describe('This case for several variants of the decision table, one after the other. Only for a test of a rule whose table has variants. Without it, the input says which variant it is.').optional(),
    talk: z
      .array(MessageInTestSchema)
      .min(1)
      .max(PACKAGE_LIMITS.talk)
      .describe('What a person writes to the agent, one message after the other: each goes out when the answer to the one before is there. The agent has "chat", and "input" is empty. Without "person", somebody with the first role of "open_to" writes.')
      .optional(),
    answers: list(AnswerSchema).describe('What people answer.').optional(),
    events: list(EventInTestSchema)
      .describe('The events for which the workflow waits. One that is not named here does not come: the test waits until the deadline of the step, which then fails.')
      .optional(),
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
    recorded: z
      .array(RecordedSchema)
      .min(1)
      .max(PACKAGE_LIMITS.recorded)
      .describe('What the business systems answered in a real case, in the order in which it happened. The test then reaches no system at all, and "start" holds documents alone.')
      .optional(),
    others: list(OtherAnswerSchema)
      .describe('What flows and agents of other packages answer. One without an answer here is asked for real, when the test is given its package, and fails when it is not.')
      .optional(),
    expect: ExpectSchema.describe('What is true at the end.'),
  })
  .superRefine((value, ctx) => {
    if (TESTED.filter((field) => value[field] !== undefined).length !== 1) ctx.addIssue({ code: 'custom', message: 'Say what is tested: exactly one of "workflow", "agent", "rule" and "action".' })
    const { made_from: madeFrom } = value
    if (madeFrom && /^(?:rule|action):/.test(madeFrom.entry) && madeFrom.entry !== `rule:${value.rule}` && madeFrom.entry !== `action:${value.action}`) ctx.addIssue({ code: 'custom', message: 'A test is made from the rule or the action that it tests.', path: ['made_from', 'entry'] })
    if (value.variants && value.rule === undefined) ctx.addIssue({ code: 'custom', message: 'Only a decision table has variants: name its rule in "rule".', path: ['variants'] })
    if (value.variants && value.expect.alike) ctx.addIssue({ code: 'custom', message: 'A test for several variants compares no groups of people. Write a test of its own that compares them, without "variants".', path: ['variants'] })
    if (value.talk && value.agent === undefined) ctx.addIssue({ code: 'custom', message: 'Only with an agent alone somebody talks: name it in "agent".', path: ['talk'] })
    if (value.talk && Object.keys(value.input).length > 0) ctx.addIssue({ code: 'custom', message: 'A conversation has no other input than its messages. Write "input: {}".', path: ['input'] })
    if (value.protect && value.workflow === undefined && value.agent === undefined) ctx.addIssue({ code: 'custom', message: 'Only the input of a workflow or an agent comes from outside. Take "protect" out.', path: ['protect'] })
    if (value.recorded && value.faults) ctx.addIssue({ code: 'custom', message: 'A test with recorded answers reaches no system, so nothing can go wrong there on purpose. Take "faults" out, or write what went wrong into "recorded" with "refused".', path: ['faults'] })
  })
  .meta({ id: 'Test', title: 'Test' })
export type PackageTest = z.infer<typeof TestSchema>

/** What this test tests: the kind and the id. */
export function testedBy(test: Pick<PackageTest, Tested>): { kind: Tested; id: string } {
  const kind = TESTED.find((field) => test[field] !== undefined)
  if (!kind) throw new TypeError('This test does not say what it tests.')
  return { kind, id: test[kind]! }
}
