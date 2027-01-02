/**
 * KNW-3, KNW-2: everything that somebody can look at in a project and an organisation: each route that reads, with the ids of what is there
 * for everybody, the tools of a program they connected, and the events of an open page. For the tests of what they must not find there.
 */
import { expect } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ROUTES, type AnyRouteDef, type RouteId } from '@nexgile/platform-client'
import { requestFor } from '../../../../test/helpers/isolation.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { SECRET, type NoteFile, type PrivateWorld, type Who } from './world.ts'

/** A word of a public file that what is kept from others has too. */
export const SHARED_WORD = 'parcels'

/** What is there for everybody, by its ids. */
export interface Open {
  file: { id: string }
  note: NoteFile
  twin: { id: string }
  folder: string
  feature: string
  spec: { id: string; slug: string }
  item: string
}

export type Seen = Map<string, string>
export interface Question {
  id: string
  route: AnyRouteDef
  input: { params: Record<string, string>; query?: Record<string, string> }
}

/** The organisation's record of who did what, by ids alone (docs/specs/private-area.md#what-the-numbers-say). */
const IS_THE_RECORD: ReadonlySet<string> = new Set<RouteId>(['audit.list', 'audit.follow', 'audit.export', 'audit.overview', 'audit.overview.file', 'audit.look', 'audit.seal'])

/**
 * The space in use is a sum over the whole organisation, which counts what is private too, and says nothing else of it (the same page). What the record is about,
 * by name, says when something happened to each last: this very look is such a thing.
 */
const withoutTheSum: Partial<Record<RouteId, (text: string) => string>> = {
  'storage.usage': (text) => text.replace(/"(bytes|objects)":\d+/g, '"$1":0'),
  'usage.summary': (text) => text.replace(/("meter":"storage\.bytes","unit":"bytes","used":)\d+/, (_, used: string) => `${used}0`),
  'audit.things': (text) => {
    // who may not read the record is refused, which is the same each time
    if (!text.startsWith('{"items":')) return text
    const { items } = JSON.parse(text) as { items: Array<{ id: string; lastAt: string }> }
    return JSON.stringify(items.map((item) => ({ ...item, lastAt: '' })).sort((a, b) => (a.id < b.id ? -1 : 1)))
  },
}

/** A download leaves a line in the project's activity, which would then be what changed. private-area-routes.integration.ts asks for them. */
const LEAVES_A_LINE: ReadonlySet<string> = new Set<RouteId>(['specs.downloads.combined', 'specs.archives.project', 'specs.archives.spec', 'specs.changeRequests.export', 'specs.places.export'])

