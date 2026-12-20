/**
 * #793 on the runner's side (`test-accounts-file.ts`): `specs:testAccountsFile` answers what the agent workspace's
 * `.nexgile/browser.json` allows, for a project admin to approve in the project's settings.
 *
 * - The file is the one a test run's session reads: the checkout's under the checkouts folder (the deepest one, the
 *   one that has a file when there are several), with its path inside its repository.
 * - The digest is the one the runner compares at each turn (`computeBrowserProjectDigest`); none when the file allows
 *   nothing; `exists: false` without a file.
 * - Names and where each value comes from, never a value: an entry that is not a valid ref is not echoed.
 * - The question is checked (an unknown field, a relative folder), an unknown workspace is refused, and the log line
 *   carries the result and the path, never the file's content.
 *
 * The confinement of the folder to the checkouts folder is checked in `overrides.test.ts`, the caller (platform only)
 * in `channel-coverage.test.ts`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { computeBrowserProjectDigest } from '@nexgile/shared/config/browser-project-approval'
import { parseBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { SpecTestAccountsFile } from '@nexgile/shared/specs/test-execution-runner'
import { setLogWriters } from '../log.ts'
import { registerTestAccountsFileHandler, testAccountsFileOf } from '../test-accounts-file.ts'

const WORKSPACE_ID = 'ws-793-test'
const FILE = {
  environments: {
    staging: {
      kind: 'staging',
      url: 'https://staging.shop.test',
      accounts: {
        admin: { email: 'admin@shop.test', password: 'secret:staging-admin', authenticator: 'secret:staging-totp' },
        fresh: { password: 'generate' },
      },
    },
  },
  sites: ['cdn.shop.test'],
}

let base: string
let root: string
let checkouts: string
let shop: string
let other: string
let savedConfig: string | null
const configFile = join(CONFIG_DIR, 'config.json')
const lines: string[] = []
let restoreLog = () => {}

function writeFile(folder: string, content: unknown) {
  mkdirSync(join(folder, '.nexgile'), { recursive: true })
  writeFileSync(join(folder, '.nexgile', 'browser.json'), typeof content === 'string' ? content : JSON.stringify(content))
}

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'tst793-'))
  root = join(base, 'ws')
  checkouts = join(base, 'workspace')
  shop = join(checkouts, 'acme', 'shop')
  other = join(checkouts, 'acme', 'docs')
  for (const dir of [root, shop, other]) mkdirSync(dir, { recursive: true })
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WORKSPACE_ID, name: '793', slug: 't793', rootPath: root, createdAt: 1 }], activeWorkspaceId: WORKSPACE_ID }))
  const keep = (line: string) => { lines.push(line) }
  restoreLog = setLogWriters({ info: keep, warn: keep, error: keep })
})
afterAll(() => {
  restoreLog()
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
  rmSync(base, { recursive: true, force: true })
})

const repos = () => [{ nameWithOwner: 'acme/docs', path: other }, { nameWithOwner: 'acme/shop', path: shop }]
const CTX: RequestContext = { clientId: 'platform', workspaceId: null, webContentsId: null }

function registeredHandler(): HandlerFn {
  const handlers = new Map<string, HandlerFn>()
  const server = { handle(channel: string, handler: HandlerFn) { handlers.set(channel, handler) } } as unknown as RpcServer
  registerTestAccountsFileHandler(server, { checkouts: repos })
  return handlers.get(RPC_CHANNELS.specs.TEST_ACCOUNTS_FILE)!
}

// The channel runs only on the cloud runner (Linux), and its question takes a POSIX folder: a Windows temporary
// folder is refused as not absolute, so the test that reads a real folder through the handler runs off Windows (#836)
const posixFolderIt = it.skipIf(process.platform === 'win32')

describe('specs:testAccountsFile (#793)', () => {
  it('answers no file, then the checkout\'s file with its repository path, digest, accounts and sources', () => {
    expect(testAccountsFileOf(root, checkouts, repos())).toMatchObject({ exists: false, environments: [], errors: [] })
    writeFile(shop, FILE)
    const answer = testAccountsFileOf(root, checkouts, repos())
    expect(answer).toMatchObject({ repository: 'acme/shop', path: '.nexgile/browser.json', exists: true, errors: [] })
    expect(answer.digest).toBe(computeBrowserProjectDigest(parseBrowserProjectFile(JSON.stringify(FILE)))!)
    expect(answer.sites).toContain('cdn.shop.test')
    const staging = answer.environments[0]!
    expect(staging).toMatchObject({ name: 'staging', kind: 'staging', url: 'https://staging.shop.test/', siteSignIn: false })
    expect(staging.accounts.map((a) => a.name).sort()).toEqual(['admin', 'fresh'])
    const admin = staging.accounts.find((a) => a.name === 'admin')!
    expect(admin.fields).toEqual(expect.arrayContaining([
      { field: 'email', source: 'literal', ref: 'admin@shop.test', fillName: 'STAGING_ADMIN_EMAIL' },
      { field: 'password', source: 'secret', ref: 'secret:staging-admin', fillName: 'STAGING_ADMIN_PASSWORD' },
      { field: 'authenticator', source: 'secret', ref: 'secret:staging-totp', fillName: 'STAGING_ADMIN_OTP' },
    ]))
  })

  it('a changed file has another digest; a file that allows nothing has none; a value written by mistake is not echoed', () => {
    writeFile(shop, FILE)
    const before = testAccountsFileOf(root, checkouts, repos()).digest
    writeFile(shop, { ...FILE, sites: ['cdn.shop.test', 'evil.example'] })
    const after = testAccountsFileOf(root, checkouts, repos()).digest
    expect(after).toMatch(/^[0-9a-f]{64}$/)
    expect(after).not.toBe(before)

    writeFile(shop, { environments: {} })
    const empty = testAccountsFileOf(root, checkouts, repos())
    expect(empty.exists).toBe(true)
    expect(empty).not.toHaveProperty('digest')

    const mistake = { environments: { staging: { kind: 'staging', url: 'https://staging.shop.test', accounts: { admin: { email: 'admin@shop.test', password: 'Hunter2-Written-By-Mistake' } } } } }
    writeFile(shop, mistake)
    const answer = testAccountsFileOf(root, checkouts, repos())
    expect(JSON.stringify(answer)).not.toContain('Hunter2-Written-By-Mistake')
    const password = answer.environments.flatMap((e) => e.accounts).flatMap((a) => a.fields).find((f) => f.field === 'password')
    expect(password === undefined || password.ref === null).toBe(true)
    expect(answer.errors.length + answer.warnings.length).toBeGreaterThan(0)

    writeFile(shop, '{ not json')
    const broken = testAccountsFileOf(root, checkouts, repos())
    expect(broken.exists).toBe(true)
    expect(broken).not.toHaveProperty('digest')
    expect(broken.errors.length).toBeGreaterThan(0)
  })

  posixFolderIt('the handler reads the checkout\'s file, and logs the result and path only', async () => {
    writeFile(shop, FILE)
    const handler = registeredHandler()
    lines.length = 0
    const answer = (await handler(CTX, WORKSPACE_ID, { workingDirectory: checkouts })) as SpecTestAccountsFile
    expect(answer.repository).toBe('acme/shop')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('browser.test_accounts_file')
    expect(lines[0]).toContain('"result":"read"')
    expect(lines[0]).toContain('"repository":"acme/shop"')
    expect(lines[0]).not.toContain('staging-admin')
    expect(lines[0]).not.toContain('admin@shop.test')
  })

  it('the handler checks the question and the workspace before it reads anything', async () => {
    const handler = registeredHandler()
    lines.length = 0
    const refused = (args: unknown[]) => Promise.resolve(handler(CTX, ...args)).then(() => 'accepted', (e: Error) => e.message)
    // a POSIX folder the handler never reaches: each question is refused before the file is looked for
    const folder = '/workspace'
    expect(await refused(['ws-nobody', { workingDirectory: folder }])).toBe('Workspace not found')
    expect(await refused([42, { workingDirectory: folder }])).toBe('Workspace not found')
    expect(await refused([WORKSPACE_ID, { workingDirectory: 'workspace' }])).toContain('workingDirectory must be an absolute path')
    expect(await refused([WORKSPACE_ID, { workingDirectory: 'C:\\workspace' }])).toContain('workingDirectory must be an absolute path')
    expect(await refused([WORKSPACE_ID, { workingDirectory: folder, extra: 1 }])).toContain('unknown field: extra')
    expect(await refused([WORKSPACE_ID, null])).toContain('must be an object')
    expect(lines).toHaveLength(0)
  })
})
