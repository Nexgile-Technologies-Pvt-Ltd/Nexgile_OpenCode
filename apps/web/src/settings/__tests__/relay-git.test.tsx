/**
 * RPO-9 (#983): a Git server behind a relay on the settings pages. Which servers can be chosen, what is sent, the words for every
 * refusal, and what the card says while the relay is there, away, removed or turned off.
 */
import { describe, expect, test } from 'bun:test'
import { CreateConnectionBody, PlatformApiError, RELAY_REFUSALS, RotateTokenBody, type GitConnection, type GitRelay } from '@nexgile/platform-client'
import { en, render } from '../../specs/__tests__/fixtures'
import { relayProblem, relayProblemKey, sinceWhen } from '../../shell/relay-state'
import { ConnectionFunctions } from '../pages/ConnectionFunctions'
import { bitbucketRefusal } from '../pages/bitbucket-model'
import { gitLabRefusal } from '../pages/git-token-model'
import { relayAdvice } from '../pages/host-connection-model'
import { hooksHostOf } from '../pages/HostHooksDialog'
import { changeRelayBody, connectRelayBody, labelOf, relayFunctions, relayGitProblems, relayGitRefusal, relayHelpKey, serverChoices } from '../pages/relay-git-model'
import { RelayedConnection } from '../pages/RelayedConnection'

const [RELAY, OTHER, CONNECTED] = ['019b0000-0000-7000-8000-000000000001', '019b0000-0000-7000-8000-000000000002', '019b0000-0000-7000-8000-000000000003'] as const
const NOW = Date.parse('2026-12-23T14:30:00Z')
type Server = GitRelay['servers'][number]
const server = (over: Partial<Server> = {}): Server => ({ ref: 'gitlab', kind: 'gitlab', name: 'GitLab of the plant', address: 'https://gitlab.contoso.com', problem: null, installationId: null, ...over })
const relay = (servers: Server[], over: Partial<GitRelay> = {}): GitRelay => ({ connectionId: RELAY, name: 'Plant network', lastSeenAt: '2026-12-23T14:29:50.000Z', isAway: false, servers, ...over })
const connection = (over: Partial<Omit<GitConnection, 'relay'>> = {}, its: Partial<NonNullable<GitConnection['relay']>> = {}) => ({
  baseUrl: 'https://gitlab.contoso.com',
  host: 'gitlab.contoso.com',
  label: 'GitLab of the plant',
  scopes: ['api', 'read_repository', 'write_repository'],
  canPush: true,
  webhook: false,
  tokenExpiresAt: null,
  credentialState: 'valid',
  validatedAt: '2026-12-23T03:00:00.000Z',
  lastError: null,
  signIn: 'token',
  tenant: null,
  clientId: null,
  ...over,
  relay: { connectionId: RELAY, name: 'Plant network', source: 'gitlab', lastSeenAt: '2026-12-23T14:05:00.000Z', problem: null, webhooks: true, ...its },
}) as GitConnection & { relay: NonNullable<GitConnection['relay']> }

