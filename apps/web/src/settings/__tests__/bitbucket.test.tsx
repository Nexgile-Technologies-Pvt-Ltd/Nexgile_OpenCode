/**
 * RPO-4 (#973): Bitbucket on the Git settings page. The form finds what is wrong before it sends and reads an address as the
 * server does; it sends the token with the end of the chosen day. Each reason of `BITBUCKET_PROBLEMS` has words under the
 * field it is about. The card says what works with the token, by what it may write. The guides, one for each product, have the
 * names of the form.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BITBUCKET_PROBLEMS, CreateConnectionBody, PlatformApiError, RotateTokenBody, type GitConnection } from '@nexgile/platform-client'
import { createElement } from 'react'
import { GUIDE_FILES, guideProblems, readGuide } from '../../guides/guides'
import { inlineText } from '../../legal/markdown'
import { en, render } from '../../specs/__tests__/fixtures'
import { addressOf, bitbucketForm, bitbucketProblemKey, bitbucketProblems, bitbucketRefusal, connectBody, FIELD_LABELS, isConnected, isServerAddress, placeAt, tokenBody, withoutToken, type BitbucketForm } from '../pages/bitbucket-model'
import { ConnectionFunctions } from '../pages/ConnectionFunctions'
import { bitbucketFunctions, installationTypeKey } from '../pages/git-model'
import { HookValues, hooksHostOf, hooksWords } from '../pages/HostHooksDialog'

const REPO = resolve(import.meta.dir, '../../../../..')
const NOW = new Date(2026, 11, 23, 12)
const filled: BitbucketForm = { address: 'https://bitbucket.org/contoso', token: 'made-up-token', ends: '2027-06-30' }
const refused = (details: unknown, code = 'validation_failed', status = 400) => new PlatformApiError({ status, code: code as never, message: 'refused (test)', requestId: 'req_1', details })

describe('the address', () => {
  const GIVEN: Array<[string, string | null]> = [
    ['https://bitbucket.org/contoso', 'contoso'],
    ['  https://bitbucket.org/contoso/ ', 'contoso'],
    ['bitbucket.org/contoso', 'contoso'],
    ['https://www.bitbucket.org/contoso', 'contoso'],
    ['HTTPS://BITBUCKET.ORG/contoso', 'contoso'],
    ['https://bitbucket.org/contoso/workspace/overview/', 'contoso'],
    ['https://bitbucket.org/contoso/workspace/projects/SHOP', 'contoso/SHOP'],
    ['https://bitbucket.org/contoso/workspace/projects/shop', 'contoso/SHOP'],
    ['https://bitbucket.org/contoso/web', 'contoso/web'],
    ['https://bitbucket.org/contoso/web/src/main/', 'contoso/web'],
    ['https://ann@bitbucket.org/contoso/web.git', 'contoso/web'],
    ['git@bitbucket.org:contoso/web.git', 'contoso/web'],
    ['ssh://git@bitbucket.org/contoso/web.git', 'contoso/web'],
    // a server of their own
    ['https://bitbucket.example.com', 'bitbucket.example.com'],
    ['bitbucket.example.com', 'bitbucket.example.com'],
    ['https://bitbucket.example.com:8443/', 'bitbucket.example.com:8443'],
    ['https://git.example.com/bitbucket/dashboard', 'git.example.com'],
    ['https://bitbucket.example.com/projects', 'bitbucket.example.com'],
    ['https://bitbucket.example.com/projects/shop', 'SHOP'],
    ['https://bitbucket.example.com/projects/SHOP/repos', 'SHOP'],
    ['https://bitbucket.example.com/projects/SHOP/permissions', 'SHOP'],
    ['https://git.example.com/bitbucket/projects/SHOP/repos/order.service/browse/src?at=refs%2Fheads%2Fmain', 'SHOP/order.service'],
    ['https://ann@bitbucket.example.com/scm/shop/web.git', 'SHOP/web'],
    ['https://bitbucket.example.com/users/ann/repos/notes/browse', '~ann/notes'],
    ['https://bitbucket.example.com/projects/~ann', '~ann'],
    ['https://bitbucket.example.com/projects/%7Eann/repos/notes', '~ann/notes'],
    ['https://bitbucket.org.example.com/contoso', 'bitbucket.org.example.com'],
    ['http://bitbucket.example.com/projects/SHOP', null],
    ['https://bitbucket.example.com/projects/SH%20OP', null],
    ['https://bitbucket.example.com/projects/SHOP/repos/a%20b', null],
    ['contoso', null],
    ['contoso/web', null],
    ['https://bitbucket.org/', null],
    ['https://bitbucket.org', null],
    ['http://bitbucket.org/contoso', null],
    ['https://ann:secret@bitbucket.org/contoso', null],
    ['https://bitbucket.org:8443/contoso', null],
    ['https://api.bitbucket.org/2.0/repositories/contoso', null],
    ['https://bitbucket.org/con toso', null],
    ['https://bitbucket.org/contoso/%20', null],
    ['https://', null],
  ]

  test('of a workspace, a project or a repository, as the browser shows it or Git clones it; the page and the server agree', async () => {
    // by their paths: the web app's type check does not include the server
    const load = (file: string) => import(join(REPO, 'apps/platform-api/src/modules/git/bitbucket', file) as string)
    const { bitbucketPlaceOf, storedPlace } = (await load('place.ts')) as { bitbucketPlaceOf(text: string): { product: string; host: string; baseUrl: string } | { problem: string }; storedPlace(place: unknown): { accountLogin: string; accountType: string } }
    for (const [given, name] of GIVEN) {
      const place = placeAt(given)
      expect({ given, name: place?.name ?? null }).toEqual({ given, name })
      const server = bitbucketPlaceOf(given)
      expect({ given, server: 'problem' in server ? null : storedPlace(server).accountLogin }).toEqual({ given, server: name })
      expect({ given, problem: bitbucketProblems({ ...filled, address: given }, NOW).address?.key }).toEqual({ given, problem: name ? undefined : 'web.settings.git.bitbucket.problem.addressInvalid' })
      if (!place || 'problem' in server) continue
      expect({ given, host: place.host, own: isServerAddress(given) }).toEqual({ given, host: server.host, own: server.product === 'data_center' })
      // the address that a new token's form has of such a connection is of the same place
      const { accountLogin, accountType } = storedPlace(server)
      const again = bitbucketPlaceOf(addressOf({ accountLogin, accountType, connection: { baseUrl: server.baseUrl, host: server.host } as GitConnection }))
      expect({ given, again: storedPlace(again), base: 'problem' in again ? null : again.baseUrl }).toEqual({ given, again: { accountLogin, accountType: accountType === 'project' && place.host === 'bitbucket.org' ? 'repository' : accountType }, base: server.baseUrl })
    }
    expect(bitbucketProblems({ ...filled, address: ' ' }, NOW).address).toEqual({ key: 'web.settings.git.bitbucket.addressMissing' })
  })
})

test('a second connection of the same place is told from one of another server', () => {
  const at = (host: string, accountLogin: string) => ({ accountLogin, connection: { host } as GitConnection })
  const connected = [at('bitbucket.org', 'shop'), at('bitbucket.example.com', 'SHOP'), at('bitbucket.example.com', 'bitbucket.example.com')]
  const known = (address: string) => isConnected(placeAt(address)!, connected)
  for (const address of ['https://bitbucket.org/Shop', 'https://bitbucket.example.com/projects/shop', 'https://bitbucket.example.com']) expect([address, known(address)]).toEqual([address, true])
  for (const address of ['https://git.example.com/projects/SHOP', 'https://bitbucket.org/shop/web', 'https://bitbucket.example.com/projects/OPS']) expect([address, known(address)]).toEqual([address, false])
  expect(installationTypeKey({ provider: 'bitbucket', accountType: 'server' })).toBe('web.settings.git.type.bitbucketServer')
})

describe('the form', () => {
  test('says what is missing, and a token or a day that cannot be right', () => {
    expect(Object.keys(bitbucketProblems(bitbucketForm(), NOW)).sort()).toEqual(['address', 'token'])
    expect(bitbucketProblems(filled, NOW)).toEqual({})
    for (const token of ['short', 'has a space in it', 'x'.repeat(513), 'made-up-tökên']) expect(bitbucketProblems({ ...filled, token }, NOW).token?.key, token).toBe('web.settings.connections.form.secretInvalid')
    for (const ends of ['2026-12-23', '2026-02-30', 'tomorrow']) expect(bitbucketProblems({ ...filled, ends }, NOW).ends?.key, ends).toBe('web.settings.connections.form.endsPast')
  })

  test('sends what the server takes, with the end of the chosen day; a new token without the address', () => {
    const typed = { ...filled, address: ' https://bitbucket.org/contoso/web ', token: ' made-up-token ' }
    const token = { token: 'made-up-token', expiresAt: new Date(2027, 5, 30).toISOString() }
    expect(CreateConnectionBody.parse(connectBody(typed))).toEqual({ provider: 'bitbucket', baseUrl: 'https://bitbucket.org/contoso/web', label: 'contoso/web', ...token })
    expect(RotateTokenBody.parse(tokenBody(typed))).toEqual(token)
    expect(tokenBody({ ...typed, ends: '' })).toEqual({ token: 'made-up-token', expiresAt: null })
    expect(CreateConnectionBody.safeParse(connectBody({ ...filled, address: `https://bitbucket.org/${'w'.repeat(62)}/${'r'.repeat(62)}` })).success).toBe(true)
  })

  test('nothing of a token stays', () => {
    expect(withoutToken(filled)).toEqual({ ...filled, token: '' })
  })
})

describe('a refusal', () => {
  test('each reason of the server has its own words', () => {
    const texts = BITBUCKET_PROBLEMS.map((reason) => en(bitbucketProblemKey(reason)))
    expect(new Set(texts).size).toBe(BITBUCKET_PROBLEMS.length)
    for (const text of texts) expect(text).toMatch(/^[A-Z].+[.]$/)
    for (const reason of ['meteor', 'constructor', null]) expect(bitbucketProblemKey(reason)).toBe('web.settings.connections.problem.other')
  })

  test('is shown under the field it is about; for a new token, which has no address, under the token', () => {
    const field = (path: string, reason: string, replacing?: boolean) => bitbucketRefusal(refused([{ path, message: 'x', reason }]), { replacing }).fieldProblems
    expect(field('baseUrl', 'workspace_unknown')).toEqual({ address: { key: 'web.settings.git.bitbucket.problem.workspaceUnknown' } })
    expect(field('body.token', 'scope_missing')).toEqual({ token: { key: 'web.settings.git.bitbucket.problem.scopeMissing' } })
    expect(field('expiresAt', '')).toEqual({ ends: { key: 'web.settings.connections.form.refused' } })
    // there is no address to change there: the token was made for another place
    for (const reason of ['workspace_unknown', 'repository_unknown', 'no_repository', 'token_for_repository']) expect(field('baseUrl', reason, true)).toEqual({ token: { key: 'web.settings.git.bitbucket.problem.tokenElsewhere' } })
    expect(en('web.settings.git.bitbucket.problem.tokenElsewhere')).not.toContain('address')
    expect(field('token', 'token_refused', true)).toEqual({ token: { key: 'web.settings.git.bitbucket.problem.tokenRefused' } })
  })

  test('that is about the network is no word about a field; other errors read as on the page', () => {
    for (const reason of ['unreachable', 'too_many_requests']) expect(bitbucketRefusal(refused([{ path: 'baseUrl', message: 'x', reason }]))).toEqual({ key: bitbucketProblemKey(reason) })
    // a server of the customer's own: its address, the firewall or the certificate, not a few minutes
    const silent = refused([{ path: 'baseUrl', message: 'x', reason: 'unreachable' }])
    expect(bitbucketRefusal(silent, { address: 'https://bitbucket.contoso.test/git/projects/SHOP' })).toEqual({ key: 'web.settings.git.bitbucket.problem.serverUnreachable' })
    expect(bitbucketRefusal(silent, { address: 'https://bitbucket.org/contoso' })).toEqual({ key: 'web.settings.git.bitbucket.problem.unreachable' })
    expect(en('web.settings.git.bitbucket.problem.serverUnreachable')).toContain('relay')
    expect(bitbucketRefusal(refused([{ path: 'other', message: 'x' }])).fieldProblems).toBeUndefined()
    expect(bitbucketRefusal(refused(undefined, 'feature_disabled', 403)).key).toBe('web.flags.disabled')
  })
})

describe('what works with a token', () => {
  const states = (o: Partial<Pick<GitConnection, 'host' | 'canPush' | 'scopes' | 'webhook' | 'credentialState'>>) => Object.fromEntries(bitbucketFunctions({ host: 'bitbucket.org', canPush: true, scopes: ['repository', 'repository:write', 'pullrequest', 'pullrequest:write', 'pipeline'], webhook: true, credentialState: 'valid', ...o }).map((f) => [f.key.split('.').at(-1)!, f.state]))
  const all: ReturnType<typeof states> = { clone: 'works', push: 'works', code: 'works', pushes: 'works', follow: 'works', checks: 'works', export: 'works', drift: 'works' }
  const server: ReturnType<typeof states> = Object.fromEntries(Object.entries(all).filter(([key]) => key !== 'checks'))

  test('what writes needs both permissions to write, a drift check the one to read pull requests and the webhook; a token whose scopes Bitbucket does not tell is taken as it is', () => {
    expect(states({})).toEqual(all)
    expect(states({ scopes: [] })).toEqual(all)
    expect(states({ webhook: false })).toEqual({ ...all, pushes: 'later', follow: 'later', drift: 'webhook' })
    expect(states({ scopes: ['repository', 'pullrequest', 'pipeline'], canPush: false })).toEqual({ ...all, push: 'scope', export: 'scope' })
    expect(states({ scopes: ['repository', 'repository:write'] })).toEqual({ ...all, push: 'scope', follow: 'scope', checks: 'scope', export: 'scope', drift: 'scope' })
    expect(states({ scopes: ['repository'], canPush: false, webhook: false })).toEqual({ ...all, push: 'scope', pushes: 'later', follow: 'scope', checks: 'scope', export: 'scope', drift: 'both' })
    // a server has one permission for both, and no names of scopes; its builds run in another program (PRQ-8)
    const host = 'bitbucket.example.com'
    expect(states({ host, scopes: [] })).toEqual(server)
    expect(states({ host, scopes: [], canPush: false })).toEqual({ ...server, push: 'scope', export: 'scope', drift: 'scope' })
    expect(states({ host, scopes: [], canPush: false, webhook: false })).toEqual({ ...server, push: 'scope', pushes: 'later', follow: 'later', export: 'scope', drift: 'both' })
    for (const credentialState of ['invalid', 'expired'] as const) expect(new Set(Object.values(states({ credentialState })))).toEqual(new Set(['token']))
  })

  test('in the words of Bitbucket: pull requests, the webhook, and what the token may do', () => {
    const shown = (o: Partial<Pick<GitConnection, 'host' | 'canPush' | 'scopes' | 'webhook' | 'credentialState'>>) => render(createElement(ConnectionFunctions, { provider: 'bitbucket', connection: { host: 'bitbucket.org', scopes: [], canPush: true, webhook: false, credentialState: 'valid', ...o } }))
    const words = (key: string) => en(`web.settings.git.${key}`)
    const cases = [shown({}), shown({ canPush: false }), shown({ credentialState: 'expired' }), shown({ scopes: ['repository'], canPush: false }), shown({ scopes: ['repository'], canPush: false, webhook: true }), shown({ host: 'bitbucket.example.com', canPush: false })]
    for (const key of ['azure.functions.export', 'azure.functions.follow', 'functions.worksLater', 'functions.worksHourly', 'functions.needsWebhook']) expect(cases[0]).toContain(words(key))
    expect(cases[1]).toContain(words('bitbucket.functions.needsWrite'))
    expect(cases[2]).toContain(words('functions.needsToken'))
    expect(cases[3]).toContain(words('bitbucket.functions.needsRequestsAndWebhook'))
    expect(cases[4]).toContain(words('bitbucket.functions.needsRequests'))
    for (const key of ['needsServerWrite', 'needsServerWriteAndWebhook']) expect(cases[5]).toContain(words(`bitbucket.functions.${key}`))
    expect(cases[5]).not.toContain('pull requests, ')
    // PRQ-8: the logs of Pipelines need a permission of their own; a server has no such row
    expect(cases[3]).toContain(words('bitbucket.functions.needsPipelines'))
    expect(cases[0]).not.toContain(words('bitbucket.functions.needsPipelines'))
    expect([cases[0]!, cases[5]!].map((html) => html.includes(words('functions.checks')))).toEqual([true, false])
    for (const html of cases) expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/\{\{|merge request|service hook|GitLab|GitHub|Azure/i)
  })

  test('the values for the webhook, named as the form in Bitbucket names them, with what to do there and no user name', () => {
    const html = render(createElement(HookValues, { host: 'bitbucket', made: { url: 'https://nexgile.example.test/api/v1/webhooks/bitbucket/1', secretToken: 'made-up-<secret>' } }))
    for (const text of ['https://nexgile.example.test/api/v1/webhooks/bitbucket/1', 'made-up-&lt;secret&gt;', 'data-told="url"', 'data-told="secret"', en('web.settings.git.bitbucket.hooks.once'), 'href="/guides/connect-bitbucket"']) expect(html).toContain(text)
    expect(html).not.toContain('data-told="username"')
    expect(html.match(/<li>/g)).toHaveLength(4)
    expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/\{\{|service hook|Azure|password/i)
  })

  test('for a server: the steps have the names of its own form, and the guide is the one for servers', () => {
    const connection = { host: 'bitbucket.example.com' } as GitConnection
    expect([hooksHostOf({ provider: 'bitbucket', connection }), hooksHostOf({ provider: 'bitbucket', connection: { ...connection, host: 'bitbucket.org' } }), hooksHostOf({ provider: 'azure_devops', connection })]).toEqual(['bitbucket_server', 'bitbucket', 'azure_devops'])
    expect(hooksWords('bitbucket_server')).toMatchObject({ open: 'web.settings.git.bitbucket.hooks.open', title: 'web.settings.git.bitbucket.hooks.title' })
    const html = render(createElement(HookValues, { host: 'bitbucket_server', made: { url: 'https://nexgile.example.test/api/v1/webhooks/bitbucket/1', secretToken: 'made-up-secret' } }))
    for (const text of ['select Create webhook', 'Source branch updated', 'href="/guides/connect-bitbucket-server"']) expect(html).toContain(text)
    expect(html).not.toMatch(/Add webhook|Triggers|full list/)
    expect(html.match(/<li>/g)).toHaveLength(4)
  })
})

test('each guide names what the form asks for and what the token may do, and has no problem; the two link each other', () => {
  const labels = ['Settings', 'Git', 'Address', 'It ends on', en('web.settings.git.bitbucket.connect'), en('web.settings.git.bitbucket.hooks.open'), en('web.settings.git.bitbucket.hooks.make'), en('web.settings.git.hooks.url'), en('web.settings.git.bitbucket.hooks.secret'), en('web.settings.connections.replaceCredential'), ...Object.values(FIELD_LABELS).map((key) => en(key))]
  const guides = { 'connect-bitbucket': ['`repository`', '`pullrequest`', '`repository:write`', '`pullrequest:write`', '`write:repository:bitbucket`', '(/guides/connect-bitbucket-server)'], 'connect-bitbucket-server': ['**Repository read**', '**Repository write**', '**8.19 or later**', '**Create webhook**', '**Source branch updated**', '(/guides/connect-bitbucket)'] } as const
  for (const [id, own] of Object.entries(guides)) {
    const source = readFileSync(join(REPO, GUIDE_FILES[id as keyof typeof guides]), 'utf8')
    expect(guideProblems(source)).toEqual([])
    const headings = readGuide(source)!.blocks.flatMap((b) => (b.type === 'heading' ? [inlineText(b.content)] : []))
    expect(headings).toEqual(expect.arrayContaining(['Which token', 'Make the token', 'Connect it in Nexgile', 'Let Bitbucket tell Nexgile what happens', 'How to stop it', 'For your firewall and your logs']))
    for (const label of labels) expect(source, `${id}: ${label}`).toContain(`**${label}**`)
    for (const text of own) expect(source, id).toContain(text)
    // what the page says is wrong is in the guide in the same words
    for (const key of ['tokenRefused', 'noRepository', 'addressInvalid']) expect(source, `${id}: ${key}`).toContain(en(`web.settings.git.bitbucket.problem.${key}`).split(/[.,]/)[0]!)
  }
})
