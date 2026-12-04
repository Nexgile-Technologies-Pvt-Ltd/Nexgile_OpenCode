/**
 * RUN-08 step 9: the runner's time zone. Started with `TZ=Asia/Kolkata` (PLT-07 sets the workspace's zone), the
 * system prompt's date line ends with the zone's short name, the coordinator's `schedule_task` stores
 * `timezone: 'Asia/Kolkata'` in the automations file, the coordinator's plain time is Kolkata's, and a task
 * scheduled for 09:00 runs at 03:30 UTC; with a `TZ` the runtime does not know, the runner exits 78 naming TZ.
 * Runs on the Bun the tests run on (1.4.4 resolves Asia/Kolkata as itself; 1.3.10 resolved it to its old alias Asia/Calcutta).
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { rmSync } from 'node:fs'
import { connectRpc } from './helpers/rpc-client.ts'
import { runnerDirs, runnerEvents, runnerMustExit, spawnRunner, type RunnerProcess } from './helpers/runner-process.ts'

const started: RunnerProcess[] = []
afterAll(async () => {
  for (const r of started) {
    await r.stop()
    rmSync(r.dirs.root, { recursive: true, force: true })
  }
})

interface TimeContext {
  promptLine: string
  scheduleZone: string | null
  plainAt0330Utc: string
  task: { cron: string; timezone: string | null }
  nextRun: string | null
}

async function timeContext(tz: string): Promise<{ ctx: TimeContext; runner: RunnerProcess }> {
  const runner = await spawnRunner({ mode: 'dev', env: { TZ: tz } })
  started.push(runner)
  await runner.waitReady(30_000)
  const conn = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
  try {
    return { ctx: await conn.invoke<TimeContext>('test:timeContext'), runner }
  } finally {
    await conn.close()
  }
}

describe('RUN-08 time zone', () => {
  it(`TZ=Asia/Kolkata: the prompt line, schedule_task's zone, the plain time and a 09:00 task at 03:30 UTC (Bun ${Bun.version})`, async () => {
    const { ctx, runner } = await timeContext('Asia/Kolkata')
    // "**USER'S DATE AND TIME: Monday, November 30, 2026 at 09:00 AM GMT+5:30; ISO: …"
    expect(ctx.promptLine).toMatch(/^\*\*USER'S DATE AND TIME: [^;]+ GMT\+5:30; ISO: /)
    expect(ctx.scheduleZone).toBe('Asia/Kolkata')
    expect(ctx.task).toEqual({ cron: '0 9 * * *', timezone: 'Asia/Kolkata' })
    expect(ctx.nextRun).toBe('2026-11-30T03:30:00.000Z')
    expect(ctx.plainAt0330Utc).toBe('Mon 30 Nov 2026, 09:00')
    expect(runnerEvents(runner.output(), 'runner.time_zone')).toContainEqual({ timeZone: 'Asia/Kolkata', from: 'TZ' })
  }, 60_000)

  it('TZ=UTC: the same 09:00 task runs at 09:00 UTC and the line says UTC', async () => {
    const { ctx } = await timeContext('UTC')
    expect(ctx.promptLine).toMatch(/^\*\*USER'S DATE AND TIME: [^;]+ UTC; ISO: /)
    expect(ctx.task).toEqual({ cron: '0 9 * * *', timezone: 'UTC' })
    expect(ctx.nextRun).toBe('2026-11-30T09:00:00.000Z')
  }, 60_000)

  it('TZ=Not/AZone: exit 78 naming TZ, before anything starts', async () => {
    const dirs = runnerDirs()
    try {
      const { code, output } = await runnerMustExit({
        NEXGILE_RUNNER_MODE: 'dev',
        NEXGILE_ENV: 'test',
        NEXGILE_CONFIG_DIR: dirs.config,
        NEXGILE_WORKSPACE_ROOT: dirs.workspace,
        HOME: dirs.home,
        NEXGILE_RUNNER_DEV_TOKEN_FILE: dirs.devTokenFile,
        TZ: 'Not/AZone',
      })
      expect(code).toBe(78)
      expect(output).toContain('TZ must be an IANA time zone name such as Europe/Berlin or Asia/Kolkata')
      expect(output).not.toContain('runner.start {"result":"listening"')
    } finally {
      rmSync(dirs.root, { recursive: true, force: true })
    }
  }, 30_000)
})
