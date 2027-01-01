/**
 * AUT-4, "Try with the last ten": what a check, which need not be saved, says of the latest messages of its task. It starts nothing and changes nothing, but an answer
 * of a model costs what it costs. Where nothing came in yet, the made-up events of the triggers of the task stand in.
 */
import type { OrgTx } from '@nexgile/db'
import { TASK_CHECK_LIMITS, TaskTrigger, TRIGGER_CATALOGUE, type TaskCheckSettings, type TaskCheckTried } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../../modules/runners/errors.ts'
import { runnerWorkspaceId } from '../../specs/agent-jobs/runner-workspace.ts'
import type { TaskStartsEnv } from '../task-starts/env.ts'
import type { Content } from '../task-starts/message.ts'
import { TASK_STARTS_SERVICE } from '../task-starts/started.ts'
import { iso, type TaskKey } from '../task-starts/store.ts'
import { contentOf, titleFor } from '../task-triggers/event.ts'
import { isTriggerType, triggersOfTask } from '../task-triggers/store.ts'
import { exampleOf } from '../task-triggers/try.ts'
import { failed, isLater, type Verdict } from './ask.ts'
import { AT_ONCE } from './job.ts'
import { readAnswer, SCRIPT_BYTES_PER_CALL, scriptRun, SCRIPTS_PER_CALL, type ScriptRun } from './script.ts'
import { spend } from './store.ts'

const SCRIPTS_MS = 60_000
/** A script may take ten seconds and a model a minute, so ten of them could take longer than anybody waits: after this no more scripts are started, */
const START_SCRIPTS_MS = 20_000
/** and after this the models that did not answer count as away. Together shorter than `answerSeconds` of the route. */
const MODELS_MS = 60_000

interface Tried {
  id: string
  number: number | null
  title: string | null
  at: Date | null
  event: string | null
  content: Content
}

/** What it is tried with, the newest first. `userId`: the values of their own filters stand in the examples, those of others do not. */
export async function whatToTry(tx: OrgTx, key: TaskKey, userId: string): Promise<{ from: TaskCheckTried['from']; of: Tried[] }> {
  const rows = await tx.named('cowork.task_check_last')<{ id: string; number: number; title: string | null; at: Date; event: string | null; content: string }>`
    select id, number, title, received_at as at, event, content from cowork_task_messages
    where org_id = ${tx.orgId} and workspace_id = ${key.workspaceId} and task_id = ${key.taskId} and number is not null and again_of is null and content is not null
    order by received_at desc, id desc limit ${TASK_CHECK_LIMITS.tried}`
  if (rows.length > 0) return { from: 'messages', of: rows.map((r) => ({ ...r, content: JSON.parse(r.content) as Content })) }
  const triggers = (await triggersOfTask(tx, key)).filter((t) => isTriggerType(t.event))
  return {
    from: 'examples',
    of: triggers.slice(0, TASK_CHECK_LIMITS.tried).flatMap((row) => {
      if (!isTriggerType(row.event)) return []
      const read = TaskTrigger.safeParse(row.trigger)
      const fields = read.success && row.madeBy === userId ? exampleOf(read.data) : { ...TRIGGER_CATALOGUE[row.event].example }
      return [{ id: row.id, number: null, title: titleFor(String(fields.title ?? TRIGGER_CATALOGUE[row.event].words)), at: null, event: row.event, content: contentOf({ type: row.event, fields }) }]
    }),
  }
}

/** With no transaction open: models and workspaces take their time. */
export async function tryCheck(env: TaskStartsEnv, orgId: string, key: TaskKey, userId: string, check: TaskCheckSettings, { from, of }: { from: TaskCheckTried['from']; of: readonly Tried[] }, signal: AbortSignal): Promise<TaskCheckTried> {
  const said = check.kind === 'sentence' ? { left: [], ...(await askSentence(env, orgId, key, userId, check, of, AbortSignal.any([signal, AbortSignal.timeout(MODELS_MS)]))) } : { model: null, ...(await askScript(env, orgId, key, userId, check, of, signal)) }
  const left = new Set<string>(said.left)
  const usd = of.reduce((sum, m) => sum + (said.verdicts.get(m.id)?.usd ?? 0), 0)
  return {
    from,
    results: of.filter((m) => !left.has(m.id)).map((m) => {
      const { answer, reason, problem, result } = said.verdicts.get(m.id) ?? failed('not_started')
      return { number: m.number, title: m.title, at: m.at && iso(m.at), answer, reason, problem, result: Object.entries(result ?? {}).map(([name, value]) => ({ name, value })) }
    }),
    left: left.size,
    usdEach: usd > 0 ? usd / of.length : null,
    model: said.model,
  }
}

