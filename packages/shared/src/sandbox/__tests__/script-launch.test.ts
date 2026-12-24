import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { setCommandEnvRule } from '../command-env.ts'
import { setCommandLauncher, type LaunchRequest } from '../command-launcher.ts'
import { launchAgentScript, SCRIPT_NO_LAUNCHER } from '../script-launch.ts'
import { SANDBOX_REQUIRED_ENV } from '../settings.ts'

const request = {
  command: '/usr/local/bin/uv',
  args: ['run', '/data/s/data/.tmp/a.py'],
  cwd: '/data/s/data',
  env: { PATH: '/usr/bin', OPENROUTER_API_KEY: 'k' },
  readable: ['/data/s/in.csv'],
}

describe('a script of transform_data or script_sandbox', () => {
  const before = process.env[SANDBOX_REQUIRED_ENV]
  beforeEach(() => { delete process.env[SANDBOX_REQUIRED_ENV] })
  afterEach(() => {
    setCommandLauncher(null)
    setCommandEnvRule(null)
    if (before === undefined) delete process.env[SANDBOX_REQUIRED_ENV]
    else process.env[SANDBOX_REQUIRED_ENV] = before
  })

  it('goes through the host\'s sandbox, without a network and without the runner\'s variables', async () => {
    const asked: LaunchRequest[] = []
    setCommandEnvRule(name => name === 'OPENROUTER_API_KEY')
    setCommandLauncher(async (req) => {
      asked.push(req)
      return { file: 'bwrap', args: ['--', req.command, ...(req.args ?? [])], env: { ...req.env, NEXGILE_SANDBOX: 'bwrap' } }
    })
    expect(await launchAgentScript('s1', request)).toEqual({
      command: 'bwrap',
      args: ['--', request.command, ...request.args],
      env: { PATH: '/usr/bin', NEXGILE_SANDBOX: 'bwrap' },
    })
    expect(asked).toEqual([{
      command: request.command, args: request.args, cwd: request.cwd, env: { PATH: '/usr/bin' },
      purpose: 'script', sessionId: 's1', readable: request.readable, network: 'blocked',
    }])
  })

  it('does not run where the sandbox is required and missing', async () => {
    process.env[SANDBOX_REQUIRED_ENV] = '1'
    await expect(launchAgentScript('s1', request)).rejects.toThrow(SCRIPT_NO_LAUNCHER)
  })

  it('is left to the tool on the desktop', async () => {
    expect(await launchAgentScript('s1', request)).toBeNull()
  })
})
