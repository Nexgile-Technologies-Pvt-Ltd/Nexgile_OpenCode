/**
 * RUN-16 step 2: a thread's setup command goes through the command launcher when one is set (the cloud runner),
 * and runs through the shell exactly as before when none is (the desktop).
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setCommandLauncher, shellArgv, type LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { ThreadWorktrees } from './worktrees'

const posix = process.platform === 'win32' ? describe.skip : describe

let dir: string
let worktrees: ThreadWorktrees

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'run16-setup-')))
  worktrees = new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'thread-hooks') })
})

afterEach(() => {
  setCommandLauncher(null)
  rmSync(dir, { recursive: true, force: true })
})

posix('thread setup through the command launcher', () => {
  it('without a launcher the command runs through the shell with the runner\'s environment, as before', async () => {
    const result = await worktrees.runSetup('echo "setup $GREETING ${HOME:+has-home}"', dir, { GREETING: 'hi' })
    expect(result.state).toBe('done')
    expect(result.output).toBe('setup hi has-home\n')
  })

  it('with a launcher it runs the launcher\'s plan with the launcher\'s environment; the request names the worktree', async () => {
    const seen: LaunchRequest[] = []
    setCommandLauncher(async (req) => {
      seen.push(req)
      const inner = shellArgv(req)
      return { file: inner.file, args: inner.args, env: { PATH: req.env.PATH ?? '', GREETING: req.env.GREETING ?? '', WRAPPED: '1' } }
    })
    const result = await worktrees.runSetup('echo "setup $GREETING wrapped=$WRAPPED home=${HOME:-none}"', dir, { GREETING: 'hi' })
    expect(result).toMatchObject({ state: 'done', output: 'setup hi wrapped=1 home=none\n' })
    expect(seen).toHaveLength(1)
    const req = seen[0]!
    expect(req).toMatchObject({ command: 'echo "setup $GREETING wrapped=$WRAPPED home=${HOME:-none}"', shell: true, cwd: dir, purpose: 'setup', writable: [dir] })
    // The launcher sees the environment the command would have had: the runner's own plus the thread's
    expect(req.env.GREETING).toBe('hi')
    expect(req.env.PATH).toBe(process.env.PATH!)
    expect(Object.values(req.env).every(value => typeof value === 'string')).toBe(true)
  })

  it("keeps a project secret's value out of the output of the setup, and its name list out of the command", async () => {
    const env = { DB_PASSWORD: 'northwind-demo-2', NEXGILE_SECRET_ENV_NAMES: 'DB_PASSWORD' }
    const result = await worktrees.runSetup('echo "password=$DB_PASSWORD names=[$NEXGILE_SECRET_ENV_NAMES]"', dir, env)
    expect(result).toMatchObject({ state: 'done', output: 'password=[secret DB_PASSWORD] names=[]\n' })
  })

  it('keeps the exit code, output and timeout handling for the launched process', async () => {
    setCommandLauncher(async (req) => ({ ...shellArgv(req), env: req.env }))
    const failed = await worktrees.runSetup('echo boom >&2; exit 3', dir, {})
    expect(failed).toMatchObject({ state: 'failed' })
    expect(failed.output).toContain('boom')
    const slow = await worktrees.runSetup('sleep 5', dir, {}, 200)
    expect(slow.state).toBe('timed_out')
  })

  it('a launcher that refuses fails the setup with its reason and runs nothing', async () => {
    setCommandLauncher(async () => { throw new Error('This command was not run: the sandbox is required (Settings > Sandbox) but not available. no bwrap') })
    const result = await worktrees.runSetup(`touch ${join(dir, 'ran')}`, dir, {})
    expect(result.state).toBe('failed')
    expect(result.output).toContain('the sandbox is required')
    expect(existsSync(join(dir, 'ran'))).toBe(false)
  })
})
