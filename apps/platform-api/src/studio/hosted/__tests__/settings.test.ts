import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigError, loadConfig, redactedConfig, SECRET_VARIABLES } from '../../../config.ts'
import { createRunnerCa } from '../../../modules/runners/providers/runner-ca.ts'
import { addressOf, DEFAULT_MODELS, labelOf, TRIAL_SECRETS } from '../settings.ts'

const KEY = Buffer.alloc(32, 7).toString('base64')
const NEEDED = { DATABASE_URL: 'postgres://nexgile_app:x@127.0.0.1:5442/nexgile', PLATFORM_MASTER_KEY: KEY, PLATFORM_UNSUBSCRIBE_KEY: KEY }
const MADE_UP = {
  STUDIO_TRIALS_PROVIDER: 'made-up', STUDIO_TRIALS_ADDRESS: 'http://trials.localhost:4100', STUDIO_TRIALS_PLACE: 'This computer', STUDIO_TRIALS_MODEL_KEY: 'made-up-key',
  STUDIO_TRIALS_DATABASE: 'postgres://postgres@127.0.0.1:5432/postgres',
}
const load = (more: Record<string, string | undefined> = {}) => loadConfig({ ...NEEDED, ...MADE_UP, ...more })
const problems = (more: Record<string, string | undefined>): string[] => {
  try {
    load(more)
    return []
  } catch (err) {
    if (err instanceof ConfigError) return err.problems.map((one) => one.split(':')[0]!)
    throw err
  }
}

describe('the settings of the trials', () => {
  test('without a provider there are none, whatever else is set', () => {
    for (const provider of [undefined, '', 'none', ' none ']) expect(load({ STUDIO_TRIALS_PROVIDER: provider, STUDIO_TRIALS_DAYS: 'x' }).trials).toBeNull()
    expect(loadConfig(NEEDED).trials).toBeNull()
  })

  test('what is usual', () => {
    const { trials } = load()
    expect(trials).toMatchObject({ provider: 'made-up', runners: null, address: { protocol: 'http:', host: 'trials.localhost:4100' }, days: 14, limitUsd: 20, idleMinutes: 30, most: 20, hourUsd: 0.03, operators: [] })
    expect(trials!.models).toEqual({
      address: 'https://api.anthropic.com', key: 'made-up-key',
      list: [{ role: 'main', model: 'claude-sonnet-5-6', inputUsd: 2, outputUsd: 10 }, { role: 'reserve', model: 'claude-opus-5-6', inputUsd: 4, outputUsd: 20 }, { role: 'small', model: 'claude-haiku-5-5', inputUsd: 0.5, outputUsd: 2.5 }],
    })
    expect(load({ STUDIO_TRIALS_MODELS: DEFAULT_MODELS }).trials).toEqual(trials)
  })

  test('each wrong one is named', () => {
    const cases: [string, string | undefined][] = [
      ['PROVIDER', 'docker'], ['ADDRESS', undefined], ['ADDRESS', 'trials.example.com'], ['ADDRESS', 'http://trials.example.com'], ['ADDRESS', 'https://127.0.0.1'], ['ADDRESS', 'https://[::1]'], ['ADDRESS', 'https://trials.example.com/x'], ['ADDRESS', 'https://a:b@trials.example.com'],
      ['PLACE', undefined], ['PLACE', 'x'.repeat(101)], ['DAYS', '0'], ['DAYS', '91'], ['DAYS', '1.5'], ['DAYS', 'x'], ['LIMIT_USD', '0'], ['LIMIT_USD', '-1'], ['LIMIT_USD', 'Infinity'], ['IDLE_MINUTES', '4'], ['MOST', '0'], ['HOUR_USD', '-1'],
      ['OPERATORS', 'somebody'], ['MODEL_ADDRESS', 'http://'], ['MODEL_ADDRESS', 'ftp://models.example.com'], ['MODEL_KEY', undefined], ['MODEL_KEY', 'short'], ['MODEL_KEY', 'with a space'],
      ['MODELS', 'main=claude-sonnet-5-6'], ['MODELS', 'small=claude-haiku-5-5:1:5'], ['MODELS', 'main=a:1:5,main=b:1:5'], ['MODELS', 'main=a:-1:5'], ['DATABASE', undefined], ['DATABASE', 'mysql://127.0.0.1/x'],
    ]
    for (const [name, value] of cases) expect([name, value, problems({ [`STUDIO_TRIALS_${name}`]: value })]).toEqual([name, value, [`STUDIO_TRIALS_${name}`]])
    expect(() => load({ STUDIO_TRIALS_DAY: '3' })).toThrow('STUDIO_TRIALS_DAY is not a setting of the Runtimes for trials')
  })

  test('addresses of operators are compared in small letters, each once', () => {
    expect(load({ STUDIO_TRIALS_OPERATORS: ' Olga@Nexgile.test, olga@nexgile.test,,otto@nexgile.test' }).trials!.operators).toEqual(['olga@nexgile.test', 'otto@nexgile.test'])
  })

  test('no secret is in what the program says about its settings', () => {
    for (const name of TRIAL_SECRETS) expect(SECRET_VARIABLES as readonly string[]).toContain(name)
    const said = JSON.stringify(redactedConfig(load({ STUDIO_TRIALS_DATABASE: 'postgres://postgres:very-secret@127.0.0.1:5432/postgres', STUDIO_TRIALS_OPERATORS: 'olga@nexgile.test' })))
    for (const secret of ['made-up-key', 'very-secret', 'olga@nexgile.test']) expect(said).not.toContain(secret)
  })
})

