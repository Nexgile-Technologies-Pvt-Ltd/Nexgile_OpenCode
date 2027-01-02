/** The workbenches on which the agents of a run work (TOL-4): people watch them, take one over, give it back and open its folder. docs/agents/workbench.md is the page. */
import { PACKAGES_FROM, WORKBENCH_IMAGES } from '@nexgile/agent-spec/schema'
import { WORKBENCH_DOES, WORKBENCH_ENDS } from '@nexgile/agent-runtime/contracts'
import { CHECKS_NOW, listActsOnWorkbench, numbersOfPackages, REPOSITORY_STATES } from '@nexgile/agent-runtime/store'
import type { BenchTaker, BenchWatcher, WorkbenchNow, WorkbenchRefusal } from '@nexgile/agent-runtime/workbenches'
import { z } from 'zod'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { savedAs } from '../inbox/given-file.ts'
import { wordsFor } from '../runs/others-data.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'
import { isThere } from './runs.ts'
import { idempotencyKey } from './starts.ts'

const CODES: Record<WorkbenchRefusal, HttpErrorCode> = {
  no_run: 'not_found', no_workbench: 'not_found', no_folder: 'not_found', no_file: 'not_found', not_asked: 'forbidden', refused: 'forbidden', over: 'conflict', taken: 'conflict', not_taken: 'conflict', busy: 'conflict', nothing_runs: 'conflict',
  stopped: 'conflict', away: 'conflict',
}
type Refused = { kind: 'refused'; problem: { code: WorkbenchRefusal; message: string } }
const refuse = ({ problem: { code, message } }: Refused): never => {
  throw new HttpError(CODES[code], message, { reason: code })
}
function done(answer: { kind: 'done' } | Refused): void {
  if (answer.kind === 'refused') refuse(answer)
}

const WORKBENCHES = '/api/v1/areas/:area/runs/:run/workbenches'
const Run = z.object({ area: z.string(), run: Id })
/** The step that works on it, as `workbench.opened` in the events of the run names it. For an agent that has a workbench as a tool, the step of the agent. */
const Step = z.string().min(1).max(1000)

