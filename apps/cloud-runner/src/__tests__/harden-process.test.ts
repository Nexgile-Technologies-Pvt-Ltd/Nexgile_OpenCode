/**
 * RUN-16 step 4: the runner process is not dumpable. A process that calls `makeProcessNonDumpable()` has its
 * `/proc/<pid>/environ` owned by root, and another process with the same user id cannot read its environment or
 * memory; a program it starts with `exec` can still read its own `/proc/self/environ`. Linux only. As root the
 * probe runs as uid 65534 (so "owned by root" is a change), as any other user as that user.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { makeProcessNonDumpable, PR_GET_DUMPABLE, PR_SET_DUMPABLE, type Prctl } from '../harden-process.ts'
import { canDropRoot, isRoot, NOBODY, unprivilegedBunCommand } from './helpers/run-as.ts'

describe('makeProcessNonDumpable', () => {
  it('reports why when prctl is missing, refuses, or leaves the process dumpable', () => {
    expect(makeProcessNonDumpable(null)).toMatchObject({ ok: false })
    expect(makeProcessNonDumpable(null).reason).toBeTruthy()
    const refusing: Prctl = () => -1
    expect(makeProcessNonDumpable(refusing)).toEqual({ ok: false, reason: 'prctl(PR_SET_DUMPABLE, 0) returned -1' })
    const ignoring: Prctl = option => (option === PR_GET_DUMPABLE ? 1 : 0)
    expect(makeProcessNonDumpable(ignoring)).toEqual({ ok: false, reason: 'the process is still dumpable (PR_GET_DUMPABLE returned 1)' })
    const calls: Array<[number, bigint]> = []
    const working: Prctl = (option, arg2) => { calls.push([option, arg2]); return 0 }
    expect(makeProcessNonDumpable(working)).toEqual({ ok: true })
    expect(calls).toEqual([[PR_SET_DUMPABLE, 0n], [PR_GET_DUMPABLE, 0n]])
  })
})

const runnable = process.platform === 'linux' && (!isRoot() || canDropRoot())
const linux = runnable ? describe : describe.skip

linux('a non-dumpable process on this kernel', () => {
  const dir = mkdtempSync(join(tmpdir(), 'run16-harden-'))
  chmodSync(dir, 0o755)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  /** Starts a Bun process that hardens itself (or not), prints a JSON line and waits to be stopped. */
  async function startProbe(harden: boolean): Promise<{ pid: number; report: Record<string, unknown>; stop: () => void }> {
    const script = join(dir, `probe-${harden ? 'on' : 'off'}.ts`)
    writeFileSync(script, `
      import { makeProcessNonDumpable } from ${JSON.stringify(resolve(import.meta.dir, '../harden-process.ts'))}
      import { execFileSync } from 'node:child_process'
      const result = ${harden ? 'makeProcessNonDumpable()' : '{ ok: false, reason: "not asked" }'}
      // A program started by exec reads its own environment
      const childOwn = execFileSync('/bin/sh', ['-c', 'tr "\\\\0" " " < /proc/self/environ'], { encoding: 'utf8', env: { CHILD_MARK: 'child-ok' } })
      console.log(JSON.stringify({ result, childOwn }))
      setInterval(() => {}, 1000)
    `)
    chmodSync(script, 0o644)
    const command = unprivilegedBunCommand([script])!
    const child = spawn(command[0]!, command.slice(1), { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', RUNNER_SECRET: 'top-secret-value' }, stdio: ['ignore', 'pipe', 'pipe'] })
    const line = await new Promise<string>((done, fail) => {
      let out = ''
      let err = ''
      child.stdout!.on('data', d => { out += d; if (out.includes('\n')) done(out.trim()) })
      child.stderr!.on('data', d => { err += d })
      child.on('exit', code => fail(new Error(`probe exited ${code}: ${err}`)))
    })
    return { pid: child.pid!, report: JSON.parse(line) as Record<string, unknown>, stop: () => child.kill('SIGKILL') }
  }

  /** Reads another process's environment and memory as the probe's own user id. */
  function readAsSameUser(pid: number): { environ: string; mem: string } {
    const sh = (line: string) => {
      const argv = isRoot() ? ['setpriv', `--reuid=${NOBODY}`, `--regid=${NOBODY}`, '--clear-groups', '/bin/sh', '-c', line] : ['/bin/sh', '-c', line]
      const r = spawnSync(argv[0]!, argv.slice(1), { encoding: 'utf8' })
      return `${r.stdout}${r.stderr}`
    }
    return { environ: sh(`tr '\\0' ' ' < /proc/${pid}/environ`), mem: sh(`head -c 16 /proc/${pid}/mem > /dev/null && echo mem-read`) }
  }

  it('a hardened process: environ owned by root, unreadable to its own user id; its children read their own', async () => {
    const probe = await startProbe(true)
    try {
      expect(probe.report.result).toEqual({ ok: true })
      expect(probe.report.childOwn).toContain('CHILD_MARK=child-ok')
      expect(statSync(`/proc/${probe.pid}/environ`).uid).toBe(0)
      const read = readAsSameUser(probe.pid)
      expect(read.environ).toContain('Permission denied')
      expect(read.environ).not.toContain('top-secret-value')
      expect(read.mem).toContain('Permission denied')
      expect(read.mem).not.toContain('mem-read')
    } finally {
      probe.stop()
    }
  }, 30_000)

  it('the control: without it the same user id reads the environment', async () => {
    const probe = await startProbe(false)
    try {
      const expectedOwner = isRoot() ? NOBODY : process.getuid!()
      expect(statSync(`/proc/${probe.pid}/environ`).uid).toBe(expectedOwner)
      expect(readAsSameUser(probe.pid).environ).toContain('top-secret-value')
    } finally {
      probe.stop()
    }
  }, 30_000)
})
