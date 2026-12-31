/**
 * WEB-07 step 5: the Git page's rules. PLT-05's callback parameters are shown by their words (never an unknown error
 * code as it came) and then taken out of the address; owners and admins manage installations; GitHub's address for a
 * suspended installation comes from its repositories' host; a removal's link is only an http(s) address; refusals
 * are worded by their code. (Moved here with the page from WEB-04's install return page.)
 */
import { describe, expect, test } from 'bun:test'
import { GIT_INSTALL_ERRORS, ORG_ROLES, PlatformApiError } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { createElement } from 'react'
import { render } from '../../specs/__tests__/fixtures'
import { ConnectionFunctions } from '../pages/ConnectionFunctions'
import { connectionName, FIRST_READING_MS, firstReading, gitControls, gitlabFunctions, gitProblem, INSTALL_ERROR_KEYS, INSTALL_ERROR_OTHER_KEY, installationTypeKey, installReturnOf, removedLinkKey, safeExternalUrl, selectionKey, suspendedFixUrl, withoutInstallReturn } from '../pages/git-model'

const words = en as Record<string, string>

function apiError(status: number, code: string, details?: unknown, extra: { retryAfterSeconds?: number } = {}) {
  return new PlatformApiError({ status, code: code as never, message: `${code} (test)`, requestId: 'req_test_1', details, ...extra })
}

