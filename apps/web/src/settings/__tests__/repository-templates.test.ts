/** SCP-9: what the Repository templates card of the Git settings page checks and says (`repository-templates-model.ts`). */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, REPOSITORY_NAME_LIMITS, REPOSITORY_TEMPLATE_LIMITS, TEMPLATE_CHECKS } from '@nexgile/platform-client'
import { en } from '../../specs/__tests__/fixtures'
import { CHECK_KEYS, ruleFault, templateFaults, templatePathOf, templateProblem } from '../pages/repository-templates-model'

const refusal = (status: number, code: string, reason?: string) => new PlatformApiError({ status, code: code as never, message: 'x', requestId: 'r', ...(reason ? { details: { reason } } : {}) })
const said = (words: { key: string; values?: Record<string, unknown> }) => {
  const text = en(words.key, words.values)
  expect(text).not.toBe(words.key)
  return text
}

describe('the repository as typed or pasted', () => {
  test('a path, an address with or without .git, a page of the repository on GitLab', () => {
    const cases: [string, string][] = [
      ['acme/base', 'acme/base'],
      [' acme/base/ ', 'acme/base'],
      ['https://github.com/acme/base', 'acme/base'],
      ['https://github.com/acme/base.git', 'acme/base'],
      ['HTTPS://github.com/acme/base/?tab=readme#top', 'acme/base'],
      ['https://gitlab.test/acme/shop/base/-/tree/main', 'acme/shop/base'],
      ['https://', 'https://'],
      ['', ''],
    ]
    for (const [typed, path] of cases) expect([typed, templatePathOf(typed)]).toEqual([typed, path])
  })

  test('GitHub takes two parts, GitLab two or more; both fields are needed', () => {
    const faults = (path: string, provider: 'github' | 'gitlab', purpose = 'Services') => templateFaults({ path, purpose, provider, host: `${provider}.com` })
    expect(faults('acme/base', 'github')).toEqual({ path: null, purpose: null })
    expect(faults('acme/shop/base', 'gitlab').path).toBeNull()
    for (const path of ['acme', 'acme/shop/base', 'acme/a b', 'acme/..', 'https://github.com/acme/base/tree/main', 'https://']) expect([path, faults(path, 'github').path?.key]).toEqual([path, 'web.settings.git.templates.errors.pathInvalid'])
    expect(faults('acme', 'gitlab').path?.key).toBe('web.settings.git.templates.errors.pathInvalidGitLab')
    expect(faults('  ', 'github', '  ')).toEqual({ path: { key: 'web.settings.git.templates.errors.pathRequired' }, purpose: { key: 'web.settings.git.templates.errors.purposeRequired' } })
    expect(said(faults('acme/base', 'github', 'p'.repeat(REPOSITORY_TEMPLATE_LIMITS.purposeChars + 1)).purpose!)).toContain(String(REPOSITORY_TEMPLATE_LIMITS.purposeChars))
    for (const fault of [faults('acme', 'gitlab').path!, faults('', 'github', '').path!, faults('', 'github', '').purpose!, faults('acme', 'github').path!]) said(fault)
  })

  test('an address on another host is not taken as a repository of the chosen account', () => {
    const fault = (path: string, host: string | null) => templateFaults({ path, purpose: 'Services', provider: 'github', host }).path
    for (const path of ['https://github.com/acme/base', 'https://www.GitHub.com/acme/base.git', 'acme/base']) expect([path, fault(path, 'github.com')]).toEqual([path, null])
    expect(fault('http://127.0.0.1:4110/acme/base', '127.0.0.1:4110')).toBeNull()
    expect(said(fault('https://gitlab.com/acme/base', 'github.com')!)).toBe('This address is on gitlab.com, and the chosen Git account is on github.com. Choose a repository there, or connect gitlab.com first.')
    expect(fault('https://gitlab.com/acme/base', null)).toBeNull()
  })
})

test('the rule: empty takes it away, each fault has its words', () => {
  for (const rule of ['', '  ', 'shop-*', '{team,shared}-*', ' shop-* ']) expect([rule, ruleFault(rule)]).toEqual([rule, null])
  const keys = [['a b', 'ruleCharacters'], ['{a', 'ruleBraces'], ['{a,}', 'ruleBraces'], ['a'.repeat(REPOSITORY_NAME_LIMITS.ruleChars + 1), 'ruleTooLong'], ['{a,b,c,d,e}{a,b,c,d,e}{a,b,c,d,e}', 'ruleTooMany']] as const
  for (const [rule, key] of keys) {
    expect([rule, ruleFault(rule)?.key]).toEqual([rule, `web.settings.git.templates.errors.${key}`])
    said(ruleFault(rule)!)
  }
})

test('what the host said after a save, and refusals, in words', () => {
  for (const check of TEMPLATE_CHECKS) expect(said({ key: CHECK_KEYS[check], values: { name: 'acme/base' } })).toContain('acme/base')
  expect(templateProblem(refusal(409, 'name_taken', 'template_taken'))).toMatchObject({ field: 'path' })
  expect(templateProblem(refusal(409, 'stale_revision'))).toMatchObject({ stale: true })
  expect(said(templateProblem(refusal(422, 'limit_reached')))).toContain(String(REPOSITORY_TEMPLATE_LIMITS.perOrg))
  expect(templateProblem(refusal(404, 'not_found')).gone).toBe(true)
  for (const error of [refusal(409, 'name_taken', 'template_taken'), refusal(409, 'stale_revision')]) said(templateProblem(error))
})
