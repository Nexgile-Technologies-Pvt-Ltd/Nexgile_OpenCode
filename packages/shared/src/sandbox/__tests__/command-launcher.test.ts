/**
 * The command launcher hook (RUN-16 step 2): unset on the desktop, so hooks spawn as before; set (the cloud
 * runner), every command hook runs as the launcher says, and a launcher that refuses is the hook's spawn error.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { getCommandLauncher, setCommandLauncher, shellArgv, type LaunchRequest } from '../command-launcher.ts'
import { runHookCommand } from '../../hooks/engine.ts'
import { runShellHookAction } from '../../hooks/runner.ts'
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts'

const posix = process.platform === 'win32' ? describe.skip : describe
const dirs: string[] = []
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nx-launcher-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  setCommandLauncher(null)
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('setCommandLauncher / getCommandLauncher', () => {
  it('is unset until set, and null removes it', async () => {
    expect(getCommandLauncher()).toBeNull()
    const launcher = async (req: LaunchRequest) => ({ file: req.command, args: req.args ?? [], env: req.env })
    setCommandLauncher(launcher)
    expect(getCommandLauncher()).toBe(launcher)
    setCommandLauncher(null)
    expect(getCommandLauncher()).toBeNull()
  })

  it('shellArgv: a shell request runs as /bin/sh -c (Windows: bash), a program as it is', () => {
    const sh = process.platform === 'win32' ? 'bash.exe' : '/bin/sh'
    expect(shellArgv({ command: 'npm ci && npm run build', shell: true })).toEqual({ file: sh, args: ['-c', 'npm ci && npm run build'] })
    expect(shellArgv({ command: 'echo', args: ['a', 'b'], shell: true })).toEqual({ file: sh, args: ['-c', 'echo a b'] })
    expect(shellArgv({ command: '/usr/bin/env', args: ['x'] })).toEqual({ file: '/usr/bin/env', args: ['x'] })
    expect(shellArgv({ command: 'true' })).toEqual({ file: 'true', args: [] })
  })
})

posix('command hooks through the launcher', () => {
  // The hooks here get 10 s, so the tests get more than that: the macOS unit job once ran this one past bun's 5 s
  // default (Tests run 49472476716), and a test shorter than its hook's limit could not tell a slow spawn from a hang
  it('without a launcher a hook runs as before (the desktop)', async () => {
    const result = await runHookCommand({ command: '/bin/sh', args: ['-c', 'echo "plain $MARK"'], cwd: tmp(), env: { PATH: process.env.PATH ?? '', MARK: 'm1' }, timeoutMs: 10_000 })
    expect(result).toMatchObject({ exitCode: 0, stdout: 'plain m1\n', timedOut: false, aborted: false })
  }, 15_000)

  it('with a launcher the hook runs what it returns, with its environment, and it is asked with purpose hook', async () => {
    const cwd = tmp()
    writeFileSync(join(cwd, 'run.sh'), 'echo from-script')
    const seen: LaunchRequest[] = []
    setCommandLauncher(async (req) => {
      seen.push(req)
      // What the runner's launcher does in spirit: a wrapper in front, and an environment of its own
      return { file: '/bin/sh', args: ['-c', 'echo "wrapped:$SANDBOXED:${SECRET:-none}"; exec "$@"', 'wrapper', req.command, ...(req.args ?? [])], env: { PATH: process.env.PATH ?? '', SANDBOXED: 'yes' } }
    })
    const result = await runHookCommand({ command: './run.sh', args: [], cwd, env: { PATH: process.env.PATH ?? '', SECRET: 'runner-only' }, stdin: '{"event":"Stop"}', timeoutMs: 10_000 })
    expect(result.exitCode).toBe(126) // run.sh is not executable: the launcher's plan ran, the hook's own spawn did not
    expect(result.stdout).toBe('wrapped:yes:none\n')
    expect(seen).toHaveLength(1)
    expect(seen[0]).toEqual({ command: join(cwd, 'run.sh'), args: [], cwd, env: { PATH: process.env.PATH ?? '', SECRET: 'runner-only' }, purpose: 'hook' })
  }, 15_000)

  it('passes stdin, the timeout and an abort through to the launched process', async () => {
    setCommandLauncher(async req => ({ file: req.command, args: req.args ?? [], env: req.env }))
    const cwd = tmp()
    const env = { PATH: process.env.PATH ?? '' }
    const echoed = await runHookCommand({ command: '/bin/cat', args: [], cwd, env, stdin: 'payload', timeoutMs: 10_000 })
    expect(echoed).toMatchObject({ exitCode: 0, stdout: 'payload' })
    const slow = await runHookCommand({ command: '/bin/sleep', args: ['30'], cwd, env, timeoutMs: 300 })
    expect(slow).toMatchObject({ exitCode: null, timedOut: true })
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 200)
    const aborted = await runHookCommand({ command: '/bin/sleep', args: ['30'], cwd, env, timeoutMs: 30_000, signal: controller.signal })
    expect(aborted).toMatchObject({ exitCode: null, aborted: true })
    expect(aborted.durationMs).toBeLessThan(10_000)
  }, 15_000)

  it('a launcher that refuses (no sandbox where one is required) is the hook\'s error, and nothing runs', async () => {
    const cwd = tmp()
    setCommandLauncher(async () => { throw new Error('This command was not run: the sandbox is required (Settings > Sandbox) but not available.') })
    const result = await runHookCommand({ command: '/bin/sh', args: ['-c', `touch ${join(cwd, 'ran')}`], cwd, env: { PATH: process.env.PATH ?? '' }, timeoutMs: 10_000 })
    expect(result).toMatchObject({ exitCode: null, stdout: '', timedOut: false, aborted: false })
    expect(result.error).toContain('the sandbox is required')
    expect(existsSync(join(cwd, 'ran'))).toBe(false)
  })

  it('a shell hook (hooks.json and legacy) goes through it too, and its refusal blocks with the reason', async () => {
    const root = tmp()
    addTrustedFolder(root)
    try {
      const purposes: string[] = []
      setCommandLauncher(async (req) => { purposes.push(req.purpose); return { file: req.command, args: req.args ?? [], env: { ...req.env, VIA: 'launcher' } } })
      const ok = await runShellHookAction({ version: 1, name: 'T', enabled: true, trigger: 'manual', action: { type: 'shell', command: 'echo "via $VIA"' }, timeout: 60 }, { projectRoot: root })
      expect(ok.stdout).toBe('via launcher')
      expect(purposes).toEqual(['hook'])
      setCommandLauncher(async () => { throw new Error('no sandbox here') })
      const refused = await runShellHookAction({ version: 1, name: 'T', enabled: true, trigger: 'manual', action: { type: 'shell', command: 'echo should-not-run' }, timeout: 60 }, { projectRoot: root })
      expect(refused.exitCode).toBeNull()
      expect(refused.stdout).toBe('')
      expect(refused.stderr).toContain('no sandbox here')
    } finally {
      removeTrustedFolder(root)
    }
  })
})
