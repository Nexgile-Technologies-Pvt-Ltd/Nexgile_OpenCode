/**
 * The inbox (CNS-2): what waits for a person, one approval, one question, one result that nobody knows, and what people decide and answer.
 *
 * Everybody with a role in the area may call these routes, also with one that only a package knows, and each one looks what the person has to do with the thing. Who
 * has nothing to do with it is not told that it exists. Access keys may not: people decide here.
 *
 * What a person sends can be right and come too late, or a rule can speak against it. That is an answer and no error: `outcome`, with the
 * thing as it is now, so that the page shows what holds.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { FORM_LIMITS, INBOX_REFUSALS, LONGEST_REASON, namesOf, ownNamesOf, type AnswerProblem, type InboxRefusal, type Refused } from '@nexgile/agent-runtime/people'
import { countInbox, getPersonInArea, getRunEvent, listInbox, listRuns, pageOf, SENDER_DOUBTS, waitingByArea, type InboxEntry, type PersonInArea } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Cursor, Id, RoleName, RunNames, runNames, Search, Time } from '../http/fields.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { alikeOf, AlikeLine } from '../inbox/alike.ts'
import { ApprovalView, approvalView } from '../inbox/approval-view.ts'
import { changePicture, ChangeView, changeView } from '../inbox/change-view.ts'
import { Now, whatIsNow } from '../inbox/look-again.ts'
import { InLanguage, inLanguage, languageOf, WHY_NOT_TRANSLATED } from '../inbox/translated.ts'
import { QuestionFileView, QuestionView, questionView } from '../inbox/question-view.ts'
import { countUnknown, UnknownLine, unknownLines, UnknownView, unknownView } from '../inbox/unknown-view.ts'
import { EVENTS_PAGE, Told, toldOf } from '../runs/told.ts'
import { timeZoneOf, WantedDay, wantedView } from '../runs/wanted.ts'
import { wordsAbout } from '../runs/words-about.ts'
import { assertPerson, personOf } from './people.ts'

const PEOPLE = { kind: 'any_role', people: true } as const
const OPERATORS = { kind: 'roles', roles: ['operator'], people: true } as const
const AREA = '/api/v1/areas/:area'
/** At most so many at once: a person has to be able to read the list. */
const MOST_TOGETHER = 50
/** What was done before a request, at most so many events. The page of the run has them all. */
const MOST_STEPS = 200

const ApprovalPath = z.object({ area: z.string(), approval: Id })
const QuestionPath = z.object({ area: z.string(), question: Id })
const UnknownPath = z.object({ area: z.string(), attempt: Id })

/** `late`: somebody was first, or it is over. `refused`: `problem` says why. Nothing was changed then. */
export const Outcome = z.enum(['taken', 'late', 'refused'])
export const Problem = z.object({
  code: z.enum(INBOX_REFUSALS),
  message: z.string(),
  /** Of `content_refused`: what the area, or a check of the company, says to whoever wrote it. */
  say: z.string().optional(),
  /** What does not fit in an answer to a question, by its field. */
  fields: z.array(z.object({ field: z.string(), code: z.string(), message: z.string() })).optional(),
})
const Said = z.string().trim().min(1).max(LONGEST_REASON)

