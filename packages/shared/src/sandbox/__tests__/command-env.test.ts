/**
 * RUN-16: what the engine's own spawns leave out of a command's environment in the cloud (`command-env.ts`).
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { COMMAND_ENV_DENY_ENV, deniedEnvNames, getCommandEnvRule, setCommandEnvRule, stripDeniedCommandEnv, withoutDeniedEnv } from '../command-env.ts'

const RUNNER_RULE = (name: string) => name.startsWith('NEXGILE_RUNNER_') || name === 'ANTHROPIC_API_KEY'

afterEach(() => setCommandEnvRule(null))

describe('withoutDeniedEnv', () => {
  it('returns every string variable unchanged when no rule is set (the desktop)', () => {
    expect(getCommandEnvRule()).toBeNull()
    const env = { PATH: '/bin', NEXGILE_RUNNER_MODE: 'dev', ANTHROPIC_API_KEY: 'k', EMPTY: '', GONE: undefined }
    expect(withoutDeniedEnv(env)).toEqual({ PATH: '/bin', NEXGILE_RUNNER_MODE: 'dev', ANTHROPIC_API_KEY: 'k', EMPTY: '' })
  })

  it('leaves out what the rule denies, and keeps what `keep` names', () => {
    setCommandEnvRule(RUNNER_RULE)
    const env = { PATH: '/bin', NEXGILE_RUNNER_MODE: 'dev', NEXGILE_RUNNER_DEV_TOKEN_FILE: '/run/t', ANTHROPIC_API_KEY: 'k', NEXGILE_CONFIG_DIR: '/data/config' }
    expect(withoutDeniedEnv(env)).toEqual({ PATH: '/bin', NEXGILE_CONFIG_DIR: '/data/config' })
    expect(withoutDeniedEnv(env, name => name === 'ANTHROPIC_API_KEY')).toEqual({ PATH: '/bin', NEXGILE_CONFIG_DIR: '/data/config', ANTHROPIC_API_KEY: 'k' })
  })

  it('a rule that throws denies nothing more, and the input is never changed', () => {
    setCommandEnvRule(name => { if (name === 'BOOM') throw new Error('bad rule'); return name === 'NEXGILE_RUNNER_X' })
    const env = { BOOM: '1', NEXGILE_RUNNER_X: '2', OK: '3' }
    expect(withoutDeniedEnv(env)).toEqual({ BOOM: '1', OK: '3' })
    expect(env).toEqual({ BOOM: '1', NEXGILE_RUNNER_X: '2', OK: '3' })
  })
})

describe('deniedEnvNames', () => {
  it('is `always` plus the names of the environment the rule denies, once each', () => {
    setCommandEnvRule(RUNNER_RULE)
    expect(deniedEnvNames({ NEXGILE_RUNNER_MODE: 'dev', ANTHROPIC_API_KEY: 'k', PATH: '/bin' }, ['ANTHROPIC_API_KEY', 'AWS_REGION']))
      .toEqual(['ANTHROPIC_API_KEY', 'AWS_REGION', 'NEXGILE_RUNNER_MODE'])
    setCommandEnvRule(null)
    expect(deniedEnvNames({ NEXGILE_RUNNER_MODE: 'dev' }, ['X'])).toEqual(['X'])
    expect(deniedEnvNames({ NEXGILE_RUNNER_MODE: 'dev' })).toEqual([])
  })
})

describe('stripDeniedCommandEnv', () => {
  it('removes the names the deny variable lists, and the variable itself', () => {
    const env = { [COMMAND_ENV_DENY_ENV]: 'AWS_SECRET_ACCESS_KEY, AWS_BEARER_TOKEN_BEDROCK,,', AWS_SECRET_ACCESS_KEY: 's', AWS_BEARER_TOKEN_BEDROCK: 'b', AWS_REGION: 'eu-west-1', HOME: '/data/home' }
    expect(stripDeniedCommandEnv(env)).toEqual({ AWS_REGION: 'eu-west-1', HOME: '/data/home' })
  })

  it('without the deny variable, only drops undefined values', () => {
    expect(stripDeniedCommandEnv({ A: '1', B: undefined })).toEqual({ A: '1' })
    expect(stripDeniedCommandEnv({ [COMMAND_ENV_DENY_ENV]: '', A: '1' })).toEqual({ A: '1' })
  })
})
