/**
 * BRW-01 (#127): `.nexgile/browser.json` parsing, its secret refs and fill names, and what applies
 * before and after approval.
 */

import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  approvedAllows,
  browserProjectCommands,
  browserProjectFileGrants,
  canonicalJson,
  describeAccountFields,
  fillName,
  parseBrowserProjectFile,
  parseSecretRef,
  unapprovedBlocks,
} from '../browser-project-file.ts'

const FILE = {
  sites: ['docs.example.com', '!ads.example.com'],
  block: ['tracker.example.net'],
  environments: {
    staging: {
      kind: 'staging',
      url: 'https://staging.example.com',
      sites: ['auth.example.com'],
      block: ['billing.example.com'],
      seed: 'npm run seed',
      accounts: {
        admin: { email: 'admin@example.com', password: 'secret:staging/admin', authenticator: 'env:STAGING_OTP' },
      },
    },
    prod: { kind: 'production', url: 'https://example.com' },
  },
}

describe('parseBrowserProjectFile', () => {
  it('reads sites, blocks and environments with their accounts', () => {
    const parsed = parseBrowserProjectFile(JSON.stringify(FILE))
    expect(parsed.valid).toBe(true)
    expect(parsed.errors).toEqual([])
    expect(parsed.sites).toEqual(['docs.example.com', '!ads.example.com'])
    expect(parsed.environments.map(e => [e.name, e.kind, e.url])).toEqual([
      ['staging', 'staging', 'https://staging.example.com/'],
      ['prod', 'production', 'https://example.com/'],
    ])
    expect(parsed.environments[0]!.accounts.admin).toBeDefined()
  })

  it('reports invalid JSON and a non-object file', () => {
    expect(parseBrowserProjectFile('{ nope').errors[0]).toContain('not valid JSON')
    expect(parseBrowserProjectFile('{\n  "sites": ["a.example.com"],\n}\n').errors).toEqual(['.nexgile/browser.json is not valid JSON. Line 3, at the sign }: There is a comma too many before it.'])
    expect(parseBrowserProjectFile('\ufeff \r\n').errors).toEqual(['.nexgile/browser.json is empty.'])
    expect(parseBrowserProjectFile('[]').errors[0]).toContain('one JSON object')
    expect(parseBrowserProjectFile(undefined).valid).toBe(false)
  })

  it('never repeats a password that was written without quotes', () => {
    const errors = parseBrowserProjectFile('{ "environments": { "staging": { "accounts": { "office": { "password": Summer2026 } } } } }').errors
    expect(errors).toEqual(['.nexgile/browser.json is not valid JSON. Line 1: Names and texts stand in double quotes (").'])
  })

  it('says that an account is there twice, where the last one silently took its place', () => {
    const account = (email: string) => `"office": { "email": "${email}", "password": "secret:office" }`
    const parsed = parseBrowserProjectFile(`{ "environments": { "staging": { "kind": "staging", "url": "https://staging.example.com", "accounts": {\n${account('a@example.test')},\n${account('b@example.test')}\n} } } }`)
    expect(parsed.environments[0]!.accounts.office!.email).toBe('b@example.test')
    expect(parsed.errors).toEqual(['environments.staging.accounts.office: this name is there twice (again at line 3). Only the last one counts; give each a name of its own.'])
  })

  it('names unknown fields and keeps the rest', () => {
    const parsed = parseBrowserProjectFile(JSON.stringify({ sites: ['a.example.com'], colour: 'red' }))
    expect(parsed.sites).toEqual(['a.example.com'])
    expect(parsed.errors.some(e => e.includes('"colour"'))).toBe(true)
  })

  it('drops a broken environment but keeps its blocks', () => {
    const parsed = parseBrowserProjectFile(JSON.stringify({
      environments: { qa: { kind: 'qa-not-a-kind', block: ['blocked.example.com'] } },
    }))
    expect(parsed.environments).toEqual([])
    expect(parsed.errors.length).toBeGreaterThan(0)
    expect(unapprovedBlocks(parsed)).toContain('blocked.example.com')
  })

  it('says that a mistake leaves the whole environment out, and names a misspelt field and the kinds there are', () => {
    const errorsOf = (environments: unknown) => parseBrowserProjectFile(JSON.stringify({ environments })).errors
    const out = (name: string) => `environments.${name} is left out, with all its accounts, until this is put right.`
    const customer = { email: 'c@example.com', password: 'secret:c' }

    expect(errorsOf({ staging: { kind: 'staging', url: 'https://staging.example.com', accounts: { customer, admin: { username: 'a', pasword: 'secret:a' } } } })).toEqual([
      'environments.staging.accounts.admin: "pasword" is not a field here. An account has email, username, password, authenticator.',
      out('staging'),
    ])
    expect(errorsOf({ staging: { kind: 'staging', adress: 'https://staging.example.com' } })).toEqual(['environments.staging: "adress" is not a field here.', out('staging')])
    expect(errorsOf({ qa: { kind: 'test', url: 'https://qa.example.com' } })).toEqual(['environments.qa.kind: must be one of local, dev, staging, preview, production.', out('qa')])
    expect(errorsOf({ staging: { kind: 'staging', accounts: { customer } } })).toEqual(['environments.staging.url: a staging environment needs its address.', out('staging')])
    // one account with a mistake is left out alone
    expect(errorsOf({ staging: { kind: 'staging', url: 'https://staging.example.com', accounts: { customer, admin: { password: 'hunter2' } } } }).some(e => e.includes('left out'))).toBe(false)
  })

  it('a name in another script is refused with the letters it may have', () => {
    const parsed = parseBrowserProjectFile(JSON.stringify({
      environments: { 测试: { kind: 'dev' }, staging: { kind: 'dev', accounts: { 顾客: { password: 'secret:c' } } } },
    }))
    expect(parsed.errors[0]).toStartWith('environments.测试: an environment name starts with a letter (A to Z)')
    expect(parsed.errors.at(-1)).toStartWith('environments.staging.accounts.顾客: an account name starts with a letter (A to Z)')
  })

  it('refuses a password written in the file', () => {
    const parsed = parseBrowserProjectFile(JSON.stringify({
      environments: { local: { kind: 'local', url: 'http://localhost:3000', accounts: { me: { password: 'hunter2' } } } },
    }))
    expect(parsed.errors.some(e => e.includes('never written in the project file'))).toBe(true)
  })

  it('warns that ready-made groups are not available', () => {
    const parsed = parseBrowserProjectFile(JSON.stringify({ groups: ['google'] }))
    expect(parsed.warnings.some(w => w.includes('google'))).toBe(true)
  })

  it('warns when the passwords of an environment may be typed on any address', () => {
    const of = (sites: string[], accounts: Record<string, unknown> = { admin: { password: 'secret:shop-admin' } }) =>
      parseBrowserProjectFile(JSON.stringify({ environments: { staging: { kind: 'staging', url: 'https://staging.example.com', sites, accounts } } }))
    const open = of(['login.example.com', ' * '])
    expect(open.warnings).toEqual([expect.stringMatching(/^environments\.staging\.sites: "\*" is every address/)])
    expect(open.environments).toHaveLength(1)
    expect(of(['login.example.com', '*.example.com']).warnings).toEqual([])
    // without an account nothing is typed there
    expect(of(['*'], {}).warnings).toEqual([])
  })

  it('reads the examples of the guide on the file as they stand there', () => {
    const guide = readFileSync(join(import.meta.dir, '../../../../../docs/specs/test-accounts-file.md'), 'utf8')
    const examples = [...guide.matchAll(/^```\n(\{\n[\s\S]*?\n\})\n```$/gm)].map(m => parseBrowserProjectFile(m[1]))
    expect(examples).toHaveLength(2)
    for (const parsed of examples) {
      expect(parsed).toMatchObject({ valid: true, errors: [], warnings: [] })
      expect(parsed.environments.map(e => [e.name, e.kind, Object.keys(e.accounts)[0]])).toEqual([['staging', 'staging', 'customer']])
    }
  })
})

