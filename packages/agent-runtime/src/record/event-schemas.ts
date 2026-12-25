/**
 * The form of each event of a run, by type and version (RTM-8). An event is checked before it is written and after it
 * is read. A form is never changed: a new field or another meaning is a new version beside the old one, because events
 * of years ago have to stay readable.
 *
 * `personal(…)` marks a field that can hold personal data of a case: what was asked, what a system answered, what a
 * person wrote, also as a reason. Such a field is kept encrypted, with the key of the case, and can be made unreadable
 * later. Who decided, when and by which rule is never marked: it stays as long as the record.
 */

import { z } from 'zod'
import { type Json, type JsonObject, notJson, type RunEvent, type RunEventType } from '../contracts/index.ts'
import { CONTENT_GAPS, CONTENT_KINDS, CONTENT_MARKS, CONTENT_PLACES, CONTENT_RULES } from '../contracts/content.ts'

const personalFields = new WeakSet<z.ZodType>()

function personal<T extends z.ZodType>(schema: T): T {
  // A schema of its own, so that marking one field does not mark every field with the same form.
  const marked = schema.clone() as T
  personalFields.add(marked)
  return marked
}

const json = z.custom<Json>((value) => notJson(value) === null, 'is not JSON')
const jsonObject = z.custom<JsonObject>(
  (value) => typeof value === 'object' && value !== null && !Array.isArray(value) && notJson(value) === null,
  'is not a JSON object',
)
/** Names and ids. Long enough for a key of nested loops, short enough that nobody hides a document in one. */
const name = z.string().max(1_000)
const words = z.string().max(20_000)
const decimal = z.string().regex(/^-?\d{1,30}(\.\d{1,30})?$/)
const time = z.iso.datetime({ offset: true })
const count = z.int().min(0)
const v1 = z.literal(1)

const tool = z.strictObject({ kind: z.enum(['read', 'action']), id: name })
const problem = z.strictObject({ code: name, message: words, details: json.optional() })
const model = z.strictObject({ connection: name, model: name, version: name.nullable() })
const usage = z.strictObject({ input: count, output: count, cacheRead: count, cacheWrite: count, estimated: z.boolean() })
const places = z.array(z.string().max(2_000)).max(100)
const decision = z.strictObject({
  person: name,
  answer: z.enum(['yes', 'no']),
  reason: words.nullable(),
  wanted: jsonObject.nullable(),
  at: time,
})

type FormOf<T extends RunEventType> = { [V in Extract<RunEvent, { type: T }>['v']]: z.ZodType<Extract<RunEvent, { type: T; v: V }>> }