describe('which servers can be chosen', () => {
  test('those of every relay that are not connected yet; two relays can reach one server', () => {
    const { relays, servers, connected } = serverChoices([
      relay([server(), server({ ref: 'done', name: 'Scripts', kind: 'generic', installationId: CONNECTED })]),
      relay([server({ problem: 'unreachable' })], { connectionId: OTHER, name: 'Second site', isAway: true }),
      relay([], { connectionId: CONNECTED, name: 'Only documents' }),
    ])
    expect(relays).toBe(3)
    expect(servers.map((s) => [s.value, s.relay, s.relayIsAway, s.problem])).toEqual([
      [`${RELAY}/gitlab`, 'Plant network', false, null],
      [`${OTHER}/gitlab`, 'Second site', true, 'unreachable'],
    ])
    expect(connected).toEqual(['Scripts'])
  })

  test('for another relay of a connection: only a server of its kind and address, its own among them', () => {
    const its = { id: CONNECTED, provider: 'gitlab', connection: connection({ baseUrl: 'https://gitlab.contoso.com/git' }) } as const
    const { servers, connected } = serverChoices(
      [
        relay([server({ address: 'https://GitLab.contoso.com:443/git/', installationId: CONNECTED }), server({ ref: 'other-path', address: 'https://gitlab.contoso.com' }), server({ ref: 'other-kind', kind: 'generic', address: 'https://gitlab.contoso.com/git' })]),
        relay([server({ ref: 'theirs', address: 'https://gitlab.contoso.com/git', installationId: OTHER }), server({ ref: 'free', address: 'https://gitlab.contoso.com/git' })], { connectionId: OTHER }),
      ],
      its,
    )
    expect(servers.map((s) => s.value)).toEqual([`${RELAY}/gitlab`, `${OTHER}/free`])
    expect(connected).toEqual(['GitLab of the plant'])
  })

  test('what is sent is what the platform takes, with a name of any length and script', () => {
    const form = { server: `${RELAY}/gitlab-2`, label: 'GitLab' }
    expect(connectRelayBody(form)).toEqual({ provider: 'relay', connectionId: RELAY, source: 'gitlab-2', label: 'GitLab' })
    for (const label of ['G', '漢'.repeat(200), `${'a'.repeat(79)}👩‍🏭`, '👩‍🏭'.repeat(40)]) {
      const body = connectRelayBody({ ...form, label })
      expect(CreateConnectionBody.safeParse(body).success).toBe(true)
      expect('label' in body && body.label.isWellFormed()).toBe(true)
    }
    expect(labelOf(`${'a'.repeat(79)}👩`)).toBe('a'.repeat(79))
    expect(RotateTokenBody.safeParse(changeRelayBody(form)).success).toBe(true)
    expect(changeRelayBody(form)).toEqual({ relay: { connectionId: RELAY, source: 'gitlab-2' } })
  })

  test('nothing is sent before one was chosen', () => {
    expect(relayGitProblems({ server: '', label: '' })).toEqual({ server: { key: 'web.settings.git.relay.serverMissing' } })
    expect(relayGitProblems({ server: `${RELAY}/gitlab`, label: '' })).toEqual({})
  })
})

describe('the words for a refusal', () => {
  const refused = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code: code as never, message: 'Not for people', requestId: 'req_test_1', details })
  const said = (error: unknown) => {
    const { key, fieldProblems } = relayGitRefusal(error)
    return fieldProblems?.server ? en(fieldProblems.server.key) : en(key)
  }

  test('each reason that the platform gives has its own, under the choice', () => {
    const reasons = ['relay_unknown', 'relay_away', 'cut', 'source_not_listed', 'host_not_listed', 'credential_refused', 'address_unknown', 'unreachable', 'wrong_answer', 'other_target', 'no_repository']
    const words = reasons.map((reason) => said(refused(400, 'validation_failed', [{ path: reason === 'relay_unknown' ? 'connectionId' : 'source', message: 'x', reason }])))
    expect(new Set(words).size).toBe(reasons.length)
    for (const sentence of words) expect(sentence).toMatch(/^[A-Z].{15,}\.$/)
    expect(words[9]).toContain('another Git server')
  })
  test('connected by somebody else meanwhile, a relay that was removed meanwhile, a reason of a later version, and turned off', () => {
    expect(said(refused(409, 'conflict', { reason: 'already_connected' }))).toBe(en('web.settings.git.relay.problem.alreadyConnected'))
    expect(said(refused(404, 'not_found'))).toBe(en('web.settings.git.relay.problem.relayUnknown'))
    expect(said(refused(400, 'validation_failed', [{ path: 'source', message: 'x', reason: '__proto__' }]))).toBe(en('web.settings.connections.problem.other'))
    expect(relayGitRefusal(refused(403, 'feature_disabled', { flag: 'cloud.git_relay' })).fieldProblems).toBeUndefined()
  })
})