describe('on real machines', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trials-'))
  const file = (name: string, text: string) => (writeFileSync(join(dir, name), text), join(dir, name))
  const ca = createRunnerCa({ commonName: 'the authority of the trials (test)' })
  const digest = `@sha256:${'d'.repeat(64)}`
  const staging: Record<string, string | undefined> = {
    ...NEEDED, NEXGILE_ENV: 'staging', NEXGILE_CLOUD: 'fly', DATABASE_SYSTEM_URL: 'postgres://nexgile_system:x@db.example.com:5432/nexgile?sslmode=verify-full', PLATFORM_MAX_RUNNING_RUNNERS: '10', PLATFORM_SMTP_URL: 'smtps://u:p@mail.example.com', PLATFORM_EMAIL_FROM: 'Nexgile <no-reply@example.com>',
    DATABASE_URL: 'postgres://nexgile_app:x@db.example.com:5432/nexgile?sslmode=verify-full', PLATFORM_PUBLIC_URL: 'https://app.staging.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32), PLATFORM_EDGE_SECRET: 'e'.repeat(32),
    STUDIO_TRIALS_PROVIDER: 'fly-machines', STUDIO_TRIALS_ADDRESS: 'https://trials.example.net', STUDIO_TRIALS_PLACE: 'Europe (Frankfurt)', STUDIO_TRIALS_MODEL_KEY: 'made-up-key', STUDIO_TRIALS_IMAGE: `registry.fly.io/nexgile-trials${digest}`,
    STUDIO_TRIALS_RUNNER_FLY_API_TOKEN_FILE: file('token', 'token-of-the-trials\n'), STUDIO_TRIALS_RUNNER_FLY_APP: 'nexgile-trials', STUDIO_TRIALS_RUNNER_FLY_EGRESS_APP: 'nexgile-trials-egress', STUDIO_TRIALS_RUNNER_FLY_REGION: 'fra',
    STUDIO_TRIALS_RUNNER_FLY_PLATFORM_URL: 'https://nexgile-staging-api.internal:8081', STUDIO_TRIALS_RUNNER_TLS_CA_FILE: file('ca.pem', ca.certPem), STUDIO_TRIALS_RUNNER_TLS_CA_KEY_FILE: file('key.pem', ca.keyPem),
  }
  const workspaces = Object.fromEntries(Object.entries(staging).filter(([name]) => name.startsWith('STUDIO_TRIALS_RUNNER_')).map(([name, value]) => [name.slice('STUDIO_TRIALS_'.length), value]))
  const wrong = (more: Record<string, string | undefined>): string => {
    try {
      loadConfig({ ...staging, ...more })
      return ''
    } catch (err) {
      return err instanceof ConfigError ? err.problems.join('\n') : String(err)
    }
  }

  test('they have an app, a token and an image of their own, and the workspaces keep theirs', () => {
    expect(wrong({})).toBe('')
    const alone = loadConfig(staging)
    expect(alone.trials!.runners).toMatchObject({ provider: 'fly-machines', image: `registry.fly.io/nexgile-trials${digest}`, fly: { runnersApp: 'nexgile-trials', egressApp: 'nexgile-trials-egress', region: 'fra' } })
    expect(alone.runners.provider).toBeNull()
    const both = loadConfig({ ...staging, ...workspaces, RUNNER_PROVIDER: 'fly-machines', RUNNER_IMAGE: `registry.fly.io/workspaces${digest}`, RUNNER_FLY_APP: 'nexgile-workspaces', RUNNER_FLY_EGRESS_APP: 'nexgile-workspaces-egress' })
    expect([both.runners.fly!.runnersApp, both.trials!.runners!.fly!.runnersApp, both.trials!.runners!.image]).toEqual(['nexgile-workspaces', 'nexgile-trials', `registry.fly.io/nexgile-trials${digest}`])
  })

  test('never the app of the workspaces: each of the two removes what it does not know', () => {
    expect(wrong({ ...workspaces, RUNNER_PROVIDER: 'fly-machines', RUNNER_IMAGE: `registry.fly.io/workspaces${digest}` })).toBe('STUDIO_TRIALS_RUNNER_FLY_APP: is the place of the workspaces. The trials need one of their own')
  })

  test('what is missing is named as it is written', () => {
    expect(wrong({ STUDIO_TRIALS_RUNNER_FLY_APP: undefined })).toStartWith('STUDIO_TRIALS_RUNNER_FLY_APP: required')
    expect(wrong({ STUDIO_TRIALS_IMAGE: 'registry.fly.io/nexgile-trials:latest' })).toStartWith('STUDIO_TRIALS_IMAGE: is needed')
    expect(wrong({ STUDIO_TRIALS_DATABASE: 'postgres://127.0.0.1/x' })).toStartWith('STUDIO_TRIALS_DATABASE: is only for made-up')
  })

  test('outside of a developer\'s machine: no made-up place, no plain address, and never a domain that is ours', () => {
    expect(wrong({ STUDIO_TRIALS_PROVIDER: 'made-up' })).toBe('STUDIO_TRIALS_PROVIDER: made-up is for development and tests, and is refused in staging')
    for (const address of ['http://trials.localhost', 'http://trials.example.net', 'https://app.staging.example.com', 'https://staging.example.com', 'https://example.com', 'https://trials.example.com', 'https://trials.app.staging.example.com']) expect([address, wrong({ STUDIO_TRIALS_ADDRESS: address }).split(':')[0]]).toEqual([address, 'STUDIO_TRIALS_ADDRESS'])
  })
})

describe('the address of a trial', () => {
  const at = { address: { protocol: 'https:' as const, host: 'trials.example.com' } }
  const label = 'abcdefghij0123456789'

  test('is its label in front of ours, and is read back', () => {
    expect(addressOf(at, label)).toBe(`https://${label}.trials.example.com`)
    expect(labelOf(at, `${label}.trials.example.com`)).toBe(label)
    expect(labelOf(at, `${label.toUpperCase()}.Trials.Example.com`)).toBe(label)
  })

  test('one that no trial can have is still ours, and every other one is not', () => {
    for (const host of ['www.trials.example.com', `a.${label}.trials.example.com`, '.trials.example.com', `${label}x.trials.example.com`]) expect([host, labelOf(at, host)]).toEqual([host, ''])
    for (const host of [null, '', 'trials.example.com', 'example.com', `${label}.trials.example.com.evil.test`, `${label}.mytrials.example.com`, `${label}.trials.example.com:8443`]) expect([host, labelOf(at, host)]).toEqual([host, null])
  })
})
