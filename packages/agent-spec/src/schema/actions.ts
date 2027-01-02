/**
 * `ontology/actions/<id>.yaml`: one change in a business system, with everything that the gateway has to know before it happens.
 *
 * Every field is required, also when the answer is "none": then a reason stands beside it. A form, a kit or a model that forgets one
 * gets a message for each, and nobody finds out in production.
 */
import { z } from 'zod'
import { RUN_PERSON_FIELDS } from '../expr/tree.ts'
import { ApprovalMailSchema, ApprovalOutsideSchema, endBeforeDeadline, mailForOutside, NeverBySchema } from './asks.ts'
import { ActionCallSchema, HeaderNameSchema } from './calls.ts'
import { type DataSchema, dataSchemaWith, ObjectDataSchema, objectDataWith } from './data.ts'
import { entryFields, entryHead } from './entry.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { FIELD_NAME_PATTERN, ID_PATTERN, IdSchema, ReasonSchema, RoleSchema } from './text.ts'
import { AnswerClockSchema, AnswerTimeSchema, CurrencySchema, DurationSchema, ExpressionSchema, MoneySchema, PositiveDecimalSchema, TemplateSchema, durationMs, hoursOfWork } from './values.ts'

/** `reversible`: another action takes it back completely. `compensated`: another action makes up for it. `final`: neither. */
export const EFFECTS = ['reversible', 'compensated', 'final'] as const
export type Effect = (typeof EFFECTS)[number]

export const LIMIT_WINDOWS = ['hour', 'day', 'week', 'month', 'case'] as const
export const LIMIT_SCOPES = ['agent', 'workflow', 'person', 'area'] as const

const window = {
  per: z.enum(LIMIT_WINDOWS).describe('The time after which the count begins again, in the time zone of the area. "case" is the whole life of a case.'),
  for: z.enum(LIMIT_SCOPES).describe('Who has this limit: each agent, each workflow, each person, or the whole area together.'),
}

export const SumLimitSchema = z.strictObject({
  sum_of: ExpressionSchema.describe('The amount of one action: "${input.amount}".'),
  currency: CurrencySchema,
  max: PositiveDecimalSchema.describe('The most, in quotes: "5000.00".'),
  ...window,
})
export const CountLimitSchema = z.strictObject({
  count_of: z.literal('actions').describe('This limit counts how often it happens.'),
  max: z.int().min(1).describe('The most actions.'),
  ...window,
})
export const NoLimitSchema = z.strictObject({ max: z.literal('none'), reason: ReasonSchema })

const LimitEntrySchema = z.union([SumLimitSchema, CountLimitSchema], {
  error: 'Say how much is possible: "sum_of" with "currency", "max", "per" and "for", or "count_of: actions" with "max", "per" and "for".',
})
export const LimitSchema = z
  .union([SumLimitSchema, CountLimitSchema, NoLimitSchema, z.array(LimitEntrySchema).min(1).max(PACKAGE_LIMITS.limitsOfAction)], {
    error: 'Say how much this action may do: { sum_of: "${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }. Without a limit write { max: none, reason: "why" }.',
  })
  .meta({ id: 'Limit' })
export type SumLimit = z.infer<typeof SumLimitSchema>
export type CountLimit = z.infer<typeof CountLimitSchema>
export type NoLimit = z.infer<typeof NoLimitSchema>
export type Limit = z.infer<typeof LimitSchema>

/** So that somebody is asked for five small ones as for a large one: the sum of what went out without a yes, for the same customer. */
const AddedUpSchema = z
  .strictObject({
    sum_of: ExpressionSchema.describe('What is added up of each one: "${input.amount}".'),
    currency: CurrencySchema.describe('The currency of this amount: EUR, USD. Leave it out for a number that is no money, such as pieces.').optional(),
    over: PositiveDecimalSchema.describe('A person is asked when it is more than this together, in quotes: "500.00".'),
    within: DurationSchema.describe('What went out without a yes in this time is added up, such as "30d".'),
    same: z
      .array(TemplateSchema)
      .min(1)
      .max(PACKAGE_LIMITS.fieldsOfSame)
      .describe('What belongs together: ["${input.customerId}"]. All actions with the same values here are added up, over all cases. When one of them is missing, a person is asked.'),
    name: IdSchema.describe('Actions of this package that have the same name here are added up with each other, such as a refund and a voucher. Without it, each action by itself.').optional(),
  })
  .superRefine((value, ctx) => {
    if (durationMs(value.within)! < durationMs('1h')!) ctx.addIssue({ code: 'custom', message: 'This has to be an hour or longer. Whoever waits that long gets around it.', path: ['within'] })
    if (durationMs(value.within)! > PACKAGE_LIMITS.addedUpDays * durationMs('1d')!) ctx.addIssue({ code: 'custom', message: `This is at most ${PACKAGE_LIMITS.addedUpDays} days.`, path: ['within'] })
  })