/** Without what is new in each answer: the id of the request, the addresses of stored bytes, and when it was asked. */
const steady = (text: string) =>
  text
    .replace(/"requestId":"[^"]*"/g, '')
    .replace(/([?&](?:X-Amz-[A-Za-z-]+|signature|expires|token|sig|exp)=)[^"&\s]*/gi, '$1')
    .replace(/"(generatedAt|at|now|asOf|serverTime|until|checkedAt)":"\d{4}-[^"]*"/g, '"$1":""')

export function differences(before: Seen, after: Seen): string[] {
  return [...before].flatMap(([id, text]) => {
    const now = after.get(id) ?? ''
    if (now === text) return []
    let at = 0
    while (text[at] === now[at]) at++
    return [`${id}: …${text.slice(Math.max(0, at - 80), at + 120)}… is now …${now.slice(Math.max(0, at - 80), at + 120)}…`]
  })
}

export function lookingAt(world: () => PrivateWorld, open: Open) {
  /** Every route that reads something of the organisation and can be asked with the ids of what is there for everybody. */
  function lookable(): Question[] {
    const p = world()
    const ids: Record<string, string> = {
      orgId: p.A, projectId: p.project.id, documentId: open.feature, specId: open.spec.id, slug: open.spec.slug, key: open.item, fileId: open.file.id, otherId: open.twin.id, version: '1', userId: p.P.pia.userId, from: p.P.pia.userId, stage: 'requirements', page: '1',
    }
    // a route that asks for words is asked for one of hers, one of everybody, and one that both have
    const words: Partial<Record<RouteId, Array<Record<string, string>>>> = {
      'specs.knowledge.search': [{ q: SECRET }, { q: SHARED_WORD }, { q: `${SHARED_WORD} ${SECRET}`, limit: '1' }, { q: 'offer' }],
      'specs.search.query': [{ q: SECRET }, { q: SHARED_WORD }, { q: 'offer' }],
      'specs.knowledge.project.list': [{}, { query: SECRET }, { query: 'offer' }, { personalData: 'undecided' }, { owner: 'none' }, { folderId: 'none' }],
      'specs.knowledge.org.list': [{}, { query: SECRET }, { query: 'offer' }, { inProject: p.project.id }],
      'specs.designDocs.mentionTargets': [{ q: SECRET }, { q: 'offer' }, { q: 'Talk' }],
      'specs.designDocs.mentionedIn': [{ kind: 'knowledge', ref: open.file.id }, { kind: 'knowledge', ref: open.note.id }, { kind: 'work_item', ref: open.item }],
      'specs.workItems.contextTargets': [{ kind: 'knowledge', q: SECRET }, { kind: 'knowledge', q: 'offer' }, { kind: 'document', q: SECRET }],
      'specs.workItems.groups': [{ groupBy: 'status' }],
      'specs.contents.headings': [{ documents: open.feature }],
      'specs.contents.search': [{ q: 'parcels' }],
      'specs.areas.readers': [{ documentIds: open.feature }],
      'specs.projectRequests.list': [{ side: 'asked' }],
      'specs.testCaseRules.find': [{ q: SECRET }, { q: SHARED_WORD }],
      'specs.testCases.criteria': [{ specId: open.spec.id }],
      'usage.daily': [{ meter: 'specs.agent_chat_turns' }, { meter: 'members' }],
      'audit.things': [{ q: SECRET }, { q: 'offer' }, { q: 'Talk' }],
      'specs.knowledge.quotes': [{ q: 'The parcels arrive on Monday.' }],
    }
    return (Object.entries(ROUTES) as Array<[RouteId, AnyRouteDef]>).flatMap(([id, route]) => {
      if (route.scope !== 'org' || route.method !== 'GET' || id === 'specs.events.stream' || IS_THE_RECORD.has(id) || LEAVES_A_LINE.has(id)) return []
      const names = [...route.path.matchAll(/:(\w+)/g)].map((m) => m[1]!)
      if (names.some((name) => !(name in ids))) return []
      // a page that has a note for its document is asked as the note too
      const params = Object.fromEntries(names.map((name) => [name, ids[name]!]))
      const all = [params, ...(params.documentId ? [{ ...params, documentId: open.note.documentId }] : []), ...(params.fileId ? [{ ...params, fileId: open.note.id }] : [])]
      return all.flatMap((one) => (words[id] ?? [{}]).map((query) => ({ id: `${id}${Object.keys(query).length > 0 ? ` ${JSON.stringify(query)}` : ''}${one === params ? '' : ' of the note'}`, route, input: { params: one, query } })))
    })
  }

  async function lookEverywhere<W extends Who>(people: readonly W[]): Promise<Record<W, Seen>> {
    const looks = people.map(async (who) => {
      const seen: Seen = new Map()
      for (const { id, route, input } of lookable()) {
        const { method, path } = requestFor(route, input)
        const res = await world().app.call(world().P[who], method, path)
        seen.set(id, `${res.status} ${(withoutTheSum[route.id as RouteId] ?? String)(steady(res.text))}`)
      }
      return [who, seen] as const
    })
    return Object.fromEntries(await Promise.all(looks)) as Record<W, Seen>
  }

  /** What a program that this person connected can read: each tool that only reads, asked for what everybody sees. */
  async function toolsOf(who: Person): Promise<Seen> {
    const p = world()
    const grant = await issueTestGrant({ db: p.w.t.db, userId: who.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], now: new Date(p.w.clock.now), lifetimes: { accessTokenTtlSeconds: 86_400, refreshIdleDays: 30, refreshAbsoluteDays: 90 } })
    const client = new Client({ name: 'a-program', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => p.app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
    const known: Record<string, unknown> = { project: p.project.key, projectKey: p.project.key, projectId: p.project.id, query: SHARED_WORD, q: SHARED_WORD, documentId: open.feature, fileId: open.file.id, key: open.item, item: open.item, workItem: open.item, itemKey: open.item, specId: open.spec.id, spec: open.spec.slug, version: 1 }
    const seen: Seen = new Map()
    try {
      for (const tool of (await client.listTools()).tools) {
        if (tool.annotations?.readOnlyHint !== true) continue
        const required = (tool.inputSchema.required ?? []) as string[]
        const takes = Object.keys(tool.inputSchema.properties ?? {})
        if (required.some((name) => !(name in known))) continue
        const args = Object.fromEntries(takes.filter((name) => required.includes(name) || name.startsWith('project')).filter((name) => name in known).map((name) => [name, known[name]]))
        for (const query of required.includes('query') ? [SHARED_WORD, SECRET] : [undefined]) {
          const answer = await client.callTool({ name: tool.name, arguments: { ...args, ...(query ? { query } : {}) } })
          seen.set(`${tool.name}${query ? ` ${query}` : ''}`, steady(JSON.stringify(answer)))
        }
      }
    } finally {
      await client.close()
    }
    return seen
  }

  /** Keeps what an event stream sends until it is closed. */
  async function listen(who: Who): Promise<{ text(): string; close(): Promise<void> }> {
    const p = world()
    const stop = new AbortController()
    const res = await p.app.fetch(`${BASE}${p.of(p.project.id, '/events')}`, { headers: { cookie: p.P[who].cookie, accept: 'text/event-stream' }, signal: stop.signal })
    expect([who, res.status]).toEqual([who, 200])
    const reader = (res.body as ReadableStream<Uint8Array>).getReader()
    let text = ''
    const decoder = new TextDecoder()
    const reading = (async () => {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        text += decoder.decode(value, { stream: true })
      }
    })().catch(() => undefined)
    return {
      text: () => text,
      async close() {
        await reader.cancel().catch(() => undefined)
        stop.abort()
        await reading
      },
    }
  }

  return { lookable, lookEverywhere, toolsOf, listen }
}