describe('what a repository says of its relay', () => {
  test('the time of today alone, and of another day with the day, in the zone of the person', () => {
    const at = '2026-12-23T14:05:00.000Z'
    expect(relayProblem({ problem: 'relay_away', lastSeenAt: at }, 'en', NOW, 'UTC')).toEqual({ key: 'cloud.gitRelay.problem.away', values: { time: expect.stringMatching(/^(?:2:05\sPM|14:05)$/) } })
    expect(sinceWhen(at, 'de', NOW, 'UTC')).toBe('14:05')
    expect(sinceWhen(at, 'de', NOW + 24 * 3_600_000, 'UTC')).toContain('2026')
    // 14:05 is the 24th in Auckland, as is now
    expect(sinceWhen(at, 'de', NOW, 'Pacific/Auckland')).toBe('03:05')
    // an hour ago, and yesterday
    expect(sinceWhen('2026-12-22T23:30:00.000Z', 'de', Date.parse('2026-12-23T00:30:00Z'), 'UTC')).toContain('22')
    expect(en('cloud.gitRelay.problem.away', { time: '14:05' })).toBe('The relay has not answered since 14:05.')
  })
  test('nothing while requests come through, or without a relay; never heard of is no relay', () => {
    expect(relayProblem(undefined, 'en', NOW)).toBeNull()
    expect(relayProblem({ problem: null, lastSeenAt: null }, 'en', NOW)).toBeNull()
    expect(relayProblem({ problem: 'relay_away', lastSeenAt: null }, 'en', NOW)).toEqual({ key: 'cloud.gitRelay.problem.missing' })
  })
  test('each word of the relay has a sentence and what to do; an unknown one is said in general', () => {
    const known = ['relay_away', 'relay_missing', 'source_not_listed', 'host_not_listed', 'credential_refused', 'address_unknown', 'unreachable', 'wrong_answer']
    expect(new Set(known.map(relayProblemKey)).size).toBe(known.length)
    for (const reason of [...known, 'a_later_one', 'constructor']) {
      expect(en(relayProblemKey(reason))).toMatch(/^[A-Z].{15,}\.$/)
      expect(en(relayHelpKey(reason))).toMatch(/^[A-Z].{15,}\.$/)
    }
    expect(relayProblemKey('constructor')).toBe('cloud.gitRelay.problem.other')
  })
})

describe('the card', () => {
  const card = (its: ReturnType<typeof connection>, isOn = true) => render(<RelayedConnection connection={its} isOn={isOn} now={NOW} />)

  test('the relay, when it was heard of, and what may be done', () => {
    const html = card(connection())
    expect(html).toContain('data-connection-relay="ok"')
    expect(html).toContain('Plant network')
    expect(html).toContain(en('web.settings.git.relay.canPush').replace("'", '&#x27;'))
    expect(card(connection({ canPush: false }))).toContain(en('web.settings.git.credential.readsOnly'))
  })
  test('away: since when, and whom to ask; removed: that there is none; a refused token; turned off for now comes first', () => {
    const away = card(connection({}, { problem: 'relay_away' }))
    expect(away).toMatch(/The relay has not answered since [\s\S]{4,20}\. Ask your IT/)
    const removed = card(connection({}, { problem: 'relay_missing', name: null, connectionId: null }))
    expect(removed).toContain(en('cloud.gitRelay.problem.missing'))
    expect(removed).toContain(en('web.settings.git.relay.removedRelay'))
    expect(card(connection({}, { problem: 'credential_refused' }))).toContain('refused what the relay signs in with. Your IT can change that')
    const off = card(connection({}, { problem: 'relay_away' }), false)
    expect(off).toContain('data-connection-relay="off"')
    expect(off).not.toContain('not answered since')
  })
  test('names of others are text, not markup', () => {
    expect(card(connection({ lastError: '<img src=x>' }, { name: '<script>' }))).not.toMatch(/<script>|<img/)
  })
})

