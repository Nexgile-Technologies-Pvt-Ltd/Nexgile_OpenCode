/**
 * SPC-16 with the real platform client against a mocked `fetch`: the Specs pages call SPC-01's routes (method and
 * path), create forms send one `Idempotency-Key`, answers are checked against SPC-01's schemas (a list item without
 * SPC-16's `specsCount` is refused), lists are read every page, and no Specs file calls `fetch` itself.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer, type RecordedRequest } from '../../shell/__tests__/fake-fetch'
import { projectsStore, specsCache, specsStore } from '../hooks/useSpecsProject'
import { loadOrgPeople } from '../org-people'
import { Submitter } from '../submission'
import { listItem, project, PROJECT_ID, spec } from './fixtures'

const ORG = IDS.acme
const BASE = `/api/v1/orgs/${ORG}`

function setUp(handler: (request: RecordedRequest, index: number) => Answer) {
  const { fetch, requests } = fakeFetch(handler)
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  return { client, requests }
}

describe('SPC-01 routes', () => {
  test('the projects list: every page, 100 at a time, with the specs count and last activity', async () => {
    specsCache.clear()
    const { client, requests } = setUp((request) => {
      if (request.path === `${BASE}/spec-projects?limit=100`) return { status: 200, body: { items: [listItem({ key: 'AA', specsCount: 3 })], nextCursor: 'c2' } }
      if (request.path === `${BASE}/spec-projects?limit=100&cursor=c2`) return { status: 200, body: { items: [listItem({ key: 'BB' })], nextCursor: null } }
      return errorAnswer(404, 'not_found')
    })
    const store = projectsStore(ORG, client)
    await store.start()
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', complete: true })
    expect(store.getSnapshot().items.map(p => [p.key, p.specsCount])).toEqual([['AA', 3], ['BB', 0]])
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([`GET ${BASE}/spec-projects?limit=100`, `GET ${BASE}/spec-projects?limit=100&cursor=c2`])
    // One store per organisation
    expect(projectsStore(ORG, client)).toBe(store)
    expect(projectsStore(IDS.beta, client)).not.toBe(store)
    specsCache.clear()
  })

  test('a list item without specsCount does not pass the schema (the server must send it)', async () => {
    specsCache.clear()
    const { specsCount: _, lastActivityAt: __, ...old } = listItem()
    const { client } = setUp(() => ({ status: 200, body: { items: [old], nextCursor: null } }))
    const store = projectsStore(ORG, client)
    await store.start()
    expect(store.getSnapshot().status).toBe('error')
    specsCache.clear()
  })

  test("a project's specs", async () => {
    specsCache.clear()
    const { client, requests } = setUp(() => ({ status: 200, body: { items: [spec()], nextCursor: null } }))
    const store = specsStore(ORG, PROJECT_ID, client)
    await store.start()
    expect(store.getSnapshot().items).toHaveLength(1)
    expect(requests[0]!.path).toBe(`${BASE}/spec-projects/${PROJECT_ID}/specs?limit=100`)
    specsCache.clear()
  })

  test("the organisation's people: PLT-04's member list, 100 a page", async () => {
    const { client, requests } = setUp(() => ({ status: 200, body: { items: [], nextCursor: null } }))
    await loadOrgPeople(client, ORG)
    expect(requests.map(r => r.path)).toEqual([`${BASE}/members?limit=100`])
  })
})

describe('create forms', () => {
  test('a double click and a retry after a dropped answer send one Idempotency-Key', async () => {
    let n = 0
    const { client, requests } = setUp(() => {
      n += 1
      // A failure the client does not retry by itself (it retries a 503 with the same key on its own)
      if (n === 1) return errorAnswer(500, 'internal')
      return { status: 201, body: project({ key: 'NC', name: 'Nexgile Checkout' }) }
    })
    let keys = 0
    const submitter = new Submitter<{ name: string; key: string; description: null; visibility: 'private' }, unknown>(
      (body, idempotencyKey) => client.call('specs.projects.create', { params: { orgId: ORG }, body }, { idempotencyKey }),
      () => `key-${++keys}`,
    )
    const body = { name: 'Nexgile Checkout', key: 'NC', description: null, visibility: 'private' as const }
    const [first, second] = await Promise.all([submitter.submit(body), submitter.submit(body)])
    expect(first.kind).toBe('failed')
    expect(second.kind).toBe('busy')
    expect((await submitter.submit(body)).kind).toBe('done')
    expect(requests.map(r => [r.method, r.path, r.headers['idempotency-key']])).toEqual([
      ['POST', `${BASE}/spec-projects`, 'key-1'],
      ['POST', `${BASE}/spec-projects`, 'key-1'],
    ])
    expect(requests[0]!.body).toEqual(body)
  })

  test('creating a spec and connecting a repository send an Idempotency-Key too; updating a project does not need one', async () => {
    const repo = '00000000-0000-4000-8000-000000000701'
    const { client, requests } = setUp((request) => {
      if (request.method === 'POST' && request.path.endsWith('/specs')) return { status: 201, body: spec() }
      if (request.method === 'POST' && request.path.endsWith('/repositories')) return { status: 201, body: { id: repo, gitRepositoryId: repo, fullName: 'acme-dev/hello-world', defaultBranch: 'main', removed: false, specsRoot: '.nexgile/specs', steeringRoot: '.nexgile/steering', agentReads: 'kept_open', agentReadsChosen: false, workspaceId: null, connectedBy: null, connectedAt: '2026-12-01T10:00:00.000Z' } }
      return { status: 200, body: project({ name: 'Renamed' }) }
    })
    await client.call('specs.specs.create', { params: { orgId: ORG, projectId: PROJECT_ID }, body: { name: 'Dark mode toggle', type: 'feature', flow: 'requirements-first' } }, { idempotencyKey: 'spec-key' })
    await client.call('specs.repositories.connect', { params: { orgId: ORG, projectId: PROJECT_ID }, body: { gitRepositoryId: repo } }, { idempotencyKey: 'repo-key' })
    await client.call('specs.projects.update', { params: { orgId: ORG, projectId: PROJECT_ID }, body: { name: 'Renamed' } })
    expect(requests.map((r): Array<string | null> => [r.method, r.path, r.headers['idempotency-key'] ?? null])).toEqual([
      ['POST', `${BASE}/spec-projects/${PROJECT_ID}/specs`, 'spec-key'],
      ['POST', `${BASE}/spec-projects/${PROJECT_ID}/repositories`, 'repo-key'],
      ['PATCH', `${BASE}/spec-projects/${PROJECT_ID}`, null],
    ])
    expect(requests[2]!.body).toEqual({ name: 'Renamed' })
  })

  test('a key is looked up by key, encoded', async () => {
    const { client, requests } = setUp(() => errorAnswer(404, 'not_found'))
    await client.call('specs.projects.getByKey', { params: { orgId: ORG, key: 'NC' } }).catch(() => {})
    expect(requests[0]!.path).toBe(`${BASE}/spec-projects/by-key/NC`)
  })
})

test('no Specs file calls fetch itself (every call goes through the platform client)', () => {
  const root = join(import.meta.dir, '..')
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : walk(path)
    return /\.tsx?$/.test(name) ? [path] : []
  })
  for (const file of walk(root)) expect({ file, fetch: /\bfetch\s*\(/.test(readFileSync(file, 'utf8')) }).toEqual({ file, fetch: false })
})
