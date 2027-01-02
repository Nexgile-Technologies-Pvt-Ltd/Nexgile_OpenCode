/**
 * What the settings of an area say about an alert (OBS-4, #2050): its cause and from when on, for how long, who is told and by which way, again after how
 * long, and at which times nobody is told. docs/agents/alerts.md says it in words.
 */
import { createHash } from 'node:crypto'
import { IdSchema, SEVERITIES } from '@nexgile/agent-spec/schema'
import { WORK_KINDS } from '@nexgile/agent-spec/work-kinds'
import { z } from 'zod'
import { isAmount } from '../ledger/amount.ts'
import type { AlertBy } from '../store/index.ts'

/** The name of an alert, in the settings. */
export const ALERT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
/** In one area. */
export const MOST_ALERTS = 100
const MOST_WAYS = 5
const MOST_PEOPLE = 50
const MOST_MINUTES = 30 * 24 * 60

/**
 * The numbers that are proposed, and those of the rules for Prometheus in infra/observability/alerts/agents.yaml: a test holds the two together, so that
 * nobody is told by one of them what the other one does not know.
 */
export const ALERT_NUMBERS = {
  failed: { percent: 5, atLeast: 3, withinMinutes: 60 },
  slowSeconds: 30,
  budgetPercent: 80,
  scoreUnder: 4,
  connectionMinutes: 10,
  modelMinutes: 5,
  approvalMinutes: 24 * 60,
  scheduleMinutes: 15,
  queue: { runs: 100, minutes: 15 },
  endsInDays: 14,
  /** Before the day by which somebody who asked about their data wants an answer. No law gives more than some months for it. */
  requestDays: { before: 7, most: 30 },
  /** Before the day by which an agent has promised something and nobody has it. Somebody needs the time to do it. */
  promiseDays: { before: 1, most: 14 },
  unknownActionMinutes: 10,
} as const

/** Runs of one package, or those in which one agent of it has worked. Left out: of the whole area. */
const whose = { package: IdSchema.optional(), agent: IdSchema.optional() }

