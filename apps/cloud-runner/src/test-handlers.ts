/**
 * Handlers for tests and manual checks (`NEXGILE_RUNNER_TEST_HANDLERS=1`, refused on staging and
 * production): they show what the runner knows about the caller.
 * - `test:echo` (PLT-15's `test` service channel): its arguments and the caller's principal;
 * - `test:whoami`: the caller's principal;
 * - `test:pushBoth`: pushes `test:tick` (the `test` service's push) and `test:other` to every client;
 * - `test:childEnvNames`: the variable names (never the values) a command the runner starts
 *   inherits, as an agent Bash command would.
 * - `test:timeContext` (RUN-08): the runner's sense of time under its `TZ`: the system prompt's date line, the zone
 *   `schedule_task` stores, the coordinator's plain time of 03:30 UTC, and a daily 09:00 task made with the real
 *   `schedule_task` in a new project, with its next run after 2026-11-30 00:00 UTC.
 *
 * RUN-12's hooks (also on with `NEXGILE_RUNNER_TEST_HOOKS=1`, the issue's name for the same switch):
 * - `test:crash`: throws outside any request (`uncaughtException`: one `fatal` line, exit 70);
 * - `test:reject`: an unhandled rejection (one `error` line, the runner keeps serving);
 * - `test:logError(message, registerValue?)`: registers `registerValue` with the redaction, then logs an `error` line
 *   whose message is `message` (the redaction check);
 * - `test:logFlood(info, error)`: writes `info` info lines and `error` error lines at once (the volume limits);
 * - `test:metrics`: the operator metrics as the next export would send them (name, labels, value or count), or null
 *   without `NEXGILE_RUNNER_OTLP_ENDPOINT` (a test reads them while the collector is down).
 */
