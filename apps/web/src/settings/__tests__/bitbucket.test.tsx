/**
 * RPO-4 (#973): Bitbucket on the Git settings page. The form finds what is wrong before it sends and reads an address as the
 * server does; it sends the token with the end of the chosen day. Each reason of `BITBUCKET_PROBLEMS` has words under the
 * field it is about. The card says what works with the token, by what it may write. The guide has the names of the form.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BITBUCKET_PROBLEMS, CreateConnectionBody, PlatformApiError, RotateTokenBody, type GitConnection } from '@nexgile/platform-client'
import { createElement } from 'react'
import { GUIDE_FILES, guideProblems, readGuide } from '../../guides/guides'
import { inlineText } from '../../legal/markdown'
import { en, render } from '../../specs/__tests__/fixtures'
import { bitbucketForm, bitbucketProblemKey, bitbucketProblems, bitbucketRefusal, connectBody, FIELD_LABELS, placeName, tokenBody, withoutToken, type BitbucketForm } from '../pages/bitbucket-model'
import { ConnectionFunctions } from '../pages/ConnectionFunctions'
import { bitbucketFunctions } from '../pages/git-model'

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
    ['contoso', null],
    ['contoso/web', null],
    ['https://bitbucket.org/', null],
    ['https://bitbucket.org', null],
    ['http://bitbucket.org/contoso', null],
    ['https://ann:secret@bitbucket.org/contoso', null],
    ['https://bitbucket.org:8443/contoso', null],
    ['https://bitbucket.org.example.com/contoso', null],
    ['https://api.bitbucket.org/2.0/repositories/contoso', null],
    ['https://github.com/contoso', null],
    ['https://bitbucket.org/con toso', null],
    ['https://bitbucket.org/contoso/%20', null],
    ['https://', null],
  ]

  test('of a workspace, a project or a repository, as the browser shows it or Git clones it; the page and the server agree', async () => {
    // by their paths: the web app's type check does not include the server
    const load = (file: string) => import(join(REPO, 'apps/platform-api/src/modules/git/bitbucket', file) as string)
    const { placeGiven } = (await load('connection.ts')) as { placeGiven(text: string): { product: string } | { problem: string } }
    const { storedPlace } = (await load('place.ts')) as { storedPlace(place: unknown): { accountLogin: string } }
    for (const [given, name] of GIVEN) {
      expect({ given, name: placeName(given) }).toEqual({ given, name })
      const server = placeGiven(given)
      expect({ given, server: 'problem' in server ? null : storedPlace(server).accountLogin }).toEqual({ given, server: name })
      expect({ given, problem: bitbucketProblems({ ...filled, address: given }, NOW).address?.key }).toEqual({ given, problem: name ? undefined : 'web.settings.git.bitbucket.problem.addressInvalid' })
    }
    expect(bitbucketProblems({ ...filled, address: ' ' }, NOW).address).toEqual({ key: 'web.settings.git.bitbucket.addressMissing' })
  })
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
    const field = (path: string, reason: string, replacing?: boolean) => bitbucketRefusal(refused([{ path, message: 'x', reason }]), replacing).fieldProblems
    expect(field('baseUrl', 'workspace_unknown')).toEqual({ address: { key: 'web.settings.git.bitbucket.problem.workspaceUnknown' } })
    expect(field('body.token', 'scope_missing')).toEqual({ token: { key: 'web.settings.git.bitbucket.problem.scopeMissing' } })
    expect(field('expiresAt', '')).toEqual({ ends: { key: 'web.settings.connections.form.refused' } })
    expect(field('baseUrl', 'no_repository', true)).toEqual({ token: { key: 'web.settings.git.bitbucket.problem.noRepository' } })
  })

  test('that is about the network is no word about a field; other errors read as on the page', () => {
    for (const reason of ['unreachable', 'too_many_requests']) expect(bitbucketRefusal(refused([{ path: 'baseUrl', message: 'x', reason }]))).toEqual({ key: bitbucketProblemKey(reason) })
    expect(bitbucketRefusal(refused([{ path: 'other', message: 'x' }])).fieldProblems).toBeUndefined()
    expect(bitbucketRefusal(refused(undefined, 'feature_disabled', 403)).key).toBe('web.flags.disabled')
  })
})

describe('what works with a token', () => {
  const states = (o: Partial<Pick<GitConnection, 'canPush' | 'scopes' | 'credentialState'>>) => Object.fromEntries(bitbucketFunctions({ canPush: true, scopes: ['repository', 'repository:write', 'pullrequest', 'pullrequest:write'], credentialState: 'valid', ...o }).map((f) => [f.key.split('.').at(-1)!, f.state]))

  test('exports by both permissions to write; a token whose scopes Bitbucket does not tell is taken as it is', () => {
    expect(states({})).toEqual({ code: 'works', export: 'works' })
    expect(states({ scopes: [] })).toEqual({ code: 'works', export: 'works' })
    expect(states({ scopes: ['repository', 'pullrequest'], canPush: false })).toEqual({ code: 'works', export: 'scope' })
    expect(states({ scopes: ['repository', 'repository:write'] })).toEqual({ code: 'works', export: 'scope' })
    for (const credentialState of ['invalid', 'expired'] as const) expect(states({ credentialState })).toEqual({ code: 'token', export: 'token' })
  })

  test('in the words of Bitbucket: pull requests, and what the token may write', () => {
    const shown = (canPush: boolean, credentialState: 'valid' | 'expired' = 'valid') => render(createElement(ConnectionFunctions, { provider: 'bitbucket', connection: { scopes: [], canPush, webhook: false, credentialState } }))
    expect(shown(true)).toContain(en('web.settings.git.azure.functions.export'))
    expect(shown(false)).toContain(en('web.settings.git.bitbucket.functions.needsWrite'))
    expect(shown(true, 'expired')).toContain(en('web.settings.git.functions.needsToken'))
    for (const html of [shown(true), shown(false), shown(true, 'expired')]) expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/\{\{|merge request|GitLab|GitHub|Azure/i)
  })
})

test('the guide names what the form asks for, the scopes that the server reads, and has no problem', () => {
  const source = readFileSync(join(REPO, GUIDE_FILES['connect-bitbucket']), 'utf8')
  expect(guideProblems(source)).toEqual([])
  const headings = readGuide(source)!.blocks.flatMap((b) => (b.type === 'heading' ? [inlineText(b.content)] : []))
  expect(headings).toEqual(expect.arrayContaining(['Make the token', 'Connect it in Nexgile', 'How to stop it', 'For your firewall and your logs']))
  for (const label of ['Settings', 'Git', en('web.settings.git.bitbucket.connect'), en('web.settings.connections.replaceCredential'), ...Object.values(FIELD_LABELS).map((key) => en(key))]) expect(source, label).toContain(`**${label}**`)
  for (const scope of ['repository', 'pullrequest', 'repository:write', 'pullrequest:write', 'write:repository:bitbucket']) expect(source).toContain(`\`${scope}\``)
})
