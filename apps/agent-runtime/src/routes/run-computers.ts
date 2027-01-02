/** The computers on which the agents of a run work (SBX-4): people watch them, take one over and give it back. docs/agents/computer.md is the page. */
import type { ComputerNow, ComputerRefusal } from '@nexgile/agent-runtime/computers'
import { COMPUTER_KEYS, COMPUTER_REASONS } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { ComputerPictureView } from '../runs/computer-picture.ts'
import { wordsFor } from '../runs/others-data.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'
import { isThere } from './runs.ts'
import { idempotencyKey } from './starts.ts'

const CODES: Record<ComputerRefusal, HttpErrorCode> = { no_run: 'not_found', no_computer: 'not_found', not_asked: 'forbidden', over: 'conflict', taken: 'conflict', not_taken: 'conflict', stopped: 'conflict', away: 'conflict', gone: 'conflict' }
type Refused = { kind: 'refused'; problem: { code: ComputerRefusal; message: string } }
const refuse = ({ problem: { code, message } }: Refused): never => {
  throw new HttpError(CODES[code], message, { reason: code })
}
function done(answer: { kind: 'done' } | Refused): void {
  if (answer.kind === 'refused') refuse(answer)
}

const COMPUTERS = '/api/v1/areas/:area/runs/:run/computers'
const Run = z.object({ area: z.string(), run: Id })
/** The step that works on it, as `computer.opened` in the events of the run names it. */
const Step = z.string().min(1).max(1000)

const Seen = z.object({
  at: Time,
  address: z.string(),
  title: z.string(),
  picture: ComputerPictureView.nullable(),
  /** What the page or the computer has said, such as why something was not done. */
  says: z.string().nullable(),
  /** The field that waits for a text. */
  focus: z.object({ name: z.string(), isField: z.boolean(), isSecret: z.boolean() }).nullable().describe('What the keyboard is at: a field that takes a text, or a link or a button.'),
  tabs: z.int(),
  /** What a person has to say yes to. */
  asks: z.object({
    for: z.enum(COMPUTER_REASONS),
    /** The name of what would be pressed. */
    on: z.string(),
    /** What stands in the form. A password is never here. */
    fields: z.array(z.object({ name: z.string(), value: z.string() })),
    to: z.string().nullable(),
    says: z.array(z.string()),
  }).nullable(),
})
const Computer = z.object({
  step: Step,
  title: z.string(),
  sites: z.array(z.string()),
  /** `works`: the agent is at it. `asks`: it waits for a person. `taken`: a person works on it. `waits`: it waits for something else, such as a stop. */
  state: z.enum(['works', 'asks', 'taken', 'waits', 'over']),
  acts: z.int(),
  /** How often a box was begun for it: more than once, when its browser has ended in the middle. */
  times: z.int(),
  /** So long it was at work, without the time in which it waited for people, and so long it may be. */
  activeMs: z.int(),
  mostMs: z.int(),
  /** What its models have cost, in US dollars, and how much they may. */
  costUsd: z.string(),
  mostUsd: z.string().nullable(),
  startedAt: Time,
  endedAt: Time.nullable(),
  takenBy: ChangedBy.nullable(),
  /** Whoever asks may take it over. */
  mayTake: z.boolean(),
  approval: Id.nullable(),
  question: Id.nullable(),
  /** What the question is about: to sign in, or a code that only a person gets. */
  questionFor: z.enum(['sign_in', 'code']).nullable(),
  /** The page as it was last. Null: there is none yet, or nobody can open it any more. */
  seen: Seen.nullable(),
})

type Context = Pick<RouteContext<unknown>, 'runtime' | 'area' | 'caller'>
const nothing = (): HttpError => new HttpError('not_found', 'This does not exist here, or it is not for you.')

async function computersOf({ runtime, area, caller }: Context, run: string): Promise<ComputerNow[]> {
  const found = await runtime.computers.look(area, run, { person: caller.kind === 'person' ? caller.id : null, seesValues: (await wordsFor(runtime, area, run, caller)) === 'shown' })
  // whoever may watch none of them hears of the run only when they see it in the list
  const isTheirs = found !== null && (found.length > 0 || (await runtime.store.inArea(area, (tx) => isThere(tx, run, caller, area), 'runs.computers')))
  if (!isTheirs) throw nothing()
  return found
}

/** What a person does with their own hands. A place is one of the picture, from its upper left corner. */
const Hand = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('point'), x: z.number().min(0).max(10_000), y: z.number().min(0).max(10_000) }),
  /** It goes into the field that waits for a text. */
  z.strictObject({ do: z.literal('type'), text: z.string().min(1).max(5000) }),
  z.strictObject({ do: z.literal('key'), name: z.enum(COMPUTER_KEYS) }),
  /** So many dots down, or up with a number below 0. */
  z.strictObject({ do: z.literal('scroll'), down: z.int().min(-10_000).max(10_000) }),
])