const NotAddedUpSchema = z.strictObject({ over: z.literal('none').describe('Nothing is added up: several small ones are fine.'), reason: ReasonSchema })
export const InPartsSchema = z
  .union([NotAddedUpSchema, AddedUpSchema], {
    error: 'Say what is added up: { sum_of: "${input.amount}", currency: EUR, over: "500.00", within: 30d, same: ["${input.customerId}"] }. When several small ones are fine, write { over: none, reason: "why" }.',
  })
  .meta({ id: 'InParts' })
export type AddedUp = z.infer<typeof AddedUpSchema>
export type InParts = z.infer<typeof InPartsSchema>

/** So that somebody is asked when it goes to another bank account, address or mailbox than before, however small it is. */
const AsBeforeOfSchema = z
  .strictObject({
    to: z.array(TemplateSchema).min(1).max(PACKAGE_LIMITS.fieldsOfPlace).describe('Where it goes: ["${input.iban}"]. When it is empty, a person is asked.'),
    for: z
      .array(TemplateSchema)
      .min(1)
      .max(PACKAGE_LIMITS.fieldsOfSame)
      .describe('For whom it goes there: ["${input.supplierId}"]. A place is known for these values alone, over all cases. When one of them is missing, a person is asked.'),
    within: DurationSchema.describe('A place is known when something went there in this time, such as "366d".'),
    first: z.enum(['ask', 'fine'], { error: 'Write "ask" or "fine".' }).describe('What happens when nothing went out for these values before: "ask" asks a person, and "fine" does not. "ask" when nothing is written.').optional(),
    name: IdSchema.describe('Actions of this package that have the same name here know the places of each other, such as a payment and a change of the bank account. Without it, each action by itself.').optional(),
  })
  .superRefine((value, ctx) => {
    if (durationMs(value.within)! < durationMs('1d')!) ctx.addIssue({ code: 'custom', message: 'This has to be a day or longer. In a shorter time no place is ever known.', path: ['within'] })
    if (durationMs(value.within)! > PACKAGE_LIMITS.knownPlaceDays * durationMs('1d')!) ctx.addIssue({ code: 'custom', message: `This is at most ${PACKAGE_LIMITS.knownPlaceDays} days.`, path: ['within'] })
    // "supplierId" in the place of "${input.supplierId}": all suppliers would be one, and the account of one of them known for each
    for (const [name, example] of [['to', 'iban'], ['for', 'supplierId']] as const) {
      if (value[name].length > 0 && !value[name].some((one) => one.includes('${'))) ctx.addIssue({ code: 'custom', message: `This is a fixed text, so it is the same each time and nothing is ever another one. Take a field of the input: "\${input.${example}}".`, path: [name, 0] })
    }
    const both = value.to.findIndex((one) => value.for.includes(one))
    if (both !== -1) ctx.addIssue({ code: 'custom', message: 'This stands in "for" too. Then each place belongs to somebody else, and it is never another one than before.', path: ['to', both] })
  })
const AnyPlaceSchema = z.strictObject({ to: z.literal('anywhere').describe('Nobody looks whether it goes where it went before.'), reason: ReasonSchema })
export const AsBeforeSchema = z
  .union([AnyPlaceSchema, AsBeforeOfSchema], {
    error: 'Say what has to stay as it was, and for whom: { to: ["${input.iban}"], for: ["${input.supplierId}"], within: 366d }. When it may go anywhere, write { to: anywhere, reason: "why" }.',
  })
  .meta({ id: 'AsBefore' })
export type KnownPlace = z.infer<typeof AsBeforeOfSchema>
export type AsBefore = z.infer<typeof AsBeforeSchema>

