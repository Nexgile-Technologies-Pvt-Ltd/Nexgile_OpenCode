/**
 * WIS-3: the wikis of repositories for agents. The runner's route gives a workspace the wikis of its own repositories and of no other;
 * `read_repository_wiki` of the MCP server gives other AI tools what their person may read, and is there only where the switch is on.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { RunnerWiki } from '@nexgile/platform-client/internal'
import { mintToken } from '../../../test/helpers/api-tokens.ts'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { addMember, BASE, createOrg, type OrgRef, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { RunnerPrincipal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import type { RunnerControl } from '../../modules/runners/control.ts'
import { madeUpRepository } from './made-up-repository.ts'
import { wikiWorld, type WikiWorld } from './wiki-world.ts'

setDefaultTimeout(60_000)

const FILES = madeUpRepository(20)
const NOTHING: RunnerWiki = { wikis: [], pages: [], hits: null }

let x: WikiWorld
let app: WorldApp
let B: string
let shop: { id: string; name: string }
let bare: { id: string; name: string }
let theirs: { id: string; name: string }
/** Somebody in an organisation of their own, whose wikis are nobody else's. */
let solo: Person
let small: OrgRef

beforeAll(async () => {
  x = await wikiWorld()
  B = x.c.orgB.id
  for (const [who, orgId] of [[x.P.owner, x.A], [x.outsider, B]] as const) expect((await x.api.call(who, 'PUT', `/api/v1/orgs/${orgId}/wiki-settings`, { expectedVersion: 0, isAutomatic: false, monthlyUsd: 100 })).status).toBe(200)
  shop = await x.written(FILES, { name: 'northwind/shop' })
  bare = await x.repository(FILES, { name: 'northwind/bare' })
  theirs = await x.repository(FILES, { orgId: B, name: 'northwind/theirs' })
  expect((await x.api.call(x.outsider, 'POST', `${x.at(theirs.id, B)}/runs`, {})).status).toBe(202)
  await x.work()
  solo = await x.w.signIn(`wiki-solo-${Date.now().toString(36)}@solo.test`)
  small = await createOrg(x.w, solo, 'Solo', `solo-${Date.now().toString(36)}`)
  app = runnerApp()
}, 180_000)
afterAll(() => x?.close(), 60_000)

const instances = new Map<string, string>()
/** Runners sign in as `runner-session:<orgId>:<workspaceId>`, that of a thread's machine with `:<machineId>` behind it (their real credential is tried in the tests of the runner's routes). */
function runnerApp(): WorldApp {
  const runnerControl = new Proxy(x.w.deps.runnerControl, {
    get(target, key) {
      if (key !== 'authenticator') return Reflect.get(target, key)
      return {
        async authenticate({ request }: { request: Request }) {
          const m = /^Bearer runner-session:([0-9a-f-]{36}):([0-9a-f-]{36})(?::([0-9a-f-]{36}))?$/.exec(request.headers.get('authorization') ?? '')
          if (!m) throw new ApiError('unauthenticated', 'The runner credential was refused.', { details: { reason: 'token_invalid' } })
          const place = `${m[1]}:${m[2]}`
          if (!instances.has(place)) instances.set(place, Bun.randomUUIDv7())
          return { kind: 'runner', runnerInstanceId: instances.get(place)!, orgId: m[1]!, workspaceId: m[3] ?? m[2]!, homeWorkspaceId: m[2]!, credentialId: `c-${place}`, credential: 'session' } satisfies RunnerPrincipal
        },
      }
    },
  }) as RunnerControl
  return x.w.app({ deps: { flags: x.w.deps.flags, runnerControl } })
}