import type { RpcServer } from '@nexgile/server-core/transport'
import type { CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'
import { registerSecretValue, runnerLogger } from './log.ts'
import { metricsRegistry } from './telemetry/metrics.ts'

export const TEST_CHANNELS = ['test:echo', 'test:whoami', 'test:pushBoth', 'test:childEnvNames', 'test:timeContext', 'test:crash', 'test:reject', 'test:logError', 'test:logFlood', 'test:metrics'] as const

const MAX_FLOOD_LINES = 100_000

export function registerTestHandlers(server: RpcServer): void {
  server.handle('test:echo', (ctx, ...args: unknown[]) => ({ args, principal: ctx.principal ?? null }))
  server.handle('test:whoami', ctx => ctx.principal ?? null)
  server.handle('test:pushBoth', () => {
    server.push('test:tick', { to: 'all' }, { n: 1 })
    server.push('test:other', { to: 'all' }, { n: 2 })
    return true
  })
  server.handle('test:childEnvNames', () => {
    const out = Bun.spawnSync(['env'], { env: process.env as Record<string, string> })
    return out.stdout.toString().split('\n').map(line => line.split('=')[0]!).filter(Boolean).sort()
  })
  server.handle('test:timeContext', async () => {
    const [{ readFileSync }, { getDateTimeContext }, { plainDateTime }, { nextCronRun, resolveAutomationsConfigPath }, { getWorkspaces }, { createProject }, background] = await Promise.all([
      import('node:fs'),
      import('@nexgile/shared/prompts'),
      import('@nexgile/shared/threads/scheduled-tasks'),
      import('@nexgile/shared/automations'),
      import('@nexgile/shared/config'),
      import('@nexgile/shared/projects'),
      import('@nexgile/server-core/handlers/rpc/threads-background'),
    ])
    const root = getWorkspaces()[0]!.rootPath
    const project = createProject(root, { name: `Time zone ${Date.now()}` })
    await background.runScheduleTool(root, project.id, { action: 'create', name: 'Morning check', instructions: 'Check the build.', schedule: 'daily', time: '09:00' })
    const file = JSON.parse(readFileSync(resolveAutomationsConfigPath(root), 'utf-8')) as { automations: { SchedulerTick: Array<{ projectId?: string; cron: string; timezone?: string }> } }
    const task = file.automations.SchedulerTick.find(m => m.projectId === project.id)!
    const from = new Date('2026-11-30T00:00:00Z')
    return {
      promptLine: getDateTimeContext(),
      scheduleZone: background.localTimeZone() ?? null,
      plainAt0330Utc: plainDateTime(Date.parse('2026-11-30T03:30:00Z')),
      task: { cron: task.cron, timezone: task.timezone ?? null },
      nextRun: nextCronRun(task.cron, task.timezone, from)?.toISOString() ?? null,
    }
  })
  server.handle('test:crash', () => {
    // Outside the request, so nothing catches it but the process
    setTimeout(() => { throw new Error('test:crash: an error no handler caught') }, 10)
    return true
  })
  server.handle('test:reject', () => {
    void Promise.reject(new Error('test:reject: a promise nobody awaited'))
    return true
  })
  server.handle('test:logError', (_ctx, message: unknown, registerValue?: unknown) => {
    if (typeof registerValue === 'string') registerSecretValue(registerValue)
    runnerLogger().log({ level: 'error', msg: String(message), component: 'test', event: 'test.log_error', err: new Error(String(message)) })
    return true
  })
  server.handle('test:logFlood', (_ctx, info: unknown, error: unknown) => {
    const infos = Math.min(MAX_FLOOD_LINES, Math.max(0, Number(info) || 0))
    const errors = Math.min(MAX_FLOOD_LINES, Math.max(0, Number(error) || 0))
    const logger = runnerLogger()
    const every = errors > 0 ? Math.max(1, Math.floor(infos / errors)) : 0
    let errorsLeft = errors
    for (let i = 0; i < infos; i++) {
      logger.info(`flood info ${i}`, undefined, 'test')
      if (every && errorsLeft > 0 && i % every === every - 1) {
        logger.error(`flood error ${errors - errorsLeft}`, undefined, 'test')
        errorsLeft--
      }
    }
    for (; errorsLeft > 0; errorsLeft--) logger.error(`flood error ${errors - errorsLeft}`, undefined, 'test')
    return { infos, errors }
  })
  server.handle('test:metrics', () => {
    const registry = metricsRegistry()
    if (!registry) return null
    return registry.collect().map(metric => ({
      name: metric.name,
      points: metric.points.map(point => ({ labels: point.attributes, value: 'count' in point ? point.count : point.value })),
    }))
  })
}

/**
 * The cloud table's entries for the test handlers (RUN-10), merged into the runner's table only when
 * they are registered. `test:echo` is the `test` platform service's channel (PLT-15), so a person may
 * not call it; the others are for any signed-in caller.
 */
export const TEST_CHANNEL_ENTRIES: Readonly<Record<string, CloudChannelEntry>> = {
  'test:echo': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'The test service\'s channel: its arguments and the caller\'s principal.' },
  'test:whoami': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The caller\'s principal.' },
  'test:pushBoth': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Pushes test:tick and test:other to every client.' },
  'test:childEnvNames': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Variable names a command the runner starts inherits.' },
  'test:timeContext': { host: 'runner', status: 'available', minRole: 'editor', kind: 'invoke', note: 'RUN-08: the date line, the schedule zone and a daily 09:00 task under the runner\'s TZ.' },
  'test:crash': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Throws outside a request: a fatal line and exit 70 (RUN-12).' },
  'test:reject': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'An unhandled rejection: an error line, the runner keeps serving (RUN-12).' },
  'test:logError': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Logs an error line with the given message, after registering a secret value (RUN-12).' },
  'test:logFlood': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Writes many info and error lines at once (RUN-12).' },
  'test:metrics': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The operator metrics as the next export would send them (RUN-12).' },
  'test:tick': { host: 'runner', status: 'available', kind: 'push', note: 'The test service\'s push.' },
  'test:other': { host: 'runner', status: 'available', kind: 'push', note: 'A push outside the test service.' },
}