export const NeededApprovalSchema = z
  .strictObject({
    when: ExpressionSchema.refine((value) => value !== 'never', { error: 'For "never" write only { when: never, reason: "why" }.' }).describe('"always", or an expression: "decimal(${input.amount}) > 500".'),
    by: RoleSchema.describe('Who decides, such as "role:finance-lead".'),
    people: z.union([z.literal(1), z.literal(2)], { error: 'One or two people: 1 or 2.' }).describe('How many different people have to say yes. 1 when nothing is written.').optional(),
    deadline: AnswerTimeSchema.describe('After this time the stand-in is asked too.'),
    stand_in: RoleSchema.describe('Who is asked when nobody decided before the deadline.'),
    give_up: AnswerTimeSchema.describe('After this time the step fails. Twice the deadline when nothing is written. No answer is never a yes.').optional(),
    clock: AnswerClockSchema.optional(),
    never_by: NeverBySchema.optional(),
    in_parts: InPartsSchema.describe('A person is also asked when several small ones are a large one together. With "when", each action is looked at alone.').optional(),
    as_before: AsBeforeSchema.describe('A person is also asked when it goes somewhere else than before, such as to another bank account of the same supplier, however small it is. Together with "when: always", whoever is asked reads that it is another one.').optional(),
    own: z
      .strictObject({
        reason: ReasonSchema,
        only: z
          .literal(true, { error: 'Write "only: true", or leave it out when others with this role decide too.' })
          .describe('Nobody else is asked: only the person for whom the run works, when they have the role in "by". Nobody else sees what they want before the deadline. A run without such a person asks everybody in "by".')
          .optional(),
      })
      .describe('A person may approve what they started themselves, for this reason. Not possible without this field.')
      .optional(),
    together: z
      .strictObject({ max_amount: MoneySchema.describe('The largest amount of one of them.'), reason: ReasonSchema })
      .describe('Several equal ones up to this amount may be decided together. Not possible without this field.')
      .optional(),
    mail: ApprovalMailSchema.optional(),
    outside: ApprovalOutsideSchema.optional(),
  })
  .superRefine((value, ctx) => {
    mailForOutside(value, ctx)
    endBeforeDeadline(value, ctx)
    hoursOfWork(value, ctx)
    if (value.when === 'always' && value.in_parts) ctx.addIssue({ code: 'custom', message: 'A person is asked every time already, so nothing has to be added up. Leave "in_parts" out.', path: ['in_parts'] })
    if (value.own?.only && value.people === 2) ctx.addIssue({ code: 'custom', message: 'One person cannot say yes twice. Leave out "people: 2", or "only" when somebody else has to say yes too.', path: ['own', 'only'] })
    if (value.stand_in === value.by) ctx.addIssue({ code: 'custom', message: 'The stand-in has to be another role than the one in "by".', path: ['stand_in'] })
    if (value.give_up !== undefined && durationMs(value.give_up)! <= durationMs(value.deadline)!) ctx.addIssue({ code: 'custom', message: `This has to be longer than the deadline (${value.deadline}), or the stand-in has no time.`, path: ['give_up'] })
  })
export const NoApprovalSchema = z.strictObject({ when: z.literal('never'), reason: ReasonSchema })
export const ApprovalSchema = z
  .union([NoApprovalSchema, NeededApprovalSchema], {
    error: 'Say who approves: { when: always, by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }. Without an approval write { when: never, reason: "why" }.',
  })
  .meta({ id: 'Approval' })
export type NeededApproval = z.infer<typeof NeededApprovalSchema>
export type NoApproval = z.infer<typeof NoApprovalSchema>
export type Approval = z.infer<typeof ApprovalSchema>

/** When somebody has changed in the other system what an earlier one of these has left there, and this one would leave the same once more. */
const ChangedSinceSchema = z
  .strictObject({
    then: z
      .enum(['ask', 'do_it'], { error: 'Write "ask", so that a person is asked, or "do_it" when others change this all the time.' })
      .describe('"ask": a person is asked before it is done. "do_it": it is done, and nobody hears of it. When nothing is written, a person is asked about a value and about money, and an agent alone decides about a mere state, such as a ticket that is open again.'),
    reason: ReasonSchema.describe('Why, for whoever releases the package. "do_it" needs one.').optional(),
  })
  .superRefine(({ then, reason }, ctx) => {
    if (then === 'do_it' && reason === undefined) ctx.addIssue({ code: 'custom', message: 'Say why what a person has changed may be changed back without a word: reason: "The stock changes all day".', path: ['reason'] })
  })
  .meta({ id: 'ChangedSince' })
export type ChangedSince = z.infer<typeof ChangedSinceSchema>