const Entry = z.object({
  kind: z.enum(['approval', 'question']),
  id: Id,
  title: z.string(),
  effect: z.enum(['reversible', 'compensated', 'final']).nullable(),
  amount: z.object({ value: z.string(), currency: z.string() }).nullable(),
  /** Null: the persons are asked by name, because somebody asked them back. */
  role: z.string().nullable(),
  /** The deadline of the role is over, and the stand-in is asked. */
  standInAsked: z.boolean(),
  askedAt: Time,
  /** The deadline, or the last end once the stand-in is asked. */
  until: Time,
  /** The day by which somebody outside wants something in this matter. The list is in the order of the end of this day when it comes before `until`. */
  wanted: WantedDay.nullable(),
  /** The person started it, or wanted exactly this: another person decides. */
  isOwn: z.boolean(),
  /** The person said yes, and a second one is needed. */
  hasSaidYes: z.boolean(),
  /** Of what goes out later: when, and the list is in the order of this time. */
  goesAt: Time.nullable(),
  /** Of what was decided a moment ago: until when whoever decided can take it back. It stands among what goes out later until then. */
  countsAt: Time.nullable(),
  /** Something of it is far above the ones before. What, the approval itself says. */
  isFarAbove: z.boolean(),
  /** An email stands behind it, and nothing proves that it comes from the address in it. `failed`: the check has shown that it does not. */
  mailSender: z.enum(SENDER_DOUBTS).nullable(),
  /** The email that it began with is written to somebody else, and the mailbox that it came into stands only in its copy. */
  mailInCopy: z.boolean(),
  /** Something else came for its case since the run began, such as a second letter about the same invoice. What, the approval or the question itself says. */
  hasCameAgain: z.boolean(),
  run: Id,
  ...RunNames,
  isTest: z.boolean(),
  /** It comes from a conversation with an agent. Its case has a number that says nothing to a person. */
  isTalk: z.boolean(),
})

type Context = Pick<RouteContext, 'runtime' | 'area' | 'caller'>

/** The person with their roles as they are now, which can be fewer than at the sign-in. */
async function personHere({ runtime, area, caller }: Context): Promise<PersonInArea> {
  const person = await runtime.store.inArea(area, (tx) => getPersonInArea(tx, personOf(caller).id), 'inbox.person')
  if (!person) throw new HttpError('forbidden', 'There is no such person here any more.')
  return person
}

/** The record says when somebody has decided through a program and not on our page: only the program knows what it has shown them. */
const programOf = (caller: Caller): { channel: string } | undefined => (caller.kind === 'person' && caller.through !== undefined ? { channel: `grpc:${caller.through}` } : undefined)
const nothing = () => new HttpError('not_found', 'This does not exist here, or it is not for you.')

async function approvalOf({ runtime, area, caller }: Context, id: string): Promise<ApprovalView> {
  const view = await approvalView(runtime, area, personOf(caller).id, id)
  if (!view) throw nothing()
  return view
}

async function questionOf({ runtime, area, caller }: Context, id: string): Promise<QuestionView> {
  const view = await questionView(runtime, area, personOf(caller).id, id)
  if (!view) throw nothing()
  return view
}

const InWhich = z.object({ language: z.string().max(35).transform(languageOf).refine((code) => code !== null, 'is no language, such as de or pt-BR') })
/** `reading` is null when there is no translation, and `reason` says why. */
const Read = z.object({ reading: InLanguage.nullable(), reason: z.enum(WHY_NOT_TRANSLATED).nullable() })

/** What waits for a person, in their own language. Only for whoever sees the values. */
async function readIn({ runtime, area, caller, request }: Context & Pick<RouteContext, 'request'>, kind: 'approval' | 'question', id: string, language: string): Promise<z.input<typeof Read>> {
  const found = await inLanguage(runtime, area, personOf(caller).id, { kind, id }, language, request.signal)
  if (!found) throw new HttpError('forbidden', `You do not see the values of this ${kind}.`)
  return 'reason' in found ? { reading: null, reason: found.reason } : { reading: found.reading, reason: null }
}

export const problemOf = ({ problem: { code, message, details } }: Refused): z.input<typeof Problem> => {
  const { problems: fields, say } = (details ?? {}) as { problems?: AnswerProblem[]; say?: string }
  return { code: code satisfies InboxRefusal, message, ...(say === undefined ? {} : { say }), ...(fields ? { fields } : {}) }
}

/** What became of what a person sent, with the approval as it is now. */
async function approvalAnswer(ctx: Context, id: string, result: { kind: 'taken' | 'late' } | Refused) {
  // who may not see it gets no word about it
  const approval = await approvalOf(ctx, id)
  return { outcome: result.kind, problem: result.kind === 'refused' ? problemOf(result) : null, approval }
}

