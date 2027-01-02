/**
 * RUN-04 step 3: the workspace secrets for commands (`workspace-secrets.ts`), their redaction in the
 * runner's log (`registerSecretValue`), and the shared hook that hands them to agent processes
 * (`@nexgile/shared/agent/extra-env`, read by `buildClaudeSubprocessEnv`).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { clearSecretValues, logEvent, redact, setLogWriters } from '../log.ts'
import { createPlatformApi } from '../platform-api.ts'
import { buildCommandEnv, createWorkspaceSecrets, fetchInitialSecrets } from '../workspace-secrets.ts'

let lines: string[] = []
let restore = () => {}
beforeAll(() => { restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restore())
afterEach(() => { lines = []; clearSecretValues() })
const events = (name: string) => lines.filter(l => l.includes(` ${name} `)).map(l => JSON.parse(l.slice(l.indexOf('{'))))

const RESERVED = new Set(['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'AWS_SECRET_ACCESS_KEY'])

function platformWith(answers: Array<() => Response>) {
  let n = 0
  return {
    calls: () => n,
    api: createPlatformApi({ baseUrl: 'http://platform.test', retries: 0, sleep: async () => {}, fetch: async () => answers[Math.min(n++, answers.length - 1)]!() }),
  }
}

describe('workspace secrets', () => {
  it('keeps every secret but the connection\'s variables, logs each skipped name once per version, and redacts the values', async () => {
    let answer: { env: Record<string, string>; version: string } = { env: { DEPLOY_TOKEN: 'run04-secret-value-1234', ANTHROPIC_API_KEY: 'from-secret', AWS_SECRET_ACCESS_KEY: 'aws-from-secret' }, version: '1' }
    const p = platformWith([() => Response.json(answer)])
    const secrets = createWorkspaceSecrets({ api: p.api, token: () => 'nrs_t', reserved: RESERVED })
    expect(secrets.version).toBeNull()
    expect(secrets.commandEnv()).toEqual({})
    await secrets.refresh()
    expect(secrets.version).toBe('1')
    expect(secrets.commandEnv()).toEqual({ DEPLOY_TOKEN: 'run04-secret-value-1234' })
    expect(Object.isFrozen(secrets.commandEnv())).toBe(true)
    await secrets.refresh() // same version again: no new line
    expect(events('secrets.name_skipped')).toEqual([
      { name: 'ANTHROPIC_API_KEY', version: '1', reason: 'the AI connection sets this variable' },
      { name: 'AWS_SECRET_ACCESS_KEY', version: '1', reason: 'the AI connection sets this variable' },
    ])
    // A value never reaches a log line, also inside other text or JSON
    logEvent('runner.platform_call', { note: 'token is run04-secret-value-1234 here', nested: { v: 'aws-from-secret' } })
    expect(lines.join('\n')).not.toContain('run04-secret-value-1234')
    expect(lines.join('\n')).not.toContain('aws-from-secret')
    expect(redact('x from-secret y')).toBe('x [redacted:registered] y')

    // Version 2 drops DEPLOY_TOKEN: the next env no longer has it; names are logged again for the new version
    answer = { env: { OTHER: 'other-value', ANTHROPIC_API_KEY: 'from-secret' }, version: '2' }
    await secrets.refresh()
    expect(secrets.commandEnv()).toEqual({ OTHER: 'other-value' })
    expect(events('secrets.name_skipped').map(e => `${e.name}@${e.version}`)).toEqual(['ANTHROPIC_API_KEY@1', 'AWS_SECRET_ACCESS_KEY@1', 'ANTHROPIC_API_KEY@2'])
    expect(events('secrets.fetch').at(-1)).toEqual({ result: 'ok', version: '2', previous: '1', names: 1, platformNames: 0 })
    secrets.clear()
    expect(secrets.commandEnv()).toEqual({})
  })

  it("keeps the platform's own values (platformEnv) away from commands, redacted; a workspace secret of the same name is the customer's and stays", async () => {
    // #406 (dev111): the platform's OAuth client secret reached every agent command through `env`
    const answer = {
      env: { DEPLOY_TOKEN: 'run04-secret-value-1234', SLACK_OAUTH_CLIENT_ID: 'customer-own-slack-client' },
      platformEnv: { GOOGLE_OAUTH_CLIENT_ID: 'platform-google-client-id', GOOGLE_OAUTH_CLIENT_SECRET: 'platform-google-secret-5678', SLACK_OAUTH_CLIENT_SECRET: 'platform-slack-secret-9012' },
      version: '3',
    }
    const p = platformWith([() => Response.json(answer)])
    const secrets = createWorkspaceSecrets({ api: p.api, token: () => 'nrs_t', reserved: RESERVED })
    await secrets.refresh()
    expect(secrets.commandEnv()).toEqual({ DEPLOY_TOKEN: 'run04-secret-value-1234', SLACK_OAUTH_CLIENT_ID: 'customer-own-slack-client' })
    expect(secrets.platformEnv()).toEqual(answer.platformEnv)
    expect(Object.isFrozen(secrets.platformEnv())).toBe(true)
    expect(events('secrets.fetch').at(-1)).toEqual({ result: 'ok', version: '3', previous: null, names: 2, platformNames: 3 })
    // Not a skipped name either: platformEnv never enters the command set at all
    expect(events('secrets.name_skipped')).toEqual([])
    logEvent('runner.platform_call', { note: 'platform-google-secret-5678 and platform-slack-secret-9012' })
    expect(lines.join('\n')).not.toContain('platform-google-secret-5678')
    expect(lines.join('\n')).not.toContain('platform-slack-secret-9012')
    // Through the shared hook, as index.ts wires it: an agent's command environment has none of the platform's values
    const { setExtraCommandEnv } = await import('@nexgile/shared/agent/extra-env')
    const { buildClaudeSubprocessEnv } = await import('@nexgile/shared/agent')
    try {
      setExtraCommandEnv(() => secrets.commandEnv())
      const env = buildClaudeSubprocessEnv({})
      expect(env.DEPLOY_TOKEN).toBe('run04-secret-value-1234')
      for (const name of Object.keys(answer.platformEnv)) expect(env[name]).toBeUndefined()
      // Each value, not the word: the macOS runner's PATH holds the Android SDK's platform-tools folder
      for (const value of Object.values(answer.platformEnv)) expect(JSON.stringify(env)).not.toContain(value)
    } finally {
      setExtraCommandEnv(null)
    }
    expect(process.env.GOOGLE_OAUTH_CLIENT_SECRET).toBeUndefined()
    secrets.clear()
    expect(secrets.platformEnv()).toEqual({})
  }, 30_000) // the first import of @nexgile/shared/agent can take seconds on a cold transpiler cache

  it('variables of the environment reach the commands too, a secret of the same name wins, and only secrets are masked (MCH-3)', async () => {
    const { extraCommandEnvKey, getExtraCommandEnv, getSecretCommandEnv, setExtraCommandEnv, setPlainCommandEnv } = await import('@nexgile/shared/agent/extra-env')
    const { buildClaudeSubprocessEnv } = await import('@nexgile/shared/agent')
    try {
      expect(extraCommandEnvKey()).toBeUndefined()
      setPlainCommandEnv(() => ({ SHOP_REGION: 'north-by-north', DEPLOY_TOKEN: 'a-default' }))
      const plain = extraCommandEnvKey()
      setExtraCommandEnv(() => ({ DEPLOY_TOKEN: 'run04-secret-value-1234' }))
      expect(extraCommandEnvKey()).not.toBe(plain)
      expect(getExtraCommandEnv()).toEqual({ SHOP_REGION: 'north-by-north', DEPLOY_TOKEN: 'run04-secret-value-1234' })
      expect(getSecretCommandEnv()).toEqual({ DEPLOY_TOKEN: 'run04-secret-value-1234' })
      expect(buildClaudeSubprocessEnv({})).toMatchObject({ SHOP_REGION: 'north-by-north', DEPLOY_TOKEN: 'run04-secret-value-1234' })
      // A provider that throws takes only its own variables away
      setPlainCommandEnv(() => { throw new Error('no') })
      expect(getExtraCommandEnv()).toEqual({ DEPLOY_TOKEN: 'run04-secret-value-1234' })
    } finally {
      setExtraCommandEnv(null)
      setPlainCommandEnv(null)
    }
    expect(getExtraCommandEnv()).toEqual({})
  }, 30_000)

  it('an answer without platformEnv (a platform from before #406) still parses, with none', async () => {
    const p = platformWith([() => Response.json({ env: { A: 'aaaa' }, version: '1' })])
    const secrets = createWorkspaceSecrets({ api: p.api, token: () => 'nrs_t', reserved: RESERVED })
    await secrets.refresh()
    expect(secrets.commandEnv()).toEqual({ A: 'aaaa' })
    expect(secrets.platformEnv()).toEqual({})
  })

  it('hands platformEnv to onPlatformEnv after each fetch and {} at clear (WEB-16: the engine\'s built-in OAuth clients); a failed fetch hands nothing', async () => {
    let answer: Record<string, unknown> = { env: {}, platformEnv: { SLACK_OAUTH_CLIENT_ID: 'slack-id-1' }, version: '1' }
    let fail = false
    const p = platformWith([() => (fail ? new Response('down', { status: 500 }) : Response.json(answer))])
    const handed: Array<Record<string, string>> = []
    const secrets = createWorkspaceSecrets({ api: p.api, token: () => 'nrs_t', reserved: RESERVED, onPlatformEnv: env => handed.push({ ...env }) })
    await secrets.refresh()
    answer = { env: {}, platformEnv: { SLACK_OAUTH_CLIENT_ID: 'slack-id-2', GOOGLE_OAUTH_CLIENT_ID: 'g-id' }, version: '2' }
    await secrets.refresh()
    fail = true
    await expect(secrets.refresh()).rejects.toThrow()
    secrets.clear()
    expect(handed).toEqual([{ SLACK_OAUTH_CLIENT_ID: 'slack-id-1' }, { SLACK_OAUTH_CLIENT_ID: 'slack-id-2', GOOGLE_OAUTH_CLIENT_ID: 'g-id' }, {}])
  })

  it('tells of a changed set, with what was there before, and of nothing at the start, at a failed fetch or when only the version is new', async () => {
    let answer: Record<string, unknown> = { env: { A: 'aaaa', B: 'bbbb' }, version: '1' }
    let fail = false
    const p = platformWith([() => (fail ? new Response('down', { status: 500 }) : Response.json(answer))])
    const told: unknown[] = []
    const secrets = createWorkspaceSecrets({ api: p.api, token: () => 'nrs_t', reserved: RESERVED, onChange: (before, after) => told.push([{ ...before }, { ...after }, { ...secrets.commandEnv() }]) })
    await secrets.refresh()
    answer = { ...answer, version: '2' }
    await secrets.refresh()
    fail = true
    await expect(secrets.refresh()).rejects.toThrow()
    fail = false
    expect(told).toEqual([])
    answer = { env: { A: 'aaa2', C: 'cccc' }, version: '3' }
    await secrets.refresh()
    expect(told).toEqual([[{ A: 'aaaa', B: 'bbbb' }, { A: 'aaa2', C: 'cccc' }, { A: 'aaa2', C: 'cccc' }]])
    answer = { env: {}, version: '4' }
    await secrets.refresh()
    expect(told).toHaveLength(2)
    secrets.clear()
    expect(told).toHaveLength(2)
  })

  it('keeps the old set when a refetch fails', async () => {
    let fail = false
    const p = platformWith([() => (fail ? new Response('down', { status: 500 }) : Response.json({ env: { A: 'aaaa' }, version: '1' }))])
    const secrets = createWorkspaceSecrets({ api: p.api, token: () => 'nrs_t', reserved: RESERVED })
    await secrets.refresh()
    fail = true
    await expect(secrets.refresh()).rejects.toThrow()
    expect(secrets.commandEnv()).toEqual({ A: 'aaaa' })
    expect(secrets.version).toBe('1')
  })

  it('passes names in order up to 1 MiB and skips the rest, logged once per version', async () => {
    // PLT-15 allows 64 KiB a value: 20 of 60 KiB, then a small one last
    const big = 'v'.repeat(60 * 1024)
    const env: Record<string, string> = { Z_SMALL: 'small' }
    for (let i = 0; i < 20; i++) env[`S${String(i).padStart(2, '0')}`] = big
    const p = platformWith([() => Response.json({ env, version: '7' })])
    const secrets = createWorkspaceSecrets({ api: p.api, token: () => 'nrs_t', reserved: RESERVED })
    await secrets.refresh()
    // 17 of them fit in 1 MiB (each 61,446 bytes as NAME=value and a terminator); once one is skipped every later name is too
    const kept = Object.keys(secrets.commandEnv())
    expect(kept).toEqual(Array.from({ length: 17 }, (_, i) => `S${String(i).padStart(2, '0')}`))
    expect(events('secrets.env_too_large')).toEqual([{ version: '7', maxBytes: 1024 * 1024, kept: 17, skipped: ['S17', 'S18', 'S19', 'Z_SMALL'] }])
    await secrets.refresh()
    expect(events('secrets.env_too_large')).toHaveLength(1) // once per version

  })

  it('buildCommandEnv counts NAME=value and a terminator for each', () => {
    expect(buildCommandEnv({ B: 'x', A: 'y' }, new Set(), 8).env).toEqual({ A: 'y', B: 'x' })
    expect(buildCommandEnv({ B: 'x', A: 'y' }, new Set(), 7)).toEqual({ env: { A: 'y' }, reserved: [], tooLarge: ['B'] })
  })

  it('the first fetch at start retries until its deadline, and stops at once on a refusal', async () => {
    let t = 0
    const opts = { deadlineMs: 60_000, pauseMs: 2_000, now: () => t, sleep: async (ms: number) => { t += ms } }
    const down = platformWith([() => new Response('down', { status: 500 })])
    expect(await fetchInitialSecrets(createWorkspaceSecrets({ api: down.api, token: () => 'nrs_t', reserved: RESERVED }), opts)).toBe(false)
    expect(t).toBe(60_000)
    t = 0
    const refused = platformWith([() => Response.json({ error: 'token_invalid' }, { status: 401 })])
    expect(await fetchInitialSecrets(createWorkspaceSecrets({ api: refused.api, token: () => 'nrs_t', reserved: RESERVED }), opts)).toBe(false)
    expect(refused.calls()).toBe(1)
    const later = platformWith([() => new Response('down', { status: 502 }), () => Response.json({ env: {}, version: '1' })])
    expect(await fetchInitialSecrets(createWorkspaceSecrets({ api: later.api, token: () => 'nrs_t', reserved: RESERVED }), opts)).toBe(true)
  })
})

describe('the shared hook: agent processes get the secrets, the connection keeps its own variables', () => {
  it('buildClaudeSubprocessEnv adds the provider\'s variables, and the connection\'s own win', async () => {
    const { setExtraCommandEnv, getExtraCommandEnv } = await import('@nexgile/shared/agent/extra-env')
    const { buildClaudeSubprocessEnv } = await import('@nexgile/shared/agent')
    try {
      expect(getExtraCommandEnv()).toEqual({})
      setExtraCommandEnv(() => ({ DEPLOY_TOKEN: 'run04-secret-value-1234', ANTHROPIC_API_KEY: 'from-secret' }))
      const env = buildClaudeSubprocessEnv({}, { ANTHROPIC_API_KEY: 'sk-connection-key' })
      expect(env.DEPLOY_TOKEN).toBe('run04-secret-value-1234')
      expect(env.ANTHROPIC_API_KEY).toBe('sk-connection-key')
      // A session's own overrides win over the workspace's secrets
      expect(buildClaudeSubprocessEnv({ DEPLOY_TOKEN: 'session-value' }).DEPLOY_TOKEN).toBe('session-value')
      // The runner's own environment never gets them
      expect(process.env.DEPLOY_TOKEN).toBeUndefined()
      setExtraCommandEnv(() => { throw new Error('broken provider') })
      expect(getExtraCommandEnv()).toEqual({})
    } finally {
      setExtraCommandEnv(null)
    }
    expect(buildClaudeSubprocessEnv({}).DEPLOY_TOKEN).toBeUndefined()
  })
})
