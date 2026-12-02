/**
 * RUN-18 step 3: typing a test account by name, without a browser (`typed-secrets.ts`), as the desktop's
 * `sign-ins.ts` did and the cloud runner now does: the desktop's two checks with its error texts, the
 * cloud's `secret:<key>` form, and the value registry behind redaction.
 */

import { describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import type { BrowserFillTarget } from '@nexgile/shared/config/browser-test-accounts'
import {
  TypedSecretError,
  TypedValueRegistry,
  parseTypedSecretRef,
  readTypedSecretsProject,
  resolveTypedText,
  secretRefTargets,
  type TypedSecretsProject,
} from '../typed-secrets'

const FILE = {
  environments: {
    staging: {
      kind: 'staging',
      url: 'https://staging.example.com',
      accounts: { admin: { email: 'admin@example.com', password: 'secret:staging-admin' } },
    },
    production: {
      kind: 'production',
      url: 'https://app.example.com',
      accounts: { admin: { email: 'admin@example.com', password: 'secret:prod-admin' }, shared: { password: 'secret:staging-admin' } },
    },
    preview: {
      kind: 'preview',
      url: 'https://preview.example.com',
      accounts: { bot: { username: 'bot', password: 'generate' } },
    },
  },
}

function project(approved: boolean, content: unknown = FILE): TypedSecretsProject {
  return { folder: '/repo', parsed: parseBrowserProjectFile(JSON.stringify(content)), approved }
}

const VALUES: Record<string, string> = { 'staging-admin': 'Stg-Value-42', 'prod-admin': 'Prod-Value-99' }

function options(overrides: Partial<Parameters<typeof resolveTypedText>[0]> & { text: string }) {
  const resolved: BrowserFillTarget[] = []
  const registry = new TypedValueRegistry()
  return {
    resolved,
    registry,
    input: {
      project: project(true),
      pageUrl: 'https://staging.example.com/login',
      generated: new Map<string, string>(),
      registry,
      resolveValue: async (target: BrowserFillTarget) => {
        resolved.push(target)
        if (target.ref.kind === 'secret') return VALUES[target.ref.key]!
        if (target.ref.kind === 'literal') return target.ref.value
        return 'generated-pass'
      },
      ...overrides,
    },
  }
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

describe('resolveTypedText', () => {
  it('types the value of a fill name on its environment\'s page and remembers it for redaction', async () => {
    const { input, registry, resolved } = options({ text: 'STAGING_ADMIN_PASSWORD' })
    const typed = await resolveTypedText(input)
    expect(typed.text).toBe('Stg-Value-42')
    expect(typed.target?.name).toBe('STAGING_ADMIN_PASSWORD')
    expect(resolved).toHaveLength(1)
    expect(registry.redact('the page says Stg-Value-42 twice: Stg-Value-42')).toBe('the page says [STAGING_ADMIN_PASSWORD] twice: [STAGING_ADMIN_PASSWORD]')
  })

  it('a plain email is typed and not redacted (the agent may see it)', async () => {
    const { input, registry } = options({ text: 'STAGING_ADMIN_EMAIL' })
    expect((await resolveTypedText(input)).text).toBe('admin@example.com')
    expect(registry.size).toBe(0)
  })

  it('other text is typed as it is, even with secretRefs on', async () => {
    for (const text of ['hello', 'STAGING', 'secret: staging-admin', 'Secret:staging-admin', 'secret:']) {
      const { input, resolved } = options({ text, secretRefs: true })
      expect(await resolveTypedText(input)).toEqual({ text, target: null })
      expect(resolved).toHaveLength(0)
    }
  })

  it('refuses a name on another environment\'s page with the desktop\'s error, and types nothing', async () => {
    const { input, resolved } = options({ text: 'STAGING_ADMIN_PASSWORD', pageUrl: 'https://evil.example.org/form' })
    const error = await refusal(resolveTypedText(input))
    expect(error.message).toBe('STAGING_ADMIN_PASSWORD is for the staging environment (https://staging.example.com/), and this page (https://evil.example.org) is not on it. Nothing was typed.')
    expect(error.reason).toBe('wrong_environment')
    expect(resolved).toHaveLength(0)
  })

  it('refuses a staging name on the production page', async () => {
    const { input } = options({ text: 'STAGING_ADMIN_PASSWORD', pageUrl: 'https://app.example.com/login' })
    expect((await refusal(resolveTypedText(input))).message).toContain('and this page (https://app.example.com) is not on it. Nothing was typed.')
  })

  it('refuses a name of a file that is not approved (or changed since) with the desktop\'s error', async () => {
    const { input, resolved } = options({ text: 'STAGING_ADMIN_PASSWORD', project: project(false) })
    const error = await refusal(resolveTypedText(input))
    expect(error.message).toBe('STAGING_ADMIN_PASSWORD is a test account of this project\'s .nexgile/browser.json, which the user has not approved (or which changed since they did). Nothing was typed. The user approves it in Settings > Browser.')
    expect(error.reason).toBe('not_approved')
    expect(resolved).toHaveLength(0)
  })

  it('a name whose ref is broken: the approved file\'s error, the unapproved file types the text', async () => {
    // The parser leaves such an account out; a file read before that check could still hold one
    const broken = (approved: boolean): TypedSecretsProject => {
      const p = project(approved)
      p.parsed.environments[0]!.accounts.admin!.password = 'plain-text'
      return p
    }
    const approved = options({ text: 'STAGING_ADMIN_PASSWORD', project: broken(true) })
    await expect(resolveTypedText(approved.input)).rejects.toThrow('STAGING_ADMIN_PASSWORD cannot be filled')
    expect(approved.resolved).toHaveLength(0)
    const unapproved = options({ text: 'STAGING_ADMIN_PASSWORD', project: broken(false) })
    expect((await resolveTypedText(unapproved.input)).text).toBe('STAGING_ADMIN_PASSWORD')
  })

  it('the project file\'s invalid account is left out, so its name is plain text', async () => {
    const invalid = { environments: { staging: { kind: 'staging', url: 'https://staging.example.com', accounts: { admin: { password: 'plain-text' } } } } }
    const { input, resolved } = options({ text: 'STAGING_ADMIN_PASSWORD', project: project(true, invalid) })
    expect(await resolveTypedText(input)).toEqual({ text: 'STAGING_ADMIN_PASSWORD', target: null })
    expect(resolved).toHaveLength(0)
  })

  it('no project file: the text as it is; with secretRefs a secret reference is refused', async () => {
    const plain = options({ text: 'STAGING_ADMIN_PASSWORD', project: null })
    expect((await resolveTypedText(plain.input)).text).toBe('STAGING_ADMIN_PASSWORD')
    const ref = options({ text: 'secret:staging-admin', project: null, secretRefs: true })
    const error = await refusal(resolveTypedText(ref.input))
    expect(error.reason).toBe('unknown')
    expect(error.message).toContain('secret:staging-admin is not a test account of this project\'s .nexgile/browser.json')
    expect(error.message).toContain('Nothing was typed.')
  })

  it('secret:<key> (cloud) types the account of the page\'s environment that names it', async () => {
    const staging = options({ text: 'secret:staging-admin', secretRefs: true })
    const typed = await resolveTypedText(staging.input)
    expect(typed.text).toBe('Stg-Value-42')
    expect(typed.target?.name).toBe('STAGING_ADMIN_PASSWORD')
    expect(staging.registry.redact('Stg-Value-42')).toBe('[STAGING_ADMIN_PASSWORD]')
    // The same key named by the production environment too: on its page, its account
    const prod = options({ text: ' secret:staging-admin ', secretRefs: true, pageUrl: 'https://app.example.com/' })
    expect((await resolveTypedText(prod.input)).target?.name).toBe('PRODUCTION_SHARED_PASSWORD')
  })

  it('secret:<key> on a page of no environment, unknown keys and unapproved files are refused', async () => {
    const other = options({ text: 'secret:staging-admin', secretRefs: true, pageUrl: 'https://evil.example.org/' })
    expect((await refusal(resolveTypedText(other.input))).reason).toBe('wrong_environment')
    const unknown = options({ text: 'secret:nobody', secretRefs: true })
    expect((await refusal(resolveTypedText(unknown.input))).reason).toBe('unknown')
    const unapproved = options({ text: 'secret:staging-admin', secretRefs: true, project: project(false) })
    expect((await refusal(resolveTypedText(unapproved.input))).reason).toBe('not_approved')
    for (const o of [other, unknown, unapproved]) expect(o.resolved).toHaveLength(0)
  })

  it('without secretRefs (desktop) secret:<key> is plain text, as before', async () => {
    const { input, resolved } = options({ text: 'secret:staging-admin' })
    expect(await resolveTypedText(input)).toEqual({ text: 'secret:staging-admin', target: null })
    expect(resolved).toHaveLength(0)
  })

  it('a host\'s value error passes through and nothing is remembered', async () => {
    const { input, registry } = options({ text: 'STAGING_ADMIN_PASSWORD', resolveValue: async () => { throw new TypedSecretError('the workspace\'s secrets are locked', 'locked') } })
    expect((await refusal(resolveTypedText(input))).reason).toBe('locked')
    expect(registry.size).toBe(0)
  })
})

describe('secretRefTargets and parseTypedSecretRef', () => {
  it('lists every field naming the key, the page\'s environment first', () => {
    const parsed = project(true).parsed
    expect(secretRefTargets(parsed, 'staging-admin').map(t => t.name)).toEqual(['STAGING_ADMIN_PASSWORD', 'PRODUCTION_SHARED_PASSWORD'])
    expect(secretRefTargets(parsed, 'staging-admin', 'https://app.example.com/x').map(t => t.name)).toEqual(['PRODUCTION_SHARED_PASSWORD', 'STAGING_ADMIN_PASSWORD'])
    expect(secretRefTargets(parsed, 'none')).toEqual([])
  })

  it('reads only a whole, valid secret reference', () => {
    expect(parseTypedSecretRef('secret:staging-admin')).toBe('staging-admin')
    expect(parseTypedSecretRef('  secret:a.b_c-d ')).toBe('a.b_c-d')
    for (const text of ['secret:', 'secret:../x', 'secret:a b', 'SECRET:a', 'env:A', 'x secret:a']) expect(parseTypedSecretRef(text)).toBeNull()
  })
})

describe('TypedValueRegistry', () => {
  it('replaces the longest values first, ignores values under 3 characters and keeps at most max', () => {
    const registry = new TypedValueRegistry(2)
    registry.remember('ab', 'SHORT')
    registry.remember('pass', 'A')
    registry.remember('password1', 'B')
    expect(registry.size).toBe(2)
    expect(registry.redact('ab password1 pass')).toBe('ab [B] [A]')
    // The oldest value goes first: 'ab' went when 'password1' came, 'pass' goes now
    registry.remember('third', 'C')
    expect(registry.size).toBe(2)
    expect(registry.redact('pass third password1')).toBe('pass [C] [B]')
    // Remembering a value again makes it the newest
    registry.remember('password1', 'B')
    registry.remember('fourth', 'D')
    expect(registry.redact('third fourth password1')).toBe('third [D] [B]')
    expect(registry.holdsValue('a fourth time')).toBe(true)
    expect(registry.holdsValue('nothing')).toBe(false)
    registry.clear()
    expect(registry.redact('fourth')).toBe('fourth')
  })
})

describe('readTypedSecretsProject', () => {
  it('answers null without a folder or a file', () => {
    expect(readTypedSecretsProject(null)).toBeNull()
    expect(readTypedSecretsProject(mkdtempSync(join(tmpdir(), 'typed-secrets-')))).toBeNull()
  })
})