const whenSchema = z.discriminatedUnion('kind', [
  /** More than `percent` of the runs that ended within `withinMinutes` failed, and at least `atLeast` of them. */
  z.strictObject({
    kind: z.literal('runs_failed'), ...whose, percent: z.number().min(0).max(99), withinMinutes: z.number().int().min(5).max(1440).default(ALERT_NUMBERS.failed.withinMinutes),
    atLeast: z.number().int().min(1).max(100_000).default(ALERT_NUMBERS.failed.atLeast),
  }),
  /** A run works for longer, without the times at which it waits for a person. */
  z.strictObject({ kind: z.literal('run_slow'), ...whose, seconds: z.number().int().min(1).max(86_400) }),
  /** The models have cost more on this day, or in this month, in US dollars. */
  z.strictObject({ kind: z.literal('cost'), ...whose, usd: z.string().refine((text) => isAmount(text) && Number(text) > 0, 'write an amount above zero as text, such as "50.00"'), per: z.enum(['day', 'month']) }),
  /** So much of a budget is used. */
  z.strictObject({ kind: z.literal('budget'), budget: z.string().min(1).max(80).optional(), percent: z.number().min(1).max(100) }),
  /** The average score of an agent, from 1 to 5. `work`: of this kind of its work alone, and of calls for each tool (EVA-3). Left out: of its runs and its answers together. */
  z.strictObject({ kind: z.literal('score'), ...whose, work: z.enum(WORK_KINDS).optional(), under: z.number().min(1).max(5) }),
  /** Judges found something that is not good in the work of an agent (EVA-2). What is critical is told at once, and everything else that is at least as bad as `from` once a day in one message. `work`: only in this kind of work. */
  z.strictObject({ kind: z.literal('finding'), ...whose, work: z.enum(WORK_KINDS).optional(), from: z.enum(SEVERITIES).default('low') }),
  /** The rules for texts found something at least as bad as `from` (GRD-4), in `atLeast` runs and texts within `withinMinutes`. `rule`: only this one, by its name in the list of what the rules have found. */
  z.strictObject({
    kind: z.literal('rule_found'), ...whose, from: z.enum(SEVERITIES).default('high'), rule: z.string().trim().min(1).max(400).optional(),
    atLeast: z.number().int().min(1).max(100_000).default(1), withinMinutes: z.number().int().min(5).max(1440).default(60),
  }),
  /** A connection does not answer, or refuses our sign-in. */
  z.strictObject({ kind: z.literal('connection_away'), connection: z.string().min(1).max(200).optional() }),
  /** A model gives no answer, or refuses us. */
  z.strictObject({ kind: z.literal('model_away') }),
  /** Its maker has put another model behind a name of the settings (END-5). */
  z.strictObject({ kind: z.literal('model_changed') }),
  /** Nobody decides about an approval. */
  z.strictObject({ kind: z.literal('approval_waits'), role: z.string().min(1).max(200).optional() }),
  /** A schedule should have started a run. */
  z.strictObject({ kind: z.literal('schedule_late') }),
  /** So many runs wait for their turn. */
  z.strictObject({ kind: z.literal('queue_long'), runs: z.number().int().min(1).max(1_000_000) }),
  /** A certificate, a secret, a key or an agent has its last day. */
  z.strictObject({ kind: z.literal('ends_soon'), days: z.number().int().min(1).max(ALERT_NUMBERS.endsInDays) }),
  /** Somebody may have asked about their data and nobody has looked at it yet, or the day by which a noted request wants its answer is so near (END-5). */
  z.strictObject({ kind: z.literal('request_due'), days: z.number().int().min(1).max(ALERT_NUMBERS.requestDays.most).default(ALERT_NUMBERS.requestDays.before) }),
  /** An agent has written "we will call you on Friday", and nothing was done since. So many days before that one, and then until somebody has it (END-5). */
  z.strictObject({ kind: z.literal('promise_due'), days: z.number().int().min(1).max(ALERT_NUMBERS.promiseDays.most).default(ALERT_NUMBERS.promiseDays.before) }),
  /** A letter may say that somebody was hurt, or can be, and nobody looks after it yet (END-5). */
  z.strictObject({ kind: z.literal('danger_reported') }),
  /** A mail of an agent came back as undeliverable after its run was over, and nobody has seen to it (END-5). */
  z.strictObject({ kind: z.literal('came_back') }),
  /** Nobody can say whether an action happened. */
  z.strictObject({ kind: z.literal('action_unknown') }),
  /** A run failed at its last try, or a person has to go on with it. Where its start says so, also each try that failed. */
  z.strictObject({ kind: z.literal('tries_over') }),
  /** A schedule that calls a web address went wrong so many times one after the other, or a call took too long: each of them says when (`call.tell`). */
  z.strictObject({ kind: z.literal('calls_wrong') }),
])
export type AlertWhen = z.output<typeof whenSchema>
export type AlertKind = AlertWhen['kind']
export const ALERT_KINDS = whenSchema.options.map((one) => one.shape.kind.value) as readonly AlertKind[]
/** Here the time says it all: `forMinutes` is the number of the question. */
export const TIMED_KINDS: ReadonlySet<AlertKind> = new Set(['connection_away', 'model_away', 'approval_waits', 'schedule_late', 'action_unknown'])
/** Told once, and never that they are over: there is nothing that would become fine by itself, and a second message at night says nothing new. A rule that finds something again after its time tells it again. */
export const ONCE_KINDS: ReadonlySet<AlertKind> = new Set(['tries_over', 'rule_found', 'model_changed'])

/** One line of an address of an email. Whether it exists, only its mail server knows. */
const EMAIL = /^[^\s@<>"',;:\\]{1,64}@[^\s@<>"',;:\\]{1,190}$/
const peopleSchema = z.array(z.string().trim().max(254).regex(EMAIL, 'is no address of an email')).max(MOST_PEOPLE)
const names = (most: number) => z.array(z.string().trim().min(1).max(200)).max(most)
/** Whom a setting that is no alert itself tells by email: everybody with one of these roles in the area, and these people. */
export const tellSchema = z.strictObject({ roles: names(20).optional(), people: peopleSchema.optional() }).refine(({ roles = [], people = [] }) => roles.length + people.length > 0, 'names nobody')
/** This way is taken only when the one before it does not work. */
const onlyIfFailed = z.boolean().optional()

const waySchema = z.discriminatedUnion('by', [
  z.strictObject({
    by: z.literal('email'),
    /** Everybody with one of these roles in the area. */
    roles: names(20).optional(),
    people: peopleSchema.optional(),
    /** Whoever answers for the agent that it is about, or has the role that looks after the secret. */
    owner: z.boolean().optional(),
    /** The people who may decide about the approval that waits. */
    group: z.boolean().optional(),
    onlyIfFailed,
  }),
  /** Its address is a secret and lies encrypted in the database. `name`: what people call the chat. */
  z.strictObject({ by: z.enum(['teams', 'slack']), name: z.string().trim().min(1).max(100), onlyIfFailed }),
  z.strictObject({ by: z.literal('webhook'), address: z.string().trim().min(1).max(2000), onlyIfFailed }),
])
export type AlertWay = z.output<typeof waySchema>
export type EmailWay = Extract<AlertWay, { by: 'email' }>

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/
const quietSchema = z
  .strictObject({
    /** In the time zone of the area, such as "22:00". When `from` is the later one, the night is between them. */
    from: z.string().regex(CLOCK, 'is no time such as "22:00"').optional(),
    to: z.string().regex(CLOCK, 'is no time such as "07:00"').optional(),
    /** All of Saturday and Sunday. */
    weekends: z.boolean().optional(),
  })
  .superRefine(({ from, to, weekends }, ctx) => {
    const wrong = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message })
    if ((from === undefined) !== (to === undefined)) wrong(from === undefined ? 'from' : 'to', 'is missing: quiet times begin and end')
    else if (from !== undefined && from === to) wrong('to', 'is the same as "from". To tell nobody at all, switch the alert off')
    else if (from === undefined && !weekends) wrong('from', 'is missing: quiet times begin and end')
  })
