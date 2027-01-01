/**
 * What becomes of the two orders about the model of an agent (BLD-2). Both are of a kind that other parts of Studio order too, so theirs is asked first whether an order is one of ours.
 * The report of such a try is about a package with another model and fewer tests, so it is read here and never kept as a report that a release can go by.
 */
import { levelOfResult } from '@nexgile/agent-spec/pick-model'
import { StudioLinkJudged, type StudioLinkAnswer, StudioLinkTested } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { readFiles } from '../projects/store.ts'
import type { OrderKeeper, OrderKeepers } from '../runtimes/orders.ts'
import { runTests } from '../tests/run.ts'
import type { Texts } from '../tests/tasks.ts'
import * as db from './store.ts'

type Ours = NonNullable<Awaited<ReturnType<typeof db.tryOfOrder>>>
type Outcome = Omit<db.EndedTry, 'at' | 'state'> & { answer?: StudioLinkAnswer }

const failed = (message: string): Outcome => ({ message, answer: { failed: 'could_not_run', message } })

/** The package as the Runtime gets it for a try: the agent with the model of this role, and only the tests in which it works. Null: nobody can read it any more. */
export async function packageOfTry(files: ReadonlyArray<{ path: string; content: string }>, { agent, role }: Pick<Ours, 'agent' | 'role'>): Promise<Array<{ path: string; content: string }> | null> {
  const tried = await runTests({ task: 'model_try', files: files.map(({ path, content }): Texts[number] => [path, content]), agent, role })
  return tried?.files?.map(([path, content]) => ({ path, content })) ?? null
}

async function ofTests(tx: OrgTx, { projectId, version, agent, role }: Ours, answer: Extract<StudioLinkAnswer, { result: unknown }>): Promise<Outcome> {
  const tested = StudioLinkTested.safeParse(answer.result)
  if (!tested.success) return failed('The Runtime ran the tests and sent no report.')
  const files = (await readFiles(tx, projectId, version)).map(({ path, content }): Texts[number] => [path, content])
  const read = await runTests({ task: 'model_report', files, agent, role, report: new TextEncoder().encode(tested.data.report) })
  if (!read) return failed('The tests ran, and reading their report took too long.')
  if (!read.result) return failed(read.problem ?? 'The tests ran, and this agent worked in none of them.')
  const { model, ...result } = read.result
  return { model, result, answer: { result: { tested: result.tests } } }
}

function ofLevel(answer: Extract<StudioLinkAnswer, { result: unknown }>): Outcome {
  const judged = StudioLinkJudged.safeParse(answer.result)
  const said = judged.success ? judged.data.answers[0]?.said[0] : undefined
  if (!judged.success || !said) return failed('The Runtime asked the model and sent no answer that Studio can read.')
  const level = levelOfResult(said.result)
  // its words are not kept: they can hold what stands in the draft
  if (level === null) return failed('The model gave no answer that names one of the three levels.')
  return { level, ...(judged.data.model !== null && { model: judged.data.model }), answer: { result: { level, reason: said.reason } } }
}

export function keepersWithTries({ now }: { now(): number }, { tests, judge }: { tests: OrderKeeper; judge: OrderKeeper }): Required<Pick<OrderKeepers, 'tests' | 'judge'>> {
  const first = (others: OrderKeeper): OrderKeeper => async (tx, order, answer) => {
    const ours = await db.tryOfOrder(tx, order.id)
    if (!ours) return others(tx, order, answer)
    const { answer: kept = answer, ...outcome } = 'failed' in answer ? { message: answer.message } : ours.kind === 'level' ? ofLevel(answer) : await ofTests(tx, ours, answer)
    await db.endTry(tx, order.id, { state: 'failed' in kept ? 'failed' : 'done', at: new Date(now()), ...outcome })
    return kept
  }
  return { tests: first(tests), judge: first(judge) }
}
