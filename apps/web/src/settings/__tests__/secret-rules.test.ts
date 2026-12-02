/**
 * WEB-07 step 6: the Secrets page's checks before any request, with PLT-09 step 4's cases (the name rule, the reserved
 * names, the value's size in UTF-8 bytes, the expiry), the warning for a name an AI connection sets, the table's hint
 * and expiry, and PLT-09's refusals worded.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, RESERVED_SECRET_NAMES, SECRET_VALUE_MAX_BYTES, secretNameProblem, utf8Length } from '@nexgile/platform-client'
import { CONNECTION_ENV_KEYS } from '@nexgile/shared/agent/connection-env-keys'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import {
  expiresAtOf,
  firstExpiryDay,
  hintText,
  isExpired,
  isProviderVariable,
  isUnexpectedProblem,
  secretExpiresCheck,
  secretMatches,
  secretNameCheck,
  secretsProblem,
  secretValueCheck,
  sortSecrets,
  startOfLocalDay,
  typedSecretName,
  type SecretScope,
} from '../pages/secret-rules'

const words = en as Record<string, string>
const ORG: SecretScope = { kind: 'org' }
const WORKSPACE: SecretScope = { kind: 'workspace', workspaceId: '00000000-0000-4000-8000-0000000002a1' }

function apiError(status: number, code: string, details?: unknown) {
  return new PlatformApiError({ status, code: code as never, message: `${code} (test)`, requestId: 'req_test_1', details })
}

describe('names', () => {
  test('the field upper-cases env names as the person types; other kinds stay as typed', () => {
    expect(typedSecretName('deploy_token', 'env')).toBe('DEPLOY_TOKEN')
    expect(typedSecretName('npm.token', 'git_token')).toBe('npm.token')
  })

  test("PLT-09's rule: capital letters, digits and _, not starting with a digit, at most 128 characters", () => {
    expect(secretNameCheck('DEPLOY_TOKEN', 'env')).toBeNull()
    expect(secretNameCheck('_X1', 'env')).toBeNull()
    expect(secretNameCheck('A'.repeat(128), 'env')).toBeNull()
    for (const bad of ['1TOKEN', 'A'.repeat(129), 'DEPLOY-TOKEN', 'DEPLOY TOKEN', 'deploy_token', 'TÖKEN']) {
      expect(secretNameCheck(bad, 'env'), bad).toEqual({ key: 'web.settings.secrets.nameRule' })
    }
    expect(secretNameCheck('', 'env')).toEqual({ key: 'web.settings.secrets.nameRequired' })
    expect(secretNameCheck('Bad', 'git_token')).toEqual({ key: 'web.settings.secrets.nameRuleOther' })
  })

  test('names the platform sets are refused, whatever their case, as PLT-09 refuses them', () => {
    const reserved = ['NEXGILE_X', 'GITHUB_TOKEN', 'GIT_ASKPASS', 'LD_PRELOAD', 'PATH', 'HOME', 'NODE_OPTIONS', 'GH_TOKEN', 'BUN_INSTALL', 'NEXGILE_']
    for (const name of reserved) {
      expect(secretNameCheck(name, 'env'), name).toEqual({ key: 'web.settings.secrets.reserved' })
      expect(secretNameProblem(name, 'env'), name).not.toBeNull()
    }
    for (const name of RESERVED_SECRET_NAMES) expect(secretNameCheck(name, 'env')).toEqual({ key: 'web.settings.secrets.reserved' })
    // Close to a reserved name, but not one
    for (const name of ['PATHS', 'GITLAB_TOKEN', 'MY_GITHUB_TOKEN', 'LDAP_URL', 'HOMEBREW_X']) expect(secretNameCheck(name, 'env'), name).toBeNull()
  })

  test('Add refuses a name already in the loaded list (exactly), before sending', () => {
    expect(secretNameCheck('DEPLOY_TOKEN', 'env', ['DEPLOY_TOKEN'])).toEqual({ key: 'web.settings.secrets.nameExists' })
    expect(secretNameCheck('DEPLOY_TOKEN_2', 'env', ['DEPLOY_TOKEN'])).toBeNull()
  })

  test('a name an AI connection sets warns (the list the runner skips, from shared), others do not', () => {
    for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'CLAUDE_CODE_USE_BEDROCK', 'GOOGLE_APPLICATION_CREDENTIALS']) {
      expect(isProviderVariable(name, 'env'), name).toBe(true)
    }
    for (const name of ['DEPLOY_TOKEN', 'NPM_TOKEN', 'OPENAI_API_KEY_X', 'ANTHROPIC']) expect(isProviderVariable(name, 'env'), name).toBe(false)
    for (const name of CONNECTION_ENV_KEYS) {
      expect(isProviderVariable(name, 'env'), name).toBe(true)
      // Every one of them is an allowed name: the secret is stored and the runner skips it
      expect(secretNameCheck(name, 'env'), name).toBeNull()
    }
    expect(isProviderVariable('ANTHROPIC_API_KEY', 'provider_key')).toBe(false)
  })
})

describe('values', () => {
  test('not empty', () => {
    expect(secretValueCheck('')).toEqual({ key: 'web.settings.secrets.valueRequired' })
    expect(secretValueCheck(' ')).toBeNull()
  })

  test('at most 64 KiB counted in UTF-8 bytes, not characters', () => {
    expect(secretValueCheck('a'.repeat(SECRET_VALUE_MAX_BYTES))).toBeNull()
    expect(secretValueCheck('a'.repeat(SECRET_VALUE_MAX_BYTES + 1))).toEqual({ key: 'web.settings.secrets.valueTooLarge', values: { bytes: 65_537, max: 65_536 } })
    // 21,845 copies of € (3 bytes each) and "aa": 21,847 characters, 65,537 bytes
    const euros = `${'€'.repeat(21_845)}aa`
    expect(euros.length).toBe(21_847)
    expect(utf8Length(euros)).toBe(65_537)
    expect(secretValueCheck(euros)).toEqual({ key: 'web.settings.secrets.valueTooLarge', values: { bytes: 65_537, max: 65_536 } })
    expect(secretValueCheck(`${'€'.repeat(21_845)}a`)).toBeNull()
    // A character outside the BMP is two UTF-16 units and four bytes
    expect(secretValueCheck('😀'.repeat(16_384))).toBeNull()
    expect(secretValueCheck(`${'😀'.repeat(16_384)}a`)).toMatchObject({ key: 'web.settings.secrets.valueTooLarge' })
  })

  test('a PEM key (several lines) passes', () => {
    const pem = `-----BEGIN PRIVATE KEY-----\n${'A'.repeat(64)}\n${'B'.repeat(64)}\n-----END PRIVATE KEY-----\n`
    expect(secretValueCheck(pem)).toBeNull()
  })
})

describe('expiry', () => {
  const now = new Date(2026, 11, 1, 15, 30)

  test('empty means no expiry; yesterday and today are refused; tomorrow is the first day', () => {
    expect(secretExpiresCheck('', now)).toBeNull()
    expect(secretExpiresCheck('2026-11-30', now)).toEqual({ key: 'web.settings.secrets.expiresPast' })
    expect(secretExpiresCheck('2026-12-01', now)).toEqual({ key: 'web.settings.secrets.expiresPast' })
    expect(secretExpiresCheck('2026-12-02', now)).toBeNull()
    expect(firstExpiryDay(now)).toBe('2026-12-02')
    expect(firstExpiryDay(new Date(2026, 11, 31, 23, 59))).toBe('2027-01-01')
  })

  test('a day that does not exist, or no date, is refused', () => {
    for (const bad of ['2027-02-30', '2027-13-01', '27-01-01', 'tomorrow']) expect(secretExpiresCheck(bad, now), bad).toEqual({ key: 'web.settings.secrets.expiresInvalid' })
  })

  test('the request carries the start of that day in the person\'s time zone', () => {
    expect(expiresAtOf('')).toBeNull()
    expect(expiresAtOf('2027-01-15')).toBe(new Date(2027, 0, 15).toISOString())
    expect(startOfLocalDay('2027-01-15')!.getHours()).toBe(0)
  })

  test('a past expiresAt shows as expired', () => {
    const at = Date.parse('2026-12-01T12:00:00.000Z')
    expect(isExpired({ expiresAt: '2026-12-01T11:59:59.000Z' }, at)).toBe(true)
    expect(isExpired({ expiresAt: '2026-12-01T12:00:00.000Z' }, at)).toBe(true)
    expect(isExpired({ expiresAt: '2026-12-02T00:00:00.000Z' }, at)).toBe(false)
    expect(isExpired({ expiresAt: null }, at)).toBe(false)
  })
})

describe('the table', () => {
  test('the hint: the last four characters when kept, else dots only; never more', () => {
    expect(hintText('3456')).toBe('••••3456')
    expect(hintText(null)).toBe('••••')
  })

  test('by name, and the filter matches part of the name without case', () => {
    const items = [{ name: 'NPM_TOKEN' }, { name: 'DEPLOY_TOKEN' }, { name: 'A' }] as never[]
    expect(sortSecrets(items).map((s: { name: string }) => s.name)).toEqual(['A', 'DEPLOY_TOKEN', 'NPM_TOKEN'])
    expect(secretMatches({ name: 'DEPLOY_TOKEN' }, 'deploy')).toBe(true)
    expect(secretMatches({ name: 'DEPLOY_TOKEN' }, ' npm ')).toBe(false)
  })
})

describe('refusals', () => {
  test("PLT-09's codes, worded", () => {
    expect(secretsProblem(apiError(412, 'precondition_failed', { reason: 'secret_exists' }), ORG)).toEqual({ key: 'web.settings.secrets.nameExists', field: 'name' })
    expect(secretsProblem(apiError(402, 'quota_exceeded', { limit: 'secrets_per_org', max: 500 }), ORG)).toEqual({ key: 'web.settings.secrets.limitReached', values: { max: 500 } })
    expect(secretsProblem(apiError(402, 'quota_exceeded', { limit: 'secrets_per_workspace' }), WORKSPACE)).toEqual({ key: 'web.settings.secrets.limitReached', values: { max: 200 } })
    expect(secretsProblem(apiError(402, 'quota_exceeded', { limit: 'secrets_per_org' }), ORG).values).toEqual({ max: 500 })
    // One of PLT-11's plan limits is not the secrets limit: worded as on every settings page, with the usage link
    expect(secretsProblem(apiError(402, 'quota_exceeded', { limitKey: 'storage.bytes.max', limit: 1000, used: 1000, resetsAt: null }), WORKSPACE)).toMatchObject({ key: 'web.settings.quotaReached', usageLink: true })
    const limited = new PlatformApiError({ status: 429, code: 'rate_limited', message: 'slow down (test)', requestId: 'req_test_1', retryAfterSeconds: 12 })
    expect(secretsProblem(limited, ORG)).toMatchObject({ key: 'web.common.rateLimited', values: { seconds: 12 }, retryAfterSeconds: 12 })
    expect(secretsProblem(apiError(403, 'forbidden'), WORKSPACE)).toMatchObject({ key: 'web.settings.notAllowed', notAllowed: true })
    expect(secretsProblem(apiError(404, 'not_found'), WORKSPACE)).toEqual({ key: 'cloud.workspace.gone', gone: true })
    expect(secretsProblem(apiError(404, 'not_found'), ORG)).toMatchObject({ key: 'web.settings.gone', gone: true })
    expect(secretsProblem(apiError(500, 'internal'), ORG)).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } })
  })

  test('a 400 validation_failed shows under the field its path names', () => {
    expect(secretsProblem(apiError(400, 'validation_failed', [{ path: 'params.name', message: 'is reserved' }]), ORG)).toEqual({
      key: 'web.settings.secrets.checkFields',
      fieldProblems: { name: { key: 'web.settings.secrets.nameRefused' } },
    })
    expect(secretsProblem(apiError(400, 'validation_failed', [{ path: 'body.expiresAt', message: 'must be in the future' }, { path: 'body.value', message: 'too large' }]), ORG).fieldProblems).toEqual({
      expires: { key: 'web.settings.secrets.expiresPast' },
      value: { key: 'web.settings.secrets.valueRefused' },
    })
    // A path this dialog has no field for: the settings pages' own words
    expect(secretsProblem(apiError(400, 'validation_failed', [{ path: 'body.shareWithWorkspaces', message: 'x' }]), WORKSPACE).key).toBe('web.settings.invalid')
  })

  test('only an unexpected failure is reported', () => {
    expect(isUnexpectedProblem(secretsProblem(apiError(500, 'internal'), ORG))).toBe(true)
    expect(isUnexpectedProblem(secretsProblem(apiError(412, 'precondition_failed'), ORG))).toBe(false)
    expect(isUnexpectedProblem(secretsProblem(apiError(403, 'forbidden'), ORG))).toBe(false)
  })

  test('every key the rules use is in en.json', () => {
    const keys = [
      'nameRequired', 'nameRule', 'nameRuleOther', 'reserved', 'nameExists', 'nameRefused', 'valueRequired', 'valueTooLarge', 'valueRefused',
      'expiresInvalid', 'expiresPast', 'limitReached', 'checkFields', 'providerVariable', 'replaceConfirm', 'deletedWithWorkspace', 'help', 'expired',
    ]
    for (const key of keys) expect(words[`web.settings.secrets.${key}`], key).toBeString()
    expect(words['cloud.workspace.gone']).toBeString()
  })
})
