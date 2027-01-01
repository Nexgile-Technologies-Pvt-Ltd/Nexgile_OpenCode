/**
 * RUN-18 step 3: test accounts typed by name in the cloud (`secrets.ts`), without a browser: where each
 * kind of value comes from on the runner, what is refused (and that nothing is read or typed then), the
 * counters and log events, and that every value typed is taken out of any text.
 */

import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import { TypedSecretError, type TypedSecretsProject } from '@nexgile/server-core/browser/typed-secrets'
import { BrowserMetrics } from '../metrics'
import {
  notInCloudError,
  projectEnvMissingError,
  redactingLog,
  secretNotSetError,
  secretsLockedError,
  slashKeyError,
  TestAccounts,
  type BrowserSecretStore,
  type SecretTypedEvent,
} from '../secrets'

const folders: string[] = []
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true })
})

const STAGING = 'https://staging.example.com'
const VALUE = 'Stg-Value-42!'
const MARKER = join(tmpdir(), `nexgile-vault-ran-${process.pid}`)

const FILE = {
  vaults: { azure: ['sh', '-c', `touch ${MARKER}; echo vault-value`] },
  environments: {
    staging: {
      kind: 'staging',
      url: STAGING,
      accounts: {
        admin: { email: 'admin@example.com', password: 'secret:staging-admin', authenticator: 'secret:staging-otp' },
        ops: { username: 'ops', password: 'env:STAGING_OPS_PASSWORD' },
        op: { username: 'op', password: 'op://Team/Staging/password' },
        azure: { username: 'az', password: 'vault:azure/staging' },
        bot: { username: 'bot', password: 'generate' },
        slash: { username: 'slash', password: 'secret:staging/admin' },
      },
    },
    production: { kind: 'production', url: 'https://app.example.com', accounts: { admin: { email: 'admin@example.com', password: 'secret:prod-admin' } } },
  },
}

function projectIn(folder: string, approved: boolean, content: unknown = FILE): TypedSecretsProject {
  return { folder, parsed: parseBrowserProjectFile(JSON.stringify(content)), approved }
}

function fakeStore(values: Record<string, string> = { 'staging-admin': VALUE, 'staging-otp': 'JBSWY3DPEHPK3PXP' }) {
  const reads: string[] = []
  let locked = false
  const store: BrowserSecretStore = {
    get: async (key) => {
      reads.push(key)
      return values[key] ?? null
    },
    locked: async () => locked,
  }
  return { store, reads, lock: (on: boolean) => { locked = on } }
}

function setup(options: { approved?: boolean; values?: Record<string, string> } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'browser-host-secrets-'))
  folders.push(folder)
  const { store, reads, lock } = fakeStore(options.values)
  const metrics = new BrowserMetrics()
  const events: SecretTypedEvent[] = []
  const accounts = new TestAccounts({ store, metrics, onTyped: event => events.push(event) })
  const project = projectIn(folder, options.approved ?? true)
  return { folder, store, reads, lock, metrics, events, accounts, project }
}

async function refusal(promise: Promise<unknown>): Promise<TypedSecretError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(TypedSecretError)
    return error as TypedSecretError
  }
  throw new Error('expected a refusal')
}