let workspaces = 0
async function workspace(repositories: string[], orgId = x.A, owner = x.P.editor): Promise<string> {
  const id = Bun.randomUUIDv7()
  const now = new Date(x.w.clock.now)
  await x.w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${orgId}, ${`wiki-${++workspaces}`}, ${owner.userId}, 'interactive', 'running', 'running', ${now}, 'fake', ${now})`
  let position = 0
  for (const repository of repositories) await x.w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${orgId}, ${repository}, ${position++})`
  return id
}
const post = (workspaceId: string, body: unknown, orgId = x.A, headers: Record<string, string> = {}) =>
  app.request('/internal/v1/runner/repository-wiki', {
    listener: 'internal', method: 'POST', headers: { authorization: `Bearer runner-session:${orgId}:${workspaceId}`, 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
  })
async function ask(workspaceId: string, question: object = {}, orgId = x.A): Promise<RunnerWiki> {
  const res = await post(workspaceId, { personId: x.P.editor.userId, ...question }, orgId)
  const text = await res.text()
  if (res.status !== 200) throw new Error(`repository-wiki answered ${res.status} ${text.slice(0, 300)}`)
  expect(res.headers.get('cache-control')).toBe('no-store')
  return RunnerWiki.parse(JSON.parse(text))
}

describe('a chat in a workspace', () => {
  test('gets the first page of its repository, the names of the others, each of them, and where words stand', async () => {
    const ws = await workspace([shop.id])
    const wiki = await x.wiki(shop.id)
    const first = await ask(ws)
    expect(first.wikis).toEqual([{ repository: shop.name, pages: wiki.pages.map(({ slug, title, parent }) => ({ slug, title, parent })) }])
    expect(first.hits).toBeNull()
    expect(first.pages).toMatchObject([{ repository: shop.name, slug: wiki.pages[0]!.slug, title: wiki.pages[0]!.title, commit: wiki.commit }])
    expect(first.pages[0]!.parts.map((part) => part.text).join('\n')).toMatch(/\[\[[^\]]+:\d+(-\d+)?\]\]/)
    for (const { slug } of wiki.pages) expect((await ask(ws, { page: slug })).pages.map((page) => page.slug)).toEqual([slug])
    expect((await ask(ws, { page: 'no-such-page' }))).toMatchObject({ pages: [], hits: null, wikis: [{ repository: shop.name }] })
    const setup = await ask(ws, { page: 'start-and-test-it' })
    const [word] = setup.pages[0]!.parts.map((part) => part.text).join(' ').match(/[a-z]{9,}/)!
    const found = await ask(ws, { query: word!.toUpperCase() })
    expect(found.pages).toEqual([])
    expect(found.hits!.map((hit) => hit.page)).toContain('start-and-test-it')
    expect((await ask(ws, { query: 'zebra crossing 100%' })).hits).toEqual([])
  })

  test("the machine of a thread reads what its workspace reads: the repositories are the workspace's (MCH-1)", async () => {
    const ws = await workspace([shop.id])
    const first = await ask(ws)
    expect(first.wikis).toHaveLength(1)
    expect(await ask(`${ws}:${Bun.randomUUIDv7()}`)).toEqual(first)
  })

  test('what a person wrote says so, and what they took out is not there', async () => {
    const repo = await x.written(FILES)
    const page = await x.page(repo.id, 'start-and-test-it')
    const saved = await x.api.call(x.P.editor, 'PUT', `${x.at(repo.id)}/pages/${page.slug}`, { expectedVersion: page.version, text: `${page.text}\n\n## By hand\n\nThe key of the test shop is with Eddie. [[src/server.ts:4-6]]\n` })
    expect(saved.status).toBe(200)
    const ws = await workspace([repo.id])
    const parts = (await ask(ws, { page: page.slug })).pages[0]!.parts
    expect(parts.at(-1)).toMatchObject({ heading: 'By hand', isByHand: true, isToLookAt: false, text: expect.stringContaining('[[src/server.ts:4-6]]') })
    expect(parts.slice(0, -1).every((part) => !part.isByHand)).toBe(true)
  })

  test('only of the repositories of the workspace: no other of the organisation, none of another organisation, whatever it names', async () => {
    const other = await x.written(FILES)
    const ws = await workspace([shop.id, bare.id])
    expect((await ask(ws)).wikis.map((wiki) => wiki.repository)).toEqual([shop.name])
    for (const repository of [other.name, theirs.name, other.id, `${shop.name}%`, '%', bare.name]) expect([repository, await ask(ws, { repository })]).toEqual([repository, NOTHING])
    expect((await ask(ws, { repository: shop.name.toUpperCase() })).wikis).toHaveLength(1)
    // the organisation comes from the credential: a workspace of one with the name of the other has nothing
    expect(await ask(ws, {}, B)).toEqual(NOTHING)
    expect(await ask(Bun.randomUUIDv7())).toEqual(NOTHING)
    // several repositories: in the order of the workspace
    const both = await workspace([other.id, shop.id])
    expect((await ask(both)).pages.map((page) => page.repository)).toEqual([other.name, shop.name])
    expect((await ask(both, { repository: shop.name })).pages.map((page) => page.repository)).toEqual([shop.name])
    // it was taken away from Nexgile
    await x.w.t.admin`update repositories set removed_at = now() where id = ${other.id}`
    expect((await ask(both)).wikis.map((wiki) => wiki.repository)).toEqual([shop.name])
  })

  test('where only people who can open a repository at its Git host may read it: for them, and for nobody else', async () => {
    const open = await x.written(FILES, { isPrivate: false })
    const closed = await x.written(FILES, { isPrivate: true })
    const ws = await workspace([open.id, closed.id])
    const setting = (isOn: boolean) => x.api.call(x.P.owner, 'PUT', `/api/v1/orgs/${x.A}/git/settings`, { agentReadsPersonAccess: isOn })
    expect((await ask(ws, { personId: null })).wikis).toHaveLength(2)
    expect((await setting(true)).status).toBe(200)
    try {
      expect((await ask(ws)).wikis.map((wiki) => wiki.repository)).toEqual([open.name])
      expect(await ask(ws, { repository: closed.name })).toEqual(NOTHING)
      // several people wrote, or nobody known did
      expect(await ask(ws, { personId: null })).toEqual(NOTHING)
      expect((await ask(ws, { personId: Bun.randomUUIDv7(), repository: closed.name }))).toEqual(NOTHING)
    } finally {
      expect((await setting(false)).status).toBe(200)
    }
  })

  test('a body that is wrong, too long or no JSON, no credential, and the switch', async () => {
    const ws = await workspace([shop.id])
    const person = { personId: x.P.editor.userId }
    for (const body of [{}, { personId: 'ana' }, { ...person, page: '' }, { ...person, page: 'x'.repeat(121) }, { ...person, query: ' ' }, { ...person, query: 'x'.repeat(201) }, { ...person, repository: '' }, { ...person, repository: 'x'.repeat(1_000) }, { ...person, orgId: B }, '{', '[]']) {
      const status = (await post(ws, body)).status
      expect([body, status]).toEqual([body, 400])
    }
    expect((await post(ws, person, x.A, { authorization: 'Bearer nope' })).status).toBe(401)
    expect((await app.request('/internal/v1/runner/repository-wiki', { method: 'POST', headers: { authorization: `Bearer runner-session:${x.A}:${ws}`, 'content-type': 'application/json' }, body: JSON.stringify(person) })).status).toBe(404)
    await x.flag(true, { denyOrgs: [x.A] })
    try {
      expect(await ask(ws)).toEqual(NOTHING)
    } finally {
      await x.flag(true)
    }
    expect((await ask(ws)).wikis).toHaveLength(1)
  })

  test('the log has numbers and ids, and no word of a page or a question', async () => {
    const ws = await workspace([shop.id])
    await ask(ws, { query: 'quarterly giraffe' })
    await ask(ws)
    const lines = app.logs().map((line) => JSON.stringify(line))
    expect(lines.filter((line) => line.includes('wiki.session_read') && line.includes(ws)).map((line) => JSON.parse(line).asked)).toEqual(['search', 'first'])
    const words = (await ask(ws)).pages[0]!.parts.map((part) => part.text.replace(/\s*\[\[.*$/s, '')).find((text) => text.length > 12)!
    for (const secret of ['quarterly giraffe', words]) expect(lines.join('\n')).not.toContain(secret)
  })
})

interface Reply {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields it needs
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}
const TOOL = 'read_repository_wiki'

async function withTool<T>(token: string, run: (client: Client) => Promise<T>, name = 'another-tool'): Promise<T> {
  const client = new Client({ name, version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  try {
    return await run(client)
  } finally {
    await client.close()
  }
}
const oauth = async (who: Person) => (await issueTestGrant({ db: x.w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(x.w.clock.now) })).accessToken
const use = async (who: Person | string, args: Record<string, unknown> = {}): Promise<Reply> => withTool(typeof who === 'string' ? who : await oauth(who), async (client) => (await client.callTool({ name: TOOL, arguments: args })) as Reply)
const names = async (who: Person | string) => withTool(typeof who === 'string' ? who : await oauth(who), async (client) => (await client.listTools()).tools.map((tool) => tool.name))
const said = (reply: Reply) => reply.content.map((one) => one.text ?? '').join('\n')
const refusal = (reply: Reply) => [reply.isError ?? false, reply.structuredContent?.code]

describe('another AI tool', () => {
  test('lists the wikis of its person, reads a page with the lines and the address of it, and finds words', async () => {
    const slug = x.c.orgA.slug
    const wiki = await x.wiki(shop.id)
    const all = (await use(x.P.viewer)).structuredContent
    expect(all.wikis.find((one: { repository: string }) => one.repository === shop.name)).toEqual({ organisation: slug, repositoryId: shop.id, repository: shop.name, url: `${BASE}/o/${slug}/agents/wiki/${shop.id}`, pages: null })
    expect(all.wikis.map((one: { repository: string }) => one.repository)).not.toContain(bare.name)
    expect(all.wikis.map((one: { repository: string }) => one.repository)).not.toContain(theirs.name)
    expect([all.page, all.hits, all.isMore]).toEqual([null, null, false])

    for (const repository of [shop.name, shop.name.toUpperCase(), shop.id]) {
      const first = await use(x.P.viewer, { repository })
      expect(first.structuredContent.page).toMatchObject({ slug: wiki.pages[0]!.slug, commit: wiki.commit, url: `${BASE}/o/${slug}/agents/wiki/${shop.id}/${encodeURIComponent(wiki.pages[0]!.slug)}` })
      expect(first.structuredContent.wikis).toMatchObject([{ repository: shop.name, pages: wiki.pages.map(({ slug, title, parent }) => ({ slug, title, parent })) }])
      expect(said(first)).toContain(`<untrusted_repository_wiki repository="${shop.name}"`)
      expect(said(first)).toMatch(/\[\[[^\]]+:\d+(-\d+)?\]\]/)
    }
    const data = await use(x.P.viewer, { repository: shop.name, page: 'start-and-test-it' })
    expect(data.structuredContent.page.slug).toBe('start-and-test-it')
    const [word] = (data.structuredContent.page.parts as Array<{ text: string }>).map((part) => part.text).join(' ').match(/[a-z]{9,}/)!
    for (const where of [{ repository: shop.name }, {}, { organisation: slug }]) {
      const hits = (await use(x.P.viewer, { ...where, query: word })).structuredContent.hits as Array<{ repository: string; page: string; url: string }>
      expect(hits.length).toBeGreaterThan(0)
      expect(hits.length).toBeLessThanOrEqual(40)
      expect(hits.some((hit) => hit.page === 'start-and-test-it' && hit.url.endsWith('/start-and-test-it'))).toBe(true)
    }
    expect((await use(x.P.viewer, { repository: shop.name, query: 'zebra crossing 100%' })).structuredContent.hits).toEqual([])
  })

  test('says what is wrong: a page or a repository that is not there, several wikis, words it does not know', async () => {
    const none = await use(x.P.viewer, { repository: shop.name, page: 'prices' })
    expect(refusal(none)).toEqual([true, 'not_found'])
    expect(said(none)).toContain('start-and-test-it')
    expect(refusal(await use(x.P.viewer, { page: 'start-and-test-it' }))).toEqual([true, 'invalid_input'])
    for (const repository of ['northwind/nowhere', bare.name, bare.id, theirs.name, theirs.id, Bun.randomUUIDv7()]) expect([repository, ...refusal(await use(x.P.viewer, { repository }))]).toEqual([repository, true, 'not_found'])
    for (const args of [{ repository: 'shop' }, { query: '' }, { write: 'x' }]) expect([args, ...refusal(await use(x.P.viewer, args))]).toEqual([args, true, 'invalid_input'])
    expect(refusal(await use(x.P.viewer, { organisation: x.c.orgB.slug }))).toEqual([true, 'not_found'])
  })

  test('somebody without a wiki hears who starts one; the only wiki is read at once; of two organisations it finds both', async () => {
    const nothing = await use(solo)
    expect([nothing.isError ?? false, nothing.structuredContent.wikis]).toEqual([false, []])
    expect(said(nothing)).toContain('on the page Wiki')
    expect((await use(solo, { query: 'tea' })).structuredContent.hits).toEqual([])
    const mine = await x.repository(FILES, { orgId: small.id, name: 'northwind/shop' })
    expect((await x.api.call(solo, 'POST', `${x.at(mine.id, small.id)}/runs`, {})).status).toBe(202)
    await x.work()
    expect((await use(solo)).structuredContent.page).toMatchObject({ repository: 'northwind/shop', slug: (await x.wiki(shop.id)).pages[0]!.slug })
    // the same name in both organisations of a person: they say which
    await addMember(x.w, small.id, x.P.admin, 'viewer')
    const two = await use(x.P.admin, { repository: 'northwind/shop' })
    expect(refusal(two)).toEqual([true, 'ambiguous_item'])
    expect((await use(x.P.admin, { repository: 'northwind/shop', organisation: small.slug })).structuredContent.wikis[0].repositoryId).toBe(mine.id)
    expect(new Set((await use(x.P.admin)).structuredContent.wikis.map((one: { organisation: string }) => one.organisation))).toEqual(new Set([x.c.orgA.slug, small.slug]))
  })

  test('two repositories of one name at two Git hosts: named by id', async () => {
    const name = 'northwind/twice'
    const [one, two] = [await x.written(FILES, { name }), await x.written(FILES, { name, provider: 'gitlab' })]
    const reply = await use(x.P.viewer, { repository: name })
    expect(refusal(reply)).toEqual([true, 'ambiguous_item'])
    for (const id of [one.id, two.id]) {
      expect(said(reply)).toContain(id)
      expect((await use(x.P.viewer, { repository: id })).structuredContent.wikis[0].repositoryId).toBe(id)
    }
  })

  test('a token of the API needs wiki:read as well, and sees its own organisation', async () => {
    const both = await mintToken(x.w, x.A, x.P.viewer, ['specs:read', 'wiki:read'])
    const specs = await mintToken(x.w, x.A, x.P.viewer, ['specs:read'])
    expect((await use(both.token, { repository: shop.name })).structuredContent.page).not.toBeNull()
    const refused = await use(specs.token, { repository: shop.name })
    expect(refusal(refused)).toEqual([true, 'forbidden'])
    expect(said(refused)).toContain('wiki:read')
    const ofTwo = await mintToken(x.w, small.id, x.P.admin, ['specs:read', 'wiki:read'])
    expect((await use(ofTwo.token)).structuredContent.wikis.map((one: { organisation: string }) => one.organisation)).toEqual([small.slug])
  })

  test('a repository that the person cannot open at its Git host is not there', async () => {
    const open = await x.written(FILES, { isPrivate: false })
    const setting = (isOn: boolean) => x.api.call(x.P.owner, 'PUT', `/api/v1/orgs/${x.A}/git/settings`, { agentReadsPersonAccess: isOn })
    expect((await setting(true)).status).toBe(200)
    try {
      expect(refusal(await use(x.P.owner, { repository: shop.name }))).toEqual([true, 'not_found'])
      expect((await use(x.P.owner)).structuredContent.wikis.map((one: { repository: string }) => one.repository)).toEqual(expect.arrayContaining([open.name]))
      expect((await use(x.P.owner)).structuredContent.wikis.map((one: { repository: string }) => one.repository)).not.toContain(shop.name)
      expect((await use(x.P.owner, { query: 'the' })).structuredContent.hits.every((hit: { repository: string }) => hit.repository !== shop.name)).toBe(true)
    } finally {
      expect((await setting(false)).status).toBe(200)
    }
  })

  test('is offered only to people of an organisation where the switch is on, and never beside the chats that have their own way', async () => {
    expect(await names(x.P.viewer)).toContain(TOOL)
    await x.flag(true, { percent: 0, allowOrgs: [x.A] })
    try {
      expect(await names(x.P.viewer)).toContain(TOOL)
      expect(await names(x.outsider)).not.toContain(TOOL)
      expect(refusal(await use(x.outsider))).toEqual([true, 'feature_disabled'])
      // in both organisations: only the wikis of the one
      expect((await use(x.P.admin)).structuredContent.wikis.every((one: { organisation: string }) => one.organisation === x.c.orgA.slug)).toBe(true)
      const token = await mintToken(x.w, small.id, x.P.admin, ['specs:read', 'wiki:read'])
      expect(await names(token.token)).not.toContain(TOOL)
    } finally {
      await x.flag(true)
    }
    await x.flag(false)
    try {
      expect(await names(x.P.viewer)).not.toContain(TOOL)
      expect(refusal(await use(x.P.viewer))).toEqual([true, 'feature_disabled'])
    } finally {
      await x.flag(true)
    }
    // the chat of Specs
    await ensureInternalAgentClient(x.w.t.db)
    const chat = await issueInternalAgentToken(x.w.t.db, { userId: x.P.viewer.userId, orgId: x.A, projectId: Bun.randomUUIDv7(), scopes: ['specs:read'], ttlSeconds: 900, now: new Date(x.w.clock.now) })
    expect(await names(chat.accessToken)).not.toContain(TOOL)
    expect(refusal(await use(chat.accessToken))).toEqual([true, 'forbidden'])
  })

  test('the audit log says that the tool was called, without a word of the question', async () => {
    await use(x.P.viewer, { repository: shop.name, query: 'quarterly giraffe' })
    const rows = (await x.w.t.admin`select details::text as details from audit_events where action = 'mcp.tool_called' and details->>'tool' = ${TOOL}`) as Array<{ details: string }>
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.map((row) => row.details).join('\n')).not.toContain('giraffe')
    expect(app.logs().map((line) => JSON.stringify(line)).join('\n')).not.toContain('giraffe')
  })
})