async function askSentence(env: TaskStartsEnv, orgId: string, key: TaskKey, userId: string, check: Extract<TaskCheckSettings, { kind: 'sentence' }>, of: readonly Tried[], signal: AbortSignal): Promise<{ model: string | null; verdicts: Map<string, Verdict> }> {
  const verdicts = new Map<string, Verdict>()
  const checker = await env.checkers.of(orgId, check, userId)
  if (!checker) throw new ApiError('conflict', 'No model can be asked here, so a sentence cannot be answered. Ask an admin to add one, or use a script.', { details: { reason: 'no_model' } })
  let usd = 0
  let isSpent = false
  try {
    for (let at = 0; at < of.length && !isSpent; at += AT_ONCE) {
      await Promise.all(of.slice(at, at + AT_ONCE).map(async (m) => {
        const one = await checker.ask(m.title, m.content, signal)
        usd += one.usd
        if (!isLater(one)) verdicts.set(m.id, one)
        else if (one.wait === 'budget') isSpent = true
        else verdicts.set(m.id, failed('model_away', one.usd))
      }))
    }
  } finally {
    // it counts for the month of the check that is there, as every answer does
    await env.db.withOrg(orgId, (tx) => spend(tx, key, usd, 0, new Date(env.now())), { name: 'cowork.task_check_tried', userId })
  }
  if (isSpent) throw new ApiError('conflict', 'Your budget for models is used up, so nothing can be asked now.', { details: { reason: 'budget' } })
  return { model: checker.model, verdicts }
}

async function askScript(env: TaskStartsEnv, orgId: string, { workspaceId, taskId }: TaskKey, userId: string, check: Extract<TaskCheckSettings, { kind: 'script' }>, of: readonly Tried[], signal: AbortSignal): Promise<{ verdicts: Map<string, Verdict>; left: string[] }> {
  const verdicts = new Map<string, Verdict>()
  const target = { orgId, workspaceId }
  const opts = { service: TASK_STARTS_SERVICE, actingFor: { userId }, timeoutMs: SCRIPTS_MS, signal }
  const runs = of.map((m, i) => scriptRun({ id: m.id, taskId, number: m.number ?? i + 1, receivedAt: m.at ?? new Date(env.now()), title: m.title, event: m.event }, m.content, { path: check.script, network: check.network }))
  try {
    const ws = await runnerWorkspaceId(env.runnerCalls, target, opts)
    const since = env.now()
    while (runs.length > 0 && env.now() - since < START_SCRIPTS_MS) {
      const call: ScriptRun[] = [runs.shift()!]
      let bytes = Buffer.byteLength(call[0]!.event)
      while (runs.length > 0 && call.length < SCRIPTS_PER_CALL && (bytes += Buffer.byteLength(runs[0]!.event)) <= SCRIPT_BYTES_PER_CALL) call.push(runs.shift()!)
      for (const [id, one] of readAnswer(await env.runnerCalls.callRunner(target, 'automations:checkStarts', [ws.id, call], opts))) verdicts.set(id, one)
    }
  } catch (err) {
    if (err instanceof WorkspaceUnavailableError || (err instanceof RunnerCallError && err.reason === 'workspace_unavailable')) {
      throw new ApiError('conflict', 'A script needs its workspace awake, and this one cannot run right now.', { details: { reason: 'workspace_not_running' } })
    }
    if (!(err instanceof RunnerCallError)) throw err
    env.logger.warn('A workspace did not try a script', { event: 'task_checks.not_tried', org_id: orgId, workspace_id: workspaceId, reason: err.reason, detail: err.detail })
    if (err.reason === 'refused') throw new ApiError('conflict', 'This workspace runs an older version, which knows no scripts for a check. Stop it and start it again.', { details: { reason: 'workspace_outdated' } })
    throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: `runner_${err.reason}` } })
  }
  return { verdicts, left: runs.map((run) => run.id) }
}
