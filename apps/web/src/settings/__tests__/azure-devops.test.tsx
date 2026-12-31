/**
 * RPO-3.1 (#970): Azure DevOps on the Git settings page. The form finds what is wrong before it sends, takes an organisation
 * in every way the server does, and sends only the chosen way to sign in. Each reason of `AZURE_DEVOPS_PROBLEMS` has words
 * under the field it is about; the card says when a credential ends, ended, was refused, or could not be checked. The guide
 * has the same names as the form. RPO-3.3 (#972): what works with a connection by its right to push and its service hooks,
 * and the values for the hooks.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { AZURE_DEVOPS_PROBLEMS, CreateConnectionBody, PlatformApiError, RotateTokenBody, type GitConnection } from '@nexgile/platform-client'
import { createElement } from 'react'
import { GUIDE_FILES, readGuide } from '../../guides/guides'
import { inlineText } from '../../legal/markdown'
import { en, render } from '../../specs/__tests__/fixtures'
import { HookValues } from '../pages/HostHooksDialog'
import { azureForm, azureProblemKey, azureProblems, azureRefusal, connectBody, FIELD_LABELS, METHOD_KEYS, organisationName, SIGN_IN_METHODS, signInOf, withoutSignIn, type AzureForm } from '../pages/azure-devops-model'
import { ConnectionCredential } from '../pages/ConnectionCredential'
import { ConnectionFunctions } from '../pages/ConnectionFunctions'
import { azureFunctions, pushesByScope } from '../pages/git-model'
import { connectionState } from '../pages/host-connection-model'

const REPO = resolve(import.meta.dir, '../../../../..')
const NOW = new Date(2026, 11, 23, 12)
const CLIENT = '5d3a9c1e-1234-4a5b-8c6d-0123456789ab'
const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----'
const KEY = '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----'
const filled: AzureForm = { ...azureForm(), organisation: 'https://dev.azure.com/contoso', tenant: 'contoso.onmicrosoft.com', clientId: CLIENT, certificate: PEM, privateKey: KEY, secret: 'made-up-secret', token: 'made-up-token', ends: '2027-06-30' }
const refused = (details: unknown, code = 'validation_failed', status = 400) => new PlatformApiError({ status, code: code as never, message: 'refused (test)', requestId: 'req_1', details })

describe('the organisation', () => {
  const GIVEN: Array<[string, string | null]> = [
    ['contoso', 'contoso'],
    ['  Contoso-Shop-2 ', 'Contoso-Shop-2'],
    ['https://dev.azure.com/contoso', 'contoso'],
    ['https://dev.azure.com/contoso/', 'contoso'],
    ['dev.azure.com/contoso', 'contoso'],
    ['HTTPS://DEV.AZURE.COM/Contoso/My%20shop/_git/web', 'Contoso'],
    ['https://contoso@dev.azure.com/contoso/Shop/_git/web', 'contoso'],
    ['https://contoso.visualstudio.com', 'contoso'],
    ['contoso.visualstudio.com/Shop', 'contoso'],
    ['http://dev.azure.com/contoso', null],
    ['https://dev.azure.com/', null],
    ['https://dev.azure.com', null],
    ['https://dev.azure.com.example.com/contoso', null],
    ['https://github.com/contoso', null],
    ['https://visualstudio.com/contoso', null],
    ['my shop', null],
    ['-contoso', null],
    ['contoso_shop', null],
    ['a/b', null],
    ['https://', null],
  ]

  test('is taken as its name or any address in it, and the page and the server agree', async () => {
    // by its path: the web app's type check does not include the server
    const { organisationOf } = (await import(join(REPO, 'apps/platform-api/src/modules/git/azure-devops/names.ts') as string)) as { organisationOf(text: string): { organisation: string } | { problem: string } }
    for (const [given, name] of GIVEN) {
      expect({ given, name: organisationName(given) }).toEqual({ given, name })
      const server = organisationOf(given)
      expect({ given, server: 'problem' in server ? null : server.organisation }).toEqual({ given, server: name })
      expect({ given, problem: azureProblems({ ...filled, organisation: given }, NOW).organisation?.key }).toEqual({ given, problem: name ? undefined : 'web.settings.git.azure.problem.organisationInvalid' })
    }
    expect(azureProblems({ ...filled, organisation: ' ' }, NOW).organisation).toEqual({ key: 'web.settings.git.azure.organisationMissing' })
  })
})

describe('the form', () => {
  test('starts with the certificate, and says for each way what is missing', () => {
    const empty = azureForm()
    expect(empty.method).toBe('certificate')
    const missing = (method: AzureForm['method']) => Object.keys(azureProblems({ ...empty, method }, NOW)).sort()
    expect(missing('certificate')).toEqual(['certificate', 'clientId', 'organisation', 'privateKey', 'tenant'])
    expect(missing('client_secret')).toEqual(['clientId', 'organisation', 'secret', 'tenant'])
    expect(missing('token')).toEqual(['organisation', 'token'])
    for (const method of SIGN_IN_METHODS) expect(azureProblems({ ...filled, method }, NOW)).toEqual({})
  })

  test('a tenant, an application, a secret and a day that cannot be right', () => {
    const secret: AzureForm = { ...filled, method: 'client_secret' }
    for (const tenant of ['contoso', 'https://contoso.com', 'con toso.com']) expect(azureProblems({ ...secret, tenant }, NOW).tenant, tenant).toBeDefined()
    for (const clientId of ['contoso', CLIENT.slice(1), `{${CLIENT}}`]) expect(azureProblems({ ...secret, clientId }, NOW).clientId, clientId).toBeDefined()
    for (const value of ['short', 'has a space in it', 'x'.repeat(2049)]) expect(azureProblems({ ...secret, secret: value }, NOW).secret?.key).toBe('web.settings.connections.form.secretInvalid')
    expect(azureProblems({ ...filled, method: 'token', token: 'x'.repeat(513) }, NOW).token).toBeDefined()
    for (const ends of ['2026-12-23', '2026-02-30', 'tomorrow']) expect(azureProblems({ ...secret, ends }, NOW).ends?.key, ends).toBe('web.settings.connections.form.endsPast')
    // the two files changed places
    expect(Object.keys(azureProblems({ ...filled, certificate: KEY, privateKey: PEM }, NOW)).sort()).toEqual(['certificate', 'privateKey'])
    // a certificate says its end itself: a day left from another way does not count
    expect(azureProblems({ ...filled, ends: '2020-01-01' }, NOW)).toEqual({})
  })

  test('sends only the chosen way, as the server takes it, with the end of the chosen day', () => {
    const ends = new Date(2027, 5, 30).toISOString()
    const sent = {
      certificate: { method: 'certificate', tenant: 'contoso.onmicrosoft.com', clientId: CLIENT, certificate: PEM, privateKey: KEY },
      client_secret: { method: 'client_secret', tenant: 'contoso.onmicrosoft.com', clientId: CLIENT, secret: 'made-up-secret', expiresAt: ends },
      token: { method: 'token', token: 'made-up-token', expiresAt: ends },
    } as const
    for (const method of SIGN_IN_METHODS) {
      const form = { ...filled, method, tenant: ' contoso.onmicrosoft.com ', certificate: `\n${PEM}\n`, secret: ' made-up-secret ' }
      expect(signInOf(form)).toEqual(sent[method])
      expect(CreateConnectionBody.parse(connectBody(form))).toEqual({ provider: 'azure_devops', baseUrl: 'https://dev.azure.com/contoso', label: 'contoso', signIn: sent[method] })
      expect(RotateTokenBody.safeParse({ signIn: signInOf(form) }).success).toBe(true)
    }
    expect(signInOf({ ...filled, method: 'token', ends: '' })).toMatchObject({ expiresAt: null })
  })

  test('a new credential starts with what is known, and nothing of a credential stays', () => {
    const connection = { baseUrl: 'https://dev.azure.com/contoso', signIn: 'client_secret', tenant: 'contoso.onmicrosoft.com', clientId: CLIENT } as const
    expect(azureForm(connection)).toEqual({ ...azureForm(), organisation: connection.baseUrl, method: 'client_secret', tenant: connection.tenant, clientId: CLIENT })
    expect(azureForm({ ...connection, signIn: 'token', tenant: null, clientId: null })).toMatchObject({ method: 'token', tenant: '', clientId: '' })
    const left = JSON.stringify(withoutSignIn(filled))
    for (const value of [filled.secret, filled.token, 'BEGIN']) expect(left).not.toContain(value)
  })
})

describe('a refusal', () => {
  test('each reason of the server has its own words', () => {
    const texts = AZURE_DEVOPS_PROBLEMS.map((reason) => en(azureProblemKey(reason)))
    expect(new Set(texts).size).toBe(AZURE_DEVOPS_PROBLEMS.length)
    for (const text of texts) expect(text).toMatch(/^[A-Z].+[.]$/)
    expect(azureProblemKey('meteor')).toBe('web.settings.connections.problem.other')
    expect(azureProblemKey('constructor')).toBe('web.settings.connections.problem.other')
  })

  test('is shown under the field it is about', () => {
    const field = (path: string, reason: string, method: AzureForm['method'] = 'client_secret') => azureRefusal(refused([{ path, message: 'x', reason }]), { method }).fieldProblems
    expect(field('signIn.tenant', 'tenant_unknown')).toEqual({ tenant: { key: 'web.settings.connections.problem.tenantUnknown' } })
    expect(field('signIn.clientId', 'access_level')).toEqual({ clientId: { key: 'web.settings.git.azure.problem.accessLevel' } })
    expect(field('baseUrl', 'organisation_unknown')).toEqual({ organisation: { key: 'web.settings.git.azure.problem.organisationUnknown' } })
    expect(field('body.signIn.expiresAt', '')).toEqual({ ends: { key: 'web.settings.connections.form.refused' } })
    // a word about the whole sign-in goes to what proves it
    for (const [method, at] of [['certificate', 'certificate'], ['client_secret', 'secret'], ['token', 'token']] as const) expect(Object.keys(field('signIn', 'token_refused', method)!)).toEqual([at])
  })

  test('that is about the network is no word about a field; a path nobody knows and other errors read as on the page', () => {
    for (const reason of ['unreachable', 'too_many_requests']) expect(azureRefusal(refused([{ path: 'baseUrl', message: 'x', reason }]), { method: 'token' })).toEqual({ key: azureProblemKey(reason) })
    expect(azureRefusal(refused([{ path: 'other', message: 'x' }]), { method: 'token' }).fieldProblems).toBeUndefined()
    expect(azureRefusal(refused(undefined, 'feature_disabled', 403), { method: 'token' }).key).toBe('web.flags.disabled')
  })
})

describe('the card', () => {
  const at = (days: number) => new Date(NOW.getTime() + days * 86_400_000).toISOString()
  const connection: GitConnection = { baseUrl: 'https://dev.azure.com/contoso', host: 'dev.azure.com', label: 'contoso', scopes: [], canPush: true, signIn: 'certificate', tenant: 'contoso.onmicrosoft.com', clientId: CLIENT, credentialState: 'valid', tokenExpiresAt: at(300), validatedAt: at(-1), lastError: null, webhook: false }
  const shown = (change: Partial<GitConnection>) => render(createElement(ConnectionCredential, { connection: { ...connection, ...change }, kind: en(METHOD_KEYS[change.signIn ?? connection.signIn].label), now: NOW.getTime(), scoped: pushesByScope({ ...connection, ...change }) }))

  test('says what counts first', () => {
    const state = (change: Partial<GitConnection>) => connectionState({ ...connection, ...change }, NOW.getTime())
    expect(state({})).toBe('ok')
    expect(state({ tokenExpiresAt: null })).toBe('ok')
    expect(state({ tokenExpiresAt: at(14) })).toBe('ends_soon')
    expect(state({ tokenExpiresAt: at(14.1) })).toBe('ok')
    expect(state({ tokenExpiresAt: at(-0.01) })).toBe('expired')
    expect(state({ credentialState: 'expired' })).toBe('expired')
    expect(state({ credentialState: 'invalid', lastError: 'x' })).toBe('refused')
    expect(state({ lastError: 'x', tokenExpiresAt: at(3) })).toBe('unreachable')
  })

  test('what Nexgile signs in with, its end, and the rights', () => {
    const html = shown({})
    expect(html).toContain(en(METHOD_KEYS.certificate.label))
    expect(html).toContain('2027')
    expect(html).toContain(en('web.settings.git.credential.canPush'))
    expect(html).not.toContain('border-destructive')
    expect(shown({ signIn: 'token', canPush: false, tokenExpiresAt: null })).toContain(en('web.settings.git.credential.readsOnly'))
    // Azure DevOps tells what the person may, never what their token was given
    const scoped = shown({ signIn: 'token' })
    expect(scoped).toContain('Can read, and push if the token has the scope Code (Read &amp; write)')
    expect(scoped).not.toContain(en('web.settings.git.credential.canPush'))
  })

  test('why it no longer works, as text', () => {
    const html = shown({ credentialState: 'invalid', lastError: 'The service principal has an access level without repositories (<b>Stakeholder</b>).' })
    expect(html).toContain(en('web.settings.git.credential.refused'))
    expect(html).toContain('(&lt;b&gt;Stakeholder&lt;/b&gt;)')
    expect(shown({ lastError: 'Azure DevOps answered with an error (500).' })).toContain('(500).<')
    // GitLab's check says it in part of a sentence
    expect(shown({ credentialState: 'invalid', lastError: 'the token was refused (revoked, expired or wrong)' })).toContain(' The token was refused (revoked, expired or wrong).<')
    expect(shown({ credentialState: 'expired' })).toContain(en('web.settings.git.credential.expired'))
    // what a credential could do says nothing once it is refused or over
    for (const credentialState of ['invalid', 'expired'] as const) {
      expect(shown({ credentialState })).toContain(en('web.settings.git.credential.none'))
      expect(shown({ credentialState })).not.toContain(en('web.settings.git.credential.canPush'))
    }
  })
})

describe('RPO-3.3: what works with a connection', () => {
  const states = (o: Partial<Parameters<typeof azureFunctions>[0]>) => Object.fromEntries(azureFunctions({ canPush: true, webhook: true, credentialState: 'valid', ...o }).map((f) => [f.key.split('.').at(-1)!, f.state]))

  test('each part by the right to push and the service hooks; a sign-in that ended or was refused stops all of them', () => {
    expect(states({})).toEqual({ clone: 'works', push: 'works', code: 'works', pushes: 'works', follow: 'works', checks: 'works', export: 'works', drift: 'works' })
    expect(states({ webhook: false })).toEqual({ clone: 'works', push: 'works', code: 'works', pushes: 'later', follow: 'later', checks: 'works', export: 'works', drift: 'webhook' })
    expect(states({ canPush: false })).toEqual({ clone: 'works', push: 'scope', code: 'works', pushes: 'works', follow: 'works', checks: 'works', export: 'scope', drift: 'scope' })
    expect(states({ canPush: false, webhook: false })).toEqual({ clone: 'works', push: 'scope', code: 'works', pushes: 'later', follow: 'later', checks: 'works', export: 'scope', drift: 'both' })
    // the right is the person's; whether their token has the scope to push is what Azure DevOps tells nobody
    const needs = (signIn: 'token' | 'certificate', canPush = true) => azureFunctions({ canPush, webhook: true, credentialState: 'valid', signIn, scopes: ['code:read', 'build:read'] }).flatMap((f) => (f.needs ? [`${f.key.split('.').at(-1)}: ${f.needs.split('.').at(-1)}`] : []))
    expect(needs('token')).toEqual(['push: worksWithScope', 'export: worksWithScope', 'drift: worksWithScope'])
    expect([needs('certificate'), needs('token', false)]).toEqual([[], []])
    for (const credentialState of ['invalid', 'expired'] as const) expect(new Set(Object.values(states({ credentialState })))).toEqual(new Set(['token']))
  })

  // PRQ-8
  test('why a check failed: by what the last check of the connection could read, and what is missing in the words of its way to sign in', () => {
    const checks = (signIn: 'token' | 'certificate' | undefined, scopes?: string[], credentialState: 'valid' | 'expired' = 'valid') => {
      const { state, needs } = azureFunctions({ canPush: true, webhook: true, credentialState, signIn, scopes }).find((f) => f.key.endsWith('.checks'))!
      return needs ? `${state} ${needs.split('.').at(-1)}` : state
    }
    expect([checks('token', ['code:read', 'build:read']), checks('certificate', ['code:read', 'build:read'])]).toEqual(['works', 'works'])
    expect([checks('token', ['code:read']), checks('certificate', ['code:read'])]).toEqual(['scope needsBuildScope', 'scope needsBuild'])
    // not found out yet: a connection that was checked before this was asked, or without a pipeline to ask about
    expect([checks('token', []), checks('certificate', []), checks(undefined)]).toEqual(['works worksWithBuildScope', 'works worksWithBuild', 'works worksWithBuild'])
    expect(checks('token', ['code:read'], 'expired')).toStartWith('token')
    for (const key of ['needsBuild', 'needsBuildScope', 'worksWithBuild', 'worksWithBuildScope']) expect(en(`web.settings.git.azure.functions.${key}`)).toContain(key.endsWith('Scope') ? 'Build (Read)' : 'View builds')
  })

  test('in the words of Azure DevOps: a permission and service hooks, no scope, token or merge request', () => {
    const shown = (canPush: boolean, webhook: boolean, credentialState: 'valid' | 'expired' = 'valid') =>
      render(createElement(ConnectionFunctions, { provider: 'azure_devops', connection: { host: 'dev.azure.com', scopes: [], canPush, webhook, credentialState } }))
    const least = shown(false, false)
    for (const key of ['title', 'push', 'export', 'drift', 'follow', 'worksLater', 'worksHourly', 'needsPush', 'needsBoth']) expect(least).toContain(en(`web.settings.git.azure.functions.${key}`))
    expect(shown(true, false)).toContain(en('web.settings.git.azure.functions.needsHooks'))
    expect(shown(true, true, 'expired')).toContain(en('web.settings.git.azure.functions.needsSignIn'))
    for (const html of [least, shown(true, false), shown(true, true), shown(true, true, 'expired')]) expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/\{\{|scope|token|merge request|GitLab|GitHub/i)
  })

  test('the values for the service hooks, each named as the form in Azure DevOps names it, as text', () => {
    const html = render(createElement(HookValues, { host: 'azure_devops', made: { url: 'https://nexgile.example.test/api/v1/webhooks/azure-devops/1', username: 'nexgile', secretToken: 'made-up-<password>' } }))
    expect([...html.matchAll(/data-told="(\w+)"/g)].map((m) => m[1])).toEqual(['url', 'username', 'secret'])
    expect(html).toContain('made-up-&lt;password&gt;')
    for (const label of ['URL', 'Basic authentication username', 'Basic authentication password']) expect(html).toContain(`aria-label="Copy: ${label}"`)
    for (const event of ['Code pushed', 'Pull request created', 'Pull request updated']) expect(html).toContain(event)
    expect(html).toContain(en('web.settings.git.azure.hooks.once'))
  })
})

test('the guide names what the form asks for, and the order of the ways is the form\'s', () => {
  const source = readFileSync(join(REPO, GUIDE_FILES['connect-azure-devops']), 'utf8')
  const headings = readGuide(source)!.blocks.flatMap((b) => (b.type === 'heading' ? [inlineText(b.content)] : []))
  expect(headings.filter((h) => h.startsWith('With '))).toEqual(['With a certificate', 'With a client secret', 'With a personal access token'])
  for (const label of ['Application (client) ID', 'Directory (tenant) ID', 'Settings', 'Git', en('web.settings.git.azure.connect'), en('web.settings.connections.replaceCredential'), 'Basic', 'Contributors', 'Stakeholder']) expect(source).toContain(label)
  // the service hooks: the button here, and what the form in Azure DevOps asks for
  for (const label of [en('web.settings.git.azure.hooks.open'), en('web.settings.git.azure.hooks.make'), en('web.settings.git.hooks.url'), en('web.settings.git.azure.hooks.username'), en('web.settings.git.azure.hooks.password'), 'Code pushed', 'Pull request created', 'Pull request updated', 'Resource details to send']) expect(source).toContain(`**${label}**`)
  expect(Object.values(FIELD_LABELS).map((key) => en(key)).every((label) => !label.startsWith('web.'))).toBe(true)
})