const ApprovalAnswer = z.object({ outcome: Outcome, problem: Problem.nullable(), approval: ApprovalView })

export const inboxRoutes = [
  route({
    id: 'inbox.list',
    method: 'GET',
    path: `${AREA}/inbox`,
    who: PEOPLE,
    summary: 'What waits for the person who asks, the next deadline first, or the next day by which somebody outside waits for it. `for`: `me` for what names the person, `role` for what waits for one of their roles.',
    query: z.object({
      for: z.enum(['me', 'role']).optional(),
      /** One of the person's roles alone. */
      role: RoleName.optional(),
      kind: z.enum(['approval', 'question']).optional(),
      /** `yes`: what people have said yes to for a later time, in place of what waits for somebody. */
      later: z.enum(['yes', 'no']).default('no'),
      /** Only what ends, or is wanted by somebody outside, before this time. */
      until: z.iso.datetime().transform((text) => new Date(text)).optional(),
      /** A part of the key of the case or of what its run is about, in any letters, or the id of the run. */
      search: Search.optional(),
      /** `next` of the page before. */
      after: Cursor.transform(({ at, id }) => ({ orderedBy: at, id })).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }),
    answer: z.object({ entries: z.array(Entry), next: z.string().nullable(), roles: z.array(z.string()) }),
    async handle(ctx) {
      const { runtime, area, query } = ctx
      const person = await personHere(ctx)
      const names = namesOf(person).filter((name) => {
        const isPerson = name.startsWith('person:')
        return (query.role === undefined || name === query.role) && (query.for === undefined || isPerson === (query.for === 'me'))
      })
      const withAskedBack = query.for !== 'role' && query.role === undefined
      return await runtime.store.inArea(area, async (tx) => {
        const { page: entries, last } = pageOf(await listInbox(tx, { personId: person.id, who: names, withAskedBack, ...(query.kind ? { kinds: [query.kind] } : {}), goesOut: query.later === 'yes', timeZone: timeZoneOf(runtime, area), until: query.until, search: query.search, after: query.after, limit: query.limit + 1 }), query.limit)
        const runs = new Map((await listRuns(tx, { ids: [...new Set(entries.map(({ runId }) => runId))] })).map((run) => [run.id, run]))
        return {
          entries: entries.map((entry) => {
            const run = runs.get(entry.runId)
            return { ...entryView(entry), wanted: entry.wanted && wantedView(runtime, area, entry.wanted), ...runNames(run), isTest: run?.isTest ?? false, isTalk: run?.workflow.startsWith('chat:') ?? false }
          }),
          next: last ? `${last.orderedBy.toISOString()}~${last.id}` : null,
          roles: person.roles,
        }
      }, 'inbox.list')
    },
  }),
  route({
    id: 'inbox.count',
    method: 'GET',
    path: `${AREA}/inbox/count`,
    who: PEOPLE,
    summary: 'How many approvals and questions wait for the person who asks (1,000 at most), how many of what they may decide was given a yes for a later time (100 at most), and for operators and auditors how many results nobody knows (100 at most).',
    answer: z.object({ waiting: z.int(), yours: z.int(), later: z.int(), unknown: z.int() }),
    async handle(ctx) {
      const { runtime, area } = ctx
      const person = await personHere(ctx)
      const asked = { personId: person.id, who: namesOf(person) }
      const [waiting, yours, later] = await runtime.store.inArea(area, async (tx) => [await countInbox(tx, asked), await countInbox(tx, { ...asked, forThem: true }, 100), await countInbox(tx, { ...asked, goesOut: true }, 100)] as const, 'inbox.count')
      const looks = person.roles.includes('operator') || person.roles.includes('auditor')
      return { waiting, yours, later, unknown: looks ? await countUnknown(runtime, area) : 0 }
    },
  }),

  route({
    id: 'me.waiting',
    method: 'GET',
    path: '/api/v1/me/waiting',
    who: { kind: 'signed_in', people: true },
    summary: 'In which of your areas something waits for you, and how much (100 at most of each): approvals and questions that are yours to answer, and for an operator the results that nobody knows. An area where nothing waits is not named.',
    answer: z.object({ areas: z.array(z.object({ id: Id, waiting: z.int() })) }),
    async handle({ runtime, caller }) {
      assertPerson(caller)
      // what the installation asks itself is for nobody
      const without = runtime.whole?.places.without ?? []
      const found = await runtime.store.asAdministrator((tx) => waitingByArea(tx, { personId: caller.id, names: ownNamesOf(caller), without, now: runtime.clock.now() }), 'me.waiting')
      return { areas: found.map(({ area, waiting }) => ({ id: area, waiting })) }
    },
  }),

  route({
    id: 'approvals.get',
    method: 'GET',
    path: `${AREA}/approvals/:approval`,
    who: PEOPLE,
    summary: 'One approval: what will happen, the limits, the data behind it, what changed since the request before, what people said, and what the person who asks may do.',
    params: ApprovalPath,
    answer: ApprovalView,
    async handle(ctx) {
      // it says how long a decision can be taken back, as an administrator may have said a moment ago at another copy
      await ctx.runtime.areaSettings.look()
      return await approvalOf(ctx, ctx.params.approval)
    },
  }),
  route({
    id: 'approvals.now',
    method: 'GET',
    path: `${AREA}/approvals/:approval/now`,
    who: PEOPLE,
    summary: 'What is different now of the data behind an open approval. The business systems are asked, at most every 10 seconds. Only what counts for the action is compared. For whoever sees the values of the approval.',
    params: ApprovalPath,
    errors: ['conflict'],
    answer: Now,
    async handle(ctx) {
      const { runtime, area, params } = ctx
      const { values, state, run } = await approvalOf(ctx, params.approval)
      if (values !== 'shown') throw new HttpError('forbidden', 'You do not see the values of this approval.')
      if (state !== 'open') throw new HttpError('conflict', 'This approval is not open any more, so nobody looks again.', { reason: 'not_open' })
      const now = await whatIsNow(runtime, area, { id: params.approval, runId: run.id }, await personHere(ctx))
      if (now === null) throw nothing()
      return now
    },
  }),
  route({
    id: 'approvals.translate',
    feature: 'translations',
    method: 'POST',
    path: `${AREA}/approvals/:approval/translate`,
    who: PEOPLE,
    summary: 'What an approval says, in the language of whoever reads it: each text that is in another one, paragraph by paragraph, by a model of the area. What is decided on stays the text itself. The record of the run keeps who has read what. For whoever sees the values of the approval.',
    params: ApprovalPath,
    body: InWhich,
    answer: Read,
    async handle(ctx) {
      await approvalOf(ctx, ctx.params.approval)
      return readIn(ctx, 'approval', ctx.params.approval, ctx.body.language!)
    },
  }),
  route({
    id: 'approvals.change',
    method: 'GET',
    path: `${AREA}/approvals/:approval/change`,
    who: PEOPLE,
    summary: 'What the commits of an approval with `push` change, line by line, as they were when the question was made: exactly they go out with a yes. For whoever sees the values of the approval, until the folder of the workbench is deleted.',
    params: ApprovalPath,
    answer: ChangeView,
    async handle(ctx) {
      const { runtime, area, params, request } = ctx
      const view = await approvalOf(ctx, params.approval)
      if (view.values !== 'shown') throw new HttpError('forbidden', 'You do not see the values of this approval.')
      const change = await changeView(runtime, area, view, request.signal)
      if (change === null) throw nothing()
      return change
    },
  }),
  route({
    id: 'approvals.change_picture',
    method: 'GET',
    path: `${AREA}/approvals/:approval/change/picture`,
    who: PEOPLE,
    summary: 'A picture that stands in this difference, as it was before or as it is now. For whoever sees the values of the approval.',
    params: ApprovalPath,
    query: z.object({ name: z.string().regex(/^[0-9a-f]{40,64}$/) }),
    answer: { own: 'The picture as `image/png`, `image/jpeg`, `image/gif` or `image/webp`', type: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] },
    async handle(ctx) {
      const { runtime, area, params, query, request } = ctx
      const view = await approvalOf(ctx, params.approval)
      if (view.values !== 'shown') throw new HttpError('forbidden', 'You do not see the values of this approval.')
      const picture = await changePicture(runtime, area, view, query.name, request.signal)
      if (picture === null) throw nothing()
      return new Response(picture.bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': picture.type, 'content-security-policy': "default-src 'none'; sandbox", 'x-content-type-options': 'nosniff' } })
    },
  }),
  route({
    id: 'approvals.decide',
    method: 'POST',
    path: `${AREA}/approvals/:approval/decide`,
    who: PEOPLE,
    summary: 'Says yes to exactly what is shown, or no with a reason. The same answer a second time changes nothing. A yes for a later time can be changed, or stopped with a no, until that time. `approvals.take_back` takes back what was said, as long as nothing has come of it.',
    params: ApprovalPath,
    body: z.strictObject({
      answer: z.enum(['yes', 'no']),
      reason: z.string().nullable().default(null),
      /** With a no: the input that the person wants instead. The run may ask for it anew. */
      wanted: z.record(z.string(), z.unknown()).nullable().default(null),
      /** With a yes: when it goes out, before `latest`. Null: now. Left out by somebody who has said yes before, their time stays. */
      goesAt: z.iso.datetime({ offset: true }).nullable().optional(),
      /** With a yes: `cameAgain.came` of the approval as the person had it before them. Left out: nothing had come. When there is more by now, the yes is refused with `came_again`. */
      cameAgain: z.int().min(0).max(1_000).optional(),
      /** It counts after the seconds that the area gives for it (`takeBackSeconds`), and until then the person can take it back. Left out, or false: it counts now, also when they have said it with `true` a moment ago. */
      mayTakeBack: z.boolean().default(false),
      /** They have said this already, and do not want to wait until it counts. It is no new answer: when it does not stand any more, because they took it back or said something else, nothing is decided (`not_said`). */
      sameAgain: z.boolean().default(false),
    }),
    anyText: 'what the person wrote is refused with words for the page, and stays in its field',
    answer: ApprovalAnswer,
    async handle(ctx) {
      const { runtime, area, params, body, caller } = ctx
      const result = await runtime.approvals.decide({ areaId: area, approvalId: params.approval, person: personOf(caller).id, here: programOf(caller), answer: body.answer, reason: body.reason, wanted: body.wanted as JsonObject | null, ...(body.goesAt !== undefined && { goesAt: body.goesAt }), ...(body.cameAgain !== undefined && { cameAgain: body.cameAgain }), mayTakeBack: body.mayTakeBack, sameAgain: body.sameAgain })
      return await approvalAnswer(ctx, params.approval, result)
    },
  }),
  route({
    id: 'approvals.take_back',
    method: 'POST',
    path: `${AREA}/approvals/:approval/take-back`,
    who: PEOPLE,
    summary: 'Takes back the yes or the no that the person has said, as long as nothing has come of it: until it counts, until the second of two people has decided, until the time of a yes for later, and while the action has not gone out. Then it waits for people again, or the run asks for it anew. `late`: something has come of it. The record keeps both.',
    params: ApprovalPath,
    answer: ApprovalAnswer,
    async handle(ctx) {
      const { runtime, area, params, caller } = ctx
      return await approvalAnswer(ctx, params.approval, await runtime.approvals.takeBack({ areaId: area, approvalId: params.approval, person: personOf(caller).id, here: programOf(caller) }))
    },
  }),
  route({
    id: 'approvals.ask_back',
    method: 'POST',
    path: `${AREA}/approvals/:approval/ask-back`,
    who: PEOPLE,
    summary: 'Asks the person who started the run, or the operators, before the decision. The clock goes on.',
    params: ApprovalPath,
    body: z.strictObject({ question: z.string() }),
    anyText: 'what the person wrote is refused with words for the page, and stays in its field',
    answer: ApprovalAnswer,
    async handle(ctx) {
      const { runtime, area, params, body, caller } = ctx
      return await approvalAnswer(ctx, params.approval, await runtime.approvals.askBack({ areaId: area, approvalId: params.approval, person: personOf(caller).id, question: body.question }))
    },
  }),
  route({
    id: 'approvals.hand_over',
    method: 'POST',
    path: `${AREA}/approvals/:approval/hand-over`,
    who: PEOPLE,
    summary: 'Gives it to the stand-in before the deadline. The last end stays.',
    params: ApprovalPath,
    answer: ApprovalAnswer,
    async handle(ctx) {
      const { runtime, area, params, caller } = ctx
      return await approvalAnswer(ctx, params.approval, await runtime.approvals.handOver({ areaId: area, approvalId: params.approval, person: personOf(caller).id }))
    },
  }),
  route({
    id: 'approvals.steps',
    method: 'GET',
    path: `${AREA}/approvals/:approval/steps`,
    who: PEOPLE,
    summary: 'What the run did before it asked: the last 200 events before the request. For whoever may open the approval, also with a role that opens no run.',
    params: ApprovalPath,
    answer: z.object({
      ...Told.shape,
      /** The run did more before these. */
      hasEarlier: z.boolean(),
    }),
    async handle(ctx) {
      const { runtime, area, params, caller } = ctx
      const { run } = await approvalOf(ctx, params.approval)
      const asked = await runtime.store.inArea(area, (tx) => getRunEvent(tx, run.id, `approval.asked:${params.approval}`), 'inbox.steps')
      const before = asked?.number ?? 1
      const { events, isCut } = await runtime.record.page({ areaId: area, runId: run.id, before, limit: MOST_STEPS, size: EVENTS_PAGE })
      return { ...(await toldOf(runtime, { area, runId: run.id }, events, caller)), hasEarlier: isCut }
    },
  }),
  route({
    id: 'approvals.alike',
    method: 'GET',
    path: `${AREA}/approvals/:approval/alike`,
    who: PEOPLE,
    summary: 'The approvals that the person can decide together with this one, itself included. Only when the package allows it, and says why.',
    params: ApprovalPath,
    answer: z.object({ reason: z.string().nullable(), approvals: z.array(AlikeLine), /** There are more of them: they stand here when these are decided. */ more: z.boolean() }),
    async handle(ctx) {
      return await alikeOf(ctx.runtime, ctx.area, await personHere(ctx), ctx.params.approval, MOST_TOGETHER)
    },
  }),
  route({
    id: 'approvals.decide_together',
    method: 'POST',
    path: `${AREA}/approvals/decide-together`,
    who: PEOPLE,
    summary: 'One answer for several approvals of a list from `approvals.alike`. Each is decided by itself, so one that somebody was faster with does not hold up the others.',
    body: z.strictObject({
      approvals: z.array(Id).min(1).max(MOST_TOGETHER).refine((ids) => new Set(ids).size === ids.length, 'names one twice'),
      answer: z.enum(['yes', 'no']),
      reason: z.string().nullable().default(null),
      /** As in `approvals.decide`. */
      mayTakeBack: z.boolean().default(false),
    }),
    anyText: 'what the person wrote is refused with words for the page, and stays in its field',
    answer: z.object({ results: z.array(z.object({ id: Id, outcome: z.enum([...Outcome.options, 'not_together']), problem: Problem.nullable(), /** As in `approvals.get`. */ countsAt: Time.nullable() })) }),
    async handle(ctx) {
      const { runtime, area, body, caller } = ctx
      const person = personOf(caller).id
      const { approvals: together } = await alikeOf(runtime, area, await personHere(ctx), body.approvals[0]!, MOST_TOGETHER)
      const results: Array<{ id: string; outcome: z.input<typeof Outcome> | 'not_together'; problem: z.input<typeof Problem> | null; countsAt: Date | null }> = []
      for (const id of body.approvals) {
        if (!together.some((one) => one.id === id)) {
          // decided since the page was read, or never one of the list
          const view = await approvalView(runtime, area, person, id)
          results.push({ id, outcome: view !== null && (view.state !== 'open' || view.countsAt !== null) ? 'late' : 'not_together', problem: null, countsAt: null })
          continue
        }
        const result = await runtime.approvals.decide({ areaId: area, approvalId: id, person, here: programOf(caller), answer: body.answer, reason: body.reason, mayTakeBack: body.mayTakeBack })
        results.push({ id, outcome: result.kind, problem: result.kind === 'refused' ? problemOf(result) : null, countsAt: result.kind === 'taken' && result.approval.countsAt !== undefined ? new Date(result.approval.countsAt) : null })
      }
      return { results }
    },
  }),

  route({
    id: 'questions.get',
    method: 'GET',
    path: `${AREA}/questions/:question`,
    who: PEOPLE,
    summary: 'One question: its text, its form, its answer when there is one, and whether the person who asks may answer.',
    params: QuestionPath,
    answer: QuestionView,
    handle: (ctx) => questionOf(ctx, ctx.params.question),
  }),
  route({
    id: 'questions.translate',
    feature: 'translations',
    method: 'POST',
    path: `${AREA}/questions/:question/translate`,
    who: PEOPLE,
    summary: 'What a question says and what its form is called, in the language of whoever reads it, as in `approvals.translate`. The answer goes to the run as the person writes it.',
    params: QuestionPath,
    body: InWhich,
    answer: Read,
    async handle(ctx) {
      await questionOf(ctx, ctx.params.question)
      return readIn(ctx, 'question', ctx.params.question, ctx.body.language!)
    },
  }),
  route({
    id: 'questions.answer',
    method: 'POST',
    path: `${AREA}/questions/:question/answer`,
    who: PEOPLE,
    summary: 'Answers. The first answer that fits the form counts; what does not fit is said for each field, and the question stays open. Null: the person does not answer what a business system asks.',
    params: QuestionPath,
    body: z.strictObject({ answer: z.record(z.string(), z.unknown()).nullable() }),
    anyText: 'what the person wrote is refused with words for the page, and stays in its field',
    answer: z.object({ outcome: Outcome, problem: Problem.nullable(), question: QuestionView }),
    async handle(ctx) {
      const { runtime, area, params, body, caller } = ctx
      const result = await runtime.questions.answer({ areaId: area, questionId: params.question, person: personOf(caller).id, here: programOf(caller), answer: body.answer as JsonObject })
      return { outcome: result.kind, problem: result.kind === 'refused' ? problemOf(result) : null, question: await questionOf(ctx, params.question) }
    },
  }),
  route({
    id: 'questions.add_file',
    method: 'POST',
    path: `${AREA}/questions/:question/files`,
    who: PEOPLE,
    summary: 'Keeps a file for a field of the form. The body is the file itself. The answer to the question names it by the id that comes back.',
    params: QuestionPath,
    /** `type`: what the file says it is, such as `application/pdf`. The body has no other type than bytes. */
    query: z.object({ field: z.string().min(1).max(200), name: z.string().min(1).max(1000), type: z.string().max(200).default('') }),
    file: { type: 'application/octet-stream', max: FORM_LIMITS.fileBytes },
    answer: z.object({ outcome: Outcome, problem: Problem.nullable(), file: QuestionFileView.nullable() }),
    async handle(ctx) {
      const { runtime, area, params, query, caller, file } = ctx
      await questionOf(ctx, params.question)
      const result = await runtime.questions.addFile({ areaId: area, questionId: params.question, person: personOf(caller).id, ...query, bytes: file })
      return { outcome: result.kind, problem: result.kind === 'refused' ? problemOf(result) : null, file: result.kind === 'taken' ? result.file : null }
    },
  }),

  route({
    id: 'unknown_results.list',
    method: 'GET',
    path: `${AREA}/unknown-results`,
    who: { kind: 'roles', roles: ['operator', 'auditor'], people: true },
    summary: 'What was sent to a business system and nobody knows whether it happened, and what was seen later and does not fit. What does not fit comes first, and the oldest first in both: 200 at most, and `total` says how many there are.',
    answer: z.object({ results: z.array(UnknownLine), /** Of all of them. */ total: z.int() }),
    async handle({ runtime, area }) {
      const [results, total] = [await unknownLines(runtime, area), await countUnknown(runtime, area)]
      return { results, total: Math.max(total, results.length) }
    },
  }),
  route({
    id: 'unknown_results.get',
    method: 'GET',
    path: `${AREA}/unknown-results/:attempt`,
    who: { kind: 'roles', roles: ['operator', 'auditor'], people: true },
    summary: 'One of them: what was sent, what the system said when it was last asked, and who has looked.',
    params: UnknownPath,
    answer: UnknownView,
    handle: (ctx) => unknownOf(ctx, ctx.params.attempt),
  }),
  route({
    id: 'unknown_results.answer',
    method: 'POST',
    path: `${AREA}/unknown-results/:attempt/answer`,
    who: OPERATORS,
    summary: 'Says what a person saw in the business system. `cannot_tell` settles nothing: it stands in the record, and the system is asked again.',
    params: UnknownPath,
    body: z.strictObject({ saw: z.enum(['happened', 'not_happened', 'cannot_tell']), where: z.string().trim().min(1, 'say where you looked').max(200), words: Said }),
    answer: z.object({ outcome: z.enum(['taken', 'late']), result: UnknownView }),
    async handle(ctx) {
      const { runtime, area, params, body, caller } = ctx
      // also: it exists, and it is one for people
      const { run } = await unknownOf(ctx, params.attempt)
      const { saw, ...written } = body
      const [where, words] = await Promise.all((['where', 'words'] as const).map((field) => wordsAbout(runtime, area, run.id, written[field], field)))
      const said = { person: personOf(caller).id, where: where!, words: words! }
      const isTaken = saw === 'cannot_tell' ? (await runtime.ledger.cannotTell(area, params.attempt, said)) !== null : (await runtime.ledger.answer(area, params.attempt, { ...said, saw })).kind === 'settled'
      return { outcome: isTaken ? ('taken' as const) : ('late' as const), result: await unknownOf(ctx, params.attempt) }
    },
  }),
  route({
    id: 'unknown_results.note',
    method: 'POST',
    path: `${AREA}/unknown-results/:attempt/note`,
    who: OPERATORS,
    summary: 'Takes note of something that was seen later and does not fit. It leaves the list, and stays in the record.',
    params: UnknownPath,
    answer: z.object({ outcome: z.enum(['taken', 'late']), result: UnknownView }),
    async handle(ctx) {
      const { runtime, area, params, caller } = ctx
      await unknownOf(ctx, params.attempt)
      const isTaken = await runtime.ledger.noted(area, params.attempt, personOf(caller).id)
      return { outcome: isTaken ? ('taken' as const) : ('late' as const), result: await unknownOf(ctx, params.attempt) }
    },
  }),
]

async function unknownOf(ctx: Context, id: string): Promise<UnknownView> {
  const { id: person, roles } = await personHere(ctx)
  const view = await unknownView(ctx.runtime, ctx.area, id, { person, isAuditor: roles.includes('auditor'), isOperator: roles.includes('operator') })
  if (!view) throw nothing()
  return view
}

const entryView = ({ kind, id, title, effect, amount, currency, role, standInAsked, askedAt, until, isOwn, hasSaidYes, goesAt, countsAt, isFarAbove, mailSender, mailInCopy, hasCameAgain, runId }: InboxEntry) => ({
  kind, id, title, effect, amount: amount === null ? null : { value: amount, currency: currency ?? '' }, role, standInAsked, askedAt, until, isOwn, hasSaidYes, goesAt, countsAt, isFarAbove, mailSender, mailInCopy, hasCameAgain, run: runId,
})