const Running = z.object({
  /** The commands of a workbench count from 1 on. Null: a person has begun it. */
  number: z.int().nullable(),
  command: z.string(),
  folder: z.string().nullable(),
  by: ChangedBy.nullable(),
  isInBackground: z.boolean(),
  since: Time,
  /** The end of what it has printed so far, and how many bytes there are in all. */
  output: z.string(),
  outputBytes: z.int(),
})
/** A Git repository that lies in its folder (docs/agents/repositories.md). */
const Repository = z.object({
  connection: z.string(),
  repository: z.string(),
  /** In the folder of the workbench. */
  folder: z.string(),
  /** `changed`: the agent has committed something that is not on the server. `pushed`: a branch is there, and `open`: with a pull request. `failed`: it could not be fetched or pushed. */
  state: z.enum(REPOSITORY_STATES),
  /** What the server says of the last push. `not_answered`: it did not say it in time. */
  checks: z.enum(CHECKS_NOW),
  branch: z.string().nullable(),
  /** The branch into which its pull request goes. */
  into: z.string().nullable(),
  pullRequest: z.string().nullable(),
  /** The page of the pull request on the server. */
  address: z.string().nullable(),
  /** So often the agent has repaired what a check has found, and so often it may. */
  tries: z.int(),
  mostTries: z.int(),
  /** Since then it waits for the checks. No box is held meanwhile. */
  waitsSince: Time.nullable(),
  why: z.string().nullable(),
  /** The newest commit in its folder, when it is not on the server. A person can have made it while the last one waited for a yes. */
  unsent: z.string().nullable(),
})
const Workbench = z.object({
  step: Step,
  title: z.string(),
  image: z.enum(WORKBENCH_IMAGES),
  /** `works`: the agent is at it. `asks`: it waits for a person. `taken`: a person works on it. `waits`: it waits for something else, such as a stop. */
  state: z.enum(['works', 'asks', 'taken', 'waits', 'over']),
  /** What its commands may reach by https. */
  sites: z.array(z.string()),
  /** What may be installed, by its name. */
  packages: z.array(z.object({ from: z.enum(PACKAGES_FROM), names: z.array(z.string()) })),
  /** What people have allowed beside it, for this run. */
  allowed: z.array(z.object({ from: z.enum(PACKAGES_FROM), name: z.string() })),
  /** So many addresses and packages were refused. */
  refused: z.int(),
  /** How often a box was begun for it, and how much was done on it. */
  times: z.int(),
  acts: z.int(),
  commands: z.int(),
  mostCommands: z.int(),
  /** So long it was at work, without the time in which it waited for people, and so long it may be. */
  activeMs: z.int(),
  mostMs: z.int(),
  /** What its models have cost, in US dollars, and how much they may. */
  costUsd: z.string(),
  mostUsd: z.string().nullable(),
  processors: z.int(),
  /** The memory of everything on it together. Null: no box is there now. */
  memory: z.int().nullable(),
  memoryMb: z.int(),
  /** Of its folder, as it was kept last. */
  bytes: z.int(),
  entries: z.int(),
  diskMb: z.int(),
  startedAt: Time,
  endedAt: Time.nullable(),
  /** The folder is deleted then. Null: the step is not over, or nothing was in it. */
  keepUntil: Time.nullable(),
  keepMs: z.int(),
  isFolderGone: z.boolean(),
  takenBy: ChangedBy.nullable(),
  /** Whoever asks may take it over. */
  mayTake: z.boolean(),
  /** Whoever asks may answer the question for which it waits. */
  mayDecide: z.boolean(),
  approval: Id.nullable(),
  /** For what it waits: `package`, one that the package does not name, or `action`, something that the agent wants to do, such as a pull request. */
  asksFor: z.enum(['package', 'action']).nullable(),
  running: z.array(Running),
  /** The folder in which the next command begins. */
  place: z.string(),
  /** Empty: the package names none. */
  repositories: z.array(Repository),
  /** What was handed out. They are files of the case. */
  files: z.array(z.object({ id: Id, name: z.string(), size: z.int() })),
})
/** One thing that was done on it, out of the record of the run. */
const Act = z.object({
  /** Of its event in the record of the run. */
  number: z.int(),
  /** The acts of a workbench count from 1 on. */
  act: z.int(),
  at: Time,
  /** Null: the agent. */
  by: ChangedBy.nullable(),
  does: z.enum(WORKBENCH_DOES),
  /** The command, a path, what is looked for, or a package. */
  on: z.string().nullable(),
  folder: z.string().nullable(),
  end: z.enum(WORKBENCH_ENDS),
  code: z.int().nullable(),
  says: z.string().nullable(),
  /** The end of what it printed or found. The event has all of it. */
  output: z.string().nullable(),
  outputBytes: z.int(),
  reached: z.array(z.string()),
  refused: z.array(z.object({ what: z.string(), why: z.string() })),
  /** `because`: it stands on the list, another one needs it, or there is no list. */
  packages: z.array(z.object({ from: z.enum(PACKAGES_FROM), name: z.string(), version: z.string(), because: z.enum(['listed', 'needed', 'open']) })),
  files: z.array(Id),
  approval: Id.nullable(),
  ms: z.int(),
  /** Its words have so many bytes that they stand in its event alone. */
  isLeftOut: z.boolean(),
})

type Context = Pick<RouteContext<unknown>, 'runtime' | 'area' | 'caller'>
const nothing = (): HttpError => new HttpError('not_found', 'This does not exist here, or it is not for you.')

const watcherOf = async ({ runtime, area, caller }: Context, run: string): Promise<BenchWatcher> =>
  ({ person: caller.kind === 'person' ? caller.id : null, seesValues: (await wordsFor(runtime, area, run, caller)) === 'shown' })
const takerOf = async (ctx: Context, run: string): Promise<BenchTaker> => ({ ...(await watcherOf(ctx, run)), person: personOf(ctx.caller).id })

/** Whoever may watch none of them hears of the run only when they see it in the list. */
async function benchesOf(ctx: Context, run: string, signal: AbortSignal): Promise<WorkbenchNow[]> {
  const { runtime, area, caller } = ctx
  const found = await runtime.workbenches.look(area, run, await watcherOf(ctx, run), signal)
  const isTheirs = found !== null && (found.length > 0 || (await runtime.store.inArea(area, (tx) => isThere(tx, run, caller, area), 'runs.workbenches')))
  if (!isTheirs) throw nothing()
  return found
}

/** What a page shows of one output. */
const MOST_SHOWN = 6_000
/** Of a command, and of the text that was written into a file. */
const MOST_ON = 4_000
const PAGE = 100
const MOST_ENTRIES = 5_000
/** How much a page of commands may take from the memory of the Runtime. */
const SIZE = { ofOne: 2_000_000, ofAll: 8_000_000 }
const endOf = (text: string): string => (text.length <= MOST_SHOWN ? text : text.slice(-MOST_SHOWN).toWellFormed())