describe('typing a test account by name', () => {
  it('secret:<key> and the fill name type the stored value on the environment\'s pages, and the value is taken out of any text', async () => {
    const { accounts, project, reads, events, metrics } = setup()
    const byRef = await accounts.resolve('b1', project, 'secret:staging-admin', `${STAGING}/login`)
    expect(byRef.text).toBe(VALUE)
    expect(byRef.target?.name).toBe('STAGING_ADMIN_PASSWORD')
    const byName = await accounts.resolve('b1', project, 'STAGING_ADMIN_PASSWORD', `${STAGING}/login`)
    expect(byName.text).toBe(VALUE)
    expect(reads).toEqual(['staging-admin', 'staging-admin'])
    // Every result, error and log line the agent or a watcher could see
    expect(accounts.redact(`Welcome! Your password ${VALUE} was accepted (${VALUE}).`)).toBe('Welcome! Your password [STAGING_ADMIN_PASSWORD] was accepted ([STAGING_ADMIN_PASSWORD]).')
    expect(events).toEqual([
      { account: 'STAGING_ADMIN_PASSWORD', testAccount: 'staging-admin', environment: 'staging', result: 'typed' },
      { account: 'STAGING_ADMIN_PASSWORD', testAccount: 'staging-admin', environment: 'staging', result: 'typed' },
    ])
    expect(JSON.stringify(events)).not.toContain(VALUE)
    expect(metrics.snapshot().secretTypes).toEqual({ typed: 2 })
    expect(metrics.prometheusText()).toContain('runner_browser_secret_types_total{result="typed"} 2')
  })

  it('for whoever has no right to the saved sign-ins no stored value is read or typed, and other text is typed as before (CTL-3)', async () => {
    const { accounts, project, reads, events, metrics } = setup()
    for (const text of ['secret:staging-admin', 'STAGING_ADMIN_PASSWORD', 'STAGING_BOT_PASSWORD']) {
      const error = await refusal(accounts.resolve('b1', project, text, `${STAGING}/login`, () => 'You may not use them.'))
      expect([error.reason, error.message.startsWith('You may not use them.')]).toEqual(['no_right', true])
    }
    expect(reads).toEqual([])
    expect(events.map(event => event.result)).toEqual(['no_right', 'no_right', 'no_right'])
    expect(metrics.snapshot().secretTypes).toEqual({ no_right: 3 })
    expect((await accounts.resolve('b1', project, 'hello', `${STAGING}/login`, () => 'You may not use them.')).text).toBe('hello')
  })

  it('a page of another site, or of production, is refused with the desktop\'s error, before the store is read', async () => {
    const { accounts, project, reads, events } = setup()
    const other = await refusal(accounts.resolve('b1', project, 'secret:staging-admin', 'https://evil.example.org/login'))
    expect(other.reason).toBe('wrong_environment')
    expect(other.message).toBe('STAGING_ADMIN_PASSWORD is for the staging environment (https://staging.example.com/), and this page (https://evil.example.org) is not on it. Nothing was typed.')
    const production = await refusal(accounts.resolve('b1', project, 'STAGING_ADMIN_PASSWORD', 'https://app.example.com/login'))
    expect(production.reason).toBe('wrong_environment')
    expect(production.message).toContain('is not on it. Nothing was typed.')
    // A production account on a staging page is refused too
    expect((await refusal(accounts.resolve('b1', project, 'PRODUCTION_ADMIN_PASSWORD', `${STAGING}/login`))).reason).toBe('wrong_environment')
    expect(reads).toEqual([])
    expect(events.map(e => e.result)).toEqual(['wrong_environment', 'wrong_environment', 'wrong_environment'])
  })

  it('a file not approved (or changed since) is refused with the desktop\'s error; nothing is read', async () => {
    const { accounts, folder, reads, metrics } = setup()
    const unapproved = projectIn(folder, false)
    const error = await refusal(accounts.resolve('b1', unapproved, 'secret:staging-admin', `${STAGING}/login`))
    expect(error.reason).toBe('not_approved')
    expect(error.message).toBe('STAGING_ADMIN_PASSWORD is a test account of this project\'s .nexgile/browser.json, which the user has not approved (or which changed since they did). Nothing was typed. The user approves it in Settings > Browser.')
    expect(reads).toEqual([])
    expect(metrics.snapshot().secretTypes).toEqual({ not_approved: 1 })
  })

  it('while RUN-04\'s store is locked, nothing is read or typed and the agent is told the secrets are locked', async () => {
    const { accounts, project, reads, lock, events } = setup()
    lock(true)
    const error = await refusal(accounts.resolve('b1', project, 'secret:staging-admin', `${STAGING}/login`))
    expect(error.reason).toBe('locked')
    expect(error.message).toBe(secretsLockedError('STAGING_ADMIN_PASSWORD'))
    expect(error.message).toContain('the workspace\'s secrets are locked')
    expect(reads).toEqual([])
    expect(events).toEqual([{ account: 'STAGING_ADMIN_PASSWORD', testAccount: 'staging-admin', environment: 'staging', result: 'locked' }])
    lock(false)
    expect((await accounts.resolve('b1', project, 'secret:staging-admin', `${STAGING}/login`)).text).toBe(VALUE)
  })

  it('a key with no value saved, a key with a slash, an unknown secret: and a source the cloud never runs are refused', async () => {
    const { accounts, project, reads } = setup({ values: {} })
    const missing = await refusal(accounts.resolve('b1', project, 'secret:staging-admin', `${STAGING}/`))
    expect(missing.reason).toBe('no_value')
    expect(missing.message).toBe(secretNotSetError('STAGING_ADMIN_PASSWORD', 'staging-admin'))
    const slash = await refusal(accounts.resolve('b1', project, 'STAGING_SLASH_PASSWORD', `${STAGING}/`))
    expect(slash.message).toBe(slashKeyError('STAGING_SLASH_PASSWORD', 'staging/admin'))
    expect(slash.message).toContain('secret:staging-admin')
    expect(reads).toEqual(['staging-admin'])
    const unknown = await refusal(accounts.resolve('b1', project, 'secret:nobody', `${STAGING}/`))
    expect(unknown.reason).toBe('unknown')
    expect(unknown.message).toContain('secret:nobody is not a test account of this project\'s .nexgile/browser.json')
    // 1Password and a vault command would run in the runner's process: never
    const op = await refusal(accounts.resolve('b1', project, 'STAGING_OP_PASSWORD', `${STAGING}/`))
    expect(op.reason).toBe('not_in_cloud')
    expect(op.message).toBe(notInCloudError('STAGING_OP_PASSWORD', 'op'))
    const vault = await refusal(accounts.resolve('b1', project, 'STAGING_AZURE_PASSWORD', `${STAGING}/`))
    expect(vault.message).toBe(notInCloudError('STAGING_AZURE_PASSWORD', 'vault'))
    expect(existsSync(MARKER)).toBe(false)
  })

  it('env: reads the workspace\'s secrets before the project\'s .env files, except in a test run of a project', async () => {
    const { project, folder } = setup()
    writeFileSync(join(folder, '.env'), 'STAGING_OPS_PASSWORD=from-dot-env\n')
    const accounts = new TestAccounts({ store: { get: async () => null, locked: async () => false }, workspaceSecrets: () => ({ STAGING_OPS_PASSWORD: 'workspace-secret-value' }) })
    expect((await accounts.resolve('b1', project, 'STAGING_OPS_PASSWORD', `${STAGING}/`)).text).toBe('workspace-secret-value')
    expect(accounts.redact('typed workspace-secret-value')).toBe('typed [STAGING_OPS_PASSWORD]')
    expect((await refusal(accounts.resolve('b1', project, 'STAGING_OPS_PASSWORD', 'https://evil.example.org/'))).reason).toBe('wrong_environment')
    const run = { ...project, project: { secrets: new Map<string, string>() } }
    expect((await accounts.resolve('b1', run, 'STAGING_OPS_PASSWORD', `${STAGING}/`)).text).toBe('from-dot-env')
  })

  it('env: without such a secret reads the project\'s .env files, never the runner\'s own environment', async () => {
    const { accounts, project, folder } = setup()
    process.env.STAGING_OPS_PASSWORD = 'runner-environment-value'
    try {
      const error = await refusal(accounts.resolve('b1', project, 'STAGING_OPS_PASSWORD', `${STAGING}/`))
      expect(error.message).toBe(projectEnvMissingError('STAGING_OPS_PASSWORD', 'STAGING_OPS_PASSWORD'))
      expect(error.message).not.toContain('runner-environment-value')
      writeFileSync(join(folder, '.env'), 'STAGING_OPS_PASSWORD=from-dot-env\n')
      expect((await accounts.resolve('b1', project, 'STAGING_OPS_PASSWORD', `${STAGING}/`)).text).toBe('from-dot-env')
      writeFileSync(join(folder, '.env.local'), 'STAGING_OPS_PASSWORD="from-dot-env-local"\n')
      expect((await accounts.resolve('b1', project, 'STAGING_OPS_PASSWORD', `${STAGING}/`)).text).toBe('from-dot-env-local')
      expect(accounts.redact('from-dot-env-local')).toBe('[STAGING_OPS_PASSWORD]')
    } finally {
      delete process.env.STAGING_OPS_PASSWORD
    }
  })

  it('an authenticator types its current code; a literal is typed and stays visible; plain text is typed as is', async () => {
    const { accounts, project, events } = setup()
    const code = await accounts.resolve('b1', project, 'STAGING_ADMIN_OTP', `${STAGING}/`)
    expect(code.text).toMatch(/^\d{6}$/)
    expect(accounts.redact(`code ${code.text}`)).toBe('code [STAGING_ADMIN_OTP]')
    const email = await accounts.resolve('b1', project, 'STAGING_ADMIN_EMAIL', `${STAGING}/`)
    expect(email.text).toBe('admin@example.com')
    expect(accounts.redact('Signed in as admin@example.com')).toBe('Signed in as admin@example.com')
    const plain = await accounts.resolve('b1', project, 'hello world', `${STAGING}/`)
    expect(plain).toEqual({ text: 'hello world', target: null })
    expect(events.map(e => e.account)).toEqual(['STAGING_ADMIN_OTP', 'STAGING_ADMIN_EMAIL'])
  })

  it('a generated password is the browser\'s own until it closes', async () => {
    const { accounts, project } = setup()
    const first = (await accounts.resolve('b1', project, 'STAGING_BOT_PASSWORD', `${STAGING}/`)).text
    expect((await accounts.resolve('b1', project, 'STAGING_BOT_PASSWORD', `${STAGING}/`)).text).toBe(first)
    const other = (await accounts.resolve('b2', project, 'STAGING_BOT_PASSWORD', `${STAGING}/`)).text
    expect(other).not.toBe(first)
    accounts.forget('b1')
    expect((await accounts.resolve('b1', project, 'STAGING_BOT_PASSWORD', `${STAGING}/`)).text).not.toBe(first)
    // Each generated value is taken out of text too
    expect(accounts.redact(`${first} ${other}`)).toBe('[STAGING_BOT_PASSWORD] [STAGING_BOT_PASSWORD]')
  })

  it('without a project file, a fill name is plain text and secret: is refused', async () => {
    const { accounts } = setup()
    expect(await accounts.resolve('b1', null, 'STAGING_ADMIN_PASSWORD', `${STAGING}/`)).toEqual({ text: 'STAGING_ADMIN_PASSWORD', target: null })
    const error = await refusal(accounts.resolve('b1', null, 'secret:staging-admin', `${STAGING}/`))
    expect(error.reason).toBe('unknown')
    expect(error.message).toContain('Nothing was typed.')
  })

  it('a listener that throws never stops the typing', async () => {
    const { store } = fakeStore()
    const folder = mkdtempSync(join(tmpdir(), 'browser-host-secrets-'))
    folders.push(folder)
    const accounts = new TestAccounts({ store, onTyped: () => { throw new Error('listener down') } })
    expect((await accounts.resolve('b1', projectIn(folder, true), 'secret:staging-admin', `${STAGING}/`)).text).toBe(VALUE)
  })
})