export const CheckSchema = z
  .strictObject({
    read: IdSchema.describe('The read that looks at the result: the name of a file in ontology/reads/.'),
    with: z
      .record(z.string().regex(FIELD_NAME_PATTERN), TemplateSchema)
      .describe('The input of this read, from the input of the action: { invoiceId: "${input.invoiceId}" }. Without it, fields of the same name are taken. The answer of the action cannot be used, because it may be lost.')
      .optional(),
    expect: ExpressionSchema.describe('What is true when the action has happened: "${output.status} == \'booked\'". "output" is what the read gave.'),
    times: ExpressionSchema.describe('How often the read shows it: "len(${output.items})". Above 1 the system did it more than once, and the operators get a loud entry. Without it nobody sees a second time. Then "expect" has to be true for more than one, too.').optional(),
    late: DurationSchema.describe('How long the system may need until the read shows the change. 5 minutes when nothing is written, or longer for a ready connection that needs it.').optional(),
    changed_since: ChangedSinceSchema.describe('What happens when somebody has changed in the other system what this action left there before, and it would change that back. The read and "expect" say whether it still stands there.').optional(),
    same: z
      .record(z.string().regex(FIELD_NAME_PATTERN), ExpressionSchema)
      .describe('What has to stand there afterwards as it was sent, by the name of the field of the action: { customerName: "${output.display_name}" }. Fields of the same name are compared without it, and then only clear signs count, such as a text that was cut.')
      .optional(),
    may_differ: z
      .record(z.string().regex(FIELD_NAME_PATTERN), ReasonSchema)
      .describe('Fields of the action that the system may keep otherwise than they were sent, each with the reason: { amount: "The read shows the amount of the invoice." }. Nobody hears of them.')
      .optional(),
  })
  .superRefine(({ same, may_differ }, ctx) => {
    for (const name of Object.keys(may_differ ?? {})) if (same !== undefined && Object.hasOwn(same, name)) ctx.addIssue({ code: 'custom', message: `"${name}" stands in "same" too. Either it has to be the same, or it may differ.`, path: ['may_differ', name] })
  })
  .meta({ id: 'Check' })
export type Check = z.infer<typeof CheckSchema>

const NO_KEY = z.literal('none')
const KEY_PLACES = [z.strictObject({ header: HeaderNameSchema.describe('A header of the request.') }), z.strictObject({ field: z.string().min(1).max(200).describe('A field of what is sent.') })] as const
/** For a request that the package writes itself: every way but `connection`. */
export const KeyPlaceSchema = z.union([NO_KEY, ...KEY_PLACES])
export const KeySentAsSchema = z
  .union([NO_KEY, z.literal('connection'), ...KEY_PLACES], {
    error: 'Say how the system gets the key: { header: Idempotency-Key }, { field: correlation_id }, connection for a ready connection (kind "app"), or none. With "none" a lost answer is never repeated by the program.',
  })
  .describe('How the system gets the key, so that it can tell a repeat from a new order. With "none" nothing is repeated by the program. "connection": a ready connection (kind "app") knows how its system gets the key, and whether it takes one.')
export type KeySentAs = z.infer<typeof KeySentAsSchema>

const DEPENDS_ON_PATTERN = new RegExp(`^(${ID_PATTERN.source.slice(1, -1)}\\.)?${FIELD_NAME_PATTERN.source.slice(1, -1)}$`)

const ActionFieldSchema = dataSchemaWith({}, {
  string: {
    from_person: z
      .enum(RUN_PERSON_FIELDS)
      .describe('This field is the person for whom the run works: "email", "name" or "id". The Runtime writes it in from its own list of people. The model does not see the field, and no text can change it. A run without a person is refused, when the field is required.')
      .optional(),
  },
  integer: {},
})
  .superRefine((value, ctx) => {
    if (value.type !== 'string' || value.from_person === undefined) return
    const { from_person: of, format } = value
    if (value.enum !== undefined) ctx.addIssue({ code: 'custom', message: 'The Runtime writes the person into this field, so there is nothing to choose. Take "enum" out.', path: ['enum'] })
    if (format !== undefined && !(format === 'email' && of === 'email')) ctx.addIssue({ code: 'custom', message: `The Runtime writes ${{ email: 'the email address', name: 'the name', id: 'the id' }[of]} of the person into this field, and that is no "${format}". Take "format" out.`, path: ['format'] })
  })
  .meta({ id: 'ActionField' }) as unknown as z.ZodType<DataSchema>