test('of two connections with one name each is called with its host, so that nobody removes the other one', () => {
  const t = (key: string, values: Record<string, unknown> = {}) => words[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
  const azure = { id: 'a', provider: 'azure_devops', accountType: 'organization', accountLogin: 'contoso' } as const
  const bitbucket = { id: 'b', provider: 'bitbucket', accountType: 'workspace', accountLogin: 'Contoso' } as const
  const gitlab = { id: 'c', provider: 'gitlab', accountType: 'group', accountLogin: 'shop' } as const
  const all = [azure, bitbucket, gitlab]
  expect(all.map(one => connectionName(one, all, t))).toEqual(['contoso (Azure DevOps organisation)', 'Contoso (Bitbucket workspace)', 'shop'])
  expect(connectionName(azure, [azure, gitlab], t)).toBe('contoso')
})

test('an empty list is "still being read" for two minutes after the connection, then "no repositories"', () => {
  const at = '2026-12-24T07:13:00.000Z'
  const github = { createdAt: at, provider: 'github' } as const
  const now = Date.parse(at)
  expect(firstReading(github, 0, now)).toBe(true)
  expect(firstReading(github, 0, now + FIRST_READING_MS - 1)).toBe(true)
  expect(firstReading(github, 0, now + FIRST_READING_MS)).toBe(false)
  expect(firstReading(github, 3, now)).toBe(false)
  // another Git server lists nothing itself: its list is empty because the last repository was taken out
  expect(firstReading({ createdAt: at, provider: 'generic' }, 0, now)).toBe(false)
})

describe('installReturnOf', () => {
  test('?installed=1', () => {
    expect(installReturnOf('?installed=1')).toEqual({ kind: 'installed', account: null })
    expect(installReturnOf('?installed=1&account=acme-dev')).toEqual({ kind: 'installed', account: 'acme-dev' })
  })

  test("each of PLT-05's codes has its words; only already_attached names the account", () => {
    for (const code of GIT_INSTALL_ERRORS) {
      const shown = installReturnOf(`?error=${code}&account=other-org`)
      // A request to the owners of the GitHub account is no failure to try again
      if (code === 'approval_requested') expect(shown).toEqual({ kind: 'waiting', key: INSTALL_ERROR_KEYS[code] })
      else expect(shown).toEqual({ kind: 'error', key: INSTALL_ERROR_KEYS[code], account: code === 'already_attached' ? 'other-org' : null })
      expect(words[INSTALL_ERROR_KEYS[code]], code).toBeString()
    }
    expect(words['cloud.github.installError.github_unavailable']).toBe('GitHub did not answer. Try again in a moment.')
    // Whoever reads these did start the install, so they are an owner or admin here: what is missing is at GitHub
    for (const code of ['cancelled', 'approval_requested', 'not_owner'] as const) expect(words[INSTALL_ERROR_KEYS[code]], code).not.toMatch(/admin|this organisation/)
  })

  test('anything else is the generic words, never the raw value', () => {
    for (const value of ['', 'meteor', '<script>alert(1)</script>', 'constructor', '__proto__', 'NOT_OWNER', 'not_owner ']) {
      const shown = installReturnOf(`?error=${encodeURIComponent(value)}`)
      expect(shown).toEqual({ kind: 'error', key: INSTALL_ERROR_OTHER_KEY, account: null })
    }
    expect(words[INSTALL_ERROR_OTHER_KEY]).toBeString()
  })

  test('already_attached without an account, or with an empty one, names none; a long one is cut to 255', () => {
    expect(installReturnOf('?error=already_attached')).toEqual({ kind: 'error', key: INSTALL_ERROR_KEYS.already_attached, account: null })
    expect(installReturnOf('?error=already_attached&account=')).toEqual({ kind: 'error', key: INSTALL_ERROR_KEYS.already_attached, account: null })
    const shown = installReturnOf(`?error=already_attached&account=${'a'.repeat(400)}`)
    expect(shown.kind === 'error' && shown.account?.length).toBe(255)
  })

  test('an error wins over installed=1, and nothing (or another value) is the plain settings view', () => {
    expect(installReturnOf('?installed=1&error=not_owner').kind).toBe('error')
    expect(installReturnOf('')).toEqual({ kind: 'none' })
    expect(installReturnOf('?installed=0')).toEqual({ kind: 'none' })
    expect(installReturnOf('?installed=true')).toEqual({ kind: 'none' })
    expect(installReturnOf('installed=1')).toEqual({ kind: 'installed', account: null })
  })
})

describe('withoutInstallReturn', () => {
  test('takes out installed, error and account, keeps the rest and the fragment', () => {
    expect(withoutInstallReturn('http://localhost:5180/o/acme/settings/git?installed=1')).toBe('/o/acme/settings/git')
    expect(withoutInstallReturn('http://localhost:5180/o/acme/settings/git?error=already_attached&account=x&tab=2#top')).toBe('/o/acme/settings/git?tab=2#top')
  })

  test('null when there is nothing to take out (no history change)', () => {
    expect(withoutInstallReturn('http://localhost:5180/o/acme/settings/git')).toBeNull()
    expect(withoutInstallReturn('http://localhost:5180/o/acme/settings/git?tab=2')).toBeNull()
  })
})

describe('who manages installations', () => {
  test('owners and admins (git.installation.manage); editors and viewers read only', () => {
    expect(ORG_ROLES.filter(role => gitControls({ role }).canManage)).toEqual(['owner', 'admin'])
  })
})

describe('what an installation is', () => {
  test('GitHub organisation or user account, GitLab, another host', () => {
    expect(installationTypeKey({ provider: 'github', accountType: 'Organization' })).toBe('web.settings.git.type.githubOrganization')
    expect(installationTypeKey({ provider: 'github', accountType: 'User' })).toBe('web.settings.git.type.githubUser')
    expect(installationTypeKey({ provider: 'gitlab', accountType: 'group' })).toBe('web.settings.git.type.gitlab')
    expect(installationTypeKey({ provider: 'azure_devops', accountType: 'organisation' })).toBe('web.settings.git.type.azureDevOps')
    expect(installationTypeKey({ provider: 'generic', accountType: 'host' })).toBe('web.settings.git.type.generic')
    expect(selectionKey('all')).toBe('web.settings.git.selection.all')
    expect(selectionKey('selected')).toBe('web.settings.git.selection.selected')
    expect(selectionKey(null)).toBeNull()
    // RPO-4: how much of Bitbucket is connected
    expect(['workspace', 'project', 'repository'].map(accountType => words[installationTypeKey({ provider: 'bitbucket', accountType })])).toEqual(['Bitbucket workspace', 'Bitbucket project', 'Bitbucket repository'])
    for (const key of ['web.settings.git.type.githubOrganization', 'web.settings.git.type.githubUser', 'web.settings.git.type.gitlab', 'web.settings.git.type.azureDevOps', 'web.settings.git.type.generic', 'web.settings.git.selection.all', 'web.settings.git.selection.selected']) {
      expect(words[key], key).toBeString()
    }
  })
})

describe('what is left to do at the host after a removal', () => {
  test('uninstall the App, revoke the token, or take the application out of the Azure DevOps organisation', () => {
    const connection = (signIn: 'token' | 'client_secret' | 'certificate') => ({ signIn }) as NonNullable<Parameters<typeof removedLinkKey>[0]['connection']>
    expect(removedLinkKey({ provider: 'github', connection: null })).toBe('web.settings.git.uninstallLink')
    expect(removedLinkKey({ provider: 'gitlab', connection: connection('token') })).toBe('web.settings.git.revokeTokenLink')
    for (const provider of ['azure_devops', 'bitbucket'] as const) expect(removedLinkKey({ provider, connection: connection('token') })).toBe('web.settings.git.revokeTokenLink')
    for (const signIn of ['client_secret', 'certificate'] as const) expect(removedLinkKey({ provider: 'azure_devops', connection: connection(signIn) })).toBe('web.settings.git.azure.removeUserLink')
    for (const key of ['uninstallLink', 'revokeTokenLink', 'azure.removeUserLink']) expect(words[`web.settings.git.${key}`], key).toBeString()
  })
})

describe('RPO-2.1: what works with a GitLab connection', () => {
  const states = (o: Partial<Parameters<typeof gitlabFunctions>[0]>) =>
    Object.fromEntries(gitlabFunctions({ scopes: ['read_api', 'read_repository'], webhook: false, credentialState: 'valid', ...o }).map(f => [f.key.split('.').at(-1)!, f.scope ? `${f.state} ${f.scope}` : f.state]))

  test('each function by the scopes of the token and the webhook, naming the scope that is missing', () => {
    expect(states({})).toEqual({ clone: 'works', push: 'scope write_repository', code: 'works', pushes: 'later', follow: 'later', checks: 'works', export: 'scope api', drift: 'both api' })
    expect(states({ scopes: ['api', 'read_repository', 'write_repository'], webhook: true })).toEqual({ clone: 'works', push: 'works', code: 'works', pushes: 'works', follow: 'works', checks: 'works', export: 'works', drift: 'works' })
    // of a project or a group, `api` alone opens no push (docs.gitlab.com, access token scopes), and the row above says "Can only read"
    expect(states({ scopes: ['api', 'read_repository'] })).toEqual({ clone: 'works', push: 'scope write_repository', code: 'works', pushes: 'later', follow: 'later', checks: 'works', export: 'works', drift: 'webhook' })
    expect(states({ scopes: ['read_repository'], webhook: true })).toEqual({ clone: 'works', push: 'scope write_repository', code: 'scope read_api', pushes: 'scope read_api', follow: 'scope read_api', checks: 'scope read_api', export: 'scope api', drift: 'scope api' })
    // no list of scopes from an old GitLab: nothing is claimed to work
    expect(Object.values(states({ scopes: [] }))).not.toContain('works')
  })

  test('a token that is refused or expired: everything needs a new one', () => {
    for (const credentialState of ['invalid', 'expired'] as const) expect(new Set(Object.values(states({ credentialState })))).toEqual(new Set(['token']))
  })

  test('the list says each in words, with a mark that is not the only sign', () => {
    const html = render(createElement(ConnectionFunctions, { provider: 'gitlab', connection: { host: 'gitlab.com', scopes: ['read_api', 'read_repository'], canPush: false, webhook: false, credentialState: 'valid' } }))
    expect(html).toContain('What works with this token')
    expect(html).toContain('Needs a token with the scope api')
    expect(html).toContain('Needs the webhook and a token with the scope api')
    // the clone, the code intelligence, and why a check failed (PRQ-8)
    expect(html.match(/data-state="works"/g)).toHaveLength(3)
    expect(html).toContain(en['web.settings.git.functions.checks'])
    // RPO-2.2: a push without the webhook
    expect(html).toContain('Works within 15 minutes, for the default branch. With the webhook: at once, and for every branch')
    expect(html).toContain('Work items follow the merge requests that name them')
    expect(html).toContain('Works within an hour. With the webhook: at once')
    expect(html).not.toContain('{{')
    expect(html).not.toContain('GitHub')
  })
})

describe('suspendedFixUrl', () => {
  const org = { provider: 'github' as const, accountType: 'Organization', accountLogin: 'acme dev' }
  test("GitHub's installation settings of the account, on its repositories' host", () => {
    expect(suspendedFixUrl(org, 'https://github.com/acme-dev/hello-world')).toBe('https://github.com/organizations/acme%20dev/settings/installations')
    expect(suspendedFixUrl({ ...org, accountType: 'User' }, 'http://127.0.0.1:4110/someone/repo')).toBe('http://127.0.0.1:4110/settings/installations')
  })

  test('no repository, an address that is not http(s), or not GitHub: no link', () => {
    expect(suspendedFixUrl(org, undefined)).toBeNull()
    expect(suspendedFixUrl(org, 'javascript:alert(1)')).toBeNull()
    expect(suspendedFixUrl(org, 'not a url')).toBeNull()
    expect(suspendedFixUrl({ ...org, provider: 'gitlab' }, 'https://gitlab.com/a/b')).toBeNull()
  })
})

describe('safeExternalUrl', () => {
  test('only http(s) addresses become links', () => {
    expect(safeExternalUrl('https://github.com/organizations/acme/settings/installations/2001')).toBe('https://github.com/organizations/acme/settings/installations/2001')
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull()
    expect(safeExternalUrl('data:text/html,hi')).toBeNull()
    expect(safeExternalUrl('')).toBeNull()
  })
})

describe('gitProblem', () => {
  test('a mistyped account login, a suspended installation, the 5-minute sync wait, a lost right', () => {
    expect(gitProblem(apiError(400, 'confirm_mismatch'))).toEqual({ key: 'web.settings.git.confirmMismatch' })
    expect(gitProblem(apiError(409, 'conflict', { reason: 'installation_suspended' })).key).toBe('web.settings.git.suspendedRefused')
    const wait = gitProblem(apiError(429, 'rate_limited', { retryAfterSeconds: 240 }, { retryAfterSeconds: 240 }))
    expect(wait.retryAfterSeconds).toBe(240)
    expect(gitProblem(apiError(403, 'forbidden'))).toMatchObject({ key: 'web.settings.notAllowed', notAllowed: true })
    expect(gitProblem(apiError(404, 'not_found'))).toMatchObject({ gone: true })
    for (const key of ['web.settings.git.confirmMismatch', 'web.settings.git.suspendedRefused']) expect(words[key], key).toBeString()
  })
})