/** Every form that was ever written. Add a version; never change or remove one. */
export const EVENT_FORMS: { readonly [T in RunEventType]: FormOf<T> } = {
  'run.started': {
    1: z.strictObject({
      type: z.literal('run.started'),
      v: v1,
      workflow: name,
      startedBy: z.strictObject({ kind: z.enum(['person', 'schedule', 'event', 'api', 'workflow']), id: name }),
      input: personal(json),
    }),
  },
  'step.started': { 1: z.strictObject({ type: z.literal('step.started'), v: v1, step: name, kind: name }) },
  'step.finished': {
    1: z.strictObject({
      type: z.literal('step.finished'),
      v: v1,
      step: name,
      result: z.enum(['done', 'failed', 'skipped', 'canceled']),
      output: personal(json),
      problem: problem.nullable(),
      observationIds: z.array(name).max(10_000),
    }),
  },
  'helper.asked': {
    1: z.strictObject({ type: z.literal('helper.asked'), v: v1, step: name, helper: name, input: personal(jsonObject), handsOver: z.array(name).max(1_000) }),
  },
  'step.retried': {
    1: z.strictObject({ type: z.literal('step.retried'), v: v1, step: name, person: name, reason: personal(words) }),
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
  },
  'model.called': {
    1: z.strictObject({
      type: z.literal('model.called'),
      v: v1,
      step: name,
      role: name,
      model: model.nullable(),
      usage: usage.nullable(),
      costUsd: decimal.nullable(),
      failure: name.nullable(),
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
      allowedBy: z.array(name).max(1_000),
      saw: personal(words.nullable()),
    }),
    2: z.strictObject({
      type: z.literal('action.done'),
      v: z.literal(2),
      requestKey: name,
      receipt: name,
      output: personal(json),
      allowedBy: z.array(name).max(1_000),
      saw: personal(words.nullable()),
      notes: z.array(words).max(100),
    }),
  },
  'action.refused': { 1: z.strictObject({ type: z.literal('action.refused'), v: v1, requestKey: name, problem }) },
  'action.failed': {
    1: z.strictObject({
      type: z.literal('action.failed'),
      v: v1,
      requestKey: name,
      attemptId: name.nullable(),
      problem,
      saw: personal(words.nullable()),
    }),
  },
  'action.unknown': {
    1: z.strictObject({ type: z.literal('action.unknown'), v: v1, requestKey: name, attemptId: name, problem }),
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
  },
  'content.checked': {
    1: z.strictObject({
      type: z.literal('content.checked'),
      v: v1,
      step: name.nullable(),
      requestKey: name.nullable(),
      place: z.enum(CONTENT_PLACES),
      verdict: z.enum(['pass', 'ask', 'refuse']),
      found: z.array(z.strictObject({ kind: z.enum(CONTENT_KINDS), rule: z.enum(CONTENT_RULES), count, paths: places })).max(100),
      marks: z.array(z.strictObject({ kind: z.enum(CONTENT_MARKS), count, paths: places, by: name.optional() })).max(1_000),
      gaps: z.array(z.strictObject({ kind: z.enum(CONTENT_GAPS), count, paths: places, by: name.optional() })).max(1_000),
      raisesApproval: z.boolean(),
    }),
  },
  'run.stopped': {
    1: z.strictObject({
      type: z.literal('run.stopped'),
      v: v1,
      stopId: name,
      form: z.enum(['pause', 'end']),
      person: name,
      reason: personal(words),
    }),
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
  },
}

/** An event does not have the form of its type and version. The message names the field and never its value. */
export class BadEvent extends Error {
  override readonly name = 'BadEvent'
}

function formOf(type: string, v: number): z.ZodObject {
  const versions = Object.hasOwn(EVENT_FORMS, type) ? (EVENT_FORMS as Record<string, Record<number, z.ZodType>>)[type] : undefined
  const form = versions && Object.hasOwn(versions, v) ? versions[v] : undefined
  if (!form) throw new BadEvent(`This version of the Runtime does not know version ${v} of the event ${JSON.stringify(type)}`)
  return form as z.ZodObject
}

/** `event` itself, when it has the form of its type and version. */
export function checkEvent(event: { type: string; v: number }): RunEvent {
  const result = formOf(event.type, event.v).safeParse(event)
  if (result.success) return event as RunEvent
  const problems = result.error.issues.slice(0, 5).map((issue) => `${issue.path.map(String).join('.') || 'the event'}: ${issue.message}`)
  throw new BadEvent(`The event ${JSON.stringify(event.type)} does not have its form: ${problems.join('; ')}`)
}

/** The names of the fields of an event that can hold personal data. */
export function personalFieldsOf(type: string, v: number): string[] {
  const { shape } = formOf(type, v)
  return Object.keys(shape).filter((field) => personalFields.has(shape[field] as z.ZodType))
}

const EMPTY: readonly Json[] = [null, '', [], {}]

/** The personal fields of an event whose personal data was deleted: each with the emptiest value that its form allows. */
export function emptyPersonal(type: string, v: number): JsonObject {
  const { shape } = formOf(type, v)
  return Object.fromEntries(
    personalFieldsOf(type, v).map((field) => {
      const value = EMPTY.find((empty) => (shape[field] as z.ZodType).safeParse(empty).success)
      if (value === undefined) throw new TypeError(`The personal field ${field} of ${type} has no empty value`)
      return [field, value]
    }),
  )
}

/** The event for somebody who has no right to the data of the case: every personal field has its emptiest value, and the rest is as it was. */
export function withoutPersonal(event: RunEvent): RunEvent {
  return { ...event, ...emptyPersonal(event.type, event.v) } as RunEvent
}
