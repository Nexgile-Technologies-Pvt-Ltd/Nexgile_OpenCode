/**
 * The Pi subprocess never inherits another connection's credentials from process.env: the Pi
 * SDK would authenticate with them, and its agent runs shell commands with that environment.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { buildPiSubprocessEnv } from '../pi-agent.ts'
import { setExtraCommandEnv } from '../extra-env.ts'
import { SECRET_ENV_NAMES_ENV } from '../secret-output.ts'
import { setCommandEnvRule, stripDeniedCommandEnv } from '../../sandbox/command-env.ts'
import { OWN_SECRETS_ROOT_ENV } from '../../sandbox/session-secrets.ts'

const KEYS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'AWS_ACCESS_KEY_ID', 'OPENAI_API_KEY']
// What the app started with (the test runner's environment, read when the modules loaded).
const startup = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]))

afterEach(() => {
  for (const [key, value] of Object.entries(startup)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('buildPiSubprocessEnv', () => {
  it("leaves out connection credentials something put into process.env after startup", () => {
    process.env.ANTHROPIC_API_KEY = 'sk-claude-connection'
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'claude-account-token'
    process.env.ANTHROPIC_BASE_URL = 'https://gateway.example.com'

    const env = buildPiSubprocessEnv({ awsEnv: {} })

    expect(env.ANTHROPIC_API_KEY).toBe(startup.ANTHROPIC_API_KEY)
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe(startup.CLAUDE_CODE_OAUTH_TOKEN)
    expect(env.ANTHROPIC_BASE_URL).toBe(startup.ANTHROPIC_BASE_URL)
  })

  it("keeps the user's own environment and adds the session's own values", () => {
    process.env.OPENAI_API_KEY = 'sk-users-own-shell-key'

    const env = buildPiSubprocessEnv({
      envOverrides: { NEXGILE_WORKSPACE_PATH: '/ws' },
      awsEnv: { AWS_ACCESS_KEY_ID: 'AKIA_BEDROCK_CONNECTION' },
      sessionDir: '/ws/sessions/s1',
    })

    expect(env.OPENAI_API_KEY).toBe('sk-users-own-shell-key')
    expect(env.PATH).toBe(process.env.PATH)
    expect(env.NEXGILE_WORKSPACE_PATH).toBe('/ws')
    // A Bedrock connection's own IAM keys go in after the reset.
    expect(env.AWS_ACCESS_KEY_ID).toBe('AKIA_BEDROCK_CONNECTION')
    expect(env.NEXGILE_SESSION_DIR).toBe('/ws/sessions/s1')
  })

  it("names the workspace's and the project's secrets, whose values its tools do not answer with", () => {
    expect(SECRET_ENV_NAMES_ENV in buildPiSubprocessEnv({ awsEnv: {} })).toBe(false)
    setExtraCommandEnv(() => ({ DEPLOY_TOKEN: 'northwind-demo-1' }))
    try {
      const env = buildPiSubprocessEnv({ awsEnv: {}, envOverrides: { DB_PASSWORD: 'northwind-demo-2', [SECRET_ENV_NAMES_ENV]: 'DB_PASSWORD' } })
      expect(env[SECRET_ENV_NAMES_ENV]).toBe('DEPLOY_TOKEN,DB_PASSWORD')
    } finally {
      setExtraCommandEnv(null)
    }
  })

  // `cmd.exe //c build.cmd` was "not recognized": the engine has the library of the Claude program in it, which sets this at its start
  it("its commands on a company's Windows find a script of their folder by its name", () => {
    const name = 'NoDefaultCurrentDirectoryInExePath'
    const before = { NEXGILE_SANDBOX_REQUIRED: process.env.NEXGILE_SANDBOX_REQUIRED, NEXGILE_OWN_SYSTEM: process.env.NEXGILE_OWN_SYSTEM }
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    /** What a command of the engine gets, once the engine has started with `env`. */
    const given = () => stripDeniedCommandEnv({ ...buildPiSubprocessEnv({ awsEnv: {} }), [name]: '1' })[name]
    try {
      Object.assign(process.env, { NEXGILE_SANDBOX_REQUIRED: '1', NEXGILE_OWN_SYSTEM: 'windows' })
      expect(given()).toBe('1')
      Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
      expect(given()).toBeUndefined()
    } finally {
      Object.defineProperty(process, 'platform', platform)
      for (const [key, value] of Object.entries(before)) value === undefined ? delete process.env[key] : (process.env[key] = value)
    }
  })

  it("knows where people's own secrets are, and its commands do not", () => {
    const before = { [OWN_SECRETS_ROOT_ENV]: process.env[OWN_SECRETS_ROOT_ENV], NEXGILE_SANDBOX_REQUIRED: process.env.NEXGILE_SANDBOX_REQUIRED }
    Object.assign(process.env, { [OWN_SECRETS_ROOT_ENV]: '/tmp/.nexgile-own', NEXGILE_SANDBOX_REQUIRED: '1' })
    setCommandEnvRule(name => name === OWN_SECRETS_ROOT_ENV || name === 'NEXGILE_RUNNER_MODE')
    try {
      const env = buildPiSubprocessEnv({ awsEnv: { AWS_REGION: 'eu-west-1' } })
      // It gives them to its commands' sandboxes, and keeps them out of what its tools answer
      expect(env[OWN_SECRETS_ROOT_ENV]).toBe('/tmp/.nexgile-own')
      const command = stripDeniedCommandEnv(env)
      expect(command.PATH).toBe(env.PATH)
      expect(OWN_SECRETS_ROOT_ENV in command).toBe(false)
      expect('AWS_REGION' in command).toBe(false)
    } finally {
      setCommandEnvRule(null)
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  })
})