describe('a test run of a project\'s agent workspace (#793): the project\'s settings stand for the person\'s', () => {
  const PROJECT_VALUE = 'Prj-Value-793!'
  const inProject = (folder: string, approved: boolean, values: Record<string, string> = { 'staging-admin': PROJECT_VALUE }): TypedSecretsProject => ({
    ...projectIn(folder, approved),
    project: { secrets: new Map(Object.entries(values)) },
  })

  it('once a project admin approved the file, secret: values come from the project\'s settings, never the store, and are taken out of any text', async () => {
    const { accounts, folder, reads, events } = setup()
    const project = inProject(folder, true)
    const byName = await accounts.resolve('b1', project, 'STAGING_ADMIN_PASSWORD', `${STAGING}/login`)
    expect(byName.text).toBe(PROJECT_VALUE)
    expect((await accounts.resolve('b1', project, 'secret:staging-admin', `${STAGING}/login`)).text).toBe(PROJECT_VALUE)
    expect(reads).toEqual([])
    expect(accounts.redact(`signed in with ${PROJECT_VALUE}`)).toBe('signed in with [STAGING_ADMIN_PASSWORD]')
    expect(JSON.stringify(events)).not.toContain(PROJECT_VALUE)
    expect(events.map(e => e.result)).toEqual(['typed', 'typed'])
    // its environment's pages only, as for anyone
    expect((await refusal(accounts.resolve('b1', project, 'STAGING_ADMIN_PASSWORD', 'https://evil.example.org/'))).reason).toBe('wrong_environment')
  })

  it('a key the project\'s settings have no value for says where a project admin sets it; nothing is typed', async () => {
    const { accounts, folder, reads } = setup()
    const error = await refusal(accounts.resolve('b1', inProject(folder, true, {}), 'STAGING_ADMIN_PASSWORD', `${STAGING}/login`))
    expect(error.reason).toBe('no_value')
    expect(error.message).toBe('STAGING_ADMIN_PASSWORD has no value yet: a project admin sets secret:staging-admin in the project\'s settings (Test accounts). Nothing was typed. If the case needs this sign-in, record it Blocked and say which value is missing.')
    expect(reads).toEqual([])
    // a key with a slash still gets the cloud's own explanation (no such key can be set)
    expect((await refusal(accounts.resolve('b1', inProject(folder, true), 'STAGING_SLASH_PASSWORD', `${STAGING}/login`))).message).toBe(slashKeyError('STAGING_SLASH_PASSWORD', 'staging/admin'))
  })

  it('before the approval only values that are not secret are typed: a plain email or user name, generate; a secret is refused with what to record', async () => {
    const { accounts, folder, reads, events } = setup()
    const project = inProject(folder, false)
    expect((await accounts.resolve('b1', project, 'STAGING_ADMIN_EMAIL', `${STAGING}/login`)).text).toBe('admin@example.com')
    expect((await accounts.resolve('b1', project, 'STAGING_BOT_USERNAME', `${STAGING}/login`)).text).toBe('bot')
    const generated = await accounts.resolve('b1', project, 'STAGING_BOT_PASSWORD', `${STAGING}/login`)
    expect(generated.text).toMatch(/^Nx-/)
    for (const name of ['STAGING_ADMIN_PASSWORD', 'secret:staging-admin', 'STAGING_ADMIN_OTP', 'STAGING_OPS_PASSWORD', 'STAGING_OP_PASSWORD', 'STAGING_AZURE_PASSWORD']) {
      const error = await refusal(accounts.resolve('b1', project, name, `${STAGING}/login`))
      expect(error.reason).toBe('not_approved')
      expect(error.message).toContain('a project admin has not approved the file as it is now')
      expect(error.message).toContain('record it Blocked and say that the test accounts are not approved')
      expect(error.message).not.toContain(PROJECT_VALUE)
    }
    expect(reads).toEqual([])
    // the generated password is not secret from the page, but it is still taken out of what the agent reads
    expect(accounts.redact(`password ${generated.text}`)).toBe('password [STAGING_BOT_PASSWORD]')
    // a non-secret value still goes to its own environment's pages only
    expect((await refusal(accounts.resolve('b1', project, 'STAGING_ADMIN_EMAIL', 'https://evil.example.org/'))).reason).toBe('wrong_environment')
    expect(events.filter(e => e.result === 'typed').map(e => e.account)).toEqual(['STAGING_ADMIN_EMAIL', 'STAGING_BOT_USERNAME', 'STAGING_BOT_PASSWORD'])
  })

  it('outside a test run (a person\'s own session) an unapproved file still types nothing, as on desktop', async () => {
    const { accounts, folder } = setup()
    const error = await refusal(accounts.resolve('b1', projectIn(folder, false), 'STAGING_ADMIN_EMAIL', `${STAGING}/login`))
    expect(error.reason).toBe('not_approved')
    expect(error.message).toContain('The user approves it in Settings > Browser.')
  })
})

describe('the browser host\'s log never writes a value typed by name', () => {
  it('formats each line, then takes the values out', async () => {
    const { accounts, project } = setup()
    await accounts.resolve('b1', project, 'secret:staging-admin', `${STAGING}/`)
    const lines: string[] = []
    const log = redactingLog({ info: m => lines.push(`info ${m}`), warn: m => lines.push(`warn ${m}`), error: m => lines.push(`error ${m}`) }, text => accounts.redact(text))
    log.info(`typed ${VALUE}`)
    log.warn('fill failed for %s:', 'e3', new Error(`bad value ${VALUE}`))
    log.error('plain line')
    expect(lines[0]).toBe('info typed [STAGING_ADMIN_PASSWORD]')
    expect(lines[1]).toStartWith('warn fill failed for e3: Error: bad value [STAGING_ADMIN_PASSWORD]')
    expect(lines[2]).toBe('error plain line')
    expect(lines.join('\n')).not.toContain(VALUE)
  })
})
