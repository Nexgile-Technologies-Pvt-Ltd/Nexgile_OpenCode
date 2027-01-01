/**
 * "Try it" of a judge that is a program (EVA-5, docs/agents/judges.md#a-program-of-your-own): what it says to the last runs of a project, before anybody saves it.
 *
 * Studio runs no program. It is an order like the measurement of a judge (`measure.ts`): the Runtime gets the text and what the program sees of each run, and lets it run in the sealed box of an
 * area for tests, without a network. The runs are the last tests, as a Runtime sent them beside its report, or the last tries of the project's drafts, which Studio has step by step.
 */
import { judgeOf } from '@nexgile/agent-spec/judges'
import { JudgeSchema, rangeOfScale } from '@nexgile/agent-spec/schema'
import { StudioLinkJudged, StudioLinkJudgedRuns } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_JUDGE_PROGRAM_LIMITS as L, type StudioJudgeRuns, type StudioJudgeTry, type StudioJudgeTryMade, type StudioJudgeTryNew } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { openProject } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import { makeOrder, readOrder, stopOrder, type OrderKeeper } from '../runtimes/orders.ts'
import { usableRuntime } from '../runtimes/store.ts'
import { runTests } from '../tests/run.ts'
import { readTry } from '../tries/service.ts'
import { openStep, stepsAfter } from '../tries/store.ts'
import { seal, unseal, type JudgeEnv } from './answers.ts'
import { conflict, type Writer } from './library.ts'
import { filesOf, tooLarge } from './project.ts'
import type { RowsToJudge, TryToJudge } from './tasks.ts'
import * as db from './tries-store.ts'

export const TRY_ROWS_LABEL = 'studio-judge-try-rows'
export const TRY_RESULTS_LABEL = 'studio-judge-try-results'
export const JUDGED_RUNS_LABEL = 'studio-judged-runs'
/** A try can have no agent, and then the one before it takes its place. */
const TRIES_LOOKED_AT = 2 * L.runs
/** The steps of one try as JSON. A longer one is left out. */
const TRY_BYTES = 2 * 1024 * 1024
/** What a program gets of one run. */
const ROW_BYTES = 200 * 1024

/** What is kept of a try: which runs these are, and what the program got of each. */
interface Kept {
  from: StudioJudgeTry['from']
  runtime: string
  area: string
  scale: StudioJudgeTry['scale']
  leftOut: number
  rows: Array<Omit<StudioJudgeTry['rows'][number], 'said'>>
}
type Said = NonNullable<StudioJudgeTry['rows'][number]['said']>

const noTry = () => new ApiError('not_found', 'There is no such try of a judge.')

export async function runsToTry(tx: OrgTx, projectId: string): Promise<StudioJudgeRuns> {
  await openProject(tx, projectId)
  return { tests: await db.aboutRuns(tx, projectId), tries: (await db.lastTries(tx, projectId, L.runs)).length }
}

/** The last tries with their input, their steps and what came of them. */
async function triesToJudge(env: JudgeEnv, tx: OrgTx, projectId: string): Promise<{ tries: TryToJudge[]; tooLong: number }> {
  const tries: TryToJudge[] = []
  let tooLong = 0
  for (const { id, changes } of await db.lastTries(tx, projectId, TRIES_LOOKED_AT)) {
    const order = await readTry(env, tx, id)
    const answer = (await readOrder(env.decryptForOrg, tx, id))?.answer
    // the order of a try is gone after 30 days
    if (!order || !answer || !('result' in answer)) continue
    const rows = await stepsAfter(tx, id, 0, TRY_BYTES)
    if ((rows.at(-1)?.change ?? 0) < changes) {
      tooLong += 1
      continue
    }
    const steps = await Promise.all(rows.map(async ({ keyHash, place, step }) => ({ place, step: await openStep(env.decryptForOrg, tx, id, keyHash, step) })))
    tries.push({
      id, start: order.start, input: order.input, ...(order.chat && { message: order.chat.text }), output: (answer.result as { output?: TryToJudge['output'] }).output ?? null,
      steps: steps.sort((a, b) => a.place - b.place).map(({ step }) => step),
    })
  }
  return { tries, tooLong }
}

