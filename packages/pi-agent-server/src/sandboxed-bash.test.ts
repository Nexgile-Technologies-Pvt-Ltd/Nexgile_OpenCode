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

  it('in the cloud, leaves out the variables the subprocess was told its commands must not get (RUN-16)', async () => {
    const { calls, local } = recordingLocal()
    const ops = createSandboxedBashOperations({
      wrapShellCommand: async (command) => ({ command: `bwrap -- ${command}`, env: { NEXGILE_SANDBOX: 'bwrap' }, sandboxed: true }),
    }, local)
    const env = { PATH: '/bin', AWS_BEARER_TOKEN_BEDROCK: 'b', AWS_REGION: 'eu-west-1', NEXGILE_COMMAND_ENV_DENY: 'AWS_BEARER_TOKEN_BEDROCK' }
    await ops.exec('env', '/work', { onData: () => {}, env })
    expect(calls[0]!.env).toEqual({ PATH: '/bin', AWS_REGION: 'eu-west-1', NEXGILE_SANDBOX: 'bwrap' })
    // The same from the subprocess's own environment when Pi passes none
    const saved = { deny: process.env.NEXGILE_COMMAND_ENV_DENY, key: process.env.RUN16_PROVIDER_KEY }
    process.env.NEXGILE_COMMAND_ENV_DENY = 'RUN16_PROVIDER_KEY'
    process.env.RUN16_PROVIDER_KEY = 'secret'
    try {
      await ops.exec('env', '/work', { onData: () => {} })
      expect(calls[1]!.env!.RUN16_PROVIDER_KEY).toBeUndefined()
      expect(calls[1]!.env!.NEXGILE_COMMAND_ENV_DENY).toBeUndefined()
      expect(calls[1]!.env!.NEXGILE_SANDBOX).toBe('bwrap')
    } finally {
      for (const [name, value] of [['NEXGILE_COMMAND_ENV_DENY', saved.deny], ['RUN16_PROVIDER_KEY', saved.key]] as const) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  })

  it('without the deny variable (the desktop), the environment it is given is passed on as it is', async () => {
    const { calls, local } = recordingLocal()
    const ops = createSandboxedBashOperations({ wrapShellCommand: async (command) => ({ command, env: {}, sandboxed: false }) }, local)
    await ops.exec('ls', '/work', { onData: () => {} })
    expect(calls[0]!.env).toBeUndefined()
  })
})
