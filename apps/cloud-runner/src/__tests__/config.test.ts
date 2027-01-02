/**
 * RUN-01 step 3: the runner configuration. Every required variable, every refusal (exit 78 in the
 * entry point), no value ever printed, and no engine import in config.ts.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readRunnerConfig, RunnerConfigError, REPO_ROOT } from '../config.ts'

const WS = '11111111-2222-4333-8444-555555555555'
const RID = '66666666-7777-4888-8999-aaaaaaaaaaaa'

const dev = (extra: Record<string, string | undefined> = {}) => ({
  NEXGILE_RUNNER_MODE: 'dev',
  NEXGILE_RUNNER_DEV_TOKEN_FILE: '/tmp/runner-dev-token',
  NEXGILE_CONFIG_DIR: '/tmp/runner-cfg',
  NEXGILE_WORKSPACE_ROOT: '/tmp/runner-ws',
  HOME: '/tmp/runner-home',
  ...extra,
})

const platform = (extra: Record<string, string | undefined> = {}) => ({
  NEXGILE_RUNNER_MODE: 'platform',
  NEXGILE_ENV: 'development',
  NEXGILE_WORKSPACE_ID: WS,
  NEXGILE_RUNNER_ID: RID,
  NEXGILE_PLATFORM_URL: 'http://127.0.0.1:4101',
  NEXGILE_RUNNER_TOKEN_ISSUER: 'http://localhost:4100',
  ...extra,
})

function problems(env: Record<string, string | undefined>): string[] {
  try {
    readRunnerConfig(env)
  } catch (error) {
    if (error instanceof RunnerConfigError) return error.problems
    throw error
  }
  return []
}

describe('dev mode', () => {
  it('reads the minimum dev configuration with the contract defaults', () => {
    const cfg = readRunnerConfig(dev())
    expect(cfg.mode).toBe('dev')
    expect(cfg.environment).toBe('development')
    expect(cfg.workspaceId).toBe('dev')
    expect(cfg.runnerId).toBe('dev-runner')
    expect(cfg.configDir).toBe(resolve('/tmp/runner-cfg'))
    expect(cfg.workspaceRoot).toBe(resolve('/tmp/runner-ws'))
    expect(cfg.homeDir).toBe(resolve('/tmp/runner-home'))
    expect(cfg.devTokenFile).toBe(resolve('/tmp/runner-dev-token'))
    expect(cfg.rpcHost).toBe('127.0.0.1')
    expect(cfg.rpcPort).toBe(9100)
    expect(cfg.healthHost).toBe('127.0.0.1')
    expect(cfg.healthPort).toBe(9101)
    expect(cfg.allowedOrigins).toEqual([])
    expect(cfg.shutdownMs).toBe(25_000)
    expect(cfg.maxClients).toBe(50)
    expect(cfg.maxTurnMinutes).toBe(240)
    expect(cfg.platformUrl).toBeUndefined()
    expect(cfg.credentialFile).toBeUndefined()
    expect(cfg.bundledAssetsRoot).toBe(join(REPO_ROOT, 'packages', 'agent-resources'))
    expect(cfg.testHandlers).toBe(false)
  })

  it('defaults NEXGILE_BUNDLED_ASSETS_ROOT to the folder that holds the agent files (FND-05)', () => {
    const root = readRunnerConfig(dev()).bundledAssetsRoot
    for (const folder of ['docs', 'permissions', 'skills', 'scripts']) {
      expect(existsSync(join(root, 'resources', folder)), folder).toBe(true)
    }
    expect(existsSync(join(root, 'resources', 'config-defaults.json'))).toBe(true)
  })

  it('names each missing dev variable', () => {
    for (const name of ['NEXGILE_CONFIG_DIR', 'NEXGILE_WORKSPACE_ROOT', 'NEXGILE_RUNNER_DEV_TOKEN_FILE']) {
      const p = problems(dev({ [name]: undefined }))
      expect(p).toHaveLength(1)
      expect(p[0]).toStartWith(`${name} is required in dev mode`)
    }
  })

  it('is refused on staging and production', () => {
    for (const env of ['staging', 'production']) {
      expect(problems(dev({ NEXGILE_ENV: env }))).toContain(`NEXGILE_RUNNER_MODE=dev is refused when NEXGILE_ENV is ${env}`)
    }
    expect(problems(dev({ NEXGILE_ENV: 'test' }))).toEqual([])
  })

  it('needs the credential file when it calls a platform', () => {
    expect(problems(dev({ NEXGILE_PLATFORM_URL: 'http://127.0.0.1:4101' }))).toEqual(['NEXGILE_RUNNER_CREDENTIAL_FILE is required in dev mode when NEXGILE_PLATFORM_URL is set'])
    const cfg = readRunnerConfig(dev({ NEXGILE_PLATFORM_URL: 'http://127.0.0.1:4101/', NEXGILE_RUNNER_CREDENTIAL_FILE: '/tmp/fake-platform/credential' }))
    expect(cfg.platformUrl).toBe('http://127.0.0.1:4101')
    expect(cfg.credentialFile).toBe(resolve('/tmp/fake-platform/credential'))
  })
})

describe('SHW-6: other places for what a workspace fetches when somebody asks for it', () => {
  const places = { NEXGILE_RUNNER_LAYERS_URL: 'https://mirror.example/layers/', NEXGILE_RUNNER_EXTENSION_STORE_URL: 'https://store.example' }

  it('takes https addresses, and none by itself', () => {
    expect(readRunnerConfig(dev(places))).toMatchObject({ layersUrl: 'https://mirror.example/layers', extensionStoreUrl: 'https://store.example' })
    const without = readRunnerConfig(dev())
    expect([without.layersUrl, without.extensionStoreUrl]).toEqual([undefined, undefined])
  })

  it('takes http only on a machine of a developer', () => {
    const local = { NEXGILE_RUNNER_LAYERS_URL: 'http://host.docker.internal:4120/_dev/layers' }
    expect(problems(dev(local))).toEqual([])
    expect(problems(platform({ HOME: '/data/home', ...local, NEXGILE_ENV: 'production' }))).toContain('NEXGILE_RUNNER_LAYERS_URL must be an https address')
  })
})

describe('runners that share one machine', () => {
  it('only when the platform says so, wherever they are deployed', () => {
    expect(readRunnerConfig(dev())).not.toHaveProperty('sharesMachine')
    expect(readRunnerConfig(dev({ NEXGILE_RUNNER_SHARES_MACHINE: '0' }))).not.toHaveProperty('sharesMachine')
    expect(readRunnerConfig(dev({ NEXGILE_RUNNER_SHARES_MACHINE: '1' })).sharesMachine).toBe(true)
    expect(problems(platform({ HOME: '/data/home', NEXGILE_RUNNER_SHARES_MACHINE: '1', NEXGILE_ENV: 'production' })).join()).not.toContain('SHARES_MACHINE')
  })
})

describe('MCH-8: phones on trial', () => {
  const madeUp = { NEXGILE_RUNNER_PHONES_ON_TRIAL: 'made-up', NEXGILE_RUNNER_LAYERS_URL: 'http://host.docker.internal:4120/_dev/layers' }

  it('two kinds, and none by itself', () => {
    expect(readRunnerConfig(dev(madeUp)).phonesOnTrial).toBe('made-up')
    expect(readRunnerConfig(dev({ NEXGILE_RUNNER_PHONES_ON_TRIAL: 'without-kvm' })).phonesOnTrial).toBe('without-kvm')
    expect(readRunnerConfig(dev())).not.toHaveProperty('phonesOnTrial')
  })

  it('refuses another value, made-up phones from nowhere, and both where the runner is deployed', () => {
    expect(problems(dev({ NEXGILE_RUNNER_PHONES_ON_TRIAL: 'yes' }))).toContain('NEXGILE_RUNNER_PHONES_ON_TRIAL must be made-up or without-kvm')
    expect(problems(dev({ NEXGILE_RUNNER_PHONES_ON_TRIAL: 'made-up' }))).toContain('NEXGILE_RUNNER_PHONES_ON_TRIAL=made-up needs NEXGILE_RUNNER_LAYERS_URL')
    for (const environment of ['staging', 'production']) {
      expect(problems(platform({ HOME: '/data/home', NEXGILE_RUNNER_PHONES_ON_TRIAL: 'without-kvm', NEXGILE_ENV: environment }))).toContain(`NEXGILE_RUNNER_PHONES_ON_TRIAL is refused when NEXGILE_ENV is ${environment}`)
    }
  })
})

describe('platform mode', () => {
  it('reads the platform configuration and derives the JWKS URL', () => {
    const cfg = readRunnerConfig(platform({ NEXGILE_RUNNER_DATA_DIR: '/srv/data', HOME: '/srv/data/home' }))
    expect(cfg.workspaceId).toBe(WS)
    expect(cfg.runnerId).toBe(RID)
    expect(cfg.jwksUrl).toBe('http://127.0.0.1:4101/internal/v1/jwks.json')
    expect(cfg.tokenIssuer).toBe('http://localhost:4100')
    expect(cfg.credentialFile).toBe('/run/nexgile/runner-credential')
    expect(cfg.dataDir).toBe(resolve('/srv/data'))
    expect(cfg.configDir).toBe(resolve('/srv/data/config'))
    expect(cfg.workspaceRoot).toBe(resolve('/srv/data/workspace'))
    expect(cfg.homeDir).toBe(resolve('/srv/data/home'))
  })

  it('names every missing platform variable, and only the name', () => {
    const p = problems({ NEXGILE_RUNNER_MODE: 'platform', HOME: '/data/home' })
    expect(p).toContain('NEXGILE_WORKSPACE_ID is required in platform mode')
    expect(p).toContain('NEXGILE_RUNNER_ID is required in platform mode')
    expect(p).toContain('NEXGILE_PLATFORM_URL is required in platform mode')
    expect(p).toContain('NEXGILE_RUNNER_TOKEN_ISSUER is required in platform mode')
    const only = problems(platform({ NEXGILE_WORKSPACE_ID: undefined, HOME: '/data/home' }))
    expect(only).toEqual(['NEXGILE_WORKSPACE_ID is required in platform mode'])
  })

  it('wants uuids for the workspace and runner ids (PLT-09 ws and rid)', () => {
    expect(problems(platform({ NEXGILE_WORKSPACE_ID: 'acme', HOME: '/data/home' }))).toEqual(['NEXGILE_WORKSPACE_ID must be a workspace id (uuid)'])
    expect(problems(platform({ NEXGILE_RUNNER_ID: 'runner-1', HOME: '/data/home' }))).toEqual(['NEXGILE_RUNNER_ID must be a runner instance id (uuid)'])
  })

  it('needs TLS on staging and production, not in development or test', () => {
    for (const env of ['staging', 'production']) {
      expect(problems(platform({ NEXGILE_ENV: env, HOME: '/data/home' }))).toEqual([`NEXGILE_RPC_TLS_CERT and NEXGILE_RPC_TLS_KEY are required in platform mode when NEXGILE_ENV is ${env}`])
    }
    expect(problems(platform({ NEXGILE_ENV: 'test', HOME: '/data/home' }))).toEqual([])
  })

  it('accepts readable TLS files and refuses half a pair or an unreadable file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'runner-cfg-tls-'))
    writeFileSync(join(dir, 'cert.pem'), 'cert')
    writeFileSync(join(dir, 'key.pem'), 'key')
    const cfg = readRunnerConfig(platform({ NEXGILE_ENV: 'production', HOME: '/data/home', NEXGILE_RPC_TLS_CERT: join(dir, 'cert.pem'), NEXGILE_RPC_TLS_KEY: join(dir, 'key.pem') }))
    expect(cfg.tls).toEqual({ cert: join(dir, 'cert.pem'), key: join(dir, 'key.pem') })
    expect(problems(platform({ HOME: '/data/home', NEXGILE_RPC_TLS_CERT: join(dir, 'cert.pem') }))).toEqual(['NEXGILE_RPC_TLS_CERT and NEXGILE_RPC_TLS_KEY must be set together'])
    expect(problems(platform({ HOME: '/data/home', NEXGILE_RPC_TLS_CERT: join(dir, 'cert.pem'), NEXGILE_RPC_TLS_KEY: join(dir, 'missing.pem') }))).toEqual(['NEXGILE_RPC_TLS_KEY names a file the runner cannot read'])
  })

  it('keeps the folders on the volume in every environment (RUN-04)', () => {
    const tls = (() => {
      const dir = mkdtempSync(join(tmpdir(), 'runner-cfg-tls-'))
      writeFileSync(join(dir, 'c'), 'c')
      writeFileSync(join(dir, 'k'), 'k')
      return { NEXGILE_RPC_TLS_CERT: join(dir, 'c'), NEXGILE_RPC_TLS_KEY: join(dir, 'k') }
    })()
    const outside = { NEXGILE_CONFIG_DIR: '/tmp/runner-cfg', HOME: '/tmp/runner-home', NEXGILE_WORKSPACE_ROOT: '/tmp/runner-ws' }
    expect(problems(platform({ NEXGILE_ENV: 'production', ...tls, ...outside }))).toEqual([
      'NEXGILE_CONFIG_DIR must be inside NEXGILE_RUNNER_DATA_DIR',
      'HOME must be inside NEXGILE_RUNNER_DATA_DIR',
      'NEXGILE_WORKSPACE_ROOT must be inside NEXGILE_RUNNER_DATA_DIR',
    ])
    expect(problems(platform({ NEXGILE_RUNNER_DATA_DIR: '/srv/data', ...outside }))).toHaveLength(3)
    // Development and test too: the volume's identity and lease cover only what is inside it.
    expect(problems(platform({ NEXGILE_ENV: 'development', ...outside }))).toEqual([
      'NEXGILE_CONFIG_DIR must be inside NEXGILE_RUNNER_DATA_DIR',
      'HOME must be inside NEXGILE_RUNNER_DATA_DIR',
      'NEXGILE_WORKSPACE_ROOT must be inside NEXGILE_RUNNER_DATA_DIR',
    ])
    expect(problems(platform({ NEXGILE_RUNNER_DATA_DIR: '/srv/data', NEXGILE_CONFIG_DIR: '/srv/data', HOME: '/srv/data/home' }))).toContain('NEXGILE_CONFIG_DIR must be a folder inside NEXGILE_RUNNER_DATA_DIR, not the folder itself')
    expect(readRunnerConfig(platform({ HOME: '/data/home' }))).toMatchObject({ claimVolume: true, warnings: [] })
  })

  it('claims the volume in dev mode only when NEXGILE_RUNNER_DATA_DIR is set, and holds that dev volume to the same rule', () => {
    expect(readRunnerConfig(dev()).claimVolume).toBe(false)
    const d = { NEXGILE_RUNNER_DATA_DIR: '/tmp/runner-data', NEXGILE_CONFIG_DIR: '/tmp/runner-data/config', NEXGILE_WORKSPACE_ROOT: '/tmp/runner-data/workspace', HOME: '/tmp/runner-data/home' }
    expect(readRunnerConfig(dev(d)).claimVolume).toBe(true)
    expect(problems(dev({ ...d, HOME: '/tmp/elsewhere' }))).toEqual(['HOME must be inside NEXGILE_RUNNER_DATA_DIR'])
  })

  it('reads the dev data key file in dev mode only (RUN-04)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'runner-cfg-key-'))
    writeFileSync(join(dir, 'key'), 'k')
    expect(readRunnerConfig(dev({ NEXGILE_RUNNER_DEV_DATA_KEY_FILE: join(dir, 'key') })).devDataKeyFile).toBe(join(dir, 'key'))
    expect(problems(dev({ NEXGILE_RUNNER_DEV_DATA_KEY_FILE: join(dir, 'missing') }))).toEqual(['NEXGILE_RUNNER_DEV_DATA_KEY_FILE names a file the runner cannot read'])
    expect(problems(platform({ HOME: '/data/home', NEXGILE_RUNNER_DEV_DATA_KEY_FILE: join(dir, 'key') }))).toEqual(['NEXGILE_RUNNER_DEV_DATA_KEY_FILE is only for NEXGILE_RUNNER_MODE=dev (platform mode gets its key from the platform)'])
    // Dev mode itself is refused on staging and production, so no runner there goes without a key
    expect(problems(dev({ NEXGILE_ENV: 'production' }))).toContain('NEXGILE_RUNNER_MODE=dev is refused when NEXGILE_ENV is production')
  })

  it('scales the volume and key times in development and test only', () => {
    expect(readRunnerConfig(platform({ HOME: '/data/home' })).timeScale).toBe(1)
    expect(readRunnerConfig(platform({ HOME: '/data/home', NEXGILE_RUNNER_TEST_TIME_SCALE: '0.05' })).timeScale).toBe(0.05)
    for (const bad of ['0', '2', 'fast', '-1']) {
      expect(problems(platform({ HOME: '/data/home', NEXGILE_RUNNER_TEST_TIME_SCALE: bad }))).toEqual(['NEXGILE_RUNNER_TEST_TIME_SCALE must be a number from 0.001 to 1'])
    }
    expect(problems(platform({ NEXGILE_ENV: 'staging', HOME: '/data/home', NEXGILE_RUNNER_TEST_TIME_SCALE: '0.5' }))).toContain('NEXGILE_RUNNER_TEST_TIME_SCALE is refused when NEXGILE_ENV is staging')
  })

  it('refuses the dev token file and the test handlers where they do not belong', () => {
    expect(problems(platform({ HOME: '/data/home', NEXGILE_RUNNER_DEV_TOKEN_FILE: '/tmp/t' }))).toEqual(['NEXGILE_RUNNER_DEV_TOKEN_FILE is only for NEXGILE_RUNNER_MODE=dev'])
    expect(readRunnerConfig(platform({ HOME: '/data/home', NEXGILE_RUNNER_TEST_HANDLERS: '1' })).testHandlers).toBe(true)
    expect(problems(platform({ NEXGILE_ENV: 'staging', HOME: '/data/home', NEXGILE_RUNNER_TEST_HANDLERS: '1' }))).toContain('NEXGILE_RUNNER_TEST_HANDLERS is refused when NEXGILE_ENV is staging')
  })
})

describe('every value is checked and never printed', () => {
  const secretish = 'S3CRET-VALUE-do-not-print'
  const cases: Array<[Record<string, string>, string]> = [
    [{ NEXGILE_RUNNER_MODE: secretish }, 'NEXGILE_RUNNER_MODE must be platform or dev'],
    [{ NEXGILE_ENV: secretish }, 'NEXGILE_ENV must be one of development, test, staging, production'],
    [{ NEXGILE_RPC_PORT: secretish }, 'NEXGILE_RPC_PORT must be a whole number from 0 to 65535'],
    [{ NEXGILE_RPC_PORT: '70000' }, 'NEXGILE_RPC_PORT must be a whole number from 0 to 65535'],
    [{ NEXGILE_HEALTH_PORT: '-1' }, 'NEXGILE_HEALTH_PORT must be a whole number from 0 to 65535'],
    [{ NEXGILE_RUNNER_SHUTDOWN_MS: '10' }, 'NEXGILE_RUNNER_SHUTDOWN_MS must be a whole number from 1000 to 600000'],
    [{ NEXGILE_RUNNER_MAX_CLIENTS: '0' }, 'NEXGILE_RUNNER_MAX_CLIENTS must be a whole number from 1 to 10000'],
    [{ NEXGILE_RUNNER_MAX_TURN_MINUTES: '0' }, 'NEXGILE_RUNNER_MAX_TURN_MINUTES must be a whole number from 1 to 1440'],
    [{ NEXGILE_RUNNER_MAX_TURN_MINUTES: '1441' }, 'NEXGILE_RUNNER_MAX_TURN_MINUTES must be a whole number from 1 to 1440'],
    [{ NEXGILE_RUNNER_MAX_TURN_MINUTES: secretish }, 'NEXGILE_RUNNER_MAX_TURN_MINUTES must be a whole number from 1 to 1440'],
    [{ NEXGILE_RUNNER_LAYERS_URL: secretish }, 'NEXGILE_RUNNER_LAYERS_URL must be an https address'],
    [{ NEXGILE_RUNNER_EXTENSION_STORE_URL: `ftp://${secretish}.example` }, 'NEXGILE_RUNNER_EXTENSION_STORE_URL must be an https address'],
    [{ NEXGILE_RPC_HOST: `http://${secretish}` }, 'NEXGILE_RPC_HOST must be an address or host name'],
    [{ NEXGILE_RUNNER_ALLOWED_ORIGINS: `https://ok.example,https://${secretish}.example/path` }, 'NEXGILE_RUNNER_ALLOWED_ORIGINS must be a comma-separated list of origins (scheme, host and port; no path)'],
    [{ NEXGILE_CONFIG_DIR: `relative/${secretish}` }, 'NEXGILE_CONFIG_DIR must be an absolute path'],
    [{ NEXGILE_WORKSPACE_ROOT: `./${secretish}` }, 'NEXGILE_WORKSPACE_ROOT must be an absolute path'],
    [{ NEXGILE_RUNNER_DEV_TOKEN_FILE: secretish }, 'NEXGILE_RUNNER_DEV_TOKEN_FILE must be an absolute path'],
    [{ NEXGILE_PLATFORM_URL: `ftp://${secretish}`, NEXGILE_RUNNER_CREDENTIAL_FILE: '/tmp/c' }, 'NEXGILE_PLATFORM_URL must be an http or https URL'],
    [{ NEXGILE_RUNNER_TEST_HANDLERS: secretish }, 'NEXGILE_RUNNER_TEST_HANDLERS must be 1 or 0'],
    [{ NEXGILE_RPC_PORT: '9100', NEXGILE_HEALTH_PORT: '9100' }, 'NEXGILE_HEALTH_PORT must differ from NEXGILE_RPC_PORT'],
    [{ NEXGILE_WORKSPACE_ROOT: '/tmp/runner-cfg/ws' }, 'NEXGILE_WORKSPACE_ROOT and NEXGILE_CONFIG_DIR must not be inside one another'],
  ]
  for (const [env, problem] of cases) {
    it(`${Object.keys(env).join(' + ')}: ${problem}`, () => {
      const p = problems(dev(env))
      expect(p).toContain(problem)
      expect(p.join('\n')).not.toContain(secretish)
    })
  }

  it('keeps distinct allowed origins in their canonical form', () => {
    const cfg = readRunnerConfig(dev({ NEXGILE_RUNNER_ALLOWED_ORIGINS: 'http://localhost:5180, https://app.example.com,http://localhost:5180' }))
    expect(cfg.allowedOrigins).toEqual(['http://localhost:5180', 'https://app.example.com'])
  })

  it('reads the runners that ended before it (#591)', () => {
    const [a, b] = ['01970000-0000-7000-8000-0000000000e1', '01970000-0000-7000-8000-0000000000e2']
    expect(readRunnerConfig(platform()).endedRunnerIds).toEqual([])
    // Never itself: its own lease is refreshed, not taken over
    expect(readRunnerConfig(platform({ NEXGILE_RUNNER_ENDED_IDS: `${a!.toUpperCase()}, ${b},${RID}` })).endedRunnerIds).toEqual([a!, b!])
    expect(problems(platform({ NEXGILE_RUNNER_ENDED_IDS: 'runner-1' }))).toEqual(['NEXGILE_RUNNER_ENDED_IDS must be runner instance ids (uuid), separated by commas'])
  })

  it('reads the workspace of which the volume is a copy (MCH-1): another one, or none', () => {
    const of = '01970000-0000-7000-8000-0000000000c1'
    expect(readRunnerConfig(platform()).copyOf).toBeNull()
    expect(readRunnerConfig(platform({ NEXGILE_RUNNER_COPY_OF: of.toUpperCase() })).copyOf).toBe(of)
    expect(problems(platform({ NEXGILE_RUNNER_COPY_OF: 'workspace-1' }))).toEqual(['NEXGILE_RUNNER_COPY_OF must be a workspace id (uuid)'])
    expect(problems(platform({ NEXGILE_RUNNER_COPY_OF: platform().NEXGILE_WORKSPACE_ID }))).toEqual(['NEXGILE_RUNNER_COPY_OF must be another workspace than NEXGILE_WORKSPACE_ID'])
  })

  it('reads which build the disk is a copy of (MCH-3)', () => {
    const [build, builder] = ['01970000-0000-7000-8000-0000000000b1', '01970000-0000-7000-8000-0000000000b2']
    expect(readRunnerConfig(platform()).volumeFrom).toBeUndefined()
    expect(readRunnerConfig(platform({ NEXGILE_RUNNER_VOLUME_FROM: `${build}/${builder!.toUpperCase()}` })).volumeFrom).toEqual({ buildId: build!, workspaceId: builder! })
    for (const wrong of [build!, `${build}/`, `${build}/x`, `${build}/${builder}/x`, '/']) {
      expect(problems(platform({ NEXGILE_RUNNER_VOLUME_FROM: wrong }))).toEqual(['NEXGILE_RUNNER_VOLUME_FROM must be a build id and a workspace id (uuid), separated by a slash'])
    }
  })

  it('reads the turn time limit (OPS-13): 1 to 1,440 minutes', () => {
    expect(readRunnerConfig(dev({ NEXGILE_RUNNER_MAX_TURN_MINUTES: '1' })).maxTurnMinutes).toBe(1)
    expect(readRunnerConfig(dev({ NEXGILE_RUNNER_MAX_TURN_MINUTES: '1440' })).maxTurnMinutes).toBe(1440)
  })
})

describe('the browser network (RUN-06)', () => {
  const secret = 'b7Q2xK9mVn4Lp8Rt3Ws6Yz1Ac5De0FgHj' // gitleaks:allow: a test value, not a secret (OPS-05)
  it('defaults to the allow-list, with no gateway outside a container', () => {
    expect(readRunnerConfig(dev()).browser).toEqual({ mode: 'allowlist', gateway: null, browsePort: 3129 })
  })

  it('takes HTTPS_PROXY as the gateway (credentials and path kept in the URL as given)', () => {
    expect(readRunnerConfig(dev({ HTTPS_PROXY: 'http://egress:3128' })).browser.gateway).toEqual({ url: 'http://egress:3128/', host: 'egress', port: 3128 })
    expect(readRunnerConfig(dev({ https_proxy: '10.0.0.2:3128' })).browser.gateway).toEqual({ url: 'http://10.0.0.2:3128/', host: '10.0.0.2', port: 3128 })
    expect(readRunnerConfig(dev({ HTTPS_PROXY: 'http://[fd00::2]:3128' })).browser.gateway).toMatchObject({ host: 'fd00::2', port: 3128 })
    expect(readRunnerConfig(dev({ HTTPS_PROXY: 'http://egress' })).browser.gateway?.port).toBe(80)
  })

  it('refuses a gateway that is not http, without printing it', () => {
    for (const value of [`https://${secret}@egress:3128`, `socks5://egress:1080/${secret}`, 'http://']) {
      const p = problems(dev({ HTTPS_PROXY: value }))
      expect(p).toContain('HTTPS_PROXY must be the egress gateway as http://host:port')
      expect(p.join('\n')).not.toContain(secret)
    }
  })

  it('refuses any other mode, and an approval other than D12', () => {
    expect(problems(dev({ NEXGILE_EGRESS_BROWSE_MODE: 'open' }))).toContain('NEXGILE_EGRESS_BROWSE_MODE must be allowlist or public')
    expect(problems(dev({ NEXGILE_EGRESS_BROWSE_APPROVED: 'yes' }))).toContain('NEXGILE_EGRESS_BROWSE_APPROVED must be D12 (the decision that approves wider browser access)')
    expect(problems(dev({ NEXGILE_EGRESS_BROWSE_PORT: '0' }))).toContain('NEXGILE_EGRESS_BROWSE_PORT must be a whole number from 1 to 65535')
  })

  it('public mode stops the start (exit 78) until decision D12 is approved', () => {
    const p = problems(dev({ NEXGILE_EGRESS_BROWSE_MODE: 'public' }))
    expect(p).toContain('NEXGILE_EGRESS_BROWSE_MODE=public needs NEXGILE_EGRESS_BROWSE_APPROVED=D12: the browser reaches public hosts only once a security owner has approved decision D12')
    expect(problems(platform({ NEXGILE_RUNNER_CREDENTIAL_FILE: '/tmp/c', NEXGILE_EGRESS_BROWSE_MODE: 'public', HTTPS_PROXY: 'http://egress:3128', NEXGILE_EGRESS_BROWSE_SECRET: secret })))
      .toContain('NEXGILE_EGRESS_BROWSE_MODE=public needs NEXGILE_EGRESS_BROWSE_APPROVED=D12: the browser reaches public hosts only once a security owner has approved decision D12')
  })

  it('public mode with a gateway needs the browse secret, a random one', () => {
    const base = { NEXGILE_EGRESS_BROWSE_MODE: 'public', NEXGILE_EGRESS_BROWSE_APPROVED: 'D12', HTTPS_PROXY: 'http://egress:3128' }
    expect(problems(dev(base))).toContain('NEXGILE_EGRESS_BROWSE_MODE=public needs NEXGILE_EGRESS_BROWSE_SECRET (the gateway\'s browse listener secret)')
    for (const weak of ['short', 'a'.repeat(40), `${secret.slice(0, 20)} ${secret.slice(20)}`]) {
      const p = problems(dev({ ...base, NEXGILE_EGRESS_BROWSE_SECRET: weak }))
      expect(p).toContain('NEXGILE_EGRESS_BROWSE_SECRET must be one random value of at least 32 characters')
      expect(p.join('\n')).not.toContain(weak)
    }
    expect(readRunnerConfig(dev({ ...base, NEXGILE_EGRESS_BROWSE_SECRET: secret, NEXGILE_EGRESS_BROWSE_PORT: '3200' })).browser)
      .toEqual({ mode: 'public', gateway: { url: 'http://egress:3128/', host: 'egress', port: 3128 }, browsePort: 3200 })
    // Without a gateway (dev on a developer's machine) the browser goes direct, so no secret is needed
    expect(readRunnerConfig(dev({ NEXGILE_EGRESS_BROWSE_MODE: 'public', NEXGILE_EGRESS_BROWSE_APPROVED: 'D12' })).browser).toEqual({ mode: 'public', gateway: null, browsePort: 3129 })
  })
})

describe("the Specs agent's web reader (AGT-8)", () => {
  const secret = 'b7Q2xK9mVn4Lp8Rt3Ws6Yz1Ac5De0FgHj' // gitleaks:allow: a test value, not a secret (OPS-05)
  it('off unless NEXGILE_SPECS_WEB_SEARCH=on; any other value stops the start', () => {
    expect(readRunnerConfig(dev()).browser.specsWeb).toBeUndefined()
    expect(readRunnerConfig(dev({ NEXGILE_SPECS_WEB_SEARCH: 'off' })).browser.specsWeb).toBeUndefined()
    expect(problems(dev({ NEXGILE_SPECS_WEB_SEARCH: 'yes' }))).toContain('NEXGILE_SPECS_WEB_SEARCH must be on or off')
  })

  it('on needs decision D12 and, with a gateway, the browse secret; the agent\'s own browser keeps the allow-list', () => {
    expect(problems(dev({ NEXGILE_SPECS_WEB_SEARCH: 'on' }))).toContain('NEXGILE_SPECS_WEB_SEARCH=on needs NEXGILE_EGRESS_BROWSE_APPROVED=D12: the Specs agent reads the web only under decision D12 (ADR 0017)')
    const base = { NEXGILE_SPECS_WEB_SEARCH: 'on', NEXGILE_EGRESS_BROWSE_APPROVED: 'D12', HTTPS_PROXY: 'http://egress:3128' }
    expect(problems(dev(base))).toContain('NEXGILE_SPECS_WEB_SEARCH=on needs NEXGILE_EGRESS_BROWSE_SECRET (the gateway\'s browse listener secret)')
    const weak = problems(dev({ ...base, NEXGILE_EGRESS_BROWSE_SECRET: 'short' }))
    expect(weak).toContain('NEXGILE_EGRESS_BROWSE_SECRET must be one random value of at least 32 characters')
    expect(weak.join('\n')).not.toContain('short')
    expect(readRunnerConfig(dev({ ...base, NEXGILE_EGRESS_BROWSE_SECRET: secret })).browser)
      .toEqual({ mode: 'allowlist', gateway: { url: 'http://egress:3128/', host: 'egress', port: 3128 }, browsePort: 3129, specsWeb: true })
    // without a gateway (dev on a developer's machine) the reader goes direct with the address checks: no secret
    expect(readRunnerConfig(dev({ NEXGILE_SPECS_WEB_SEARCH: 'on', NEXGILE_EGRESS_BROWSE_APPROVED: 'D12' })).browser).toEqual({ mode: 'allowlist', gateway: null, browsePort: 3129, specsWeb: true })
  })
})

describe('AI provider settings (RUN-11)', () => {
  it('NEXGILE_DEV_ENDPOINT_HOSTS: the local stack\'s fake model in development, none in test, refused where deployed', () => {
    expect(readRunnerConfig(dev()).devEndpointHosts).toEqual(['127.0.0.1:4120', 'host.docker.internal:4120'])
    expect(readRunnerConfig(dev({ NEXGILE_ENV: 'test' })).devEndpointHosts).toEqual([])
    expect(readRunnerConfig(dev({ NEXGILE_ENV: 'test', NEXGILE_DEV_ENDPOINT_HOSTS: '127.0.0.1:4120, fake-llm:8080,127.0.0.1:4120' })).devEndpointHosts).toEqual(['127.0.0.1:4120', 'fake-llm:8080'])
    for (const environment of ['staging', 'production']) {
      expect(problems(platform({ NEXGILE_ENV: environment, HOME: '/data/home', NEXGILE_DEV_ENDPOINT_HOSTS: '127.0.0.1:4120' }))).toContain('NEXGILE_DEV_ENDPOINT_HOSTS is allowed only in development and test')
      expect(problems(platform({ NEXGILE_ENV: environment, HOME: '/data/home' }))).not.toContain('NEXGILE_DEV_ENDPOINT_HOSTS is allowed only in development and test')
    }
    const secretish = 'S3CRET-VALUE-do-not-print'
    for (const raw of ['127.0.0.1', '*.example.com:443', 'LOCALHOST:4120', `${secretish}:99999`, 'http://127.0.0.1:4120']) {
      const p = problems(dev({ NEXGILE_DEV_ENDPOINT_HOSTS: raw }))
      expect(p, raw).toContain('NEXGILE_DEV_ENDPOINT_HOSTS must be a comma list of host:port entries (lower case, with a port, no *)')
      expect(p.join('\n')).not.toContain(secretish)
    }
  })

  it('NEXGILE_TEST_ENABLED_SIGNINS: only with NEXGILE_ENV=test, and only known sign-ins', () => {
    expect(readRunnerConfig(dev()).testEnabledSignIns).toEqual([])
    expect(readRunnerConfig(dev({ NEXGILE_ENV: 'test', NEXGILE_TEST_ENABLED_SIGNINS: 'claude, copilot' })).testEnabledSignIns).toEqual(['claude', 'copilot'])
    for (const environment of ['development', 'staging', 'production']) {
      const env = environment === 'development' ? dev({ NEXGILE_TEST_ENABLED_SIGNINS: 'claude' }) : platform({ NEXGILE_ENV: environment, HOME: '/data/home', NEXGILE_TEST_ENABLED_SIGNINS: 'claude' })
      expect(problems(env), environment).toContain('NEXGILE_TEST_ENABLED_SIGNINS is allowed only when NEXGILE_ENV is test')
    }
    const p = problems(dev({ NEXGILE_ENV: 'test', NEXGILE_TEST_ENABLED_SIGNINS: 'claude,S3CRET-VALUE-do-not-print' }))
    expect(p).toContain('NEXGILE_TEST_ENABLED_SIGNINS must be a comma list of claude, chatgpt and copilot')
    expect(p.join('\n')).not.toContain('S3CRET')
  })

  it('NEXGILE_TEST_PROVIDER_STANDINS (RUN-23): provider hosts at loopback stand-ins with NEXGILE_ENV=test, at those of the computer itself in development', () => {
    expect(readRunnerConfig(dev()).testProviderStandIns.size).toBe(0)
    const standIns = readRunnerConfig(dev({ NEXGILE_ENV: 'test', NEXGILE_TEST_PROVIDER_STANDINS: 'oauth2.googleapis.com=127.0.0.1:4801, europe-west4-aiplatform.googleapis.com=127.0.0.1:4801' })).testProviderStandIns
    expect(Object.fromEntries(standIns)).toEqual({ 'oauth2.googleapis.com': 'http://127.0.0.1:4801', 'europe-west4-aiplatform.googleapis.com': 'http://127.0.0.1:4801' })
    const local = readRunnerConfig(dev({ NEXGILE_TEST_PROVIDER_STANDINS: 'api.anthropic.com=host.docker.internal:4120' })).testProviderStandIns
    expect(Object.fromEntries(local)).toEqual({ 'api.anthropic.com': 'http://host.docker.internal:4120' })
    for (const environment of ['staging', 'production']) {
      for (const at of ['127.0.0.1:4801', 'host.docker.internal:4801']) {
        expect(problems(platform({ NEXGILE_ENV: environment, HOME: '/data/home', NEXGILE_TEST_PROVIDER_STANDINS: `oauth2.googleapis.com=${at}` })), environment).toContain('NEXGILE_TEST_PROVIDER_STANDINS is allowed only when NEXGILE_ENV is test or development')
      }
    }
    // Each of the two has its own place, and no other computer is one
    for (const [environment, at] of [['test', 'host.docker.internal:4120'], ['development', '127.0.0.1:4120'], ['development', '10.0.0.5:80']]) {
      expect(problems(dev({ NEXGILE_ENV: environment, NEXGILE_TEST_PROVIDER_STANDINS: `api.anthropic.com=${at}` })).join()).toContain('NEXGILE_TEST_PROVIDER_STANDINS must be a comma list')
    }
    // Only loopback stand-ins, only host names (lower case), and the value is never printed
    for (const raw of ['oauth2.googleapis.com=10.0.0.5:80', 'oauth2.googleapis.com=127.0.0.1', 'OAuth2.googleapis.com=127.0.0.1:1', '=127.0.0.1:1', 'oauth2.googleapis.com', 'localhost=127.0.0.1:1', 'S3CRET-VALUE-do-not-print=127.0.0.1:1']) {
      const p = problems(dev({ NEXGILE_ENV: 'test', NEXGILE_TEST_PROVIDER_STANDINS: raw }))
      expect(p, raw).toContain('NEXGILE_TEST_PROVIDER_STANDINS must be a comma list of host=127.0.0.1:port entries (in development host=host.docker.internal:port)')
      expect(p.join('\n')).not.toContain('S3CRET')
    }
  })

  it('runner-settings.ts imports only the import-free address check and a type', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'providers', 'runner-settings.ts'), 'utf8')
    const imports = [...source.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map(m => m[0])
    expect(imports).toEqual([
      "import { parseAllowHosts } from '@nexgile/shared/config/cloud-endpoint-url'",
      "import type { CloudSignInKind } from '@nexgile/shared/config/provider-availability'",
    ])
    const endpointUrl = readFileSync(join(REPO_ROOT, 'packages', 'shared', 'src', 'config', 'cloud-endpoint-url.ts'), 'utf8')
    expect(endpointUrl).not.toMatch(/^import /m)
  })
})

it('config.ts imports no engine module (CONFIG_DIR must not be computed before the runner sets it)', () => {
  const source = readFileSync(join(import.meta.dir, '..', 'config.ts'), 'utf8')
  // One file of the engine is fine, as long as it imports nothing itself: then nothing else is loaded with it
  const alone = '@nexgile/shared/sandbox/own-system'
  expect(readFileSync(Bun.resolveSync(alone, import.meta.dir), 'utf8')).not.toMatch(/\bfrom ['"]|\bimport\s*['"(]|\brequire\(/)
  expect(source.replace(`'${alone}'`, '')).not.toMatch(/from ['"]@nexgile\/(shared|server-core|core)/)
  expect(source).not.toMatch(/import\(['"]@nexgile\//)
})