describe('before and after approval', () => {
  const parsed = parseBrowserProjectFile(JSON.stringify(FILE))

  it('applies only blocks before approval, from every place a block is written', () => {
    expect(unapprovedBlocks(parsed).sort()).toEqual(['ads.example.com', 'billing.example.com', 'tracker.example.net'])
  })

  it('allows its sites and each environment\'s address once approved', () => {
    expect(approvedAllows(parsed).sort()).toEqual(['auth.example.com', 'docs.example.com', 'example.com', 'staging.example.com'])
  })

  it('needs approval only when it grants something', () => {
    expect(browserProjectFileGrants(parsed)).toBe(true)
    expect(browserProjectFileGrants(parseBrowserProjectFile(JSON.stringify({ block: ['x.example.com'], sites: ['!y.example.com'] })))).toBe(false)
  })

  it('lists the commands an approval lets run', () => {
    expect(browserProjectCommands(parsed)).toEqual(['staging.seed: npm run seed'])
  })

  it('hashes the same content the same way whatever the key order', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe(canonicalJson({ a: [2, { c: 4, d: 3 }], b: 1 }))
  })
})

describe('secret refs and fill names', () => {
  it('parses each kind of ref', () => {
    expect(parseSecretRef('secret:staging/admin', 'password')).toEqual({ ok: true, ref: { kind: 'secret', key: 'staging/admin' } })
    expect(parseSecretRef('env:STAGING_ADMIN_PASSWORD', 'password')).toEqual({ ok: true, ref: { kind: 'env', name: 'STAGING_ADMIN_PASSWORD' } })
    expect(parseSecretRef('vault:azure/staging-admin', 'password')).toEqual({ ok: true, ref: { kind: 'vault', vault: 'azure', key: 'staging-admin' } })
    expect(parseSecretRef('generate', 'password')).toEqual({ ok: true, ref: { kind: 'generate' } })
    expect(parseSecretRef('admin@example.com', 'email')).toEqual({ ok: true, ref: { kind: 'literal', value: 'admin@example.com' } })
    expect(parseSecretRef('op://QA/staging-admin/password', 'password').ok).toBe(true)
  })

  it('refuses literals for secrets, upper-case prefixes and control characters', () => {
    expect(parseSecretRef('hunter2', 'password').ok).toBe(false)
    expect(parseSecretRef('SECRET:x', 'password').ok).toBe(false)
    expect(parseSecretRef('seed', 'email').ok).toBe(false)
    expect(parseSecretRef('a b', 'email').ok).toBe(false)
  })

  it('builds the name the agent types', () => {
    expect(fillName('staging', 'admin', 'password')).toBe('STAGING_ADMIN_PASSWORD')
    expect(fillName('staging-eu', 'qa.user', 'authenticator')).toBe('STAGING_EU_QA_USER_OTP')
  })

  it('describes an account\'s fields with their source', () => {
    const fields = describeAccountFields('staging', 'admin', FILE.environments.staging.accounts.admin)
    expect(fields.map(f => [f.field, f.source, f.fillName])).toEqual([
      ['email', 'literal', 'STAGING_ADMIN_EMAIL'],
      ['password', 'secret', 'STAGING_ADMIN_PASSWORD'],
      ['authenticator', 'env', 'STAGING_ADMIN_OTP'],
    ])
  })
})