describe('what works through a relay', () => {
  const states = (provider: string, its: ReturnType<typeof connection>) => Object.fromEntries(relayFunctions(provider, its).map((f) => [f.key.slice(f.key.lastIndexOf('.') + 1), f.state]))

  test('by what the relay\'s file allows: pushing, and the webhook', () => {
    expect(states('gitlab', connection())).toEqual({ clone: 'works', push: 'works', code: 'works', pushes: 'works', follow: 'works', checks: 'works', export: 'works', drift: 'works' })
    expect(states('gitlab', connection({}, { webhooks: false }))).toMatchObject({ push: 'works', pushes: 'later', follow: 'later', export: 'works', drift: 'webhook' })
    expect(states('bitbucket', connection({ canPush: false }, { webhooks: false }))).toEqual({ clone: 'works', push: 'scope', code: 'works', pushes: 'later', follow: 'later', export: 'scope', drift: 'both' })
    // a server without a REST API is for workspaces alone
    expect(states('generic', connection())).toEqual({ clone: 'works', push: 'works' })
  })
  test('nothing works while nothing comes through', () => {
    expect(new Set(Object.values(states('gitlab', connection({}, { problem: 'relay_away' }))))).toEqual(new Set(['token']))
    // each says what it waits for: the relay, or a line in the relay's file while the relay itself answers
    const shown = (problem: string) => render(<ConnectionFunctions provider="generic" connection={connection({}, { problem })} />)
    expect(shown('relay_away')).toContain(en('web.settings.git.relay.functions.waits'))
    expect(shown('credential_refused')).toContain('Needs a new token in the relay')
    expect(shown('source_not_listed')).toContain('Needs the server in the relay')
    expect(shown('credential_refused')).not.toContain(en('web.settings.git.relay.functions.waits'))
  })
  test('the list says it in words of the relay; a server that is called from here keeps its own, and a plain one has none', () => {
    const html = render(<ConnectionFunctions provider="bitbucket" connection={connection({ canPush: false }, { webhooks: false })} />)
    expect(html).toContain(en('web.settings.git.relay.functions.title'))
    expect(html).toContain(en('web.settings.git.relay.functions.needsBoth').replace("'", '&#x27;'))
    const { relay: _, ...direct } = connection()
    expect(render(<ConnectionFunctions provider="gitlab" connection={direct} />)).toContain(en('web.settings.git.functions.title'))
    expect(render(<ConnectionFunctions provider="generic" connection={direct} />)).toBe('')
  })
  test('the relay takes the webhooks, so the page makes no secret for them', () => {
    expect(hooksHostOf({ provider: 'bitbucket', connection: connection() })).toBeNull()
    const { relay: _, ...direct } = connection()
    expect(hooksHostOf({ provider: 'bitbucket', connection: direct })).toBe('bitbucket_server')
  })
})

test('the card of the relay words each refusal that it can send', async () => {
  const { refusedKey } = await import('../pages/connection-model')
  const words = RELAY_REFUSALS.map((reason) => en(refusedKey(reason), { source: 'GitLab', time: '14:05' }))
  expect(new Set(words).size).toBe(RELAY_REFUSALS.length)
  for (const sentence of words) expect(sentence).toMatch(/GitLab on 14:05/)
  expect(refusedKey('constructor')).toBe('web.settings.connections.relay.refusedRequest')
})

test('a refusal sends people to a relay only where the page has one to offer', () => {
  const blocked = new PlatformApiError({ status: 400, code: 'validation_failed', message: 'refused (test)', requestId: 'req_1', details: [{ path: 'baseUrl', message: 'x', reason: 'address_blocked' }] })
  const silent = new PlatformApiError({ status: 400, code: 'validation_failed', message: 'refused (test)', requestId: 'req_2', details: [{ path: 'baseUrl', message: 'x', reason: 'unreachable' }] })
  const said = (offered: boolean) => [
    en(relayAdvice(gitLabRefusal(blocked), offered).fieldProblems!.address!.key),
    en(relayAdvice(bitbucketRefusal(silent, { address: 'https://bitbucket.contoso.test/projects/SHOP' }), offered).key),
    // only a server of the customer's own has an address in a private network: its guide names the relay, so the form does
    en(relayAdvice(bitbucketRefusal(blocked, { address: 'https://192.168.1.20/projects/SHOP' }), offered).fieldProblems!.address!.key),
  ]
  for (const at of [0, 2]) expect(said(true)[at]).toContain('Connect this server through a relay.')
  for (const words of said(true)) expect(words).not.toContain('ask Nexgile')
  for (const words of said(false)) expect(words).toMatch(/relay.*not turned on for you yet: ask Nexgile for it\.$/)
  // words that name no relay stay as they are
  expect(relayAdvice(gitLabRefusal(silent), false)).toEqual(gitLabRefusal(silent))
})