export const runWorkbenchRoutes = [
  route({
    id: 'runs.workbenches',
    method: 'GET',
    path: WORKBENCHES,
    who: { kind: 'any_role' },
    feature: 'workbench',
    summary: 'The workbenches on which the agents of a run work: what is at work on each one now, how long it has worked and what it has cost, what it may reach, and who works on it. For whoever sees the values of the run, and for whoever may take a workbench over.',
    params: Run,
    answer: z.object({ workbenches: z.array(Workbench) }),
    async handle(ctx) {
      const { runtime, area, params: { run }, request } = ctx
      const found = await benchesOf(ctx, run, request.signal)
      const names = await namesIn(runtime, area, found.flatMap(({ takenBy, running }) => [takenBy, ...running.map(({ by }) => by)].flatMap((one) => one ?? [])))
      const named = (id: string | null) => (id === null ? null : { id, name: names.get(id) ?? null })
      return {
        workbenches: found.map(({ approvalId, takenBy, running, image, ...one }) => ({
          ...one, image: image as (typeof WORKBENCH_IMAGES)[number], approval: approvalId, takenBy: named(takenBy), running: running.map(({ by, ...command }) => ({ ...command, by: named(by) })),
        })),
      }
    },
  }),
  route({
    id: 'runs.workbench_acts',
    method: 'GET',
    path: `${WORKBENCHES}/acts`,
    who: { kind: 'any_role' },
    feature: 'workbench',
    summary: 'What was done on a workbench of the run, the newest first: each command with the end of its output, what it reached and loaded and what was refused, and each file that was read or written. For whoever may watch the workbench.',
    params: Run,
    query: z.object({ step: Step, before: z.coerce.number().int().min(1).describe('Only what stands before this event of the run: the number of the last act of the page before.').optional(), limit: z.coerce.number().int().min(1).max(PAGE).default(PAGE) }),
    answer: z.object({ acts: z.array(Act), hasMore: z.boolean() }),
    async handle(ctx) {
      const { runtime, area, params: { run }, query: { step, before, limit } } = ctx
      const { store, record } = runtime
      if (!(await runtime.workbenches.mayWatch(area, run, step, await watcherOf(ctx, run)))) throw nothing()
      const { acts, packages } = await store.inArea(area, async (tx) => {
        const acts = await listActsOnWorkbench(tx, { runId: run, step }, { before: before ?? null, limit: limit + 1 })
        return { acts, packages: await numbersOfPackages(tx, { runId: run, step }, acts.slice(0, limit).map(({ act }) => act)) }
      }, 'runs.workbench_acts')
      const events = await record.withNumbers({ areaId: area, runId: run, numbers: [...acts.slice(0, limit).map(({ number }) => number), ...packages], size: SIZE })
      const loaded = new Map<number, Array<z.infer<typeof Act>['packages'][number]>>()
      for (const { event } of events) {
        if (event.type !== 'workbench.loaded') continue
        const those = event.packages.map(({ from, name, version, because }) => ({ from, name, version, because }))
        loaded.set(event.number, [...(loaded.get(event.number) ?? []), ...those])
      }
      const names = await namesIn(runtime, area, events.flatMap(({ actor }) => (actor.kind === 'person' ? [actor.id] : [])))
      return {
        acts: events.toReversed().flatMap(({ number, at, actor, event, leftOutBytes }) => {
          if (event.type !== 'workbench.did') return []
          const { act: does, number: act, on, folder, end, code, says, output, outputBytes, reached, refused, files, approvalId: approval, ms } = event
          const by = actor.kind === 'person' ? { id: actor.id, name: names.get(actor.id) ?? null } : null
          return [{
            number, act, at: new Date(at), by, does, on: on?.slice(0, MOST_ON).toWellFormed() ?? null, folder: folder ?? null, end, code, says: says ?? null, output: output == null ? null : endOf(output), outputBytes, reached, refused, packages: loaded.get(act) ?? [],
            files, approval, ms, isLeftOut: leftOutBytes !== undefined,
          }]
        }),
        hasMore: acts.length > limit,
      }
    },
  }),
  route({
    id: 'runs.workbench_folder',
    method: 'GET',
    path: `${WORKBENCHES}/folder`,
    who: { kind: 'any_role' },
    feature: 'workbench',
    summary: 'What lies in the folder of a workbench, as it was after the last command. Until the time is over that the package names, also after the step. For whoever may watch the workbench.',
    params: Run,
    query: z.object({ step: Step }),
    answer: z.object({
      /** In the order of their paths: `report/table.csv`. */
      entries: z.array(z.object({ path: z.string(), kind: z.enum(['file', 'folder', 'link']), size: z.int().nullable(), changedAt: Time.nullable(), to: z.string().nullable() })),
      /** There are more, and the first ones stand here. */
      isCut: z.boolean(),
    }),
    async handle(ctx) {
      const { runtime, area, params: { run }, query: { step } } = ctx
      const answer = await runtime.workbenches.folder({ areaId: area, runId: run, step }, await watcherOf(ctx, run))
      if (answer.kind === 'refused') return refuse(answer)
      return { entries: answer.entries.slice(0, MOST_ENTRIES), isCut: answer.entries.length > MOST_ENTRIES }
    },
  }),
  route({
    id: 'runs.workbench_file',
    method: 'GET',
    path: `${WORKBENCHES}/folder/file`,
    who: { kind: 'any_role' },
    feature: 'workbench',
    summary: 'One file of that folder. What the rules of the area hide stands in it as a sign, and a file that they let nobody have is refused.',
    params: Run,
    query: z.object({ step: Step, path: z.string().min(1).max(4096) }),
    answer: { own: 'The bytes of the file as `application/octet-stream`, to be saved under its name', type: 'application/octet-stream' },
    async handle(ctx) {
      const { runtime, area, params: { run }, query: { step, path }, request } = ctx
      const answer = await runtime.workbenches.file({ areaId: area, runId: run, step, path }, await watcherOf(ctx, run), request.signal)
      if (answer.kind === 'refused') return refuse(answer)
      return new Response(answer.bytes as Uint8Array<ArrayBuffer>, { headers: { ...savedAs(answer.name), 'content-length': String(answer.bytes.length), 'cache-control': 'no-store' } })
    },
  }),
  route({
    id: 'runs.take_workbench',
    method: 'POST',
    path: `${WORKBENCHES}/take`,
    who: { kind: 'any_role', people: true },
    feature: 'workbench',
    summary: 'The caller works on the workbench with their own hands, and its agent waits after the command that is at work now. For the people whom the package names in "ask", and for operators. To take over twice is no error. Whoever does nothing for 30 minutes gives it back.',
    params: Run,
    body: z.strictObject({ step: Step }),
    errors: ['conflict'],
    answer: null,
    async handle(ctx) {
      const { runtime, area, params, body: { step }, caller, request } = ctx
      await benchesOf(ctx, params.run, request.signal)
      done(await runtime.workbenches.take({ areaId: area, runId: params.run, step, ...(await takerOf(ctx, params.run)) }))
    },
  }),
  route({
    id: 'runs.give_workbench_back',
    method: 'POST',
    path: `${WORKBENCHES}/give-back`,
    who: { kind: 'any_role', people: true },
    feature: 'workbench',
    summary: 'The agent goes on in the folder as the caller has left it. A command of the caller that is still at work is ended. To give it back twice is no error.',
    params: Run,
    body: z.strictObject({ step: Step }),
    errors: ['conflict'],
    answer: null,
    async handle(ctx) {
      const { runtime, area, params, body: { step }, caller, request } = ctx
      await benchesOf(ctx, params.run, request.signal)
      done(await runtime.workbenches.giveBack({ areaId: area, runId: params.run, step, ...(await takerOf(ctx, params.run)) }))
    },
  }),
  route({
    id: 'runs.use_workbench',
    method: 'POST',
    path: `${WORKBENCHES}/hand`,
    who: { kind: 'any_role', people: true },
    feature: 'workbench',
    summary: 'A command of the person who has taken the workbench over, or the end of the one that is at work. It has the same limits and the same way out as those of the agent. The answer comes after a second at most, and `runs.workbenches` shows how the command goes on.',
    params: Run,
    body: z.strictObject({ step: Step, act: z.discriminatedUnion('do', [z.strictObject({ do: z.literal('run'), command: z.string().min(1).max(20_000) }), z.strictObject({ do: z.literal('stop') })]) }),
    errors: ['conflict'],
    answer: null,
    async handle(ctx) {
      const { runtime, area, params, body: { step, act }, caller, request } = ctx
      await benchesOf(ctx, params.run, request.signal)
      done(await runtime.workbenches.hand({ areaId: area, runId: params.run, step, ...(await takerOf(ctx, params.run)), act, key: idempotencyKey(request) ?? crypto.randomUUID() }, request.signal))
    },
  }),
]
