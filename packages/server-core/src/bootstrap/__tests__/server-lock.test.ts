/**
 * acquireServerLock (RUN-04): a lock whose PID is alive but held by a process that started after the lock was
 * written is overwritten. A runner container killed with `docker rm -f` leaves its lock on the volume, and
 * in the next container another `bun` can hold that PID number; the name check alone refused to start.
 * The live writer of a lock is still refused. Linux only (start times come from /proc).
 *
 * Each case runs in a subprocess because the lock path is resolved from NEXGILE_CONFIG_DIR at import time.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseProcStatStartTicks } from '../lock-identity.ts'

const HEADLESS = pathToFileURL(join(import.meta.dir, '..', 'headless-start.ts')).href
const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

function acquire(configDir: string): { code: number; out: string } {
  const script = `
    import { acquireServerLock } from '${HEADLESS}'
    try {
      acquireServerLock({ warn: (m) => console.log('warn: ' + m) })
      const { readFileSync } = await import('node:fs')
      console.log('acquired ' + process.pid + ' ' + readFileSync(process.env.NEXGILE_CONFIG_DIR + '/.server.lock', 'utf-8'))
    } catch (e) { console.log('refused: ' + e.message) }
  `
  const proc = Bun.spawnSync([process.execPath, '--eval', script], { env: { ...process.env, NEXGILE_CONFIG_DIR: configDir }, stdout: 'pipe', stderr: 'pipe' })
  return { code: proc.exitCode ?? -1, out: proc.stdout.toString() }
}

describe.skipIf(process.platform !== 'linux')('the server lock and PIDs numbered again (RUN-04)', () => {
  it('overwrites a lock whose PID a later process holds, and refuses one whose PID is its live writer', async () => {
    const holder = spawn('sleep', ['30'], { stdio: 'ignore' })
    try {
      await Bun.sleep(100)
      const execName = basename(readlinkSync(`/proc/${holder.pid}/exe`))

      // Written 60 s before the holder started: the holder cannot be its writer
      const stale = mkdtempSync(join(tmpdir(), 'server-lock-stale-'))
      made.push(stale)
      writeFileSync(join(stale, '.server.lock'), JSON.stringify({ pid: holder.pid, startedAt: Date.now() - 60_000, execName }))
      const overwritten = acquire(stale)
      expect(overwritten.out).toContain(`warn: [bootstrap] Lock PID ${holder.pid} is alive but started after the lock was written`)
      // The subprocess wrote its own lock (and removed it when it exited)
      const [, pid, written] = /acquired (\d+) (\{.*\})/.exec(overwritten.out) ?? []
      expect(JSON.parse(written ?? '{}').pid).toBe(Number(pid))
      expect(existsSync(join(stale, '.server.lock'))).toBe(false)

      // Written after the holder started, with its name: the holder is the server, so it is refused
      const live = mkdtempSync(join(tmpdir(), 'server-lock-live-'))
      made.push(live)
      writeFileSync(join(live, '.server.lock'), JSON.stringify({ pid: holder.pid, startedAt: Date.now(), execName }))
      expect(acquire(live).out).toContain(`refused: Another server instance is already running (PID ${holder.pid})`)

      // A container that was killed a moment after it started, and started again: the same PID, the same program, and less than two seconds between
      // them. The moment at which the writer started tells them apart (MCH-8)
      const ticks = parseProcStatStartTicks(readFileSync(`/proc/${holder.pid}/stat`, 'utf-8'))!
      const again = mkdtempSync(join(tmpdir(), 'server-lock-again-'))
      made.push(again)
      const lock = (startTicks: number) => writeFileSync(join(again, '.server.lock'), JSON.stringify({ pid: holder.pid, startedAt: Date.now(), execName, startTicks }))
      lock(ticks - 90)
      const taken = acquire(again).out
      expect(taken).toContain(`warn: [bootstrap] Lock PID ${holder.pid} is alive but started after the lock was written`)
      expect(JSON.parse(/acquired \d+ (\{.*\})/.exec(taken)![1]!).startTicks).toBeGreaterThan(ticks)
      // the writer itself is still refused
      lock(ticks)
      expect(acquire(again).out).toContain('refused: Another server instance is already running')
    } finally {
      holder.kill('SIGKILL')
    }
  }, 30_000)
})