export type QuietTimes = z.output<typeof quietSchema>

export const alertSchema = z
  .strictObject({
    when: whenSchema,
    /** So long the cause has to last. */
    forMinutes: z.number().int().min(0).max(MOST_MINUTES).default(0),
    /** All of them at once, but for those with `onlyIfFailed`. */
    tell: z.array(waySchema).max(MOST_WAYS).refine((ways) => ways.length > 0, 'names nobody'),
    /** Null: it is told once, and once more when it is over. */
    againMinutes: z.number().int().min(15).max(MOST_MINUTES).nullable().default(240),
    quiet: quietSchema.optional(),
    on: z.boolean().default(true),
  })
  .superRefine(({ when, forMinutes, tell }, ctx) => {
    const wrong = (path: Array<string | number>, message: string) => ctx.addIssue({ code: 'custom', path, message })
    if ('agent' in when && when.agent !== undefined && when.package === undefined) wrong(['when', 'agent'], 'needs "package" beside it')
    if (when.kind === 'finding' && forMinutes > 0) wrong(['forMinutes'], 'is not there for what judges find: it is told at once, or once a day')
    if (TIMED_KINDS.has(when.kind) && forMinutes < 1) wrong(['forMinutes'], 'is missing: say after how many minutes somebody is told')
    const seen = new Set<string>()
    tell.forEach((way, index) => {
      if (index === 0 && way.onlyIfFailed) wrong(['tell', 0, 'onlyIfFailed'], 'has no way before it')
      if (way.by === 'email' && !way.owner && !way.group && (way.roles ?? []).length + (way.people ?? []).length === 0) wrong(['tell', index], 'names nobody')
      if (way.by === 'email' && way.group && when.kind !== 'approval_waits') wrong(['tell', index, 'group'], 'is only there for an approval that waits')
      const key = wayKey(way)
      if (seen.has(key)) wrong(['tell', index], 'is there twice')
      seen.add(key)
    })
  })
export type AlertRule = z.output<typeof alertSchema>
export type AlertRules = Readonly<Record<string, AlertRule>>

/** What names a way of an alert, in the database and for its secret: when somebody changes the address, it is another way. */
export function wayKey(way: AlertWay): string {
  const to = way.by === 'webhook' ? way.address : way.by === 'email' ? JSON.stringify([way.roles?.toSorted() ?? [], way.people?.map((one) => one.toLowerCase()).toSorted() ?? [], way.owner ?? false, way.group ?? false]) : way.name
  return `${way.by}:${createHash('sha256').update(to).digest('hex').slice(0, 24)}`
}

export const needsSecret = (by: AlertBy): boolean => by !== 'email'

/** As the settings file writes it: without what goes without saying. */
export function writeAlert({ when, forMinutes, tell, againMinutes, quiet, on }: AlertRule): Record<string, unknown> {
  const plain = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, inner]) => inner !== undefined && inner !== false)) as T
  return {
    when: plain(when), ...(forMinutes > 0 && { forMinutes }), tell: tell.map(plain), ...(againMinutes !== 240 && { againMinutes }), ...(quiet && { quiet: plain(quiet) }), ...(!on && { on }),
  }
}