/** 400 with the field, unless this is a judge that is a program. */
function readFile({ name, file, code }: Pick<z.output<typeof StudioJudgeTryNew>, 'name' | 'file' | 'code'>) {
  const { data, error } = JudgeSchema.safeParse({ ...file, id: name })
  if (error) {
    const details = error.issues.slice(0, 20).map(({ path, message }) => ({ path: ['file', ...path].join('.'), message }))
    throw new ApiError('validation_failed', details[0]!.message, { details })
  }
  const judge = judgeOf(data)
  if (judge?.kind !== 'code' || judge.language !== code.language) throw new ApiError('validation_failed', 'This is no judge that is a program in this language.', { details: [{ path: 'file.code', message: 'names the program and its language' }] })
  return { file: data, judge, looks: { name, of: data.of ?? null, sees: judge.sees } }
}

export async function startTry(env: JudgeEnv, tx: OrgTx, by: Writer, projectId: string, input: z.output<typeof StudioJudgeTryNew>): Promise<StudioJudgeTryMade> {
  const project = await openProject(tx, projectId)
  const { file, judge, looks } = readFile(input)
  const files = await filesOf(tx, project)
  let [found, leftOut]: [RowsToJudge | null, number] = [null, 0]
  if (input.from === 'tests') {
    const kept = await db.runsOfTests(tx, projectId)
    if (!kept) throw conflict('no_runs', 'No Runtime has sent what the agents wrote in the last tests of this project. Run the tests once, then try the judge.')
    const { runs } = StudioLinkJudgedRuns.parse(await unseal(env, tx, JUDGED_RUNS_LABEL, kept.orderId, kept.content))
    leftOut = kept.leftOut
    found = await runTests({ task: 'judge_tests', files, looks, runs })
  } else {
    const { tries, tooLong } = await triesToJudge(env, tx, projectId)
    leftOut = tooLong
    found = await runTests({ task: 'judge_tries', files, looks, tries, most: L.runs })
  }
  if (!found) throw tooLarge()
  leftOut += found.tooLong
  const all = found.rows.map((row) => ({ ...row, text: 'data' in row.look ? JSON.stringify(row.look.data) : '' }))
  const rows = all.filter(({ text }) => Buffer.byteLength(text) <= ROW_BYTES).slice(0, 5 * L.runs)
  leftOut += all.length - rows.length
  if (rows.length === 0) throw conflict('no_runs', input.from === 'tests' ? 'In the last tests no agent has written anything that a judge could look at.' : 'In the last tries of this project no agent has written anything that a judge could look at.')
  const asked = rows.flatMap(({ look, text }, index) => ('data' in look ? [{ id: String(index), answer: text, data: look.data }] : []))
  if (asked.length === 0) throw conflict('nothing_there', `This judge looks at ${looks.of ?? 'the answer'}, and none of these runs has that.`, { of: looks.of })
  // whoever tries once more has changed the program, and nobody waits for what the one before says
  for (const open of await db.openTriesOf(tx, projectId, by.userId)) await stopOrder(env, tx, by, open)
  const { runtimeId, area, code } = input
  const { orderId } = await makeOrder(env, tx, by, { do: 'judge', runtimeId, projectId, version: project.version, area, judge: file, program: code.text, times: 1, answers: asked })
  const kept: Kept = {
    from: input.from, runtime: (await usableRuntime(tx, runtimeId))?.name ?? '-', area, scale: { ...rangeOfScale(judge.scale), goodFrom: judge.goodFrom }, leftOut,
    rows: rows.map(({ title, test, tryId, look, text }) => ({ title, test, tryId, missing: 'missing' in look ? look.missing : null, seen: beginningOf(text) })),
  }
  await db.insertTry(tx, { id: orderId, projectId, userId: by.userId, at: new Date(env.now()), rows: await seal(env, tx, TRY_ROWS_LABEL, orderId, kept) }, L.tries)
  await env.audit.record({
    orgId: tx.orgId, actor: by.audit, action: 'studio.judge.tried', target: { type: 'studio_project', id: projectId }, outcome: 'success', ...by.meta,
    details: { orderId, from: input.from, answers: asked.length, language: code.language, version: project.version },
  }, tx)
  return { id: orderId }
}

const beginningOf = (text: string): string => (text.length <= L.shown ? text : `${text.slice(0, L.shown).toWellFormed()}…`)

