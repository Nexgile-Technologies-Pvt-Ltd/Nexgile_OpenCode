/**
 * PRQ-6: how people sign in at the organisation's Git servers that are not GitHub (`GitSignInsPanel.tsx`). Each kind of server has its
 * own words for its fields and steps; the form finds what is wrong before it sends, needs a secret only for another application, and
 * says beforehand whom that unlinks. What it sends is what the platform takes, and each of the platform's refusals has words.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createElement } from 'react'
import { GIT_SIGN_IN_PROBLEMS, PlatformApiError, SaveGitSignInBody, type GitSignInServer } from '@nexgile/platform-client'
import { GUIDE_FILES } from '../../guides/guides'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { GitSignInsView, SignInFields, SignInSteps } from '../GitSignInsPanel'
import { isAnotherApp, kindOf, SIGN_IN_PROBLEM_KEYS, SIGN_IN_WORDS, signInBody, signInForm, signInLabels, signInProblems, signInRefusal, withoutSecret, type SignInForm, type SignInKind } from '../pages/git-sign-in-model'

const REPO = resolve(import.meta.dir, '../../../../..')
const ID = '11111111-2222-3333-4444-555555555555'
const CALLBACK = 'https://app.nexgile.test/api/v1/git/people/callback'
const app = (over: Partial<NonNullable<GitSignInServer['app']>> = {}): NonNullable<GitSignInServer['app']> => ({ id: '0199c0de-0000-7000-8000-000000000001', clientId: 'app-1', tenant: null, updatedAt: '2026-12-31T08:00:00.000Z', people: 2, ...over })
const gitLab: GitSignInServer = { provider: 'gitlab', baseUrl: 'https://gitlab.com', host: 'gitlab.com', product: null, suggestedTenant: null, app: null }
const SERVERS: Record<SignInKind, GitSignInServer> = {
  gitlab: gitLab,
  azure_devops: { ...gitLab, provider: 'azure_devops', baseUrl: 'https://dev.azure.com/contoso', host: 'dev.azure.com/contoso', suggestedTenant: 'contoso.test' },
  bitbucket: { ...gitLab, provider: 'bitbucket', baseUrl: 'https://bitbucket.org/contoso', host: 'bitbucket.org/contoso', product: 'cloud' },
  bitbucket_server: { ...gitLab, provider: 'bitbucket', baseUrl: 'https://git.contoso.test/bitbucket', host: 'git.contoso.test/bitbucket', product: 'data_center' },
}
const KINDS = Object.entries(SERVERS) as Array<[SignInKind, GitSignInServer]>
const nothing = () => {}
const view = (servers: GitSignInServer[], said: Parameters<typeof GitSignInsView>[0]['said'] = null) => render(createElement(GitSignInsView, { servers, said, onEdit: nothing, onRemove: nothing }))
const fields = (server: GitSignInServer, form: SignInForm) => render(createElement(SignInFields, { id: 'f', form, problems: {}, busy: false, onChange: nothing, onLeave: nothing, server }))

describe('the list of the servers', () => {
  test('is not there where GitHub is the only one', () => expect(view([])).toBe(''))

  test('says of each whether people can sign in there and how many did, and each button names its server', () => {
    const html = view([gitLab, { ...SERVERS.azure_devops, app: app({ people: 1, tenant: ID }) }, { ...SERVERS.bitbucket, app: app({ people: 1234 }) }])
    const text = textOf(html)
    expect(html.match(/data-state="(none|ready)"/g)).toEqual(['data-state="none"', 'data-state="ready"', 'data-state="ready"'])
    for (const words of [en('web.settings.git.signIns.none'), '1 person has linked their account.', '1,234 people have linked their account.']) expect(text).toContain(words)
    for (const name of ['Set up the sign-in at gitlab.com', 'Change the sign-in at dev.azure.com/contoso', 'Remove the sign-in at dev.azure.com/contoso']) expect(html).toContain(`aria-label="${name}"`)
    expect(html.match(/<button/g)).toHaveLength(5)
  })

  test('says what was done', () => {
    expect(textOf(view([gitLab], { kind: 'saved', host: 'gitlab.com' }))).toContain('People can link their account at gitlab.com now')
    expect(textOf(view([gitLab], { kind: 'removed', host: 'gitlab.com' }))).toContain('The sign-in at gitlab.com is removed.')
  })
})

describe('the form for the application', () => {
  test('has the words of each server, the address to copy, and the tenant at Azure DevOps alone', () => {
    for (const [kind, server] of KINDS) {
      expect([kind, kindOf(server)]).toEqual([kind, kind])
      const words = SIGN_IN_WORDS[kind]
      const steps = render(createElement(SignInSteps, { server, callbackUrl: CALLBACK }))
      expect(steps.match(/<li/g)).toHaveLength(3)
      expect(textOf(steps)).toContain(CALLBACK)
      // the step names the address as the server's own form does
      expect(textOf(steps)).toContain(`enter the ${en(words.address)} from below`.replace('enter', textOf(steps).includes('Enter the') ? 'Enter' : 'enter'))
      expect(textOf(steps)).not.toContain('{{')
      const html = fields(server, signInForm(server))
      for (const label of [words.clientId, words.clientSecret]) expect(textOf(html)).toContain(en(label))
      expect([kind, html.includes('data-connection-field="tenant"')]).toEqual([kind, kind === 'azure_devops'])
      expect(html).toMatch(/<input[^>]*type="password"[^>]*data-connection-field="clientSecret"|<input[^>]*data-connection-field="clientSecret"[^>]*type="password"/)
    }
    expect(Object.keys(signInLabels('azure_devops'))).toEqual(['tenant', 'clientId', 'clientSecret'])
  })

  test('begins with what is there, without the secret, and with the tenant of our own connection', () => {
    expect(signInForm(SERVERS.azure_devops)).toEqual({ clientId: '', clientSecret: '', tenant: 'contoso.test' })
    expect(signInForm({ app: app({ tenant: ID }), suggestedTenant: 'contoso.test' })).toEqual({ clientId: 'app-1', clientSecret: '', tenant: ID })
    expect(withoutSecret({ clientId: 'a', clientSecret: 'b', tenant: 'c' })).toEqual({ clientId: 'a', clientSecret: '', tenant: 'c' })
  })

  test('finds what is wrong before it is sent, and what it sends the platform takes', () => {
    const at = (server: GitSignInServer, form: Partial<SignInForm>) => Object.fromEntries(Object.entries(signInProblems(server, { clientId: 'app-1', clientSecret: 'secret', tenant: '', ...form })).map(([field, problem]) => [field, problem.key.split('.').at(-1)]))
    const azure = SERVERS.azure_devops
    const CASES: Array<[GitSignInServer, Partial<SignInForm>, Record<string, string>]> = [
      [gitLab, {}, {}],
      [gitLab, { clientId: ' app-1 ', clientSecret: ' secret\n' }, {}],
      [gitLab, { clientId: ' ', clientSecret: '' }, { clientId: 'clientIdMissing', clientSecret: 'secretMissing' }],
      [gitLab, { clientId: 'two words', clientSecret: 'sécret' }, { clientId: 'notCopied', clientSecret: 'notCopied' }],
      [gitLab, { clientId: 'x'.repeat(301), clientSecret: 'x'.repeat(1001) }, { clientId: 'notCopied', clientSecret: 'notCopied' }],
      [azure, { clientId: ID, tenant: ID }, {}],
      [azure, { clientId: ID, tenant: 'contoso.com' }, {}],
      [azure, { clientId: 'app-1', tenant: '' }, { clientId: 'clientIdAzure', tenant: 'tenantMissing' }],
      [azure, { clientId: ID, tenant: 'https://contoso.com' }, { tenant: 'tenantInvalid' }],
      // the same application keeps its secret, another one needs its own
      [{ ...gitLab, app: app() }, { clientSecret: '' }, {}],
      [{ ...gitLab, app: app() }, { clientId: 'app-2', clientSecret: '' }, { clientSecret: 'secretOfAnother' }],
      [{ ...azure, app: app({ clientId: ID, tenant: ID }) }, { clientId: ID, tenant: 'contoso.com', clientSecret: '' }, { clientSecret: 'secretOfAnother' }],
    ]
    for (const [server, form, problems] of CASES) {
      expect([form, at(server, form)]).toEqual([form, problems])
      const body = signInBody(server, { clientId: 'app-1', clientSecret: 'secret', tenant: '', ...form })
      if (Object.keys(problems).length === 0) expect(SaveGitSignInBody.safeParse(body).success).toBe(true)
      expect('tenant' in body).toBe(server.provider === 'azure_devops')
    }
    expect(signInBody(gitLab, { clientId: ' app-1 ', clientSecret: ' ', tenant: 'left' })).toEqual({ baseUrl: 'https://gitlab.com', clientId: 'app-1' })
  })

  test('says whom another application unlinks, and nothing where it unlinks nobody', () => {
    const server = { ...gitLab, app: app({ people: 3 }) }
    const same = signInForm(server)
    expect(fields(server, same)).not.toContain('data-git-sign-in-unlinks')
    expect(fields(server, { ...same, clientSecret: 'new' })).not.toContain('data-git-sign-in-unlinks')
    expect(textOf(fields(server, { ...same, clientId: 'app-2' }))).toContain('This is another application. 3 people who linked their account there are unlinked.')
    expect(fields({ ...gitLab, app: app({ people: 0 }) }, { ...same, clientId: 'app-2' })).not.toContain('data-git-sign-in-unlinks')
    expect([isAnotherApp(gitLab, same), isAnotherApp(server, { ...same, tenant: 'x' })]).toEqual([false, false])
  })

  test('every refusal of the platform has its words', () => {
    const refused = (details: unknown, code = 'validation_failed', status = 400) => signInRefusal(new PlatformApiError({ status, code: code as never, message: 'refused (test)', requestId: 'req_1', details }))
    expect(Object.keys(SIGN_IN_PROBLEM_KEYS)).toEqual([...GIT_SIGN_IN_PROBLEMS])
    expect(refused([{ path: 'clientSecret', message: 'no', reason: 'app_refused' }]).fieldProblems).toEqual({ clientSecret: { key: 'web.settings.git.signIns.problem.appRefused' } })
    expect(refused([{ path: 'baseUrl', message: 'no', reason: 'unreachable' }])).toEqual({ key: 'web.settings.git.signIns.problem.unreachable' })
    expect(refused([{ path: 'body.tenant', message: 'no' }]).fieldProblems).toEqual({ tenant: { key: 'web.settings.connections.form.refused' } })
    expect(refused(undefined, 'not_found', 404).key).toBe('web.settings.git.signIns.problem.gone')
    expect(refused(undefined, 'conflict', 409).key).toBe('web.settings.git.signIns.problem.changed')
    expect(refused({ retryAfterSeconds: 60 }, 'rate_limited', 429).retryAfterSeconds).toBeGreaterThan(0)
  })

  test('the guide of each server says the same with its scopes, and has the address', () => {
    const NAMED: Record<SignInKind, string[]> = {
      gitlab: ['`api`', '`write_repository`', '**Redirect URI**', '**Application ID**'],
      azure_devops: ['`vso.code_write`', '**Redirect URI**', '**Application (client) ID**', '**Directory (tenant) ID**'],
      bitbucket: ['**OAuth consumers**', '**Callback URL**', '**Key**'],
      bitbucket_server: ['**Application links**', '**Redirect URL**', '**Client ID**'],
    }
    for (const [kind] of KINDS) {
      const text = readFileSync(join(REPO, GUIDE_FILES[SIGN_IN_WORDS[kind].guide]), 'utf8')
      const part = text.split('\n## ').find(section => section.startsWith('Commits in the name of people')) ?? ''
      for (const words of [...NAMED[kind], '/api/v1/git/people/callback']) expect([kind, words, part.includes(words)]).toEqual([kind, words, true])
    }
  })
})