/** What an action needs. A text in it can be the person for whom the run works. */
export const ActionInputSchema = objectDataWith(ActionFieldSchema).meta({ id: 'ActionInput' })

/** What an action does when a letter of whoever gets it still waits for its answer (docs/agents/letters-that-wait.md). */
export const WITH_UNANSWERED_LETTER = ['ask', 'send'] as const

export const ActionSchema = z
  .strictObject({
    ...entryHead,
    object: IdSchema.describe('The business object that this action changes.'),
    connection: IdSchema.describe('A name in connections.yaml.'),
    call: ActionCallSchema.describe('How the system is called.'),
    input: ActionInputSchema.describe('What the action needs. A field that is not named here is refused.'),
    output: ObjectDataSchema.describe('What the system answers. Fields that are not named here are left out.').optional(),
    effect: z.enum(EFFECTS).describe('"reversible": another action takes it back. "compensated": another action makes up for it. "final": neither.'),
    undo: IdSchema.describe('The action that takes this one back, or null for "final".').nullable(),
    key: z.array(TemplateSchema).min(1).max(PACKAGE_LIMITS.keyParts).describe('What makes this order the same as another one: ["${run.caseId}", "${input.invoiceId}"]. The same key is done only once.'),
    key_sent_as: KeySentAsSchema,
    check: CheckSchema.describe('How the program sees afterwards that the action has happened.'),
    limit: LimitSchema.describe('How much this action may do.'),
    approval: ApprovalSchema.describe('When a person has to say yes before it happens.'),
    depends_on: z
      .array(z.string().max(PACKAGE_LIMITS.value).regex(DEPENDS_ON_PATTERN, { error: 'Write a field of the object, "status", or a field of another one, "customer.country".' }))
      .min(1)
      .max(PACKAGE_LIMITS.fields)
      .describe('The fields that must be the same as when they were read. Without it, all fields of the object.')
      .optional(),
    unanswered_letter: z
      .enum(WITH_UNANSWERED_LETTER, { error: 'Write "ask" or "send".' })
      .describe('What happens when whoever gets this has written to you, and nobody has answered yet. "ask" asks a person each time. "send" does it all the same. Without it, a person is asked when its text wants something from them, such as a reminder to pay, a demand with a day, or an advertisement.')
      .optional(),
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    if (value.effect === 'final' && value.undo !== null) ctx.addIssue({ code: 'custom', message: 'An action with "effect: final" cannot be taken back. Write "undo: null", or change the effect.', path: ['undo'] })
    if (value.effect !== 'final' && value.undo === null) ctx.addIssue({ code: 'custom', message: `An action with "effect: ${value.effect}" names the action that ${value.effect === 'reversible' ? 'takes it back' : 'makes up for it'}. Write its id, or "effect: final".`, path: ['undo'] })
    for (const part of ['same', 'may_differ'] as const)
      for (const name of Object.keys(value.check[part] ?? {}))
        if (!Object.hasOwn(value.input.properties, name)) ctx.addIssue({ code: 'custom', message: `The action has no field "${name}". Here stand the names of its own fields: ${Object.keys(value.input.properties).join(', ') || 'it has none'}.`, path: ['check', part, name] })
    if (value.effect !== 'final' && value.undo === value.id) ctx.addIssue({ code: 'custom', message: 'An action cannot take itself back. Name another action.', path: ['undo'] })
  })
  .meta({ id: 'Action', title: 'Action' })
export type Action = z.infer<typeof ActionSchema>

/** The limits of an action as a list. Empty when it has none, for a reason. */
export function limitsOf(action: Pick<Action, 'limit'>): (SumLimit | CountLimit)[] {
  if (Array.isArray(action.limit)) return action.limit
  return 'reason' in action.limit ? [] : [action.limit]
}

/** What is added up before this action goes out without a yes. Null: each one is looked at alone. */
export function addedUpIn(approval: Approval): AddedUp | null {
  const parts = needsApproval(approval) ? approval.in_parts : undefined
  return parts === undefined || parts.over === 'none' ? null : (parts as AddedUp)
}

/** Where it has to go as before, or a person is asked. Null: it may go anywhere. */
export function knownPlaceIn(approval: Approval): KnownPlace | null {
  const place = needsApproval(approval) ? approval.as_before : undefined
  return place === undefined || place.to === 'anywhere' ? null : (place as KnownPlace)
}

/** True when a person may have to approve this action. */
export function needsApproval(approval: Approval): approval is NeededApproval {
  return approval.when !== 'never'
}
