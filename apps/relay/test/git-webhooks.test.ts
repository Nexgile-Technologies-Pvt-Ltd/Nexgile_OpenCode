/** RPO-9 (#983): the webhooks of the Git servers in the network: who may call, what is passed on, and what the server hears when Nexgile is away. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RELAY_LIMITS, RelayEventBody } from '@nexgile/platform-client/schemas/relay'
import { madeUpCertificate } from '../../platform-api/test/fakes/certificate.ts'
import { ConfigProblem, type GitServerConfig } from '../src/config.ts'
import { listenForWebhooks, webhookHandler, type WebhooksDeps } from '../src/git/webhooks.ts'
import { newKey, type Identity } from '../src/identity.ts'
import type { LogFields } from '../src/log.ts'
import { Refused } from '../src/server.ts'

const SECRET = 'made-up-hook-secret'
const [A, B] = ['a'.repeat(40), 'b'.repeat(40)]
const me: Identity = { relayId: '01a2a3ce-64d7-70df-9a3d-13e55f458b13', server: 'https://app.example.test', name: 'Plant', key: newKey().key }
let heard: RelayEventBody[]
let logged: Array<[string, LogFields]>
let identity: Identity | null
/** What Nexgile does with an event before it takes it. */
let taken: () => Promise<void>
let folder: string
beforeEach(() => {
  ;[heard, logged, identity] = [[], [], me]
  taken = async () => undefined
  folder = mkdtempSync(join(tmpdir(), 'relay-hooks-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const config = (ref: string, kind: GitServerConfig['kind'], webhook: GitServerConfig['webhook'] = { secret: SECRET }): GitServerConfig => ({ ref, name: ref, kind, address: `https://${ref}.example.test`, token: 'glpat-made-up-0001', repositories: [{ path: 'plant/control', push: false }], ...(webhook ? { webhook } : {}) })
const deps = (): WebhooksDeps => {
  const log = (event: string, fields: LogFields = {}) => void logged.push([event, fields])
  const server = { lists: (repository: string) => repository.toLowerCase() === 'plant/control' }
  return {
    servers: [{ config: config('gitlab', 'gitlab'), server }, { config: config('bitbucket', 'bitbucket'), server }, { config: { ...config('quiet', 'gitlab'), webhook: undefined }, server }, { config: config('closed', 'gitlab'), server: null }, { config: config('lost', 'gitlab', { secret: { env: 'THERE_IS_NO_SUCH_NAME' } }), server }],
    nexgile: { event: async (_, body) => { await taken(); heard.push(RelayEventBody.parse(JSON.parse(JSON.stringify(body)))) } },
    identity: () => identity,
    log: { info: log, warn: log },
    send: async (once) => once(),
  }
}
const PUSH = { object_kind: 'push', ref: 'refs/heads/main', before: A, after: B, user_name: 'Ada', project: { id: 7, path_with_namespace: 'plant/control', default_branch: 'main' }, total_commits_count: 1, commits: [{ message: 'A plan', added: ['a.ts'], modified: [], removed: [] }] }
const REFS = { repository: { id: 21, slug: 'control', project: { key: 'PLANT' } }, changes: [{ refId: 'refs/heads/main', ref: { id: 'refs/heads/main' }, fromHash: A, toHash: B, type: 'UPDATE' }] }
const gitlab = (body: unknown, over: Record<string, string> = {}, ref = 'gitlab') =>
  new Request(`http://relay/webhooks/${ref}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gitlab-event': 'Push Hook', 'x-gitlab-token': SECRET, 'webhook-id': 'msg_1', ...over }, body: typeof body === 'string' ? body : JSON.stringify(body) })
const bitbucket = (body: unknown, over: Record<string, string> = {}, key = SECRET) => {
  const text = JSON.stringify(body)
  return new Request('http://relay/webhooks/bitbucket', { method: 'POST', headers: { 'content-type': 'application/json', 'x-event-key': 'repo:refs_changed', 'x-request-id': 'r-1', 'x-hub-signature': `sha256=${createHmac('sha256', key).update(text).digest('hex')}`, ...over }, body: text })
}
const said = async (req: Request) => {
  const res = await webhookHandler(deps())(req)
  return [res.status, ((await res.json()) as { message: string }).message] as const
}

describe('a webhook', () => {
  test('of GitLab is passed on without what is about people', async () => {
    expect((await said(gitlab(PUSH)))[0]).toBe(200)
    expect(heard).toEqual([{ source: 'gitlab', id: 'msg_1', event: 'Push Hook', content: { object_kind: 'push', ref: 'refs/heads/main', before: A, after: B, total_commits_count: 1, commits: [{ added: ['a.ts'], modified: [], removed: [] }], project: { id: 7, default_branch: 'main' } } }])
  })

  test('leaves a line in the log that keeps its own name, with the kind of the event and nothing of its content', async () => {
    await said(gitlab(PUSH))
    expect(logged).toEqual([['webhook.passed_on', { source: 'gitlab', about: 'Push Hook' }]])
  })

  test('of Bitbucket is passed on, with its id', async () => {
    expect((await said(bitbucket(REFS)))[0]).toBe(200)
    expect(heard).toEqual([{ source: 'bitbucket', id: 'r-1', event: 'repo:refs_changed', content: { repositoryId: '21', defaultBranch: null, fullName: 'PLANT/control', refs: [{ name: 'refs/heads/main', before: A, after: B }] } }])
  })

  test('without an id that can be used has one made of its message, the same each time', async () => {
    await said(gitlab(PUSH, { 'webhook-id': 'x y\t', 'idempotency-key': 'k' }))
    await said(gitlab(PUSH, { 'webhook-id': 'z'.repeat(61) }))
    expect(heard[0]!.id).toMatch(/^[0-9a-f]{60}$/)
    expect(heard[1]!.id).toBe(heard[0]!.id)
  })

  test.each<[string, () => Request, number]>([
    ['with another secret', () => gitlab(PUSH, { 'x-gitlab-token': 'made-up-hook-secreT' }), 401],
    ['with a longer one', () => gitlab(PUSH, { 'x-gitlab-token': `${SECRET}x` }), 401],
    ['with none', () => gitlab(PUSH, { 'x-gitlab-token': '' }), 401],
    ['signed with another secret', () => bitbucket(REFS, {}, 'other'), 401],
    ['with a signature of another message', () => bitbucket({ ...REFS, more: 1 }, { 'x-hub-signature': bitbucket(REFS).headers.get('x-hub-signature')! }), 401],
    ['with a signature of another kind', () => bitbucket(REFS, { 'x-hub-signature': 'sha1=00' }), 401],
    ["at another server's address", () => gitlab(PUSH, {}, 'bitbucket'), 401],
    ['at an address that is none', () => gitlab(PUSH, {}, 'nothing'), 404],
    ['for a server whose file has no webhook', () => gitlab(PUSH, {}, 'quiet'), 404],
    ['of a server whose secret cannot be read', () => gitlab(PUSH, {}, 'lost'), 503],
    ['that is no JSON', () => gitlab('{"object_kind":'), 400],
    ['that is only opened in a browser', () => new Request('http://relay/webhooks/gitlab'), 405],
    ['at the front door', () => new Request('http://relay/'), 404],
  ])('%s is not passed on', async (_, req, status) => {
    const [got, message] = await said(req())
    expect(got).toBe(status)
    expect(message).not.toContain(SECRET)
    expect(heard).toEqual([])
    expect(JSON.stringify(logged)).not.toContain(SECRET)
  })

  test.each<[string, () => Request]>([
    ['a repository that the file does not list', () => gitlab({ ...PUSH, project: { ...PUSH.project, path_with_namespace: 'plant/secret' } })],
    ['a server whose host the file does not list', () => gitlab(PUSH, {}, 'closed')],
    ['an event that nobody reads', () => gitlab(PUSH, { 'x-gitlab-event': 'Wiki Page Hook' })],
    ['a message without a project', () => gitlab({ object_kind: 'push' })],
    ['a message that is a list', () => gitlab([1])],
    ["Bitbucket's test", () => bitbucket({ test: true }, { 'x-event-key': 'diagnostics:ping' })],
  ])('about %s is answered with a yes, and goes nowhere', async (_, req) => {
    expect((await said(req()))[0]).toBe(200)
    expect(heard).toEqual([])
  })

  test('with more files than fit goes without their names', async () => {
    const commits = Array.from({ length: 20 }, (_, n) => ({ added: Array.from({ length: 1500 }, (_, i) => `a/long/folder/name/${n}/${i}.ts`), modified: [], removed: [] }))
    expect((await said(gitlab({ ...PUSH, commits })))[0]).toBe(200)
    expect(heard[0]!.content).toMatchObject({ after: B, commits: [] })
    expect(Buffer.byteLength(JSON.stringify(heard[0]))).toBeLessThan(RELAY_LIMITS.eventBytes)
  })
})

describe('when Nexgile does not take it', () => {
  test('because it is away: the server hears that it is tried again, and it is heard later', async () => {
    let come!: () => void
    const away = new Promise<void>((resolve) => (come = resolve))
    taken = () => away
    const began = Date.now()
    const [status] = await said(gitlab(PUSH))
    expect(status).toBe(202)
    // GitLab waits for ten seconds
    expect(Date.now() - began).toBeLessThan(9_500)
    expect(heard).toEqual([])
    come()
    await Bun.sleep(5)
    expect(heard).toHaveLength(1)
  }, 15_000)

  test('because it says no, or the relay is not paired', async () => {
    taken = async () => { throw new Refused(403, 'feature_disabled', null, null) }
    expect((await said(gitlab(PUSH)))[0]).toBe(502)
    expect(logged).toContainEqual(['webhook.lost', expect.objectContaining({ source: 'gitlab' })])
    identity = null
    expect((await said(gitlab(PUSH)))[0]).toBe(503)
  })
})

describe('the port', () => {
  test('is opened with a certificate, and closed again', async () => {
    const made = madeUpCertificate()
    writeFileSync(join(folder, 'hook.pem'), made.certificate)
    writeFileSync(join(folder, 'hook.key'), made.privateKey)
    const port = 20_000 + Math.floor(Math.random() * 20_000)
    const open = listenForWebhooks({ host: '127.0.0.1', port, tls: { certificate: join(folder, 'hook.pem'), key: join(folder, 'hook.key') } }, deps())
    const req = gitlab(PUSH)
    const res = await fetch(`https://127.0.0.1:${port}/webhooks/gitlab`, { method: 'POST', headers: req.headers, body: await req.text(), tls: { rejectUnauthorized: false } })
    expect(res.status).toBe(200)
    expect(heard).toHaveLength(1)
    // without encryption nobody is heard
    expect(await fetch(`http://127.0.0.1:${port}/webhooks/gitlab`).then((r) => r.status, () => null)).not.toBe(200)
    // a second one at the same port says what is wrong
    expect(() => listenForWebhooks({ host: '127.0.0.1', port, tls: null }, deps())).toThrow(ConfigProblem)
    await open.stop()
    expect(await fetch(`https://127.0.0.1:${port}/`, { tls: { rejectUnauthorized: false } }).then(() => 'open', () => 'closed')).toBe('closed')
  })

  test('takes no message that is longer than a server sends', async () => {
    const port = 20_000 + Math.floor(Math.random() * 20_000)
    const open = listenForWebhooks({ host: '127.0.0.1', port, tls: null }, deps())
    const status = await fetch(`http://127.0.0.1:${port}/webhooks/gitlab`, { method: 'POST', headers: { 'x-gitlab-token': SECRET, 'x-gitlab-event': 'Push Hook' }, body: new Uint8Array(26 * 1024 * 1024) }).then((r) => r.status, () => 413)
    expect(status).toBe(413)
    await open.stop()
  })

  test('is not opened when the certificate is not there', () => {
    expect(() => listenForWebhooks({ host: null, port: 8443, tls: { certificate: join(folder, 'none.pem'), key: join(folder, 'none.key') } }, deps())).toThrow('webhooks: the certificate or its key cannot be read (ENOENT).')
  })
})