export const runComputerRoutes = [
  route({
    id: 'runs.computers',
    method: 'GET',
    path: COMPUTERS,
    who: { kind: 'any_role' },
    feature: 'computers',
    summary: 'The computers on which the agents of a run work: what each one shows now, how long it has worked and what it has cost, and who works on it. For whoever sees the values of the run, and for whoever may take a computer over. Others who see the run get an empty list.',
    params: Run,
    answer: z.object({ computers: z.array(Computer) }),
    async handle(ctx) {
      const found = await computersOf(ctx, ctx.params.run)
      const names = await namesIn(ctx.runtime, ctx.area, found.flatMap(({ takenBy }) => takenBy ?? []))
      return { computers: found.map(({ approvalId, questionId, takenBy, ...one }) => ({ ...one, approval: approvalId, question: questionId, takenBy: takenBy === null ? null : { id: takenBy, name: names.get(takenBy) ?? null } })) }
    },
  }),
  route({
    id: 'runs.computer_picture',
    method: 'GET',
    path: `${COMPUTERS}/pictures/:digest`,
    who: { kind: 'any_role' },
    feature: 'computers',
    summary: 'A picture of what a computer of the run has shown, as the record of the run names it. What the rules of the area hide is black in it, and so is every field for a password. For whoever may watch the computers of the run.',
    params: Run.extend({ digest: z.string().regex(/^[0-9a-f]{64}$/) }),
    answer: { own: 'The picture as `image/webp`', type: 'image/webp' },
    async handle(ctx) {
      const { runtime, area, params: { run, digest } } = ctx
      const bytes = (await computersOf(ctx, run)).length === 0 ? null : await runtime.computers.picture(area, run, digest)
      if (bytes === null) throw nothing()
      // the same digest is the same picture, and it is for this person alone
      return new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'image/webp', 'cache-control': 'private, max-age=86400, immutable' } })
    },
  }),
  route({
    id: 'runs.take_computer',
    method: 'POST',
    path: `${COMPUTERS}/take`,
    who: { kind: 'any_role', people: true },
    feature: 'computers',
    summary: 'The caller works on the computer with their own hands, and its agent waits. For the people whom the step names in "ask". To take over twice is no error. Whoever does nothing for 30 minutes gives it back.',
    params: Run,
    body: z.strictObject({ step: Step }),
    errors: ['conflict'],
    answer: null,
    async handle(ctx) {
      const { runtime, area, params, body: { step }, caller } = ctx
      await computersOf(ctx, params.run)
      done(await runtime.computers.take({ areaId: area, runId: params.run, step, person: personOf(caller).id }))
    },
  }),
  route({
    id: 'runs.give_computer_back',
    method: 'POST',
    path: `${COMPUTERS}/give-back`,
    who: { kind: 'any_role', people: true },
    feature: 'computers',
    summary: 'The agent goes on from where the caller has left the computer. A question to sign in or to enter a code is answered with it. To give it back twice is no error.',
    params: Run,
    body: z.strictObject({ step: Step }),
    errors: ['conflict'],
    answer: null,
    async handle(ctx) {
      const { runtime, area, params, body: { step }, caller } = ctx
      await computersOf(ctx, params.run)
      done(await runtime.computers.giveBack({ areaId: area, runId: params.run, step, person: personOf(caller).id }))
    },
  }),
  route({
    id: 'runs.use_computer',
    method: 'POST',
    path: `${COMPUTERS}/hand`,
    who: { kind: 'any_role', people: true },
    feature: 'computers',
    summary: 'One act of the person who has taken the computer over: a press on a place of the picture, a text for the field that waits for one, a key or a turn of the wheel. Answers with what the page shows then. What is typed into a field for a password stands in no record. Whoever has started the run cannot send, buy, delete or accept anything there: that needs somebody else. With the header Idempotency-Key the same request twice is done once.',
    params: Run,
    body: z.strictObject({ step: Step, act: Hand }),
    errors: ['conflict'],
    answer: z.object({ seen: Seen.nullable() }),
    async handle(ctx) {
      const { runtime, area, params, body: { step, act }, caller, request } = ctx
      await computersOf(ctx, params.run)
      const answer = await runtime.computers.hand({ areaId: area, runId: params.run, step, person: personOf(caller).id, act, key: idempotencyKey(request) ?? crypto.randomUUID() }, request.signal)
      return answer.kind === 'refused' ? refuse(answer) : { seen: answer.seen }
    },
  }),
]
