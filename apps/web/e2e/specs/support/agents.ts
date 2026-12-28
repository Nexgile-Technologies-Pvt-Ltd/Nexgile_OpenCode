/**
 * What agents do in a project (SHL-4), for the browser tests: written as rows by the makers of platform-api's own tests
 * (`apps/platform-api/src/specs/agents-at-work/__tests__/world.ts`), because a cloud run and a recovery need a runner, and moved on as
 * the code that runs them moves them on. What a maker takes is said again here: its own types would bring all of platform-api into
 * the type check of the web app.
 */
import { platformScript } from '../../support/admin.ts'
import { literal, systemSql } from './chat-turns.ts'

export interface AgentsFor {
  orgId: string
  projectId: string
  /** The user id of who asked for the work. */
  person: string
}

/** Times are minutes ago. */
interface Times {
  at?: number
  endedAt?: number
}
type Step = 'plan' | 'build' | 'check' | 'tests' | 'try' | 'pull_request'
export type AgentWorkStep =
  | ['aCloudRun', of?: Times & { title?: string; item?: null; status?: string; heldBy?: 'active_runs' | 'daily_budget'; threadState?: string; prUrl?: string; errorCode?: string; story?: string; steps?: `${Step}:${string}`[]; recorded?: number }]
  | ['anAutomationRun', of?: Times & { name?: string; status?: string; errorCode?: string; test?: boolean; calls?: string[] }]
  | ['anAutomation', of?: { name?: string; enabled?: boolean; nextRunAt?: number }]
  | ['anAnswer', of?: Times & { status?: 'streaming' | 'done' | 'failed' | 'canceled'; steps?: { kind: string }[]; asks?: number; errorCode?: string }]
  | ['aRecoveryRun', of?: Times & { state?: string; pause?: string; error?: string; areas?: string[] }]
  | ['aJob', of?: Times & { status?: string; errorCode?: string; suggestions?: number }]

/** Makes what the steps say, in their order; answers the ids of the work, of an answer that of its message. */
export async function agentsDo(o: AgentsFor, steps: readonly AgentWorkStep[]): Promise<string[]> {
  const out = await platformScript(['-e', [
    "const world = await import('./src/specs/agents-at-work/__tests__/world.ts')",
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    `const o = { ...${JSON.stringify(o)}, now: Date.now() }`,
    'const ago = (minutes) => (minutes == null ? minutes : o.now - minutes * 60_000)',
    'let place = null',
    'const made = []',
    `for (const [maker, given = {}] of ${JSON.stringify(steps)}) {`,
    '  const of = { ...given, at: ago(given.at), endedAt: ago(given.endedAt) }',
    "  if (maker === 'aCloudRun') made.push(await world.aCloudRun(sql, o, (place ??= await world.aWorkspace(sql, o)), of))",
    "  else if (maker === 'anAutomationRun') made.push(await world.anAutomationRun(sql, o, await world.anAutomation(sql, o, { name: given.name }), of))",
    '  else made.push(await world[maker](sql, o, of))',
    '}',
    'await sql.end()',
    "console.log('\\n' + JSON.stringify(made.map((one) => one.messageId ?? one)))",
  ].join('\n')])
  return JSON.parse(out.trim().split('\n').at(-1)!) as string[]
}

/** The step of a cloud run ends, and the next one begins. */
export const nextStep = (runId: string, from: Step, to: Step) =>
  systemSql([
    `update work_item_run_steps set state = 'done', active_since = null where run_id = ${literal(runId)} and step = ${literal(from)}`,
    `insert into work_item_run_steps (org_id, run_id, round, step, state, active_since) select org_id, id, 1, ${literal(to)}, 'running', now() from work_item_runs where id = ${literal(runId)}
       on conflict (org_id, run_id, round, step) do update set state = 'running', active_since = now()`,
  ])

/** A cloud run ends, with a pull request, or with the code of what went wrong. */
export const endRun = (runId: string, end: { prUrl: string } | { errorCode: string }) =>
  systemSql([
    `update work_item_runs set status = ${'prUrl' in end ? "'finished', thread_state = 'finished'" : "'failed', thread_state = 'failed'"}, finished_at = now(), updated_at = now(),
       ${'prUrl' in end ? `pr_url = ${literal(end.prUrl)}` : `error_code = ${literal(end.errorCode)}`} where id = ${literal(runId)}`,
  ])

export { systemSql, literal }
