import { describe, expect, it } from 'bun:test'
import type { BashOperations } from '@earendil-works/pi-coding-agent'
import { createSandboxedBashOperations } from './sandboxed-bash.ts'

function recordingLocal() {
  const calls: Array<{ command: string; cwd: string; env?: NodeJS.ProcessEnv }> = []
  const local: BashOperations = {
    exec: async (command, cwd, options) => {
      calls.push({ command, cwd, env: options.env })
      return { exitCode: 0 }
    },
  }
  return { calls, local }
}

describe('Pi bash tool in the session sandbox (issue #11)', () => {
  it('runs the wrapped command with the sandbox environment', async () => {
    const { calls, local } = recordingLocal()
    const ops = createSandboxedBashOperations({
      wrapShellCommand: async (command) => ({ command: `exec bwrap -- bash -c '${command}'`, env: { NEXGILE_SANDBOX: 'bwrap' }, sandboxed: true }),
    }, local)
    await ops.exec('ls', '/work', { onData: () => {}, env: { PATH: '/bin', PI_MODEL: 'm' } })
    expect(calls).toEqual([{ command: "exec bwrap -- bash -c 'ls'", cwd: '/work', env: { PATH: '/bin', PI_MODEL: 'm', NEXGILE_SANDBOX: 'bwrap' } }])
  })

  it('runs the command unchanged when the sandbox is off', async () => {
    const { calls, local } = recordingLocal()
    const ops = createSandboxedBashOperations({ wrapShellCommand: async (command) => ({ command, env: {}, sandboxed: false }) }, local)
    await ops.exec('ls', '/work', { onData: () => {}, env: { PATH: '/bin' } })
    expect(calls).toEqual([{ command: 'ls', cwd: '/work', env: { PATH: '/bin' } }])
  })

  it('reports a refused command as an error to the model', async () => {
    const { local } = recordingLocal()
    const ops = createSandboxedBashOperations({ wrapShellCommand: async () => { throw new Error('sandbox required') } }, local)
    await expect(ops.exec('ls', '/work', { onData: () => {} })).rejects.toThrow('sandbox required')
  })
})