const WHY: Readonly<Record<string, string>> = {
  not_taken: 'No Runtime took it. Look whether its program runs and reaches Studio.',
  lost: 'The Runtime began it and never said how it ended.',
}

export async function viewOf(env: JudgeEnv, tx: OrgTx, projectId: string, id: string): Promise<StudioJudgeTry> {
  await openProject(tx, projectId)
  const row = await db.findTry(tx, projectId, id)
  if (!row) throw noTry()
  const { from, runtime, area, scale, leftOut, rows } = await unseal<Kept>(env, tx, TRY_ROWS_LABEL, id, new Uint8Array(row.rows))
  const results = row.results ? await unseal<Record<string, Said>>(env, tx, TRY_RESULTS_LABEL, id, new Uint8Array(row.results)) : {}
  const state = row.state ?? (row.order === 'waiting' ? 'waiting' : row.order === 'taken' ? 'running' : row.order === 'stopped' ? 'stopped' : 'failed')
  const isOver = state !== 'waiting' && state !== 'running'
  return {
    id, from, runtime, area, startedBy: person(row.createdBy, row.createdByName), startedAt: row.createdAt.toISOString(), state, endedAt: isOver ? ((row.endedAt ?? row.orderEndedAt)?.toISOString() ?? null) : null,
    message: state === 'failed' ? (row.message ?? WHY[row.orderFailed ?? ''] ?? null) : null, scale, leftOut, rows: rows.map((one, index) => ({ ...one, said: results[String(index)] ?? null })),
  }
}

export async function stopTry(env: JudgeEnv, tx: OrgTx, by: Writer, projectId: string, id: string): Promise<StudioJudgeTry> {
  await openProject(tx, projectId)
  if (!(await db.findTry(tx, projectId, id))) throw noTry()
  await stopOrder(env, tx, by, id)
  return viewOf(env, tx, projectId, id)
}

/** Keeps what a program said to these runs, and leaves every other order `judge` to `others`. */
export const tryKeeper = (env: JudgeEnv, others: OrderKeeper): OrderKeeper => async (tx, order, answer) => {
  if ((await db.projectOfTry(tx, order.id)) === null) return others(tx, order, answer)
  const at = new Date(env.now())
  const failed = async (message: string) => {
    await db.endTry(tx, order.id, { state: 'failed', at, message })
    return { failed: 'could_not_run' as const, message }
  }
  if ('failed' in answer) {
    await db.endTry(tx, order.id, { state: 'failed', at, message: answer.message })
    return answer
  }
  const judged = StudioLinkJudged.safeParse(answer.result)
  if (!judged.success) return failed('The Runtime ran the program and sent nothing that Studio can read.')
  const said = Object.fromEntries(judged.data.answers.flatMap(({ id, said: [first] }): Array<[string, Said]> =>
    first ? [[id, { mark: first.result, reason: first.reason, line: first.ran?.line ?? null, printed: first.ran?.printed ?? '', ms: first.ran?.ms ?? null, aroundMs: first.ran?.aroundMs ?? null }]] : []))
  await db.endTry(tx, order.id, { state: 'done', at, results: await seal(env, tx, TRY_RESULTS_LABEL, order.id, said) })
  // the marks and the reasons stand with the try
  return { result: { judged: Object.keys(said).length } }
}

const byId = new Intl.Collator('en', { numeric: true })

/** What the last tests gave takes the place of what the tests before them gave. Null when the Runtime sent nothing, or something that nobody can read: the report counts all the same. */
export async function keepJudgedRuns(env: Pick<JudgeEnv, 'encryptForOrg' | 'now'>, tx: OrgTx, { id, projectId, version }: { id: string; projectId: string; version: number }, sent: unknown): Promise<void> {
  const judged = StudioLinkJudgedRuns.safeParse(sent)
  if (!judged.success) return
  const { leftOut } = judged.data
  // tests run side by side and end in another order each time: here each one stands where somebody looks for it
  const runs = judged.data.runs.toSorted((a, b) => byId.compare(a.test, b.test))
  await db.keepRuns(tx, { projectId, orderId: id, version, runs: runs.length, leftOut, content: await seal(env, tx, JUDGED_RUNS_LABEL, id, { runs, leftOut }), at: new Date(env.now()) })
}
